const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const electronBinary = require('electron');
const watchDirectories = [__dirname, path.join(__dirname, '..', 'server'), path.join(__dirname, '..', '..', 'packages')];
let child = null;
let restartTimer = null;
let restarting = false;
let shuttingDown = false;

function startElectron() {
  if (shuttingDown) return;
  const electronEnv = { ...process.env };
  delete electronEnv.ELECTRON_RUN_AS_NODE;
  child = spawn(electronBinary, ['.'], { stdio: 'inherit', env: electronEnv });
  const currentChild = child;
  currentChild.on('exit', () => {
    if (child !== currentChild) return;
    child = null;
    if (restarting) {
      restarting = false;
      startElectron();
    }
  });
}

function restartElectron() {
  clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    if (!child) return startElectron();
    restarting = true;
    child.kill();
  }, 250);
}

const watchers = watchDirectories.map((directory) => fs.watch(directory, { recursive: true }, (_event, filename) => {
  if (!filename || String(filename).endsWith('.js')) restartElectron();
}));

function shutdown() {
  shuttingDown = true;
  clearTimeout(restartTimer);
  watchers.forEach((watcher) => watcher.close());
  if (child) child.kill();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
startElectron();
