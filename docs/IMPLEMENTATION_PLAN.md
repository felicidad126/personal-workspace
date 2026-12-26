# IMPLEMENTATION_PLAN.md — Personal Workspace

**Status:** Phase 0–7 selesai, kecuali uji di perangkat sungguhan (2.18, 6.14, dan 7.11). CLI ditambahkan setelahnya; lihat `ARCHITECTURE.md` §7.8
**Estimasi total:** 35–52 hari kerja untuk satu developer (perkiraan, bukan komitmen)
**Dokumen terkait:** `ARCHITECTURE.md`, `DATABASE_SCHEMA.md`

---

## 1. Cara kerja

- Kerjakan fase secara berurutan. Fase berikutnya dimulai setelah acceptance criteria fase sebelumnya lulus.
- Dalam satu fase, selesaikan satu fitur dari model sampai UI dan test sebelum pindah ke fitur berikutnya.
- Data foundation lebih dulu; tampilan menyusul.

### Definition of done (berlaku untuk setiap task)

- [ ] Typecheck dan lint lulus tanpa peringatan.
- [ ] Unit atau integration test untuk logika baru ditulis dan lulus.
- [ ] Tidak melanggar aturan import antar-layer.
- [ ] Dapat dipakai dengan keyboard dan pada lebar 360 px.
- [ ] Keadaan loading, kosong, dan error ditangani.
- [ ] Dokumen diperbarui jika ada keputusan yang berubah.

## 2. Ringkasan fase

| Fase | Lingkup | Estimasi | Hasil utama |
|---|---|---|---|
| 0 | Foundation | 3–4 hari | Proyek, database, migrasi, repository, pola rendering |
| 1 | Core Workspace | 4–6 hari | Shell aplikasi, navigasi, settings, persistence storage |
| 2 | Notes Engine | 7–10 hari | Editor, autosave, attachment, import/export |
| 3 | Tasks & Projects | 5–7 hari | Task, subtask, project, relasi |
| 4 | Database Engine | 5–8 hari | Database kustom, record, table view |
| 5 | Search & Dashboard | 3–5 hari | Search global, command palette, dashboard |
| 6 | Backup & PWA | 4–6 hari | Export/restore ZIP, service worker, offline |
| 7 | QA & Optimization | 4–6 hari | Test menyeluruh, performa, release candidate |

## 3. Struktur file

```text
personal-workspace/
├── public/
│   ├── icon-*.png, apple-touch-icon.png
│   └── favicon.svg
├── src/
│   ├── main.ts
│   ├── app/
│   │   ├── backup.ts             # pengingat backup, muat ulang setelah restore
│   │   ├── banners.ts            # satu banner menurut prioritas
│   │   ├── bootstrap.ts          # composition root: startup
│   │   ├── module-routes.ts      # composition root: halaman dan sambungan antar modul
│   │   ├── navigation.ts         # isi sidebar
│   │   ├── router.ts
│   │   ├── palette.ts            # perintah command palette dan pintasannya
│   │   ├── pwa.ts                # versi baru, ajakan memasang, penyimpanan penuh
│   │   ├── routes.ts             # "tidak ditemukan"
│   │   ├── server.ts             # masuk dan status sinkronisasi, hanya di build server
│   │   ├── search-sources.ts     # cara note, task, dan project muncul di pencarian
│   │   ├── services.ts           # composition root: repository dan service
│   │   ├── shell.ts              # layout, sidebar, drawer, banner
│   │   ├── task-ui.ts            # sambungan task ke project dan catatan
│   │   └── theme.ts
│   ├── core/
│   │   ├── validation/           # satu-satunya pintu masuk Zod
│   │   ├── errors/
│   │   ├── events/
│   │   ├── types/                # ID, Timestamp, BaseEntity
│   │   └── utilities/            # store, clock, calendar, id, debounce, patch, web-url
│   ├── modules/
│   │   ├── dashboard/
│   │   ├── notes/
│   │   │   ├── index.ts
│   │   │   ├── model/
│   │   │   ├── services/
│   │   │   └── components/
│   │   ├── tasks/
│   │   ├── projects/
│   │   ├── databases/
│   │   ├── search/
│   │   ├── attachments/
│   │   ├── backup/
│   │   ├── sync/                 # halaman masuk dan protokol
│   │   └── settings/
│   ├── infrastructure/
│   │   ├── backup/               # ZIP, export, restore
│   │   ├── database/
│   │   │   ├── db.ts
│   │   │   ├── schema.ts         # tipe WorkspaceDB untuk idb
│   │   │   ├── migrations/
│   │   │   └── repositories/
│   │   ├── search/               # worker dan klien
│   │   ├── storage/              # AttachmentStore, persistence
│   │   ├── sync/                 # sinkronisasi dengan server
│   │   └── pwa/                  # service worker, pemasangan aplikasi
│   ├── shared/
│   │   ├── components/           # dialog, menu, select, toast
│   │   ├── live-data.ts          # muat ulang saat domain event terbit
│   │   └── view.ts               # render ulang saat store berubah
│   └── styles/
│       ├── tokens.css
│       ├── global.css
│       ├── components.css
│       ├── shell.css             # layout dan breakpoint
│       ├── notes.css
│       ├── tasks.css
│       ├── projects.css
│       ├── databases.css
│       ├── dashboard.css
│       ├── backup.css
│       ├── settings.css
│       ├── search.css            # halaman hasil dan command palette
│       └── editor.css            # isi catatan dan toolbar
├── cli/                          # cli-anything-personal-workspace
├── server/                       # server sendiri: HTTP, SQLite, backup harian
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── fixtures/                 # snapshot database per versi, contoh backup
│   └── e2e/
├── README.md
├── index.html
├── package.json
├── tsconfig.json
├── eslint.config.js
├── vite.config.ts
├── vitest.config.ts
└── playwright.config.ts
```

Penyesuaian dari rencana awal: `shared/hooks`, `shared/layouts`, dan `shared/styles` dihapus (layout ada di `app/shell.ts`, style di `src/styles`), `manifest.webmanifest` dihasilkan oleh `vite-plugin-pwa`, dan folder `repositories` per modul diganti interface di `model/`.

---

## 4. Phase 0 — Foundation (3–4 hari) — selesai

Catatan pelaksanaan:

- Model dan skema Zod seluruh entity sudah dibuat di fase ini karena tipe `WorkspaceDB` (0.9) membutuhkannya. Bagian model pada 2.2, 3.1, 3.5, dan 4.1 tinggal diperiksa ulang; repository generik sudah mencakup ketujuh store entity.
- Halaman contoh (0.16) adalah "Status database" di modul `settings`. Halaman ini diganti shell di Phase 1.
- E2E baru berjalan di Chromium. Firefox dan WebKit masuk 7.6, dan uji Safari masuk 2.18.

### Task

**Setup proyek**

- [x] 0.1 Inisialisasi Vite + TypeScript, `tsconfig` strict sesuai `ARCHITECTURE.md` §11.
- [x] 0.2 ESLint (termasuk aturan batas layer) dan Prettier.
- [x] 0.3 Vitest dengan `fake-indexeddb`; Playwright dengan satu smoke test.
- [x] 0.4 Script `dev`, `build`, `preview`, `typecheck`, `lint`, `test`, `test:e2e`.

**Core**

- [x] 0.5 `core/types`: `ID`, `Timestamp`, skema Zod `BaseEntity`.
- [x] 0.6 `core/errors`: `AppError` dan turunannya.
- [x] 0.7 `core/events`: event bus bertipe.
- [x] 0.8 `core/utilities`: `createStore`, `clock`, `newId`, `debounce`.

**Database**

- [x] 0.9 `schema.ts`: tipe `WorkspaceDB` untuk seluruh store dan index.
- [x] 0.10 `migrations/v1.ts` dan runner migrasi.
- [x] 0.11 `db.ts`: buka koneksi, tangani `blocked` dan `blocking`.
- [x] 0.12 Base repository generik: `get`, `put` dengan pemeriksaan `rev`, `delete`, query lewat index.
- [x] 0.13 Helper transaksi multi-store.
- [x] 0.14 `AttachmentStore` dan `IdbAttachmentStore` dengan verifikasi baca-ulang.

**Rendering**

- [x] 0.15 `styles/tokens.css` dan `global.css` (warna, spacing, tipografi, tema terang dan gelap).
- [x] 0.16 Pola view + store + lit-html, dibuktikan dengan satu halaman contoh.
- [x] 0.17 Handler error global dan komponen toast.

### Acceptance criteria

- [x] `npm run dev` dan `npm run build` berhasil.
- [x] Database dibuat pada versi 1 dengan seluruh store dan index dari `DATABASE_SCHEMA.md`.
- [x] Integration test repository lulus: create, read, update, delete, query index.
- [x] Write dengan `rev` usang menghasilkan `StaleWriteError`.
- [x] Transaksi multi-store yang gagal di tengah tidak meninggalkan perubahan.
- [x] Blob dapat disimpan dan dibaca kembali melalui `AttachmentStore`.
- [x] Halaman contoh dirender dengan pola yang disepakati dan memperbarui DOM saat state berubah.
- [x] Import dari komponen ke `infrastructure` ditolak oleh lint.

---

## 5. Phase 1 — Core Workspace (4–6 hari) — selesai

Catatan pelaksanaan:

- Komponen bersama (1.6) dibatasi pada yang sudah punya pemakai. Menu, dialog konfirmasi, dan input teks dipindah ke 2.19, saat pertama kali dibutuhkan.
- Hook sebelum navigasi (1.3) sudah ada di router sebagai `beforeLeave`, tetapi belum dihubungkan karena autosave queue baru dibuat di 2.4.
- Route detail (`#/notes/:id`, `#/projects/:id`, `#/databases/:id`) didaftarkan bersama halamannya di Phase 2–4. Sampai saat itu alamatnya menampilkan "Halaman tidak ditemukan".
- Halaman contoh "Status database" dari Phase 0 dihapus; Settings menampilkan status dan pemakaian storage.

### Task

- [x] 1.1 `WorkspaceService`: buat workspace default saat first run, simpan `defaultWorkspaceId`.
- [x] 1.2 `SettingsService` di atas store `settings` dan `metadata`.
- [x] 1.3 Router hash dengan pembersihan view dan hook `flush` sebelum navigasi.
- [x] 1.4 Shell aplikasi: sidebar, area konten, area banner.
- [x] 1.5 Sidebar yang dapat di-collapse dan menjadi drawer pada layar kecil.
- [x] 1.6 Komponen bersama: button, icon button, radio group, drawer (elemen `dialog`), empty state.
- [x] 1.7 Tema light, dark, system; tersimpan dan diterapkan sebelum render pertama.
- [x] 1.8 Persistence storage: panggil `persist()` saat startup, simpan hasilnya.
- [x] 1.9 Halaman Settings: tema, status storage, pemakaian storage.
- [x] 1.10 Halaman kerangka untuk Dashboard, Notes, Tasks, Projects, Databases.
- [x] 1.11 Navigasi keyboard dan skip link.

### Acceptance criteria

- [x] First run membuat tepat satu workspace; refresh tidak membuat yang kedua.
- [x] Semua route dapat dibuka langsung lewat URL dan lewat sidebar.
- [x] Tema dan status sidebar bertahan setelah refresh, tanpa kedipan tema saat memuat.
- [x] Settings menampilkan status persistent atau best-effort dan pemakaian storage.
- [x] Layout dapat dipakai pada 360 px.
- [x] Seluruh navigasi dapat dilakukan tanpa mouse.

---

## 6. Phase 2 — Notes Engine (7–10 hari) — selesai, kecuali pengujian Safari

Catatan pelaksanaan:

- `@tiptap/markdown` (2.1) berlisensi MIT, tetapi ditolak setelah diuji: paragraf yang diawali "1." atau "#" berubah menjadi daftar atau judul setelah ekspor lalu impor, blok kode yang memuat ``` terpotong, dan tautan `javascript:` lolos saat impor. Penggantinya `prosemirror-markdown` dan `markdown-it`.
- Template kosong (2.16) adalah tombol "Catatan baru"; template lain dan impor ada di menu "Lainnya".
- Ekspor HTML memuat gambar di dalam filenya. Ekspor Markdown hanya menyebut nama lampiran, dan pengguna diberi tahu.
- Isi yang tidak sesuai skema editor tidak dibuka, karena Tiptap akan menggantinya dengan dokumen kosong yang kemudian tersimpan menimpa aslinya.
- Lingkungan pengembangan hanya memiliki Chromium. Uji Safari (2.18) dan Firefox perlu dilakukan di perangkat sungguhan.

### Task

**Keputusan awal fase**

- [x] 2.1 Verifikasi lisensi `@tiptap/markdown`. Jika bukan MIT, pakai `tiptap-markdown` atau serializer sendiri. Catat di `ARCHITECTURE.md` §12.

**Data**

- [x] 2.2 Model dan skema Zod `Page`; `PageRepository`.
- [x] 2.3 `NoteService`: create, update, archive, restore, delete (dengan delete policy), pin, tag.
- [x] 2.4 `AutosaveQueue` sesuai `ARCHITECTURE.md` §6.4.

**Editor**

- [x] 2.5 Integrasi Tiptap v3 dengan StarterKit, Table, Link, Placeholder.
- [x] 2.6 Toolbar dan bubble menu buatan sendiri.
- [x] 2.7 Kontrol tabel: tambah dan hapus baris serta kolom.
- [x] 2.8 Indikator status simpan.

**Attachment**

- [x] 2.9 `AttachmentService`: validasi tipe, ukuran, ekstensi; simpan; hapus.
- [x] 2.10 Custom node `attachmentImage` dan `attachmentFile`; penanganan paste dan drop.
- [x] 2.11 `AttachmentUrls` dengan revoke object URL.
- [x] 2.12 Garbage collection attachment tanpa referensi.

**Fitur note**

- [x] 2.13 Custom node `pageLink` dengan pemilih note.
- [x] 2.14 Daftar note: filter tag, pinned, archived; urut berdasarkan `updatedAt`.
- [x] 2.15 Input tag dengan saran.
- [x] 2.16 Template dasar (kosong, catatan rapat, jurnal harian).
- [x] 2.17 Export Markdown dan HTML; import Markdown dan HTML dengan sanitasi.

**Verifikasi**

- [ ] 2.18 Uji simpan dan buka attachment di Safari macOS dan iOS. Jika gagal, implementasikan `OpfsAttachmentStore`.

**Komponen bersama** (dipindah dari 1.6; dibuat saat pertama kali dibutuhkan di 2.3–2.6)

- [x] 2.19 Dialog konfirmasi, menu, dan input teks di `shared/components`.

### Acceptance criteria

- [x] Konten tersimpan setelah refresh, termasuk tabel dan gambar.
- [x] Mengetik cepat lalu langsung berpindah note tidak kehilangan perubahan.
- [x] Kegagalan save yang disimulasikan menampilkan "Gagal menyimpan" dan dirty state tetap ada.
- [x] Dua save bersamaan pada note yang sama tidak menghasilkan lost update.
- [x] Attachment dapat dibuka kembali setelah refresh.
- [ ] Attachment dapat dibuka kembali setelah refresh di Safari (menunggu 2.18).
- [x] Internal link tetap menuju note yang benar setelah judul note tujuan diubah.
- [x] Hasil export Markdown terbaca benar di program lain (diperiksa dengan parser `marked` dan `remark-gfm`).
- [x] HTML berisi skrip yang diimpor tidak mengeksekusi apa pun.

---

## 7. Phase 3 — Tasks & Projects (5–7 hari) — selesai

Catatan pelaksanaan:

- `ProjectRepository` (3.1) memakai repository generik tanpa kelas tersendiri, karena belum ada query khusus project.
- Urutan task (3.6) diubah lewat menu "Naikkan" dan "Turunkan", yang juga dapat dipakai dengan keyboard dan layar sentuh. Kelompok "Selesai" dan "Dibatalkan" diurutkan dari yang terbaru selesai.
- Subtask mengikuti project parent-nya, sehingga panel subtask tidak menampilkan pilihan project.
- Panel task (3.9) menyimpan setiap perubahan secara otomatis. Form project (3.3) memakai tombol simpan, karena namanya wajib diisi dan tenggatnya diperiksa terhadap tanggal mulai.

### Task

**Projects**

- [x] 3.1 Model, skema, dan `ProjectRepository`.
- [x] 3.2 `ProjectService`: create, update, archive, delete dengan detach task dan page dalam satu transaksi.
- [x] 3.3 Daftar project dan form project.
- [x] 3.4 Halaman detail project: info, daftar task, daftar note.

**Tasks**

- [x] 3.5 Model, skema, dan `TaskRepository`.
- [x] 3.6 `TaskService`: CRUD, transisi status dengan `completedAt`, pengurutan `position`.
- [x] 3.7 Subtask satu tingkat; hapus parent meng-cascade subtask dengan konfirmasi.
- [x] 3.8 List view: kelompok berdasarkan status, filter project dan prioritas.
- [x] 3.9 Edit cepat inline dan panel detail task.
- [x] 3.10 Pemilih tanggal jatuh tempo; penanda overdue.

**Relasi**

- [x] 3.11 Kaitkan task ke project dan page; kaitkan note ke project dari editor.
- [x] 3.12 Tampilkan task terkait pada halaman note.

### Acceptance criteria

- [x] Task dapat dibuat, diedit, diselesaikan, dan dihapus; semua bertahan setelah refresh.
- [x] Subtask tampil di bawah parent dan ikut terhapus bersama parent.
- [x] Mengubah status ke `done` mengisi `completedAt`; mengembalikannya menghapus nilai itu.
- [x] Task dan note tampil di halaman project terkait.
- [x] Menghapus project tidak menghapus task atau note; keduanya hanya terlepas.
- [x] Integration test delete policy lulus untuk semua relasi di fase ini.

---

## 8. Phase 4 — Database Engine (5–8 hari) — selesai

Catatan pelaksanaan:

- Operasi database dibagi menjadi `DatabaseService` (buat, ganti nama, hapus), `SchemaService` (property), `RecordService`, dan `ViewService` (filter, urutan, kolom). `createDatabaseServices` merakit keempatnya.
- Klik, Enter, F2, atau langsung mengetik (pada teks, angka, dan alamat web) memulai edit sel. `multi_select` dipilih lewat dialog, karena beberapa pilihan sekaligus tidak muat di dalam sel.
- Isian yang ditolak saat Enter atau Tab tetap di sel beserta pesannya. Bila fokus sudah berpindah, editor ditutup dan toast menyebut isian yang tidak disimpan.
- Baris diurutkan sendiri (4.6) lewat menu "Pindah ke atas" dan "Pindah ke bawah", yang nonaktif selama tabel diurutkan menurut kolom.
- Baris baru langsung diisi dari filter aktif yang menentukan isinya, misalnya "sama dengan". Bila tetap tidak cocok, pengguna diberi tahu bahwa barisnya ada tetapi tidak tampil.
- Dialog dampak (4.11) muncul saat menghapus kolom, dan saat perubahan lain menghilangkan isi atau mengonversinya ke tipe lain. Mengganti nama kolom atau pilihan tidak meminta persetujuan karena isinya ikut.

### Task

- [x] 4.1 Model dan skema: `WorkspaceDatabase`, `DatabaseProperty`, `DatabaseRecord`, `DatabaseView`.
- [x] 4.2 Validator nilai per tipe property, dibangkitkan dari skema database.
- [x] 4.3 Repository untuk ketiga store.
- [x] 4.4 `DatabaseService`: buat database beserta view default; hapus dengan cascade.
- [x] 4.5 Operasi skema: tambah, ganti nama, hapus, ganti tipe property sesuai `DATABASE_SCHEMA.md` §7.
- [x] 4.6 `RecordService`: CRUD dan pengurutan.
- [x] 4.7 Table view dinamis dengan editor sel per tipe property.
- [x] 4.8 Navigasi sel dengan keyboard.
- [x] 4.9 Sorting dan filtering; konfigurasi disimpan di `databaseViews`.
- [x] 4.10 Pengaturan kolom yang tampil dan urutannya.
- [x] 4.11 Dialog preview dampak sebelum perubahan skema yang menghapus data.

### Acceptance criteria

- [x] Database dapat dibuat dan property dari ketujuh tipe dapat ditambahkan.
- [x] Nilai yang tidak valid ditolak dengan pesan yang jelas.
- [x] Record dapat dibuat, diedit, dan dihapus.
- [x] Sort dan filter memberi hasil yang benar dan bertahan setelah refresh.
- [x] Mengganti nama property tidak mengubah nilai record.
- [x] Menghapus atau mengganti tipe property menampilkan jumlah record terdampak dan tidak merusak record lain.
- [x] Tabel dengan 1.000 record tetap responsif pada perangkat referensi. Hasil 2026-12-24 untuk 1.000 baris × 7 kolom, dihitung sampai frame berikutnya selesai digambar:

  | Tindakan | CPU normal | CPU diperlambat 4× |
  |---|---|---|
  | Membuka tabel | ±260 ms | ±1.250 ms |
  | Pindah sel dengan panah | 6–19 ms | 23–48 ms |
  | Membuka editor / menyimpan sel | ±15 ms / ±16 ms | ±60 ms / ±85 ms |
  | Mencentang | ±9 ms | ±40 ms |
  | Mengurutkan | ±150 ms | ±670 ms |
  | Menerapkan filter, termasuk jeda ketik 250 ms | ±345 ms | ±530 ms |

  Perangkat referensinya container Linux 4 core (Xeon 2,1 GHz) dengan Chromium headless 1280×800. HP sungguhan belum diukur; masuk ke 7.7.

---

## 9. Phase 5 — Global Search & Dashboard (3–5 hari) — selesai

### Task

**Search**

- [x] 5.1 Baca migration guide FlexSearch 0.8. Berkas `doc/0.8.0.md` yang dirujuk README-nya sudah tidak ada; yang dibaca adalah README, `CHANGELOG.md`, dan `index.d.ts` di paket 0.8.212.
- [x] 5.2 Ekstraksi teks dari Tiptap JSON.
- [x] 5.3 Search worker dengan pesan `rebuild`, `upsert`, `remove`, `query`.
- [x] 5.4 Klien search di main thread; rebuild per batch saat startup.
- [x] 5.5 Pembaruan index dari domain event setelah commit.
- [x] 5.6 Halaman hasil pencarian (`#/search?q=…&type=…`) dengan highlight dan filter tipe.

**Command palette**

- [x] 5.7 Palette `Cmd/Ctrl + K` dengan focus trap dan navigasi panah.
- [x] 5.8 Perintah: cari, buat note, task, project; pindah halaman.

**Dashboard**

- [x] 5.9 Query service: today, overdue, upcoming, active projects, recent notes.
- [x] 5.10 Widget dashboard yang membaca dari service tersebut. "Upcoming" adalah 7 hari ke depan.
- [x] 5.11 Quick capture untuk task dan note.
- [x] 5.12 Dashboard memperbarui diri dari domain event.

### Acceptance criteria

- [x] Search menemukan note (judul, isi, tag), task, dan project. Yang cocok adalah awal kata dan awal kata dasarnya; potongan di tengah kata tidak ditemukan ("lapor" menemukan "dilaporkan", "gara" tidak menemukan "anggaran").
- [x] Hasil mencerminkan perubahan segera setelah save berhasil.
- [x] Index dapat dibangun ulang dari nol tanpa membekukan UI. Hasil 2026-12-24: tidak ada jeda frame di atas 50 ms pada CPU normal, dan paling lama 66 ms pada CPU yang diperlambat 4×.
- [x] Pencarian selesai di bawah 200 ms pada dataset uji (catat ukuran dataset dan perangkat). Hasil 2026-12-24 dengan 2.000 catatan (300 kata per catatan), 5.000 tugas, dan 100 project:

  | Tindakan | CPU normal | CPU diperlambat 4× |
  |---|---|---|
  | Mengetik sampai hasil tergambar | 25–52 ms | 20–110 ms |
  | Index siap sejak aplikasi dibuka | ±1,7–2,0 detik | ±2,6 detik |
  | Berpindah ke Dashboard | ±200 ms | ±370 ms |
  | Mencentang tugas di Dashboard sampai barisnya hilang | ±210 ms | ±340 ms |

  Perangkatnya sama dengan pengukuran di §8. Perlambatan hanya berlaku pada main thread, bukan pada worker, sehingga waktu index di HP bisa lebih lama daripada kolom kanan. HP sungguhan masuk ke 7.7.

- [x] Command palette dapat membuka dan membuat entity sepenuhnya lewat keyboard.
- [x] Dashboard menampilkan data aktual tanpa menyimpan salinan sendiri.

---

## 10. Phase 6 — Backup & PWA (4–6 hari) — selesai, kecuali pengujian iOS

### Task

**Backup**

- [x] 6.1 Skema Zod manifest dan seluruh file data.
- [x] 6.2 Export: baca store per batch, tulis ZIP dengan `fflate`, satu file per blob.
- [x] 6.3 Catat `lastBackupAt`; pengingat backup sesuai pengaturan.
- [x] 6.4 Restore tahap 1: baca ZIP, validasi manifest, ukuran, dan seluruh data **sebelum** menyentuh database.
- [x] 6.5 Restore tahap 2: preview jumlah entity dan attachment, konfirmasi.
- [x] 6.6 Restore tahap 3: lampiran ditulis bertahap, lalu semua record diganti dalam satu transaksi.
- [x] 6.7 Pemeriksaan integritas setelah restore, rebuild search index, laporan hasil.
- [x] 6.8 Migrasi backup berversi lama saat restore.

**PWA**

- [x] 6.9 `vite-plugin-pwa`: manifest, ikon, `globPatterns` lengkap, mode prompt.
- [x] 6.10 Banner "update tersedia" yang mem-flush autosave sebelum mengaktifkan versi baru.
- [x] 6.11 Indikator offline.
- [x] 6.12 Ajakan install PWA; di Safari ditampilkan sejak penggunaan pertama.
- [x] 6.13 Peringatan storage saat mendekati kuota atau tidak persistent.

**Verifikasi perangkat**

- [ ] 6.14 Uji PWA ter-install di iOS: data masih ada setelah lebih dari 7 hari tidak dibuka. Membutuhkan perangkat sungguhan.

### Acceptance criteria

- [x] Backup memuat seluruh entity dan seluruh attachment. Record yang rusak dan lampiran yang isinya hilang tidak dapat ikut; jumlahnya disebutkan setelah backup dibuat.
- [x] Export lalu restore ke profil browser kosong menghasilkan data identik, termasuk relasi dan gambar.
- [x] Backup yang rusak atau dimanipulasi ditolak sebelum database berubah. Diuji dengan daftar perubahan yang disengaja, file terpotong, dan pembalikan byte di seluruh file.
- [x] Restore yang gagal di tengah tidak meninggalkan database setengah terisi. Diuji dengan write yang gagal di awal, tengah, dan akhir prosesnya, penyimpanan penuh, dan aplikasi yang ditutup di tengah jalan.
- [x] Setelah satu kunjungan online, aplikasi dapat dimuat dan dipakai penuh dalam keadaan offline, termasuk membuka route langsung.
- [x] Versi baru hanya aktif setelah disetujui pengguna.

Semua butir diuji di Chromium. Firefox dan WebKit masuk ke 7.6. Pemasangan sungguhan di HP dan desktop belum diuji; dialog pemasangan dan petunjuk Safari hanya ditiru di Chromium.

Hasil pengukuran 2026-12-24 dengan 2.000 catatan, 5.000 tugas, dan 60 lampiran masing-masing 1 MB (file backup 60,7 MB), di perangkat yang sama dengan §8:

| Tindakan | CPU normal | CPU diperlambat 4× |
|---|---|---|
| Membuat backup | 1,3 detik | 3,2 detik |
| Memeriksa keutuhan data | 0,9 detik | 0,9 detik |
| Membaca dan memvalidasi file backup | 1,4 detik | 2,1 detik |
| Memulihkan ke profil kosong sampai hasilnya tampil | 2,4 detik | 3,9 detik |
| Jeda frame terpanjang | 117 ms | 283 ms |

Rencana awal 6.6, yaitu menyalin data lama ke memory atau OPFS sebelum menulis, tidak dipakai; alasannya di keputusan 43 di `ARCHITECTURE.md`.

---

## 11. Phase 7 — QA & Optimization (4–6 hari) — selesai, kecuali uji di perangkat nyata

### Task

- [x] 7.1 Lengkapi unit test: validasi domain, transisi status, validator property, ekstraksi teks, manifest.
- [x] 7.2 Lengkapi integration test: transaksi multi-store, autosave queue, siklus attachment, restore.
- [x] 7.3 Test migrasi dari fixture setiap versi skema. Fixture v1 dibekukan di `tests/fixtures/`; skema versi baru tanpa fixture membuat test gagal.
- [x] 7.4 Test integritas data: save gagal, update bersamaan, import cacat, attachment hilang.
- [x] 7.5 E2E alur inti: first run, note, task dan project, database, search, backup dan restore, offline. Satu cerita utuh ada di `core-flow.app.spec.ts`, diakhiri pemulihan di perangkat kedua.
- [x] 7.6 Jalankan E2E di Chromium, Firefox, dan WebKit (`npm run test:browsers`).
- [x] 7.7 Benchmark dengan dataset uji (`npm run benchmark`): 2.000 catatan (300 kata per catatan), 5.000 tugas, 100 project, database 2.000 baris, dan 200 lampiran (±60 MB).
- [x] 7.8 Optimasi berdasarkan hasil benchmark. Editor sudah dimuat terpisah sejak Phase 2. Virtualisasi tidak diperlukan; lihat keputusan 51–53 di `ARCHITECTURE.md`.
- [x] 7.9 Security review: sanitasi HTML, allowlist URL, validasi import, batas ukuran file. Tidak ada temuan kritis atau tinggi; satu temuan sedang (`colspan` raksasa membekukan catatan) dan semua temuan rendah di dalam aplikasi diperbaiki. Hasilnya diringkas di `ARCHITECTURE.md` §7.7.
- [x] 7.10 Audit aksesibilitas: keyboard, label, kontras, focus management. `accessibility.app.spec.ts` menjalankan aturan axe WCAG 2.2 AA di semua halaman, dialog, dan menu, pada tema terang dan gelap, desktop dan 360 px.
- [ ] 7.11 Polish responsif (selesai) dan uji di perangkat mobile nyata (belum).
- [x] 7.12 Release candidate `1.0.0-rc.1` dan checklist rilis MVP.

### Acceptance criteria

- [x] Tidak ada kegagalan kritis pada alur inti di ketiga mesin browser. Hasil 2026-12-25: Chromium 157 lulus, Firefox 157 lulus, WebKit 155 lulus dan 2 dilewati karena WebKit untuk Linux tidak mengenali ketikan di kolom tanggal; test kontrak infrastruktur juga lulus di ketiganya.
- [x] Test concurrent save tidak menghasilkan lost update (`tests/integration/concurrency.test.ts`: dua koneksi yang menulis bersamaan dengan lima urutan acak).
- [x] Target non-fungsional terukur dan tercatat: initial load < 2 detik, search < 200 ms, save normal < 500 ms.
- [x] Seluruh butir MVP Release Checklist pada dokumen planning tercentang.

Hasil benchmark 2026-12-25 pada `1.0.0-rc.1`. Perangkat referensi: mesin virtual Linux dengan 4 inti Intel Xeon 2,1 GHz. Angkanya median dari lima kali; kolom terakhir adalah Chromium dengan CPU diperlambat 4×, sebagai perkiraan ponsel kelas menengah.

| Ukuran | Target | Chromium | Firefox | WebKit | CPU ÷4 |
|---|---|---|---|---|---|
| Muat pertama, kosong | < 2.000 ms | 127 ms | 258 ms | 186 ms | 362 ms |
| Muat dengan data | < 2.000 ms | 317 ms | 302 ms | 289 ms | 718 ms |
| Ketik sampai hasil cari tergambar | < 200 ms | 25 ms | 36 ms | 40 ms | 66 ms |
| Simpan catatan | < 500 ms | 2 ms | 98 ms | 3 ms | 4 ms |
| Simpan tugas sampai terlihat | < 500 ms | 186 ms | 64 ms | 77 ms | 288 ms |
| Jeda frame terpanjang selama mengindeks | tidak membekukan | 19 ms | 22 ms | 27 ms | 52 ms |
| Index siap sejak dimuat | — | 1.666 ms | 2.896 ms | 2.262 ms | 2.651 ms |
| Buka Dashboard | — | 264 ms | 212 ms | 341 ms | 586 ms |
| Buka Notes (2.000) | — | 260 ms | 550 ms | 572 ms | 954 ms |
| Buka satu catatan | — | 169 ms | 242 ms | 239 ms | 467 ms |
| Buka Tasks (5.000) | — | 684 ms | 1.471 ms | 2.616 ms | 2.935 ms |
| Buka tabel (2.000 baris) | — | 429 ms | 1.138 ms | 1.092 ms | 2.023 ms |

- Simpan catatan diukur dari penulisan sampai transaksinya selesai. Sebelumnya ada jeda ketik 500 ms yang disengaja. Di Firefox, satu dari lima penyimpanan membutuhkan 547 ms.
- Muat pertama lewat jaringan 1,6 Mbps dengan RTT 150 ms: ±950 ms, dan ±1.190 ms bila CPU juga diperlambat 4×.
- Sebelum optimasi, membuka Tasks membutuhkan ±1.590 ms di Chromium dan ±12.700 ms di WebKit.
- Di atas beberapa ribu tugas terbuka, halaman Tasks tetap yang paling lambat. Langkah berikutnya bila itu terjadi adalah menampilkan daftar per bagian.

---

## 12. Risiko dan titik keputusan

| Kapan | Keputusan atau risiko | Jika hasilnya buruk |
|---|---|---|
| Awal Phase 2 (selesai) | Lisensi `@tiptap/markdown` | Lisensinya MIT, tetapi hasilnya tidak setia; diganti `prosemirror-markdown` dan `markdown-it` |
| Akhir Phase 2 | Blob di IndexedDB pada Safari | Pasang `OpfsAttachmentStore` (+1–2 hari) |
| Phase 2 | UI editor buatan sendiri lebih lama dari perkiraan | Kurangi kontrol tabel ke fungsi minimum |
| Phase 4 | Pola rendering kewalahan pada tabel besar | Virtualisasi baris; evaluasi ulang keputusan tanpa framework |
| Awal Phase 5 (selesai) | API FlexSearch 0.8 berbeda dari perkiraan | Yang berbeda adalah encoder bawaannya, yang memecah angka per tiga digit; diganti pemecah kata sendiri |
| Phase 6 | Eviction 7 hari pada PWA iOS | Perkuat pengingat backup; dokumentasikan batasannya ke pengguna |

## 13. Langkah berikutnya

`1.0.0-rc.1` menjadi `1.0.0` setelah tiga pemeriksaan di perangkat sungguhan, yang tidak dapat digantikan mesin WebKit di Linux:

1. 2.18, Safari macOS dan iOS: lampirkan gambar dan file, tutup browser, buka lagi. Hasilnya menentukan perlu tidaknya `OpfsAttachmentStore`.
2. 6.14, iPhone atau iPad: pasang aplikasi ke Layar Utama, isi data, biarkan lebih dari 7 hari, lalu buka lagi. Sekalian periksa apakah file backup terunduh dari aplikasi yang terpasang.
3. 7.11, satu ponsel Android dan satu iPhone: keyboard layar di editor, pemilih tanggal, dan menu di dekat tepi layar.
