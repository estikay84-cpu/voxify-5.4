# Voxify v5.4 — Signierte Release-APK & Google Play Store (.aab)

Warum signierte Releases? Eine unsignierte `debug.apk` dient nur zum Entwickler-Test: Android zeigt Warnungen an, Updates überschreiben alte Installationen nicht sauber, und der Google Play Store akzeptiert ausschließlich kryptografisch signierte `.aab`-Pakete.

## Einmalige Einrichtung (5 Minuten · 0 €)

### Schritt 1: Eigenen Release-Keystore erzeugen
* **macOS / Linux:**
  ```bash
  bash scripts/create_release_keystore.sh
  ```
* **Windows (PowerShell):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/create_release_keystore.ps1
  ```
Das Skript erzeugt `voxify-release.jks` und druckt direkt den fertigen **Base64-String** aus.
**Wichtig:** Bewahre `voxify-release.jks` und die Passwörter sicher offline auf (z. B. im Passwort-Manager) und checke die Datei **niemals** in Git ein (durch `.gitignore` bereits geschützt).

### Schritt 2: 4 GitHub Secrets hinterlegen
Im GitHub-Repository unter **Settings → Secrets and variables → Actions → New repository secret**:

| Secret-Name | Wert |
| :--- | :--- |
| `VOXIFY_KEYSTORE_BASE64` | Der Base64-String aus Schritt 1 |
| `VOXIFY_KEYSTORE_PASSWORD` | Dein Keystore-Passwort |
| `VOXIFY_KEY_ALIAS` | `voxify` (Standard) |
| `VOXIFY_KEY_PASSWORD` | Dein Key-Passwort |

### Schritt 3: Signiertes Release per 1-Klick bauen
1. Auf GitHub zu **Actions → „Build Signed Voxify Release (APK + Play Store AAB)“** gehen.
2. **Run workflow** klicken (Version z. B. `5.4.0`, `versionCode` `50400`).
3. Der Workflow führt automatisch alle Unit-Tests aus, synchronisiert die Voxify-Adaptive-Icons und erzeugt zwei fertige Downloads:
   * **`Voxify-v5.4-signed-release-apk`** (`app-release.apk`) — sofort sauber auf jedem Android-Gerät installierbar.
   * **`Voxify-v5.4-playstore-aab`** (`app-release.aab`) — direkt bereit für den Upload in die Google Play Console (einmalige Google-Play-Entwicklergebühr: 25 USD, falls du sie öffentlich im Store listen willst; Sideloading der signierten APK ist komplett kostenlos).
