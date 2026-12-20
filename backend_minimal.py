#!/usr/bin/env python3
"""
Backend minimal untuk Supply Chain Formulator tanpa dependensi FastAPI lengkap.
"""

import json
import os
import sqlite3
import secrets
from datetime import datetime, UTC
from http.server import HTTPServer, BaseHTTPRequestHandler

# Path database
DB_PATH = "backend/data/workspace.sqlite3"

# Data contoh untuk mode demo
DEMO_STOCK = [
    {
        "id": "demo-stock-001", "code": "DEMO-001", "name": "Bahan Baku Contoh A",
        "category": "Bahan baku", "location": "Rak Contoh A1", "unit": "kg",
        "stock": 12.5, "minimum": 3,
        "batches": [{"number": "DEMO-BATCH-01", "expiry": "2028-01-31", "coa": True}]
    },
    {
        "id": "demo-stock-002", "code": "DEMO-002", "name": "Bahan Baku Contoh B",
        "category": "Bahan baku", "location": "Rak Contoh B1", "unit": "L",
        "stock": 0, "minimum": 5, "batches": []
    }
]

DEMO_REQUEST = {
    "id": "demo-request-001", "type": "distribution", "status": "shipped",
    "items": [{"material_id": "demo-stock-001", "name": "Bahan Baku Contoh A", "quantity": 2, "unit": "kg"}],
    "purpose": "Data contoh ilustratif", "needed_by": "2026-11-05",
    "priority": "normal", "destination": "Laboratorium Contoh",
    "created_at": "2026-11-04T08:00:00Z"
}

class SupplyHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/api/supply/catalog"):
            self.send_json({"items": DEMO_STOCK, "illustrative": True})
        elif self.path.startswith("/api/supply/requests"):
            self.send_json({"items": [DEMO_REQUEST], "illustrative": True})
        elif self.path == "/health":
            self.send_json({"status": "ok", "service": "baylab-api-minimal", "stage": "local-supply-demo"})
        else:
            self.send_error(404, "Endpoint tidak tersedia di backend minimal")

    def do_POST(self):
        if self.path.startswith("/api/supply/requests"):
            try:
                content_length = int(self.headers.get('Content-Length', 0))
                body = json.loads(self.rfile.read(content_length))

                # Validasi sederhana
                if not body.get("items") or not body.get("purpose") or not body.get("destination"):
                    self.send_error(400, "Isian tidak lengkap")
                    return

                # Simulasi penyimpanan (di memory)
                new_id = f"req-{secrets.token_hex(8)}"
                new_request = {
                    "id": new_id, "type": body.get("type", "distribution"),
                    "status": "submitted", "items": body["items"],
                    "purpose": body["purpose"], "needed_by": body.get("needed_by", "2026-12-31"),
                    "priority": body.get("priority", "normal"), "destination": body["destination"],
                    "note": body.get("note", ""), "created_at": datetime.now(UTC).isoformat()
                }

                self.send_json(new_request, status=201)
            except json.JSONDecodeError:
                self.send_error(400, "Format JSON tidak valid")
            except Exception as e:
                self.send_error(500, f"Error: {str(e)}")
        else:
            self.send_error(404, "Endpoint tidak tersedia")

    def send_json(self, data, status=200):
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()
        self.wfile.write(json.dumps(data, indent=2).encode())

    def do_OPTIONS(self):
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.end_headers()

def main():
    port = 8000
    server = HTTPServer(('127.0.0.1', port), SupplyHandler)

    print("🚀 Backend minimal Supply Chain Formulator")
    print(f"📡 Berjalan di http://127.0.0.1:{port}")
    print("\n📊 Endpoint tersedia:")
    print(f"  • GET  /api/supply/catalog     → Data contoh stok gudang")
    print(f"  • GET  /api/supply/requests    → Data contoh permintaan")
    print(f"  • POST /api/supply/requests    → Ajukan permintaan baru")
    print(f"  • GET  /health                 → Status kesehatan")
    print("\n🔧 Mode: DEMO (selalu menggunakan data contoh)")
    print("🌐 Frontend: http://localhost:3000/baylab-figma.html")
    print("\nTekan Ctrl+C untuk berhenti")

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n\n👋 Backend dihentikan")

if __name__ == "__main__":
    main()
