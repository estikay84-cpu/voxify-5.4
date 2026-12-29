param(
  [string]$KeystoreFile = "voxify-release.jks",
  [string]$KeyAlias = "voxify"
)

if (Test-Path $KeystoreFile) {
  Write-Error "Abbruch: $KeystoreFile existiert bereits."
  exit 1
}

Write-Host "Erzeuge 2048-Bit RSA Android Release-Keystore: $KeystoreFile (Alias: $KeyAlias)"
keytool -genkeypair -v -keystore $KeystoreFile -alias $KeyAlias -keyalg RSA -keysize 2048 -validity 10000

$bytes = [System.IO.File]::ReadAllBytes((Resolve-Path $KeystoreFile))
$b64 = [System.Convert]::ToBase64String($bytes)
Write-Host ""
Write-Host "=== FERTIG! Base64-String für GitHub Secret 'VOXIFY_KEYSTORE_BASE64' ==="
Write-Host $b64
Write-Host ""
Write-Host "WICHTIG: $KeystoreFile NIEMALS in Git einchecken — sicher offline sichern!"
