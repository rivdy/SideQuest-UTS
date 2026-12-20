# Supply Chain — role Gudang

Halaman Gudang mengikuti desain UI 15–20. Saat ini tersedia **workspace lokal FastAPI + SQLite**. Masuk dengan akun role **Gudang**; administrator lokal dapat memilih role Gudang saat membuat anggota di Pengaturan. Permintaan Formulator dan Gudang harus memakai backend/data workspace organisasi yang sama.

## Halaman Gudang

- **Dashboard Gudang:** antrean persetujuan, stok kritis, PO aktif, pergerakan stok, dan batch yang mendekati ED.
- **Inventaris Bahan:** cari kode/CAS/batch, filter, daftarkan bahan, ekspor CSV, dan catat barang masuk, barang keluar, atau penyesuaian stok dengan alasan.
- **Permintaan Masuk:** lihat permintaan organisasi, tolak dengan alasan, setujui, tandai distribusi disiapkan, lalu catat pengeluaran aktual saat mengirim ke lab. Stok belum berkurang saat permintaan disetujui; baru berkurang saat pengiriman dicatat.
- **Pemasok / Pembelian (PO):** daftarkan pemasok beserta bahan yang dipasok, lead time, serta kelengkapan CoA dan SDS. Pembuatan PO memerlukan pemasok aktif dan dokumen lengkap. Pengadaan yang disetujui dapat diteruskan menjadi PO.
- **Penerimaan Barang:** cocokkan PO, surat jalan, jumlah, batch, ED, dan pemeriksaan penerimaan. Batch tanpa CoA dicatat dalam karantina dan tidak ditambahkan ke stok siap pakai.

Sesuai cakupan layar BPMN saat ini, kuantitas pengiriman dan penerimaan harus sama dengan kuantitas permintaan/PO. Penerimaan atau pengiriman sebagian belum dimodelkan, jadi API menolaknya alih-alih menandai transaksi selesai dengan sisa yang belum ditangani.

## Batas

Akun dan tampilan role Gudang di Supabase mengikuti membership `warehouse`, tetapi operasi Supply Chain **belum diimplementasikan di provider Supabase**. Operasi Gudang mengembalikan layanan tidak tersedia di cloud; jangan menggunakan tampilan Gudang Supabase untuk mengubah transaksi. Tidak ada stok, pemasok, atau harga nyata yang disediakan sebagai seed. Mode `BAYLAB_SUPPLY_DEMO=1` hanya memilih katalog ilustratif Formulator; endpoint operasi Gudang tetap menggunakan data organisasi lokal.

Jalankan backend dan frontend mengikuti [DEVELOPMENT.md](DEVELOPMENT.md). Tes: `PYTHONPATH=backend .venv/bin/python -m pytest backend/tests -q`; `npm --prefix frontend run test`; `npm --prefix frontend run lint`.
