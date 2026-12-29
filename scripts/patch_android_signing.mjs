#!/usr/bin/env node
/**
 * VOXIFY v5.4 — Idempotenter Gradle-Patcher für signierte Android Release-APKs & Play-Store AABs.
 * Injiziert versionCode, versionName und signingConfigs.release über Umgebungsvariablen
 * (keine Passwörter oder Keystores im Git-Repository!).
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const gradlePath = resolve('android/app/build.gradle');
if (!existsSync(gradlePath)) {
  console.error('android/app/build.gradle nicht gefunden. Bitte zuerst npx cap add android ausführen.');
  process.exit(1);
}

let gradle = readFileSync(gradlePath, 'utf-8');
const versionCode = Number(process.env.VOXIFY_VERSION_CODE || 50400);
const versionName = String(process.env.VOXIFY_VERSION_NAME || '5.4.0');

gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
gradle = gradle.replace(/versionName\s+"[^"]+"/, `versionName "${versionName}"`);

if (!gradle.includes('signingConfigs {')) {
  const signingBlock = `
    signingConfigs {
        release {
            def ksPath = System.getenv("VOXIFY_KEYSTORE_PATH")
            if (ksPath != null && new File(ksPath).exists()) {
                storeFile file(ksPath)
                storePassword System.getenv("VOXIFY_KEYSTORE_PASSWORD")
                keyAlias System.getenv("VOXIFY_KEY_ALIAS")
                keyPassword System.getenv("VOXIFY_KEY_PASSWORD")
            }
        }
    }
    buildTypes {`;

  gradle = gradle.replace(/buildTypes\s*\{/, signingBlock);
  gradle = gradle.replace(
    /release\s*\{([\s\S]*?)minifyEnabled/,
    'release {$1signingConfig signingConfigs.release\n            minifyEnabled'
  );
}

writeFileSync(gradlePath, gradle, 'utf-8');
console.log(`Gradle gepatcht: versionName=${versionName}, versionCode=${versionCode}, Release-Signing aktiv.`);
