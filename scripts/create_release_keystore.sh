#!/usr/bin/env bash
set -euo pipefail

KEYSTORE_FILE="${1:-voxify-release.jks}"
KEY_ALIAS="${2:-voxify}"

if [ -f "$KEYSTORE_FILE" ]; then
  echo "Abbruch: $KEYSTORE_FILE existiert bereits (wird nicht überschrieben)."
  exit 1
fi

echo "Erzeuge 2048-Bit RSA Android Release-Keystore: $KEYSTORE_FILE (Alias: $KEY_ALIAS)"
keytool -genkeypair -v \
  -keystore "$KEYSTORE_FILE" \
  -alias "$KEY_ALIAS" \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000

echo ""
echo "=== FERTIG! Base64-String für GitHub Secret 'VOXIFY_KEYSTORE_BASE64' ==="
base64 < "$KEYSTORE_FILE" | tr -d '\n'
echo ""
echo ""
echo "WICHTIG: $KEYSTORE_FILE NIEMALS in Git einchecken — sicher offline sichern!"
