import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const dist = path.join(root, 'dist');

const filesToCopy = [
  'index.html',
  'manifest.json',
  'sw.js',
  'icon.svg'
];

const dirsToCopy = [
  'css',
  'js',
  'data',
  'icons',
  'audio' // optional: included automatically if build_audio_pack.py was run
];

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

for (const file of filesToCopy) {
  const src = path.join(root, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(dist, file));
  }
}

for (const dir of dirsToCopy) {
  const src = path.join(root, dir);
  if (fs.existsSync(src)) {
    fs.cpSync(src, path.join(dist, dir), { recursive: true });
  }
}

console.log('dist/ erfolgreich für Web, Android, iOS, Windows & Linux vorbereitet.');
