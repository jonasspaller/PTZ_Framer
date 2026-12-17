const dns = require('node:dns/promises');
const path = require('node:path');
const { Worker } = require('node:worker_threads');

const IDLE_TIMEOUT_MS = 5000;
const ERROR_HOLD_MS = 3000;
const FRAME_WAIT_MS = 2000;

/**
 * Verwaltet pro Kamera höchstens einen NDI-Empfänger. Ein Empfänger startet mit dem ersten
 * Bildabruf und endet, sobald für IDLE_TIMEOUT_MS kein Bild mehr abgerufen wurde.
 */
function createNdiStreams({ libraryDir = '' } = {}) {
  const sessions = new Map();
  const running = new Set();
  // Über alle Sitzungen hinweg monoton, damit `after` eines Clients auch nach einem Neustart gültig bleibt.
  let sequence = 0;

  function wake(session) {
    for (const resolve of session.waiters.splice(0)) resolve();
  }

  function stop(key) {
    const session = sessions.get(key);
    if (!session) return;
    sessions.delete(key);
    clearTimeout(session.idleTimer);
    Atomics.store(session.stopFlag, 0, 1);
    Atomics.notify(session.stopFlag, 0);
    wake(session);
  }

  function fail(session, message) {
    if (session.error) return;
    session.error = message;
    session.failedAt = Date.now();
    wake(session);
  }

  function start(key, { host, sourceName = '', groups = '' }) {
    const stopBuffer = new SharedArrayBuffer(4);
    const session = { host, stopFlag: new Int32Array(stopBuffer), waiters: [], frame: null, seq: 0, error: '', failedAt: 0, idleTimer: null };
    sessions.set(key, session);
    dns.lookup(host, { all: true })
      .then((records) => records.map((record) => record.address), () => [host])
      .then((addresses) => {
        if (sessions.get(key) !== session) return;
        const worker = new Worker(path.join(__dirname, 'ndi-worker.js'), { workerData: { addresses, sourceName, groups, stopBuffer, libraryDir } });
        const exited = new Promise((resolve) => worker.once('exit', resolve)).finally(() => running.delete(exited));
        running.add(exited);
        worker.on('message', (message) => {
          if (message.error) return fail(session, message.error);
          session.frame = Buffer.from(message.frame);
          session.seq = ++sequence;
          wake(session);
        });
        worker.on('error', (error) => fail(session, error.message));
        worker.on('exit', () => fail(session, 'NDI-Empfang wurde beendet.'));
      })
      .catch((error) => fail(session, error.message));
    return session;
  }

  /** Liefert `{ seq, data }` mit dem nächsten Bild nach `after`, oder `null`, wenn keines rechtzeitig kam. */
  async function getFrame(key, source, after = 0) {
    let session = sessions.get(key);
    if (session && (session.host !== source.host || (session.error && Date.now() - session.failedAt > ERROR_HOLD_MS))) {
      stop(key);
      session = null;
    }
    session ||= start(key, source);
    clearTimeout(session.idleTimer);
    session.idleTimer = setTimeout(() => stop(key), IDLE_TIMEOUT_MS);
    session.idleTimer.unref();

    if (!session.error && session.seq <= after) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, FRAME_WAIT_MS);
        session.waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    if (session.error) throw Object.assign(new Error(session.error), { statusCode: 503 });
    return session.seq > after ? { seq: session.seq, data: session.frame } : null;
  }

  return {
    getFrame,
    // Wartet auf die Worker: Ein Prozessende während eines nativen NDI-Aufrufs bricht Electron mit SIGABRT ab.
    async stopAll() {
      for (const key of [...sessions.keys()]) stop(key);
      await Promise.all(running);
    }
  };
}

module.exports = { createNdiStreams };
