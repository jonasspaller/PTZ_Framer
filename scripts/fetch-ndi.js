#!/usr/bin/env node
// Lädt das offizielle NDI SDK und legt die Laufzeitbibliothek samt Lizenzdateien
// nach vendor/ndi/<platform>-<arch>/. Mit dem Ausführen wird die NDI-SDK-Lizenz angenommen.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const BASE = 'https://downloads.ndi.tv/SDK';
const run = (command, args, options = {}) => execFileSync(command, args, { stdio: ['ignore', 'inherit', 'inherit'], ...options });

const targets = {
  'darwin-arm64': apple(),
  'darwin-x64': apple(),
  'linux-x64': linux('x86_64-linux-gnu'),
  'linux-arm64': linux('aarch64-rpi4-linux-gnueabi'),
  'win32-x64': {
    url: `${BASE}/NDI_SDK/NDI%206%20SDK.exe`,
    library: 'Processing.NDI.Lib.x64.dll',
    libraryDirectory: /[\\/]Bin[\\/]x64$/i,
    extract(file, work) {
      const destination = path.join(work, 'sdk');
      run(file, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', `/DIR=${destination}`]);
      return destination;
    }
  }
};

function apple() {
  return {
    url: `${BASE}/NDI_SDK_Mac/Install_NDI_SDK_v6_Apple.pkg`,
    library: 'libndi.dylib',
    libraryDirectory: /[\\/]lib[\\/]macOS$/,
    extract(file, work) {
      const destination = path.join(work, 'sdk');
      run('pkgutil', ['--expand-full', file, destination]);
      return destination;
    }
  };
}

function linux(libraryFolder) {
  return {
    url: `${BASE}/NDI_SDK_Linux/Install_NDI_SDK_v6_Linux.tar.gz`,
    library: 'libndi.so.6',
    libraryDirectory: new RegExp(`/lib/${libraryFolder}$`),
    extract(file, work) {
      run('tar', ['-xzf', file, '-C', work]);
      // Das Archiv enthält ein selbstentpackendes Script, das die Zustimmung zur Lizenz abfragt.
      run('sh', ['-c', 'yes | PAGER=cat sh ./Install_NDI_SDK_v6_Linux.sh > /dev/null'], { cwd: work });
      return work;
    }
  };
}

function walk(directory, files = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else files.push(full);
  }
  return files;
}

async function main() {
  const key = `${process.platform}-${process.arch}`;
  const target = targets[key];
  if (!target) throw new Error(`Keine NDI Runtime für ${key} konfiguriert.`);

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ptz-framer-ndi-'));
  try {
    const download = path.join(work, path.basename(decodeURIComponent(new URL(target.url).pathname)));
    console.log(`Lade ${target.url}`);
    const response = await fetch(target.url);
    if (!response.ok) throw new Error(`Download fehlgeschlagen: HTTP ${response.status}`);
    await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(download));

    const files = walk(target.extract(download, work));
    const library = files.find((file) => path.basename(file) === target.library && target.libraryDirectory.test(path.dirname(file)))
      // Auf Linux ist libndi.so.6 ein Symlink auf die versionierte Datei; copyFileSync folgt ihm.
      || null;
    if (!library) {
      console.error(files.filter((file) => /ndi/i.test(path.basename(file))).join('\n'));
      throw new Error(`${target.library} wurde im SDK nicht gefunden.`);
    }
    const candidates = files.filter((file) => /licen[cs]e/i.test(path.basename(file)));
    console.log(`Lizenzdateien im SDK:\n  ${candidates.join('\n  ')}`);
    // Der Hinweis zu Drittanbieter-Komponenten liegt neben der Bibliothek und muss mit ausgeliefert werden.
    const notices = candidates.filter((file) => path.dirname(file) === path.dirname(library));
    if (!notices.length) throw new Error(`Keine Lizenzdatei neben ${target.library} gefunden.`);
    const agreements = candidates.filter((file) => /^NDI (SDK )?License Agreement\.(pdf|rtf|txt)$/i.test(path.basename(file)));
    const licenses = [...notices, ...agreements];

    const output = path.join(__dirname, '..', 'vendor', 'ndi', key);
    fs.rmSync(output, { recursive: true, force: true });
    fs.mkdirSync(output, { recursive: true });
    for (const file of [library, ...licenses]) fs.copyFileSync(file, path.join(output, path.basename(file)));
    console.log(`${output}:\n  ${fs.readdirSync(output).join('\n  ')}`);

    let koffi = null;
    try { koffi = require('koffi'); } catch { console.log('koffi nicht installiert, Ladetest übersprungen.'); }
    if (koffi) {
      const version = koffi.load(path.join(output, target.library)).func('const char *NDIlib_version()')();
      console.log(`NDIlib_version(): ${version}`);
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
