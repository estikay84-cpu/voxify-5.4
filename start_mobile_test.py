#!/usr/bin/env python3
"""
Voxify v5.4 — Sofort-Test-Server fürs Handy im lokalen WLAN
Startet Voxify lokal auf Port 8080 und zeigt die exakte Handy-URL an.
"""

import http.server
import socket
import socketserver
from pathlib import Path

PORT = 8080
ROOT_DIR = Path(__file__).resolve().parent


def get_local_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
    except Exception:
        ip = "127.0.0.1"
    finally:
        s.close()
    return ip


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT_DIR), **kwargs)


if __name__ == "__main__":
    ip = get_local_ip()
    print("=" * 64)
    print("  VOXIFY v5.4 — HANDY- & BROWSER-TESTSERVER")
    print("=" * 64)
    print(f"  Am PC öffnen:    http://localhost:{PORT}/")
    print(f"  Am Handy öffnen: http://{ip}:{PORT}/")
    print(f"  Unit-Tests:      http://localhost:{PORT}/tests/run_tests.html")
    print("  Hinweis: Handy und PC müssen im selben WLAN sein.")
    print("  Beenden mit:     Strg + C")
    print("=" * 64)
    with socketserver.TCPServer(("0.0.0.0", PORT), QuietHandler) as httpd:
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nServer beendet.")
