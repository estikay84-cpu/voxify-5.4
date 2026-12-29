# Voxify v5.4 — Multi-Plattform Build- & Test-Anleitung

## 0. Optional: Offline-Studio-Audio-Pack (Kolumbien) bauen
```bash
pip install edge-tts
python build_audio_pack.py --scope colombia --accents es-CO --genders f m
```
*(Die generierten Audios landen im Projekt und werden über `npm run build:web` automatisch in Web, APK, IPA, Windows & Linux mitverpackt.)*

## 1. Sofort am Handy testen (30 Sekunden, ohne Installation)
- **Im lokalen WLAN:** `python start_mobile_test.py` ausführen und die angezeigte `http://192.168.x.x:8080/`-URL im Handy-Browser öffnen.
- **Als echte installierbare App (PWA mit HTTPS):** `npm run build:web` ausführen und den Ordner `dist/` einfach per Drag-and-Drop auf https://app.netlify.com/drop ziehen. Link am Handy öffnen -> **„Zum Startbildschirm hinzufügen“**.

## 2. Alle Plattformen per 1-Klick in der Cloud bauen (empfohlen)
1. Kostenloses GitHub-Repository anlegen und dieses Projekt hochladen.
2. Auf GitHub den Tab **Actions** -> **Build Voxify v5.4 (All Platforms)** öffnen.
3. Nach ca. 5–10 Minuten unter **Artifacts** direkt herunterladen:
   - `Voxify-v5.4-Android-APK` (`.apk` direkt aufs Android-Handy kopieren & installieren)
   - `Voxify-v5.4-iOS-IPA` (`.ipa` für AltStore / Sideloadly oder Xcode-Signierung)
   - `Voxify-v5.4-Desktop-windows-latest` (`.exe` / `.msi` für Windows)
   - `Voxify-v5.4-Desktop-ubuntu-22.04` (`.AppImage` / `.deb` für Linux)
   - `Voxify-v5.4-Web-PWA` (fertiger `dist/`-Ordner für jeden Webserver)

## 3. Lokale Builds am eigenen PC
- **Web-Bundle:** `npm install && npm run build:web`
- **Android APK:** `npm run cap:android` (öffnet Android Studio -> Build -> Build APK)
- **iOS IPA (nur auf macOS):** `npm run cap:ios` (öffnet Xcode -> Archive)
- **Windows / Linux Executable:** Rust + Node.js installieren -> `npm run desktop:build`
