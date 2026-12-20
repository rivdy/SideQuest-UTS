import sqlite3
import hashlib
import secrets
import uuid
import time

# Path database
DB_PATH = "backend/data/workspace.sqlite3"

# Buat organisasi dan user baru
org_id = "lkpi"
org_name = "PT Likuid Pharmalab Indonesia"

# User Formulator
user_email = "formulator@baylab.local"
user_name = "Formulator BAYLab"
user_role = "formulator"
password = "formulator123"  # Password sederhana untuk tes
user_id = uuid.uuid4().hex

# Hash password (menggunakan SHA-256 seperti di auth.py)
def hash_password(password):
    # Simulasi hash sederhana untuk keperluan tes
    salt = secrets.token_hex(8)
    return f"sha256${salt}${hashlib.sha256((salt + password).encode()).hexdigest()}"

password_hash = hash_password(password)

# Koneksi ke database
conn = sqlite3.connect(DB_PATH)
cursor = conn.cursor()

# Buat tabel jika belum ada (berdasarkan schema di db.py)
cursor.executescript("""
CREATE TABLE IF NOT EXISTS organizations (
    id VARCHAR(40) PRIMARY KEY,
    name VARCHAR(160) NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(40) PRIMARY KEY,
    org_id VARCHAR(40) REFERENCES organizations(id) ON DELETE CASCADE,
    email VARCHAR(180) NOT NULL,
    name VARCHAR(120) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(20) NOT NULL,
    active BOOLEAN DEFAULT 1,
    UNIQUE(org_id, email)
);
""")

# Cek apakah organisasi sudah ada
cursor.execute("SELECT id FROM organizations WHERE id = ?", (org_id,))
if not cursor.fetchone():
    cursor.execute(
        "INSERT INTO organizations (id, name) VALUES (?, ?)",
        (org_id, org_name)
    )
    print(f"✓ Organisasi '{org_name}' dibuat")

# Cek apakah user sudah ada
cursor.execute("SELECT id FROM users WHERE org_id = ? AND email = ?", (org_id, user_email))
if not cursor.fetchone():
    cursor.execute(
        """INSERT INTO users (id, org_id, email, name, password_hash, role, active)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (user_id, org_id, user_email, user_name, password_hash, user_role, 1)
    )
    print(f"✓ Akun Formulator dibuat")
else:
    # Update password jika user sudah ada
    cursor.execute(
        "UPDATE users SET password_hash = ? WHERE org_id = ? AND email = ?",
        (password_hash, org_id, user_email)
    )
    print(f"✓ Password akun Formulator diperbarui")

conn.commit()
conn.close()

print("\n=== Kredensial Formulator ===")
print(f"Organisasi: {org_id}")
print(f"Email:      {user_email}")
print(f"Password:   {password}")
print(f"Role:       {user_role}")
print("\n=== Login di browser ===")
print("1. Buka http://localhost:3000/baylab-figma.html#login")
print(f"2. Masukkan organisasi: {org_id}")
print(f"3. Masukkan email: {user_email}")
print(f"4. Masukkan password: {password}")
print("\n=== Untuk mode demo stok ===")
print("Jalankan backend dengan:")
print("BAYLAB_SUPPLY_DEMO=1 python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000")
print("\nDatabase: backend/data/workspace.sqlite3")
