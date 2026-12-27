# Personal Workspace

Catatan, tugas, project, dan database dalam satu aplikasi yang berjalan sepenuhnya di browser. Data tersimpan di perangkat (IndexedDB), dan aplikasi tetap dapat dipakai saat offline.

Ada dua cara memakainya, dengan aplikasi yang sama:

- **Tanpa server.** File statis di hosting mana pun, tanpa akun. Data hanya ada di browser yang dipakai.
- **Dengan server sendiri.** Satu program kecil di komputer Anda menyimpan semuanya, dan semua perangkat Anda menampilkan isi yang sama. Lihat [Menyimpan di server sendiri](#menyimpan-di-server-sendiri).

## Menulis catatan

- **Halaman di dalam halaman.** Setiap catatan dapat memuat catatan lain, sedalam apa pun. Susunannya ada di sidebar, dan tombol “+” di sebelah halaman membuat halaman di dalamnya. “Pindahkan ke…” di menu halaman mengganti tempatnya.
- **Menu `/`.** Ketik `/` di baris kosong atau setelah spasi untuk memilih bentuk blok: judul, daftar, checklist, blok lipat, tabel, gambar, dan lainnya. Lanjutkan mengetik untuk menyaringnya.
- **Memindahkan blok.** Arahkan penunjuk ke sebuah blok, lalu seret pegangan di sebelah kirinya. Di ponsel, pakai menu “Blok” di atas tulisan; dengan papan ketik, `Alt+Shift+↑` dan `Alt+Shift+↓`.

### Pindah dari Docmost

1. Di Docmost, ekspor space atau halamannya sebagai **Markdown**, dengan **Include attachments** menyala. Untuk satu halaman, nyalakan juga **Include subpages**.
2. Di sini, buka Catatan → **Lainnya** → **Impor Markdown, HTML, atau ZIP…**, lalu pilih ZIP itu tanpa membongkarnya.

Susunan halaman, tanggal, gambar, lampiran, checklist, blok lipat, dan tautan antar halaman ikut terbawa. Semuanya masuk ke satu halaman baru, jadi catatan yang sudah ada tidak berubah.

Yang tidak ikut:

- Diagram Draw.io dan Excalidraw, karena berupa SVG yang dapat membawa skrip. Yang terlewat disebutkan setelah impor selesai.
- Ikon halaman, komentar, dan riwayat.
- Warna kotak info; isinya menjadi kutipan. Rumus dan catatan kaki tetap berupa teks.
- Checklist di dalam checklist. Ekspor Markdown Docmost menyatukan teksnya menjadi satu butir; untuk halaman seperti itu, pilih **HTML** saat mengekspor.

ZIP berisi Markdown atau HTML dari aplikasi lain juga dapat diimpor, dengan susunan folder sebagai susunan halamannya.

## Menjalankan

Membutuhkan Node.js 22.13 atau lebih baru.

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

## Mengelola dari baris perintah

CLI bergaya [CLI-Anything](https://github.com/HKUDS/CLI-Anything) untuk melihat, menambah, mengubah, dan menghapus isi workspace dari terminal atau lewat agen AI.

```sh
npm run build:cli
npm link           # memasang perintah cli-anything-personal-workspace
```

Bila perintahnya tidak ditemukan, tambahkan folder yang ditampilkan `npm prefix -g` (di macOS dan Linux, subfolder `bin`-nya) ke `PATH`, atau pakai `node <folder repository>/dist-cli/main.js` sebagai gantinya.

Pilih dulu yang dikelola:

- **Server sendiri.** `connect` menghubungkan CLI ke server di komputer yang sama, atau `connect <alamat>` ke komputer lain. Kata sandinya ditanyakan sekali, dan perubahannya langsung tampil di semua perangkat.
- **Aplikasi di komputer.** `open` membuka jendela Chrome atau Edge khusus CLI, yang langsung ikut berubah saat perintah dijalankan. Isinya terpisah dari browser sehari-hari; pindahkan data lama sekali dengan backup lalu pulihkan di jendela itu.
- **File backup**, misalnya dari ponsel. `use backup.zip` mengubah file itu tanpa membuka browser. Pulihkan filenya di aplikasi setelah selesai. **Pemulihan mengganti seluruh isi**, jadi jangan mengubah apa pun di aplikasi di antaranya.

Di komputer tanpa layar, `use --browser` mengelola aplikasi tanpa menampilkan jendela. Itu tetap membutuhkan Chrome yang dapat berjalan; bila tidak ada, pakai file backup.

```sh
cli-anything-personal-workspace open
cli-anything-personal-workspace task add "Bayar listrik" --due besok --priority high
cli-anything-personal-workspace task update "bayar listrik" --due +1w
cli-anything-personal-workspace note update "Rapat" --append "- Keputusan: warna putih"
cli-anything-personal-workspace task delete "bayar listrik"   # bertanya dulu
cli-anything-personal-workspace undo
```

`help` menampilkan semua perintah, dan tanpa perintah CLI masuk ke mode interaktif. Tambahkan `--json` untuk keluaran yang dibaca program. Untuk agen AI, berikan [SKILL.md](skills/cli-anything-personal-workspace/SKILL.md); di Claude Code, salin foldernya ke `~/.claude/skills/`.

`CHROME_PATH` menentukan letak browser bila tidak ditemukan sendiri, dan `CHROME_FLAGS` menambahkan opsinya.

## Menyimpan di server sendiri

Server menyimpan semua catatan, tugas, project, database, dan lampiran di satu folder, sekaligus menyajikan aplikasinya. Setiap perangkat tetap memegang salinannya sendiri: aplikasi terbuka tanpa menunggu jaringan, tetap dapat dipakai saat server tidak terjangkau, lalu mengirim perubahannya setelah tersambung lagi. Bila bagian yang sama dari satu catatan diubah di dua perangkat, kedua versinya disimpan.

### Memasang

Di folder repository, dengan Node.js 22.13 atau lebih baru:

```sh
npm ci
npm run build:server
npm run server -- password    # membuat kata sandi, minimal 8 karakter
npm run server                # http://127.0.0.1:4173
```

Data disimpan di `~/personal-workspace-data`; pakai `--data <folder>` atau `PERSONAL_WORKSPACE_DATA` untuk tempat lain. Agar server selalu berjalan di Linux, hentikan dengan Ctrl+C lalu daftarkan sebagai layanan:

```sh
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/personal-workspace.service <<EOF
[Unit]
Description=Personal Workspace

[Service]
ExecStart="$(command -v node)" --disable-warning=ExperimentalWarning "$PWD/dist-server/main.js"
Restart=on-failure
RestartSec=5
RestartPreventExitStatus=2

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now personal-workspace
sudo loginctl enable-linger "$USER"    # tetap berjalan tanpa ada yang login
```

Catatan kejadiannya ada di `journalctl --user -u personal-workspace`.

### Membuka dari ponsel dan laptop

Server hanya mendengarkan komputernya sendiri, dan browser mewajibkan HTTPS untuk alamat lain. [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve) menyediakan keduanya: alamat HTTPS yang hanya dapat dibuka perangkat Anda sendiri, tanpa membuka port ke internet.

1. Pasang Tailscale di komputer server dan di setiap perangkat, lalu masuk dengan akun yang sama.
2. Di komputer server: `sudo tailscale serve --bg 4173`. Bila diminta, buka tautan yang ditampilkannya untuk mengaktifkan HTTPS.
3. Buka alamat `https://<nama-komputer>.<nama-tailnet>.ts.net` yang ditampilkan, lalu masuk dengan kata sandi tadi.
4. Di iPhone, pilih Bagikan → Tambah ke Layar Utama, lalu buka aplikasinya dari sana dan masuk sekali lagi.

Pakai `serve`, bukan `funnel`: `funnel` membuka alamatnya untuk seluruh internet. Reverse proxy lain juga dapat dipakai, asalkan memakai HTTPS dan mengirim header `X-Forwarded-Proto`.

### Memindahkan data yang sudah ada

Di aplikasi lama, buka Pengaturan → Backup dan buat backup. Di alamat yang baru, pulihkan file itu lewat halaman yang sama. Cukup dari satu perangkat; perangkat lain mengikuti. Lakukan sebelum mulai mengisi, karena pemulihan mengganti seluruh isi server.

### Backup

Setiap hari yang ada perubahannya, server membuat backup di `~/personal-workspace-data/backups` dan menyimpan 14 yang terakhir. Salinan tambahan dibuat sebelum penghapusan besar, misalnya sebelum memulihkan backup. Untuk mengembalikannya, pulihkan file ZIP itu di aplikasi.

Semuanya berada di disk yang sama dengan datanya, jadi salin folder itu ke tempat lain secara berkala. File backup tidak dienkripsi. `npm run server -- backup <file.zip>` membuat backup sekarang, juga selagi server berjalan.

### Memperbarui

```sh
git pull
npm ci
npm run build:server
npm run build:cli    # bila CLI-nya dipakai
systemctl --user restart personal-workspace
```

Di setiap perangkat, buka aplikasinya dan tekan **Perbarui** saat muncul pesan "Versi baru aplikasi ini sudah siap."; memuat ulang saja masih membuka versi lama. Pengaturan → Aplikasi → Versi menunjukkan commit yang sedang dipakai, yang dapat dicocokkan dengan `git log -1`. Tulisan yang belum terkirim tetap ada dan dikirim setelahnya.

Bila bentuk datanya berubah, server menyimpan salinan sebelum memperbaruinya, misalnya `workspace.v1.sqlite`. Untuk kembali ke versi lama: hentikan server, pindahkan `workspace.sqlite` beserta `workspace.sqlite-wal` dan `-shm` bila ada, ganti dengan salinan itu, jalankan program yang lama, lalu hapus data situs di setiap perangkat karena aplikasi lama tidak dapat membukanya. Yang ditulis setelah pembaruan tidak ada di salinan itu.

### Mengganti kata sandi

`npm run server -- password`, juga selagi server berjalan. Semua perangkat harus masuk lagi, jadi ini juga cara mencabut akses perangkat yang hilang. Data yang sudah tersimpan di perangkat itu tidak ikut terhapus.

## Memasang di hosting

Bagian ini untuk pemakaian tanpa server.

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

- **Tanpa server sendiri, data hanya ada di browser ini.** Menghapus data situs menghapus semuanya. Buat backup dari Pengaturan secara berkala; file backup tidak dienkripsi.
- Safari dapat menghapus data situs yang tidak dibuka selama 7 hari. Memasang aplikasi ke Dock atau Layar Utama seharusnya mencegahnya, tetapi itu belum diuji di perangkat sungguhan.
- Mode privat Safari tidak dapat menyimpan lampiran, dan mode privat di semua browser membuang datanya saat ditutup.
- Sinkronisasi antar-perangkat membutuhkan server sendiri. Tanpa itu, pindahkan data dengan backup lalu pulihkan.
- Server ini untuk satu orang: satu kata sandi, dan semua perangkat melihat semuanya. Datanya tidak dienkripsi di disk server.
- Tema dan pengaturan tampilan tetap milik setiap perangkat.

## Dokumen

- [Rencana produk](docs/personal-workspace-planning.md)
- [Arsitektur dan catatan keputusan](docs/ARCHITECTURE.md)
- [Skema database dan migrasi](docs/DATABASE_SCHEMA.md)
- [Rencana implementasi dan hasil pengukuran](docs/IMPLEMENTATION_PLAN.md)
