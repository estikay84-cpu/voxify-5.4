#!/usr/bin/env node
/**
 * Kopiert das fertige Voxify Android-Adaptive-Icon-Paket aus ./android-res/
 * direkt in ./android/app/src/main/res/ (für lokalen & GitHub-Actions APK-Build).
 */
import { cpSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const srcDir = resolve('android-res');
const dstDir = resolve('android/app/src/main/res');

if (!existsSync(srcDir)) {
  console.error('android-res/ nicht gefunden.');
  process.exit(1);
}
if (!existsSync(dstDir)) {
  console.log('android/ noch nicht initialisiert — überspringe Icon-Sync bis npx cap add android.');
  process.exit(0);
}

cpSync(srcDir, dstDir, { recursive: true, force: true });
console.log('Voxify Adaptive Icons erfolgreich nach android/app/src/main/res/ synchronisiert.');
