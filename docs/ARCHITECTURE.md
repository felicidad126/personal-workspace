# ARCHITECTURE.md — Personal Workspace

**Status:** Phase 0–7 terimplementasi (1.0.0-rc.1), ditambah server opsional
**Sumber:** `personal-workspace-planning.md` revisi 1
**Dokumen terkait:** `DATABASE_SCHEMA.md`, `IMPLEMENTATION_PLAN.md`

Dokumen ini menetapkan keputusan arsitektur, dependency, batas antar-layer, dan aturan kode. Jika implementasi perlu menyimpang, ubah dokumen ini lebih dulu dan catat di bagian 12.

---

## 1. Ringkasan

Personal Workspace adalah aplikasi web statis yang berjalan sepenuhnya di browser, dengan server opsional yang menyamakan data antar-perangkat:

- **Local-first:** aplikasi selalu membaca dan menulis IndexedDB. Tanpa server, tidak ada akun dan tidak ada data yang keluar dari perangkat. Dengan server (§7.9), perubahan yang sama dikirim di latar belakang.
- **Modular monolith:** satu bundle, satu deployment, kode dipisah per domain.
- **Offline-capable:** PWA dengan app shell yang di-precache.
- **Data integrity first:** semua write tervalidasi, transaksional, dan terlindung dari stale write.

## 2. Layer dan arah dependency

```text
Presentation   modules/*/components, shared/components, app/
      |
      v
Application    modules/*/services        (use case, command, query)
      |
      v
Domain         modules/*/model, core/    (tipe, validasi, aturan bisnis)
      ^
      |  (mengimplementasikan interface milik domain)
Infrastructure infrastructure/           (idb, FlexSearch, OPFS, service worker)
```

Aturan import, ditegakkan dengan `eslint-plugin-boundaries` dan `no-restricted-imports` di `eslint.config.js`, serta diuji di `tests/unit/architecture.test.ts`:

| Dari | Boleh mengimpor | Tidak boleh mengimpor |
|---|---|---|
| `modules/*/components` | service dan model modul sendiri, API publik modul lain, `shared`, `core` | `infrastructure`, `idb`, repository mana pun |
| `shared` | `core` | semua yang lain |
| `modules/*/services` | model dan interface repository modul sendiri, `core`, API publik modul lain | `infrastructure` secara langsung, `lit-html`, DOM |
| `modules/*/model` | `core` | semua yang lain |
| `infrastructure` | `core`, interface dari `modules/*/model` | `components`, `services` |
| `core` | tidak ada | semua |
| `app` | semua lewat API publik modul (composition root) | `services` dan `components` modul secara langsung |
| `server` | `core`, `infrastructure/backup`, `model` modul mana pun | `components`, `services`, `app`; dan tidak ada kode di `src` yang boleh mengimpor `server` |
| `cli` | `app/data-services.ts`, `infrastructure`, `services` dan `model` modul mana pun | `components`; dan tidak ada kode di `src` yang boleh mengimpor `cli` |

Konsekuensi penting:

1. UI tidak pernah menyentuh IndexedDB. Jalurnya selalu komponen → service → repository.
2. Service menerima repository lewat constructor (dependency injection manual). `app/bootstrap.ts`, `app/services.ts`, `app/data-services.ts`, dan `app/module-routes.ts` adalah satu-satunya tempat implementasi konkret dirakit; di CLI, `cli/src/engine` dan `cli/src/targets`.
3. Modul lain hanya diakses lewat `modules/<nama>/index.ts`. Import ke file dalam modul lain dilarang.

## 3. Struktur modul

Setiap modul domain memakai bentuk yang sama:

```text
modules/notes/
├── index.ts            # API publik modul
├── model/
│   ├── page.ts         # tipe + skema Zod
│   ├── page-tree.ts    # susunan halaman bertingkat
│   └── page-repository.ts   # interface repository
├── services/
│   ├── note-service.ts     # command dan query
│   ├── autosave-queue.ts
│   ├── note-session.ts     # satu catatan yang sedang diedit
│   ├── document-converter.ts   # impor dan ekspor satu dokumen
│   └── archive-import.ts   # impor ZIP berisi banyak halaman
└── components/
    ├── notes-page.ts       # daftar
    ├── note-page.ts        # satu catatan
    └── editor/             # dimuat dengan import(), satu-satunya pemakai Tiptap di UI
```

Implementasi repository berada di `infrastructure/database/repositories/`, bukan di dalam modul. Folder `repositories/` per modul pada rencana awal digantikan oleh `model/*-repository.ts` (interface saja).

Daftar modul: `dashboard`, `notes`, `tasks`, `projects`, `databases`, `search`, `attachments`, `backup`, `settings`.

Dependency antar modul tidak boleh membentuk siklus:

```text
dashboard ──> projects, notes, tasks
projects  ──> notes, tasks
notes     ──> tasks, attachments
settings  ──> attachments, backup
backup    ──> notes, tasks, projects, databases, attachments
```

`databases` dan `search` tidak bergantung pada modul lain.

`tasks` membutuhkan nama project dan judul catatan, tetapi tidak mengimpor kedua modul itu. Kebutuhannya dinyatakan sebagai interface `TaskLinks` (`projects`, `noteTitle`, `pickNote`) di `modules/tasks/components/task-ui.ts`, dan `app/task-ui.ts` mengisinya. Dengan alasan yang sama, isi command palette ditulis di `app/palette.ts`.

## 4. Presentation: pola rendering

Tidak ada framework. `lit-html` dipakai hanya untuk `html` dan `render`.

### 4.1 Konvensi komponen

Komponen adalah fungsi murni dari props ke template. State tidak disimpan di komponen.

```ts
// shared/components/segmented.ts
export const segmented = <T extends string>({
  label,
  options,
  value,
  onChange,
}: SegmentedProps<T>): TemplateResult => html`
  <div class="segmented" role="group" aria-label=${label}>
    ${options.map(
      (option) => html`
        <button
          type="button"
          aria-pressed=${option.value === value}
          @click=${() => {
            onChange(option.value);
          }}
        >
          ${option.label}
        </button>
      `,
    )}
  </div>
`;
```

### 4.2 View dan store

Setiap halaman punya satu *view controller* yang memegang store kecil dan me-render ulang seluruh template halaman saat state berubah. lit-html hanya menyentuh bagian DOM yang berubah, sehingga render ulang satu halaman penuh tetap murah.

```ts
// core/utilities/store.ts
export interface Store<T> {
  get(): T;
  set(patch: Partial<T>): void;
  subscribe(listener: (state: T) => void): () => void;
}
```

`mountView` menghubungkan store ke template, dan `keepLoaded` memuat ulang data setiap kali domain event terkait terbit, termasuk dari tab lain.

```ts
export function mountProjectsPage(root: HTMLElement, deps: ProjectUiDeps): Unmount {
  const store = createStore<ProjectsPageState>({ projects: undefined });
  const load = async () => {
    store.set({ projects: await deps.projects.list() });
  };
  const unmount = mountView(root, store, projectsPage);
  const stopLoading = keepLoaded(
    deps.events,
    ["project.saved", "project.deleted"],
    load,
    deps.onError,
  );
  return () => {
    stopLoading(); // dipanggil router saat pindah halaman
    unmount();
  };
}
```

Aturan:

- Render dijadwalkan lewat `requestAnimationFrame` agar beberapa `set()` berturut-turut hanya menghasilkan satu render. `createView` menyediakan `flush` untuk elemen baru yang harus langsung menerima fokus, seperti editor sel.
- Elemen yang dapat difokus dan bisa berpindah atau hilang diberi `id` tetap. `mountView` memakainya untuk memulihkan fokus setelah render.
- Daftar memakai directive `repeat` dengan key `id`.
- Tidak ada state global untuk data entity. Data dibaca dari service; store hanya menyimpan state tampilan.
- Custom Elements dan Shadow DOM tidak dipakai pada MVP.

### 4.3 Editor adalah pulau imperatif

Tiptap mengelola DOM-nya sendiri. `note-editor.ts` membuat elemen host satu kali, menyerahkannya ke `new Editor({ element })`, dan lit-html tidak pernah me-render ke dalam elemen itu. Toolbar dan menu di-render lit-html di luar host dan membaca state editor lewat event `transaction`.

Daftar tugas (`mountTaskList`) memakai cara yang sama agar dapat dipasang di halaman Tasks, project, catatan, dan panel tugas: setiap pemakai menyediakan elemen host, dan daftar itu mengatur isinya sendiri.

Kode editor dan konverter dokumen dimuat dengan `import()` saat pertama kali dibutuhkan, sehingga halaman lain tidak menanggung ukurannya. `components/editor/index.ts` adalah satu-satunya pintu masuknya; mengimpornya secara statis dari tempat lain menggagalkan pemisahan itu.

### 4.4 Tabel database

Tabel adalah grid ARIA: satu perhentian Tab, dan panah berpindah antar-sel.

| File di `modules/databases/components/` | Tanggung jawab |
|---|---|
| `data-grid.ts` | Template tabel. Setiap baris dibungkus `guard` dengan kunci `rev`, definisi kolom, dan sel yang diedit, sehingga baris yang tidak berubah tidak di-render ulang |
| `grid-navigation.ts` | Perpindahan fokus, dibaca dari tabel yang sedang tampil |
| `grid-controller.ts` | Satu set listener untuk semua sel; memulai, menyimpan, dan membatalkan edit |
| `cell-editor.ts` | Kolom isian per tipe, hanya untuk sel yang sedang diedit |
| `loaded-database.ts` | Keadaan tabel yang sedang tampil: baris setelah filter dan urutan, kolom, dan ringkasannya |

Agar 1.000 baris tetap ringan:

- Setiap baris adalah kotak flex mandiri, bukan bagian dari layout tabel, sehingga mengubah satu sel tidak menghitung ulang baris lain. Kolom sejajar karena lebarnya ditentukan tipe dan urutannya, bukan isinya. Peran ARIA ditulis lengkap karena `display` elemen tabelnya diganti.
- Baris ke-25 dan seterusnya memakai `content-visibility: auto`. Semua baris tetap ada di DOM, jadi Ctrl+F dan pembaca layar tetap menjangkaunya.
- Kursor teks yang tertinggal di sel dibuang (`dropCaret`). Selama kursor itu ada, mengurutkan 1.000 baris 3–5 kali lebih lambat.

Nilai baru ditampilkan sebelum tersimpan. Bila penyimpanannya gagal, tabel dimuat ulang dan editor selnya terbuka kembali dengan isian terakhir, kecuali pengguna sudah mengedit sel lain.

## 5. Routing

Router berbasis hash (`#/notes/:id`), ditulis sendiri di `app/router.ts`.

Alasan: aplikasi berjalan di static hosting tanpa aturan rewrite, dan hash routing tetap berfungsi saat offline tanpa konfigurasi fallback navigasi di service worker.

| Route | View |
|---|---|
| `#/` | Dashboard |
| `#/notes`, `#/notes/:id` | Notes |
| `#/tasks` | Tasks |
| `#/projects`, `#/projects/:id` | Projects |
| `#/databases`, `#/databases/:id` | Databases |
| `#/search?q=…&type=…` | Hasil pencarian |
| `#/settings` | Settings |

Saat berpindah route, router:

1. Memanggil `beforeLeave` dan menunggunya. Hook ini menyimpan semua catatan yang masih memiliki perubahan. Catatan yang gagal disimpan disebutkan dalam toast tetapi tidak menahan navigasi; sesinya tetap hidup (6.4).
2. Membatalkan navigasi yang sudah disusul navigasi lain; hanya tujuan terakhir yang dipasang.
3. Melepas view lama, memasang view baru, lalu memperbarui `document.title` dan memindahkan fokus ke `h1`.

Setiap halaman memakai `pageHeader` agar selalu memiliki `h1` yang dapat menerima fokus. Alamat yang tidak dikenal menampilkan halaman "Halaman tidak ditemukan".

## 6. Application layer

### 6.1 Service

Service adalah satu-satunya pintu untuk mengubah data. Setiap method command mengikuti urutan yang sama:

1. Validasi input dengan Zod.
2. Buka satu transaksi yang mencakup semua store terkait.
3. Periksa `rev`, tulis, naikkan `rev`.
4. Setelah transaksi **commit**, terbitkan domain event.

Pemeriksaan `rev` pada langkah 3 berarti dua hal. Catatan disimpan utuh, sehingga UI mengirim `rev` yang dipegangnya dan write yang usang ditolak. Task, project, sel record, dan pengaturan view diubah per field: UI hanya mengirim yang berubah, lalu service menerapkannya (`applyPatch` untuk task dan project) pada versi terbaru yang dibaca di transaksi yang sama.

### 6.2 Event bus

`core/events` menyediakan event bus bertipe. Event hanya diterbitkan setelah transaksi berhasil.

```ts
type DomainEvent =
  | { type: "page.saved"; id: ID }
  | { type: "page.deleted"; id: ID }
  | { type: "task.saved"; id: ID }
  | { type: "task.deleted"; id: ID }
  | { type: "project.saved"; id: ID }
  | { type: "project.deleted"; id: ID }
  | { type: "database.saved"; id: ID }
  | { type: "database.deleted"; id: ID }
  | { type: "record.saved"; id: ID }
  | { type: "record.deleted"; id: ID }
  | { type: "view.saved"; id: ID }
  | { type: "workspace.restored" };
```

Event hanya membawa ID. Dengan begitu `core` tidak bergantung pada tipe milik modul, dan pelanggan (termasuk tab lain) selalu membaca versi terbaru, bukan salinan yang mungkin sudah usang.

Perubahan property hanya menerbitkan satu `database.saved`, walaupun record dan view-nya ikut disesuaikan. Begitu juga `database.deleted` mencakup semua record dan view-nya.

Pelanggan: search index, dashboard, dan view yang sedang terbuka. Service tidak saling memanggil lewat event untuk menjaga konsistensi data; konsistensi lintas entity selalu lewat transaksi.

### 6.3 Transaksi lintas repository

Service menerima `TransactionRunner` (interface di `core/types`) dan meneruskan `tx` ke setiap repository:

```ts
await transactions.run(["projects", "tasks"], async (tx) => {
  await tasks.update({ ...task, title }, tx);
  await projects.delete(projectId, tx);
});
```

Promise selesai setelah commit. Jika callback gagal, seluruh perubahan dibatalkan dan error aslinya dilempar. Tanpa `tx`, setiap method repository memakai transaksinya sendiri.

### 6.4 Autosave queue

Satu queue per entity yang sedang diedit:

- Debounce 500 ms.
- Save serial: selama satu save berjalan, perubahan berikutnya hanya menandai "ada versi lebih baru", lalu disimpan setelah save sebelumnya selesai.
- Dirty flag dihapus hanya setelah commit.
- Retry dengan backoff (1 s, 2 s, 4 s, 8 s; maksimal 5 percobaan), lalu status `failed` sampai pengguna mencoba lagi.
- Status yang dipublikasikan: `saved`, `dirty`, `saving`, `retrying`, `failed`, dan `conflict`. `conflict` berarti `rev` sudah usang atau entity-nya dihapus; mencoba lagi tidak menolong, jadi pengguna yang memutuskan.
- `flush()` dipanggil saat pindah route, `visibilitychange` ke `hidden`, `beforeunload`, dan sebelum update service worker diaktifkan. `beforeunload` juga menahan pengguna selama masih ada yang belum tersimpan.

`NoteSession` membungkus satu catatan beserta queue-nya, dan `NoteSessions` menyimpan semua sesi yang terbuka. Sesi hidup lebih lama daripada halamannya: bila masih ada perubahan yang belum tersimpan saat halaman ditutup, sesi itu dipertahankan, terus mencoba menyimpan, dan dilanjutkan saat catatannya dibuka lagi.

Panel tugas tidak memakai queue ini. Pilihan langsung disimpan, teks disimpan dengan debounce 500 ms, dan panel baru menutup setelah teks terakhir tersimpan atau pengguna memilih membuangnya.

### 6.5 Banyak tab

Dua tab bisa membuka database yang sama. MVP menanganinya dengan dua mekanisme:

- Pemeriksaan `rev` menolak penyimpanan catatan dari tab yang datanya sudah usang. UI menampilkan "Catatan ini diubah di tab lain" dengan pilihan memakai versi tab lain atau menyimpan versi ini sebagai catatan baru. Task, project, dan sel database tidak menampilkan konflik: perubahan pada field berbeda digabung, dan pada field yang sama yang terakhir berlaku.
- `BroadcastChannel("pw-events")` meneruskan domain event ke tab lain agar daftar dan search index ikut diperbarui. Pada `workspace.restored`, setiap tab membuang sesi edit catatan lalu memuat ulang, sehingga ketikan pada data lama tidak menimpa data yang baru dipulihkan. Catatan yang terbuka tanpa perubahan lokal langsung memuat versi terbaru. Pesan dari tab lain divalidasi karena tab itu bisa menjalankan versi aplikasi yang berbeda.

## 7. Infrastructure

### 7.1 Database

- Satu database `personal-workspace-db`, diakses lewat `idb`.
- `infrastructure/database/db.ts` membuka koneksi dan menjalankan migrasi.
- Detail store, index, dan migrasi ada di `DATABASE_SCHEMA.md`.
- Koneksi menangani `versionchange` (tutup koneksi, minta pengguna muat ulang) dan `blocked`.

### 7.2 Attachments

Isi biner hanya diakses melalui interface `AttachmentStore` (`put`, `get`, `delete`). Implementasi MVP `IdbAttachmentStore` menulis ke store `attachmentBlobs`. `OpfsAttachmentStore` dapat dipasang di `bootstrap.ts` tanpa mengubah modul lain jika pengujian Safari menunjukkan masalah.

`AttachmentUrlResolver` membuat object URL saat node editor dipasang dan me-revoke saat node dilepas atau editor dihancurkan.

### 7.3 Search

```text
event domain ─> SearchService ─> SearchSource.get / batches ─> repository
                     │
                     └─> SearchEngine (interface) ─> WorkerSearchEngine ─> search.worker.ts ─> SearchIndex
```

- FlexSearch 0.8 Document index, in-memory, berjalan di Web Worker (`infrastructure/search/search.worker.ts`). `SearchIndex` membungkusnya dan dapat diuji tanpa worker.
- Modul `search` hanya mengenal `SearchDocument` (`id`, `type`, `title`, `body`, `tags`, `updatedAt`, `inactiveLabel`). Cara note, task, dan project menjadi dokumen itu ditulis di `app/search-sources.ts`. `body` untuk page adalah teks hasil ekstraksi dari Tiptap JSON (`plainTextOf`).
- Protokol pesan: `rebuild`, `upsert`, `remove`, `query`, dengan `requestId` untuk mencocokkan jawaban.
- Setelah halaman pertama dipasang, main thread membaca entity per batch dan mengirimnya ke worker. UI tetap dapat dipakai, dan hasil sementara diberi keterangan bahwa data masih disiapkan.
- `query` menunggu semua perubahan yang sudah disimpan, sehingga hasilnya tidak pernah tertinggal dari penyimpanan terakhir. Satu batch dikirim segera setelah dibaca, sehingga salinan lama tidak menyusul perubahan yang lebih baru.
- `modules/search/model/search-text.ts` adalah satu-satunya aturan kapan sebuah kata cocok; index, potongan isi, dan penanda hasil memakainya bersama. Kata dicocokkan dari awalnya, tanpa huruf besar dan aksen. Bentuk tanpa awalan Indonesia ikut diindeks, termasuk huruf yang luluh: "kirim" menemukan "mengirim". Potongan di tengah kata tidak dicari.
- Urutan hasil: cocok di judul, lalu yang masih aktif sebelum yang selesai atau diarsipkan, lalu judul yang diawali kata kunci, lalu yang terakhir diubah.
- Index tidak disimpan ke disk dan tidak masuk backup.

### 7.4 PWA

- `vite-plugin-pwa` dengan `registerType: "prompt"` menghasilkan `sw.js` dan manifest. Pendaftarannya memakai API browser langsung di `infrastructure/pwa/app-service-worker.ts`.
- `globPatterns` mencakup JS, CSS, HTML, font, ikon, dan gambar UI. `clientsClaim` aktif, sehingga kunjungan pertama pun sudah dilayani dari cache.
- Versi baru diunduh di latar belakang dan menunggu. Banner menawarkannya; saat disetujui, semua sesi catatan di-flush, baru service worker baru diaktifkan. Bila ada catatan yang gagal disimpan, versi baru tidak dipasang.
- Setelah versi baru aktif, setiap tab memuat ulang dirinya, tetapi menunggu backup yang sedang dibuat. Tab yang dialognya terbuka atau fokusnya di kolom isian hanya menampilkan tombol "Muat ulang".
- Pemeriksaan versi baru berjalan saat aplikasi dimuat, dan saat terlihat kembali paling sering sekali sejam.
- Tidak ada runtime caching untuk request jaringan karena aplikasi tidak memanggil API.
- `app/banners.ts` menampilkan satu banner pada satu waktu, menurut prioritas: koneksi database terputus, versi baru, penyimpanan hampir penuh (80%), pengingat backup, ajakan memasang.
- Ajakan memasang selalu ditampilkan di Safari dan browser iOS, dan di browser lain hanya bila penyimpanan belum permanen. WebKit memisahkan data aplikasi terpasang dari Safari, jadi petunjuknya menyebut backup lalu restore. Di mode server petunjuknya cukup masuk sekali lagi, dan ajakannya menyebut bahwa catatannya sudah ada di server.

### 7.5 Storage durability

Saat startup, `StorageService` meminta `navigator.storage.persist()` lewat `infrastructure/storage/browser-device-storage.ts` bila izinnya belum ada, lalu menyimpan hasil `persisted()` ke `metadata`. Settings menampilkan status itu bersama hasil `estimate()`. Jika storage tidak persistent, aplikasi mengajak memasang PWA, dan pengingat backup muncul paling lambat setiap 7 hari.

### 7.6 Backup dan restore

```text
Settings ─> BackupService ─> BackupStorage (interface) ─> IdbBackupStorage ─> create / open / restore-backup.ts
                                                                                  └─> ZipWriter, ZipReader
```

**Export.** Semua store dibaca per 100 record dalam satu transaksi `readonly`, sehingga hasilnya keadaan pada satu saat. Lampiran ditulis satu per satu setelahnya. Record yang tidak lolos skema dan lampiran yang isinya hilang tidak ikut, dan jumlahnya disebutkan kepada pengguna.

**Restore** berjalan dalam tiga langkah:

1. `openBackup` membaca dan memvalidasi seluruh ZIP: manifest, daftar isi, ukuran, CRC-32 setiap file, skema setiap record, ID ganda, dan jenis lampiran. Database belum disentuh.
2. Pengguna melihat jumlah isi backup di samping jumlah data saat ini, dan dapat membuat backup data saat ini lebih dulu.
3. Lampiran ditulis di samping data lama, lalu semua record diganti dalam satu transaksi. Hasilnya seluruhnya baru atau seluruhnya lama, juga bila aplikasi ditutup di tengah jalan.

`restoreInProgress` di `metadata` menandai langkah 3. Bila masih ada saat startup, lampiran yang belum dirujuk dihapus. Web Lock `personal-workspace-restore` mencegah dua tab memulihkan bersamaan atau membersihkan restore yang masih berjalan.

Setelah restore, tab memuat ulang aplikasi, yang juga membangun ulang search index, lalu menampilkan jumlah data dan hasil pemeriksaan keutuhan (`DATABASE_SCHEMA.md` §10).

Batasan: file backup tidak dienkripsi, paling besar 4 GB dan 65.535 file (tanpa ZIP64), dan semua record bersama-sama paling besar 256 MB sebagai JSON.

### 7.7 Keamanan

Data pengguna hanya bisa keluar dari perangkat bila ada kode asing yang berjalan di halaman, jadi pertahanannya berlapis:

- **Isi dari luar diperiksa di pintu masuk.** HTML, Markdown, tempelan, dan backup hanya diambil bagian yang dikenal skema (§8). Tautan dibatasi ke `http`, `https`, dan `mailto`, dan diperiksa lagi saat dirender dan diekspor.
- **Ukuran dan rentang dibatasi:** ukuran file, total data backup, isi ZIP yang mengembang melebihi ukuran yang tercatat, tanggal, dan `colspan`/`rowspan`, sehingga satu file cacat tidak membekukan aplikasi atau membuatnya tidak dapat dibuka lagi.
- **Content Security Policy** disisipkan `vite.config.ts` ke `index.html` saat build. Dasarnya `default-src 'none'`: skrip hanya dari origin sendiri, tanpa `eval`, dan tidak ada request ke origin lain. Hanya build untuk server yang mengizinkan `connect-src 'self'`. Dev server tidak memakainya karena HMR membutuhkan skrip inline. E2E gagal bila ada pelanggaran.
- **Yang bergantung pada hosting:** `frame-ancestors`, `nosniff`, dan origin tersendiri; lihat `README.md`. Aplikasi lain di origin yang sama dapat membaca seluruh IndexedDB, dan itu tidak dapat dicegah dari dalam aplikasi.

Batasan: data di IndexedDB dan file backup tidak dienkripsi. Siapa pun yang dapat membuka profil browsernya dapat membacanya.

### 7.8 CLI

`cli/` mengikuti pola CLI-Anything: perintah dan mode interaktif, `--json` di setiap perintah, dan `skills/cli-anything-personal-workspace/SKILL.md` untuk agen AI. Aturan bisnisnya tidak ditulis ulang; setiap perintah memanggil service yang sama dengan aplikasi.

```text
main ─> Session ─> Target ─┬─> FileTarget ─────> engine di Node, IndexedDB di memori ─> file ZIP
          │                ├─> ServerTarget ───> engine di Node, IndexedDB di memori ─> server (§7.9)
          │                └─> BrowserTarget ──> engine di halaman aplikasi ──────────> IndexedDB aplikasi
          └─> History (undo dan redo)
```

- **Engine** (`cli/src/engine`) menjalankan satu perintah dan mencatat setiap record yang ditulis koneksinya sendiri (`write-recorder.ts`). Perintah yang gagal di tengah dikembalikan seluruhnya, dan perubahan dari aplikasi yang sedang terbuka tidak pernah ikut tercatat.
- **FileTarget** memulihkan file backup ke `fake-indexeddb`, lalu menulis backup baru lewat file sementara. File yang bukan tulisan CLI disalin dulu menjadi `<nama>.asli.zip`.
- **ServerTarget** mengunduh data server ke `fake-indexeddb`, lalu mengirim perubahan perintah itu dalam satu permintaan atomik. Bila ditolak karena ada perubahan lain, perintahnya diulang atas data terbaru.
- **BrowserTarget** membuka Chrome dengan profil sendiri dan menyuntikkan `dist-cli/engine.js` lewat Chrome DevTools Protocol. Engine bekerja seperti tab lain: perubahannya sampai ke jendela aplikasi lewat `BroadcastChannel`. Engine tidak pernah menaikkan versi database; bila versinya berbeda dari aplikasi, perintahnya ditolak.
- **Undo** mengembalikan record satu per satu, dan ditolak bila salah satunya sudah diubah lagi. `rev`-nya tetap naik, sehingga aplikasi yang memegang isi lama mengenali perubahannya.

Pilihan workspace, riwayat undo, sesi masuk ke server, dan profil Chrome berada di `~/.cli-anything-personal-workspace`, yang hanya dapat dibaca pemiliknya. Riwayat memuat isi record yang diubah. Selama jendela CLI terbuka, program lain milik pengguna yang sama dapat mengendalikannya lewat port debugging di `127.0.0.1`.

### 7.9 Server dan sinkronisasi

`npm run build:server` membangun aplikasi dengan `--mode server` beserta program `server/`. Build untuk hosting statis tidak memuat satu pun kode ini.

```text
service ─> repository ─> IndexedDB ─> observe-writes ─> LocalChanges ─┐
                             ^                                        v
                             └── apply-changes <── reconcile <── WorkspaceSync <──HTTP──> server ─> SQLite
```

- **Server** (`server/src`) adalah `node:http` dan `node:sqlite` tanpa dependency lain. Ia tidak mengenal aturan bisnis; ia menyimpan versi terakhir setiap record, dan memvalidasinya dengan skema yang sama dengan backup.
- **Urutan perubahan.** Satu nomor, `seq`, naik setiap kali record mana pun berubah. Perangkat meminta semua yang lebih baru dari `cursor` miliknya. Record yang dihapus tetap tercatat sebagai baris kosong.
- **Mengirim.** Setiap perubahan menyebut `seq` versi yang diubahnya. Server menolaknya bila sudah ada versi lain dan membalas dengan versi itu, jadi tidak ada yang tertimpa diam-diam. Perubahan yang sudah tersimpan tetapi jawabannya hilang dikenali dari perangkat pengirimnya.
- **Menggabungkan** (`reconcile.ts`). Perangkat menyimpan versi terakhir yang sama-sama diketahui (`base`), lalu menggabungkan tiga versi: per field untuk record biasa, dan per baris untuk isi catatan. Bila bagian yang sama diubah di dua tempat, catatan disimpan dalam dua versi, dan field lain memakai versi yang lebih baru. Suntingan mengalahkan penghapusan.
- **Tidak mengganggu yang sedang mengetik.** Perubahan yang datang masuk ke editor sebagai potongan kecil tanpa memindahkan kursor dan tanpa masuk ke riwayat undo.
- **Lampiran** dikirim terpisah, tidak pernah berubah setelah ditulis, dan dihapus dari server 30 hari setelah record-nya dihapus.
- **Pemberitahuan** lewat server-sent events hanya membawa `seq`. Selama terputus, aplikasi memeriksa sendiri secara berkala.
- **Beberapa tab** bergantian lewat Web Lock, dan catatan sinkronisasinya berada di database terpisah (`DATABASE_SCHEMA.md` §11).

Keamanan server:

- Kata sandi disimpan sebagai hash scrypt. Sesi berupa token acak di cookie `HttpOnly` dan `SameSite=Strict`; server hanya menyimpan hash-nya, dan mengakhirinya setelah 90 hari tidak dipakai. Sepuluh kegagalan dalam 15 menit menghentikan percobaan berikutnya, tanpa memutus perangkat yang sudah masuk.
- Permintaan dari situs lain ditolak lewat `Sec-Fetch-Site` dan header khusus. Lampiran selalu dikirim sebagai unduhan tanpa jenis file, sehingga tidak pernah dijalankan browser.
- Server hanya mendengarkan `127.0.0.1`. HTTPS dan pembatasan perangkat diserahkan ke Tailscale atau proxy lain; lihat `README.md`.

Backup harian memakai format yang sama dengan aplikasi (§7.6), ditulis lewat file sementara, dan 14 terakhir disimpan. Permintaan yang menghapus 50 record atau lebih didahului salinan pengaman.

## 8. Editor

- Tiptap v3, hanya extension berlisensi MIT.
- Extension dasar: StarterKit, Table, Link, Placeholder, TaskList, dan Details.
- Custom node:
  - `attachmentImage` dan `attachmentFile` dengan atribut `attachmentId`.
  - `pageLink` dengan atribut `pageId`; judul di-resolve saat render, dan link ke page yang sudah dihapus ditampilkan sebagai rusak.
- Satu daftar bentuk blok, `block-types.ts`, dipakai oleh menu `/`. Menu itu adalah listbox yang dikendalikan dari editor lewat `aria-activedescendant`, sehingga fokus tidak pernah meninggalkan tulisan.
- Blok dipindahkan dengan pegangan di sebelah kirinya, atau lewat menu “Blok” di toolbar dan `Alt+Shift+↑/↓` untuk keyboard dan layar sentuh. Semuanya memakai fungsi yang sama di `blocks.ts`.
- Terbuka atau tertutupnya blok lipat tidak disimpan di dokumen.
- Tiptap JSON adalah source of truth. HTML dan Markdown hanya format turunan untuk export.
- HTML hasil import diparse oleh `DOMParser` di dokumen inert, sehingga skrip tidak berjalan dan gambar tidak diunduh, lalu hanya node dan mark yang dikenal skema yang diambil. HTML mentah tidak pernah masuk ke halaman. Markdown diubah menjadi HTML lebih dulu dan melewati jalur yang sama.
- URL dibatasi ke protokol `http`, `https`, `mailto`, baik dari import, tempelan, isi tersimpan, maupun dialog tautan. Extension `Link` bawaan diganti versi yang hanya mengenal `href` dan `title`, agar isi tidak dapat mengatur `target` atau `class`.
- **Impor ZIP** (`archive-import.ts`) menyusun halaman dari letak filenya: isi folder `Judul/` berada di dalam `Judul.md`. `docmost-metadata.json` dipakai bila ada, untuk urutan dan tanggal. Tautan ke file lain di dalam ZIP menjadi `pageLink` atau lampiran; ID yang tertulis di dalam file tidak pernah dipercaya. Semua halaman ditulis dalam satu transaksi di akhir, dan yang tidak ikut selalu dilaporkan beserta alasannya.
- `colspan` dan `rowspan` dibatasi 100.
- Isi diperiksa terhadap skema sebelum editor dibuat. Tiptap mengganti isi yang tidak dikenal dengan dokumen kosong, yang kemudian akan tersimpan menimpa aslinya; catatan seperti itu tidak dibuka.
- Tipe MIME lampiran ditentukan dari ekstensi yang diizinkan, bukan dari klaim browser. HTML dan SVG ditolak karena dapat membawa skrip.
- `Page.schemaVersion` mencatat versi skema dokumen untuk migrasi konten di masa depan.

## 9. Error handling

Semua error yang melewati batas layer memakai turunan `AppError` di `core/errors`:

| Error | Kapan | Perlakuan UI |
|---|---|---|
| `ValidationError` | Input atau data import tidak lolos skema | Pesan pada field atau dialog import |
| `InputError` | Isian ditolak service, misalnya nama kolom yang sudah dipakai atau nilai yang tidak lagi cocok dengan tipenya | Pesannya ditampilkan apa adanya di form atau toast |
| `NotFoundError` | Entity tidak ada | Halaman "tidak ditemukan" |
| `StaleWriteError` | `rev` di database lebih baru | Tawarkan versi tab lain atau simpan sebagai catatan baru |
| `QuotaError` | Storage penuh | Peringatan storage, arahkan ke backup |
| `SchemaVersionError` | Database dibuat versi aplikasi yang lebih baru | Halaman "Data tidak dapat dibuka", minta muat ulang |
| `PersistenceError` | Kegagalan IndexedDB lain | Status "Gagal menyimpan", retry |
| `FileRejectedError` | File kosong, terlalu besar, atau jenisnya tidak didukung | Toast yang menyebut nama file dan alasannya |
| `ImportError` | Backup rusak, bukan backup aplikasi ini, atau dibuat versi yang lebih baru (`reason`) | Batalkan restore, data lama utuh |
| `BackupTooLargeError` | Isi workspace melewati batas satu file ZIP | Toast; backup tidak dibuat |

Handler global (`window.onerror`, `unhandledrejection`) mencatat error dan menampilkan toast. Error tidak pernah ditelan diam-diam. Pesan untuk pengguna ditentukan di satu tempat, `shared/error-message.ts`; hanya `InputError` yang membawa pesannya sendiri.

Toast bertahan sampai ditutup pengguna, dan pesan yang masih tampil tidak digandakan. Kegagalan membuka database memakai halaman penuh, bukan toast, karena aplikasi tidak dapat dipakai.

## 10. Dependency

### Runtime

| Paket | Untuk | Catatan |
|---|---|---|
| `lit-html` | Templating | Hanya `html`, `render`, dan directive |
| `@tiptap/core`, `@tiptap/pm`, `@tiptap/starter-kit`, `@tiptap/extensions`, `@tiptap/extension-table`, `@tiptap/extension-link`, `@tiptap/extension-list`, `@tiptap/extension-details` | Editor | Mayor v3, lisensi MIT saja |
| `idb` | Wrapper IndexedDB | — |
| `zod` | Validasi runtime | Diimpor lewat `core/validation`, yang mematikan kompilasi skema dengan `new Function` |
| `flexsearch` | Full-text search | 0.8.x |
| `fflate` | Kompresi saat menulis ZIP backup | Pembacaannya memakai `DecompressionStream`; lihat keputusan 45 |
| `prosemirror-markdown`, `markdown-it` | Export dan import Markdown | Lisensi MIT; alasannya di keputusan 19 |

### Development

`typescript`, `vite`, `vite-plugin-pwa` beserta `workbox-build` dan `workbox-window`, `vitest`, `happy-dom`, `fake-indexeddb`, `@playwright/test`, `axe-core`, `eslint`, `typescript-eslint`, `eslint-plugin-boundaries`, `prettier`.

`overrides` di `package.json` menaikkan `glob` milik `workbox-build`, karena versi bawaannya membawa celah keamanan. Paket ini hanya dipakai saat build. Hapus `overrides` itu setelah `workbox-build` memperbaruinya sendiri.

TypeScript ditahan di 6.0 karena `typescript-eslint` 8 belum mendukung versi 7.

### Aturan

- Versi persis dikunci lewat lockfile; mayor dinaikkan secara sengaja, satu paket per perubahan.
- Tidak ada dependency dari CDN saat runtime.
- Dependency runtime baru harus dicatat di bagian 12 beserta alasannya.
- Tidak menambah React, Vue, atau state management pihak ketiga. Server hanya memakai modul bawaan Node.js.

## 11. Aturan kode

**TypeScript**

- `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`.
- Tidak ada `any`. Data dari luar (IndexedDB, import, `postMessage`) bertipe `unknown` sampai lolos Zod.
- Tipe entity diturunkan dari skema Zod (`z.infer`) agar tipe dan validasi tidak bisa berbeda. Field opsional memakai `.exactOptional()`, sehingga `undefined` eksplisit ditolak.
- Import lintas layer memakai alias `@/`; import di dalam modul yang sama memakai path relatif.

**Struktur**

- Nama file kebab-case, satu konsep utama per file.
- File di atas kira-kira 300 baris adalah tanda untuk dipecah.
- Tidak ada file yang mencampur UI, logika bisnis, dan persistence.
- Fungsi waktu dan ID (`Date.now`, `crypto.randomUUID`) diakses lewat `core/utilities` agar dapat diganti saat test.

**UI dan aksesibilitas**

- Gunakan elemen semantik (`button`, `a`, `input`, `dialog`); tidak ada `div` yang dapat diklik.
- Semua aksi dapat dijangkau keyboard dan memiliki fokus yang terlihat.
- Warna, spacing, dan tipografi hanya lewat CSS variables di `styles/tokens.css`.
- Layout berfungsi mulai lebar 360 px.

**Testing**

- Setiap service punya unit test; setiap repository punya integration test dengan `fake-indexeddb`.
- Setiap migrasi punya test dari fixture versi sebelumnya (`DATABASE_SCHEMA.md` §8.1).
- Perilaku IndexedDB yang tidak dijamin `fake-indexeddb` diuji di browser sungguhan lewat `tests/e2e/*.contract.spec.ts`. Alur pengguna ada di `*.app.spec.ts` dan berjalan terhadap build production.
- Perubahan pada alur inti disertai test E2E Playwright, dan harus lulus di Chromium, Firefox, dan WebKit (`npm run test:browsers`).
- Halaman, dialog, dan menu baru didaftarkan di `tests/e2e/accessibility.app.spec.ts`.
- `npm run benchmark` dijalankan sebelum dan sesudah perubahan pada daftar, index, atau penyimpanan.

**Commit**

- Satu perubahan logis per commit. Lint, typecheck, dan unit test harus lulus sebelum merge.

## 12. Catatan keputusan

| # | Keputusan | Alasan singkat |
|---|---|---|
| 1 | Modular monolith di frontend | Satu developer, satu deployment |
| 2 | Vanilla TypeScript + lit-html | Tanpa framework, tetapi rendering tetap deklaratif |
| 3 | Hash routing | Static hosting dan offline tanpa konfigurasi tambahan |
| 4 | IndexedDB tunggal lewat `idb` | Wrapper tipis, cocok dengan pola repository |
| 5 | `rev` untuk stale-write check | Mencegah lost update antar-save dan antar-tab |
| 6 | Tiptap v3, extension MIT | Editor matang; UI dibuat sendiri |
| 7 | `AttachmentStore` terpisah | Riwayat bug Blob di IndexedDB pada Safari |
| 8 | Search in-memory di worker | Index adalah data turunan; UI tidak terblokir |
| 9 | PWA mode prompt | Kode lama tidak boleh berjalan di atas skema baru |
| 10 | `persist()` tiap startup | Eviction storage, terutama di Safari |
| 11 | Interface repository di modul, implementasi di `infrastructure` | Menjaga arah dependency |
| 12 | Event domain hanya membawa ID (2026-12-23) | `core` bebas dari tipe modul; tab lain tidak menerima salinan usang |
| 13 | Tipe dokumen editor didefinisikan sendiri (2026-12-23) | Model tidak bergantung pada paket Tiptap; field yang tidak dikenal tetap terjaga |
| 14 | Record rusak dilewati dan dilaporkan saat membaca daftar (2026-12-23) | Satu record rusak tidak boleh membuat seluruh daftar tidak dapat dibuka |
| 15 | Model `Workspace` dan key-value berada di modul `settings` (2026-12-23) | Tidak perlu modul tersendiri untuk satu workspace |
| 16 | Tema dicerminkan ke `localStorage`; sumbernya tetap store `settings` (2026-12-23) | IndexedDB tidak dapat dibaca sebelum render pertama, sedangkan backup hanya membaca IndexedDB |
| 17 | Sidebar dan drawer adalah dua elemen dengan isi yang sama (2026-12-23) | Fokus, Escape, dan isolasi halaman pada drawer ditangani elemen `dialog` |
| 18 | Penyimpanan yang gagal tidak menahan navigasi (2026-12-23) | Pengguna tidak boleh terjebak di satu halaman; perubahan tetap ada di queue |
| 19 | `prosemirror-markdown` dan `markdown-it`, bukan `@tiptap/markdown` (2026-12-24) | `@tiptap/markdown` mengubah isi saat ekspor lalu impor, dan meloloskan tautan `javascript:` |
| 20 | Skema editor menjadi allowlist import, bukan paket sanitizer (2026-12-24) | Hanya ada satu daftar isi yang diizinkan, dan HTML mentah tidak pernah masuk ke halaman |
| 21 | Sesi edit hidup lebih lama daripada halamannya (2026-12-24) | Melengkapi keputusan 18: perubahan yang gagal disimpan tidak hilang saat berpindah halaman |
| 22 | Editor dan konverter dokumen dimuat terpisah (2026-12-24) | Ukurannya beberapa kali lipat bagian lain aplikasi |
| 23 | Menu memakai `popover` dan anchor positioning, dengan posisi dari JavaScript bila tidak didukung (2026-12-24) | Buka, tutup, dan pengembalian fokus ditangani browser |
| 24 | Tanggal tanpa jam disimpan sebagai pukul 00.00 UTC, bukan awal hari waktu lokal (2026-12-24) | Tanggal tidak bergeser saat zona waktu perangkat berubah atau backup dibuka di zona lain |
| 25 | Task dan project diubah per field pada versi terbaru, tanpa `rev` dari UI (2026-12-24) | Dua tab yang mengubah field berbeda tidak perlu berkonflik; isi catatan tidak dapat digabung seperti itu |
| 26 | `tasks` menerima data project dan catatan lewat interface yang diisi `app` (2026-12-24) | Halaman catatan dan project memuat daftar tugas; import balik akan membentuk siklus |
| 27 | Detach menaikkan `rev` tetapi mempertahankan `updatedAt` (2026-12-24) | Tab yang sedang mengedit harus tahu, tetapi menghapus project tidak boleh mengacak urutan "terakhir diubah" |
| 28 | Tabel database adalah grid ARIA dengan listener yang didelegasikan ke `table` (2026-12-24) | Tab tidak perlu melewati setiap sel, dan sel tidak membutuhkan listener sendiri |
| 29 | Editor hanya dibuat untuk sel yang aktif, dan setiap baris dibungkus `guard` (2026-12-24) | Tabel tidak berisi ribuan kolom isian, dan mengubah satu sel hanya me-render ulang barisnya |
| 30 | Angka diketik dan dikonversi menurut kebiasaan Indonesia (2026-12-24) | Tabel menampilkan `1.250`, jadi mengetiknya kembali tidak boleh menghasilkan 1,25 |
| 31 | Preview dan penerapan perubahan property memakai fungsi murni yang sama, `convertValues` (2026-12-24) | Jumlah yang disetujui pengguna dihitung dengan aturan yang dijalankan |
| 32 | `InputError` membawa pesan yang boleh ditampilkan apa adanya (2026-12-24) | Alasan penolakan bergantung pada nama kolom dan tipenya, yang hanya diketahui service |
| 33 | View dibersihkan dengan `cleanConfig` setiap kali pengaturannya atau property yang sudah ada berubah (2026-12-24) | Filter, urutan, atau kolom yang merujuk property terhapus tidak pernah tersimpan |
| 34 | Baris tabel memakai flex dan `content-visibility`, bukan layout tabel atau virtualisasi (2026-12-24) | Edit sel turun dari ±70 ms menjadi ±16 ms pada 1.000 baris, tanpa kehilangan Ctrl+F dan tanpa kode posisi gulir |
| 35 | Handler di panel dan form mencari baris menurut `key` pada state terkini, bukan dari render terakhir (2026-12-24) | Render ditunda satu frame; ketikan cepat yang memakai objek lama saling menimpa |
| 36 | FlexSearch memakai pemecah kata sendiri dengan mode `forward`, bukan encoder bawaan atau mode `full` (2026-12-24) | Encoder bawaan memecah angka per tiga digit, sehingga "1250" menemukan ratusan catatan yang salah. Mode `full` menemukan potongan di tengah kata, tetapi membangun index 7.100 dokumen menjadi ±7 detik, bukan ±1,2 detik |
| 37 | Awalan Indonesia dilepas saat mengindeks, bukan saat mencari (2026-12-24) | Kata berimbuhan ditemukan lewat kata dasarnya, dan yang diketik pengguna tetap dicari apa adanya |
| 38 | FlexSearch dipertahankan walaupun pemindaian teks biasa sama cepatnya pada dataset uji (2026-12-24) | Sudah ditetapkan di dokumen perencanaan. `SearchEngine` adalah interface, jadi dapat diganti tanpa mengubah modul lain |
| 39 | Kata kunci dan filter pencarian berada di URL, setelah `?` di dalam hash (2026-12-24) | Bertahan saat refresh dan tombol kembali. Router mengabaikan bagian itu, sehingga mengetik tidak memasang ulang halaman |
| 40 | Command palette memakai `dialog` modal dan pola combobox dengan `aria-activedescendant` (2026-12-24) | Focus trap dan pengembalian fokus ditangani browser, dan fokus tetap di isian selama memilih |
| 41 | Palette menjalankan tindakan setelah dialognya tertutup (2026-12-24) | Tindakan bebas berpindah halaman atau membuka dialog lain tanpa berebut fokus |
| 42 | Dashboard memakai `taskRow` dan `createTaskActions` dari modul `tasks` (2026-12-24) | Centang, menu, dan panel detail berperilaku sama di semua daftar |
| 43 | Restore mengganti semua record dalam satu transaksi IndexedDB, bukan menyalin data lama ke memory atau OPFS lebih dulu (2026-12-24) | Atomisitasnya dijamin browser, tidak membutuhkan ruang dua kali lipat, dan tidak ada langkah pemulihan yang bisa gagal |
| 44 | Backup berskema lama dimigrasikan lewat database sementara, bukan fungsi transformasi terpisah (2026-12-24) | Yang berjalan adalah migrasi yang sama persis dengan data di perangkat |
| 45 | ZIP dibaca lewat daftar isinya di akhir file dengan pembaca sendiri, bukan pembacaan streaming `fflate` (2026-12-24) | Lampiran berupa ZIP dapat mengecoh pembacaan streaming, dan file yang terpotong langsung ketahuan |
| 46 | Setelah restore, semua tab memuat ulang aplikasi (2026-12-24) | Tidak ada tampilan, sesi edit, atau index yang masih memegang data lama |
| 47 | Pengingat backup dihitung dari backup terakhir atau pembuatan workspace, dan hanya muncul bila ada data (2026-12-24) | Aplikasi yang baru dibuka tidak langsung menampilkan peringatan |
| 48 | Service worker didaftarkan lewat API browser, bukan `virtual:pwa-register` (2026-12-24) | Penyimpanan ketikan harus selesai sebelum versi baru aktif, juga di tab lain |
| 49 | Content Security Policy lewat `<meta>` saat build, dan Zod tanpa kompilasi skema (2026-12-25) | Berlaku di hosting mana pun. Mengizinkan `eval` hanya untuk mempercepat validasi akan membuka pintu yang justru ingin ditutup; muat dan simpan tetap jauh di bawah target |
| 50 | Batas data backup dihitung untuk semua record bersama-sama (2026-12-25) | Batas per file tetap mengizinkan beberapa file besar yang bersama-sama menghabiskan memori |
| 51 | Baris ke-25 dan seterusnya pada daftar tugas dan catatan memakai `content-visibility` (2026-12-25) | Pada 5.000 tugas, membuka Tasks turun dari ±1.400 ms menjadi ±700 ms, tanpa kehilangan Ctrl+F dan urutan Tab. Harganya: menyaring 3.000 baris sekaligus naik dari ±80 ms menjadi ±570 ms di Chromium, sedangkan membatalkannya turun dari ±1.200 ms menjadi ±490 ms |
| 52 | Halaman disembunyikan sebelum dikosongkan (2026-12-25) | Di Chromium, melepas baris ber-`content-visibility` satu per satu berbiaya kuadratik selama masih ditata; meninggalkan Tasks turun dari ±680 ms menjadi ±140 ms |
| 53 | `position-area` menu hanya berlaku selama menunya terbuka (2026-12-25) | WebKit menghitungnya juga untuk menu yang tertutup, dengan biaya kuadratik: 5.000 tugas butuh ±12,7 detik untuk dibuka, sekarang ±2,3 detik |
| 54 | Perubahan sel digambar sebelum penyimpanannya dimulai (2026-12-25) | Penyimpanan yang gagal lebih cepat dari satu frame membuat `guard` menganggap barisnya tidak berubah, sehingga kotak centang tetap menampilkan nilai yang gagal disimpan |
| 55 | Drawer menjadi kartu setinggi isinya, dan `::backdrop` panel di ponsel sewarna dengan panelnya (2026-12-25) | Safari iOS 26 tidak menggambar elemen `fixed` di belakang bilah alamatnya, sehingga panel setinggi layar tampak terpotong di iPhone |
| 56 | Garis fokus tombol dan link disembunyikan setelah sentuhan atau klik (2026-12-25) | Safari menampilkannya pada tombol yang difokuskan `dialog` walaupun dibuka dengan sentuhan; garisnya kembali begitu papan ketik dipakai |
| 57 | Nama bagian di layar memakai bahasa Indonesia: Dasbor, Catatan, Tugas, Project, Database, Pengaturan (2026-12-25) | Teks lainnya sudah berbahasa Indonesia. Nama modul, alamat halaman, dan dokumen ini tetap memakai nama Inggrisnya |
| 58 | Dasbor memakai satu kolom selebar halaman lain, dan menaut ke tugas terbuka di luar agenda (2026-12-25) | Judul tidak bergeser saat berpindah halaman, dan tugas tanpa tenggat tidak luput dari ringkasan |
| 59 | CLI memakai service aplikasi lewat dua sasaran: file backup, dan aplikasi di Chrome milik CLI (2026-12-26) | Data hanya ada di browser, dan CSP melarang halaman menghubungi `localhost`. Jembatan lokal akan membuka celah di semua perangkat hanya untuk satu fitur, dan tidak berjalan di Safari |
| 60 | Chrome milik CLI memakai profil terpisah (2026-12-26) | Chrome menolak port debugging pada profil sehari-hari. Datanya dipindahkan sekali dengan backup dan pulihkan |
| 61 | Undo CLI menyimpan record yang berubah, bukan salinan seluruh workspace (2026-12-26) | Berlaku sama untuk kedua sasaran, tidak menyalin lampiran pada setiap perintah, dan dapat mengenali perubahan yang dibuat setelahnya |
| 62 | Server opsional di komputer pengguna, dengan aplikasi yang tetap local-first (2026-12-26) | Tulisan harus sama di semua perangkat, tetapi membuka dan mengetik tidak boleh menunggu jaringan. Pemakaian tanpa server tidak berubah |
| 63 | `node:http` dan `node:sqlite`, tanpa framework atau database terpisah (2026-12-26) | Dipasang dengan satu perintah, tidak ada modul native yang harus dikompilasi, dan seluruh data berada di satu folder |
| 64 | Sinkronisasi per record dengan versi asal dan penggabungan tiga arah, bukan CRDT (2026-12-26) | Bentuk data, backup, dan CLI tetap sama. CRDT menyimpan riwayat setiap ketikan, sedangkan satu orang jarang menulis baris yang sama di dua perangkat |
| 65 | Catatan yang tidak dapat digabung disimpan sebagai salinan, bukan ditanyakan (2026-12-26) | Bentrokan ditemukan saat sinkronisasi, ketika pengguna bisa sedang mengerjakan hal lain; tidak ada tulisan yang boleh hilang karena pertanyaan yang terlewat |
| 66 | Dua build dari kode yang sama, dengan dan tanpa server (2026-12-26) | Halaman di hosting statis tetap tidak dapat menghubungi origin mana pun, dan tidak memuat kode yang tidak dipakainya |
| 67 | CLI terhubung ke server seperti satu perangkat lagi (2026-12-26) | Agen AI di komputer server mengelola data yang sama tanpa Chrome, dan perubahannya langsung tampil di ponsel |
| 68 | Halaman bertingkat lewat `parentId` pada page, bukan daftar anak pada induknya (2026-12-26) | Memindahkan halaman hanya mengubah satu record, sehingga dua perangkat jarang berbentrokan. Record lama tidak perlu diubah |
| 69 | Lingkaran induk diputus saat dibaca, bukan diperbaiki di database (2026-12-26) | Semua perangkat menghitung susunan yang sama tanpa saling mengirim perbaikan |
| 70 | Checklist dan blok lipat memakai `@tiptap/extension-list` dan `@tiptap/extension-details` (2026-12-26) | Keduanya MIT dan sudah menangani penyuntingan lewat keyboard; skemanya tetap berada di allowlist kita |
| 71 | Keadaan terbuka blok lipat tidak disimpan (2026-12-26) | Membuka blok untuk membaca tidak boleh menandai catatan sebagai diubah atau mengirimnya ke perangkat lain |
| 72 | Menu `/` dan pegangan blok dibuat sendiri, tanpa `@tiptap/suggestion` dan `extension-drag-handle` (2026-12-26) | Menunya di-render lit-html seperti bagian UI lain dan memakai menu yang sudah ada, tanpa dependency tambahan |
| 73 | ZIP dari Docmost diimpor langsung, tanpa dibongkar dulu (2026-12-26) | Susunan halaman, gambar, dan tautan antar halaman hanya diketahui bila semua filenya dibaca bersama |
| 74 | Diagram SVG tidak diimpor, tetapi disebutkan di hasil impor (2026-12-26) | SVG dapat membawa skrip; membersihkannya membutuhkan sanitizer tersendiri |
| 75 | Isi daftar bernomor yang menjorok 2 spasi tetap dianggap anaknya saat impor (2026-12-27) | Docmost menulisnya begitu, sedangkan Markdown butuh selebar nomornya. Tanpa ini anak daftarnya terlepas dan nomornya bergeser |
| 76 | Pengaturan menampilkan commit yang dibangun, di samping nomor versi (2026-12-27) | Nomor versi hanya berganti saat rilis, sehingga tidak menunjukkan apakah perangkat sudah memakai pembaruan terakhir. Akibatnya setiap commit menghasilkan versi baru, juga yang hanya mengubah dokumentasi |
| 77 | Judul tingkat 4–6 diimpor sebagai tingkat 3, dan `**` yang diputus sebutan orang tetap menjadi tulisan tebal (2026-12-27) | Ditemukan dengan membandingkan ekspor space Docmost sungguhan dengan hasil impornya. Tanpa ini judul kecil menjadi teks biasa dan `**` tampil di tengah kalimat |
| 78 | Nama bagian di layar menjadi Hari ini, Tugas, Catatan, Proyek, Tabel; menggantikan baris 57 (2026-12-30) | “Hari ini” menyebut isinya, “Proyek” ejaan baku, dan “Tabel” adalah cara aplikasi ini sendiri menjelaskan database. Nama modul, alamat halaman, perintah CLI, dan format cadangan tetap `project` dan `database` |
| 79 | Hari ini dibuka dengan empat angka ringkas, lalu agenda di samping proyek dan catatan pada layar lebar; menggantikan baris 58 (2026-12-30) | Yang terpenting terbaca lebih dulu, rinciannya di bawah. Judul tetap tidak bergeser karena semua halaman kini rata kiri |
| 80 | Halaman rata kiri; halaman berisi daftar memakai lebar layar, halaman teks tetap 45rem (2026-12-30) | Isi yang dikumpulkan di tengah menyisakan ruang kosong di kedua sisi pada layar lebar, sedangkan baris teks yang terlalu panjang sulit dibaca |
| 81 | Warna hanya untuk yang perlu diperhatikan: terlambat, prioritas mendesak, dan prioritas tinggi (2026-12-30) | Bila semua keterangan berwarna, tidak ada yang menonjol. Prioritas rendah dan sedang tetap teks biasa |
| 82 | Tugas tetap dikelompokkan menurut status di halaman Tugas (2026-12-30) | Urutan di dalam kelompok diatur pengguna dengan Naikkan dan Turunkan; pengelompokan menurut tenggat sudah ada di Hari ini |
| 83 | Pengaturan berada di dasar sidebar, terpisah dari isi workspace (2026-12-30) | Jarang dibuka, dan bukan tempat data berada |
| 84 | Kaki tabel menjumlahkan kolom angka pada baris yang tampil, dan hanya dibaca (2026-12-31) | Jumlahnya mengikuti filter yang aktif, sama seperti barisnya. Panah tidak berpindah ke sana karena tidak ada yang dapat diubah, dan kolom tanpa angka tidak tampil sebagai 0 |

Perubahan berikutnya ditambahkan sebagai baris baru dengan tanggal; baris lama tidak dihapus.
