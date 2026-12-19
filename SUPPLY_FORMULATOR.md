# Supply Chain — Formulator

Tahap ini mengikuti BPMN dan gambar UI **13 Stok Gudang** serta **14 Permintaan Bahan**. Gunakan aplikasi lokal dengan FastAPI dan Next.js seperti pada [DEVELOPMENT.md](DEVELOPMENT.md), lalu masuk dengan akun berperan **Formulator** dan buka menu **Supply Chain** di halaman `baylab-figma.html`. Integrasi Supabase belum tersedia.

- **Stok Gudang:** cari nama, CAS, atau kode; filter kategori atau status; buka detail batch serta indikator CoA. Tombol **Minta** menyiapkan distribusi, sedangkan **Ajukan beli** menyiapkan pengadaan untuk bahan habis. Stok di bawah minimum masih dapat diminta selama jumlahnya mencukupi.
- **Permintaan Bahan:** satu pengajuan bisa berisi beberapa bahan. Untuk bahan yang belum ada dalam inventaris, pilih **Pengadaan (beli)**, lalu **Tambah bahan belum terdaftar**, dan isi nama, jumlah, serta satuan. Pengajuan tidak menambah inventaris atau mengubah jumlah stok. Riwayat **Permintaan saya** hanya menampilkan pengajuan pengguna yang sedang masuk.
- Pengajuan baru tersimpan di server dengan status **Diajukan**. Sistem belum menyediakan antrean, persetujuan, PO, perubahan stok, atau konfirmasi pengiriman untuk role Gudang. Indikator status berikutnya hanya menampilkan status yang telah tercatat; halaman Formulator tidak mengubahnya.

## Coba dengan data contoh

Sebelum menjalankan **backend**, tetapkan `BAYLAB_SUPPLY_DEMO=1`. Contoh Linux/macOS:

```sh
BAYLAB_SUPPLY_DEMO=1 python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

Di PowerShell, tetapkan `$env:BAYLAB_SUPPLY_DEMO = '1'` sebelum menjalankan perintah backend. Tanpa variabel ini, katalog mengikuti data inventaris organisasi dan bisa kosong sampai jalur pengisian stok tersedia. Mode contoh mengganti katalog dan daftar permintaan di halaman Supply Chain dengan data berlabel **Data contoh ilustratif**. Permintaan baru dari mode tersebut disimpan terpisah dari permintaan nyata dan tidak digunakan sebagai data latih.

Uji antarmuka: `node --test qa-supply.test.mjs`. Uji backend dari root repo, setelah dependensi pengembangan tersedia: `PYTHONPATH=backend python -m pytest backend/tests/test_supply.py`.
