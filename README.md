# Personal Workspace

Catatan, tugas, project, dan database dalam satu aplikasi yang berjalan sepenuhnya di browser. Data tersimpan di perangkat (IndexedDB), tanpa akun dan tanpa server, dan aplikasi tetap dapat dipakai saat offline.

## Menjalankan

Membutuhkan Node.js 22.12 atau lebih baru.

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # hasil di dist/
npm run preview    # menjalankan hasil build
```

## Memeriksa

| Perintah                | Isi                                                           |
| ----------------------- | ------------------------------------------------------------- |
| `npm run typecheck`     | Tipe, termasuk test                                           |
| `npm run lint`          | ESLint, arah dependency antar-layer, dan format               |
| `npm test`              | Unit dan integration test                                     |
| `npm run test:e2e`      | Alur pengguna di Chromium, terhadap hasil build               |
| `npm run test:browsers` | Yang sama di Chromium, Firefox, dan WebKit                    |
| `npm run benchmark`     | Kecepatan dengan 2.000 catatan, 5.000 tugas, dan 200 lampiran |

E2E membutuhkan browser Playwright: `npx playwright install` sekali saja.

## Memasang di hosting

Isi `dist/` adalah file statis; hosting apa pun yang mendukung HTTPS dapat dipakai. Yang perlu diperhatikan:

- **Pakai domain atau subdomain sendiri.** Browser membagi penyimpanan per origin, jadi halaman lain di origin yang sama dapat membaca semua data.
- **Jangan mengganti alamatnya** setelah dipakai. Data tidak ikut pindah; buat backup di alamat lama, lalu pulihkan di alamat baru.
- **Jangan menyimpan `index.html` dan `sw.js` di cache** (`Cache-Control: no-cache`), agar versi baru segera ditemukan. File di `assets/` boleh disimpan selamanya.
- Content Security Policy sudah ada di dalam `index.html`. Tambahkan header yang tidak bisa ditulis di sana:

  ```text
  Content-Security-Policy: frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Cross-Origin-Opener-Policy: same-origin
  ```

### GitHub Pages

Setiap push ke `main` diuji, dibangun, lalu dipasang oleh `.github/workflows/deploy.yml`. Aktifkan sekali di Settings → Pages → Source: **GitHub Actions**.

Cocok untuk uji coba. Untuk data sungguhan, pakai domain atau subdomain khusus: alamat `<akun>.github.io/<repo>` berbagi penyimpanan dengan semua situs lain di akun itu, dan GitHub Pages tidak dapat mengirim header di atas.

## Batasan

- **Data hanya ada di browser ini.** Menghapus data situs menghapus semuanya. Buat backup dari Pengaturan secara berkala; file backup tidak dienkripsi.
- Safari dapat menghapus data situs yang tidak dibuka selama 7 hari. Memasang aplikasi ke Dock atau Layar Utama seharusnya mencegahnya, tetapi itu belum diuji di perangkat sungguhan.
- Mode privat Safari tidak dapat menyimpan lampiran, dan mode privat di semua browser membuang datanya saat ditutup.
- Tidak ada sinkronisasi antar-perangkat. Pindahkan data dengan backup lalu pulihkan.

## Dokumen

- [Rencana produk](docs/personal-workspace-planning.md)
- [Arsitektur dan catatan keputusan](docs/ARCHITECTURE.md)
- [Skema database dan migrasi](docs/DATABASE_SCHEMA.md)
- [Rencana implementasi dan hasil pengukuran](docs/IMPLEMENTATION_PLAN.md)
