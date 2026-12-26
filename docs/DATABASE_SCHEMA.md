# DATABASE_SCHEMA.md — Personal Workspace

**Status:** Versi 2 terimplementasi
**Database:** `personal-workspace-db` (IndexedDB)
**Versi skema:** 2
**Dokumen terkait:** `ARCHITECTURE.md`, `IMPLEMENTATION_PLAN.md`

---

## 1. Konvensi

- Primary key: UUID dari `crypto.randomUUID()`, disimpan di field `id`. Store key-value memakai `key`.
- Timestamp: epoch milliseconds (`number`).
- Entity yang dapat diedit memiliki `id`, `workspaceId`, `createdAt`, `updatedAt`, dan `rev`.
- `rev` dimulai dari 1 dan bertambah 1 pada setiap write.
- Field opsional yang kosong **dihilangkan**, bukan diisi `null`. Record tanpa field tersebut tidak masuk ke index-nya, dan itu perilaku yang diinginkan.
- **Boolean bukan key IndexedDB yang valid**, sehingga `pinned` dan `archived` tidak di-index. Filter berdasarkan keduanya dilakukan di memory setelah query lewat index lain.
- Tanggal tanpa jam (`dueDate`, `startDate`) disimpan sebagai epoch ms pukul 00.00 **UTC** pada tanggal kalender itu, sama dengan `valueAsNumber` milik `<input type="date">`. "Hari ini" tetap dihitung dari kalender perangkat (`today()` di `core/utilities`).
- Semua data yang dibaca dari database, backup, atau worker divalidasi dengan Zod sebelum dipakai sebagai entity.

## 2. Object store

| Store | Key path | Isi |
|---|---|---|
| `workspaces` | `id` | Metadata workspace |
| `pages` | `id` | Notes dan documents |
| `tasks` | `id` | Tasks dan subtasks |
| `projects` | `id` | Project |
| `databases` | `id` | Definisi database dan property |
| `databaseRecords` | `id` | Baris database |
| `databaseViews` | `id` | Konfigurasi view |
| `attachments` | `id` | Metadata attachment |
| `attachmentBlobs` | `id` | Isi biner; `id` sama dengan `attachments.id` |
| `revisions` | `id` | Snapshot page (belum dipakai UI pada MVP) |
| `settings` | `key` | Preferensi pengguna |
| `metadata` | `key` | Informasi internal aplikasi |

## 3. Index

| Store | Nama index | Key path | Opsi | Dipakai untuk |
|---|---|---|---|---|
| `pages` | `byWorkspace` | `workspaceId` | | Daftar note |
| `pages` | `byProject` | `projectId` | | Note milik project |
| `pages` | `byParent` | `parentId` | | Halaman di dalam sebuah halaman (sejak versi 2) |
| `pages` | `byUpdatedAt` | `updatedAt` | | Recently edited |
| `pages` | `byTag` | `tags` | `multiEntry` | Filter tag |
| `tasks` | `byWorkspace` | `workspaceId` | | Daftar task |
| `tasks` | `byProject` | `projectId` | | Task milik project |
| `tasks` | `byPage` | `pageId` | | Task terkait note |
| `tasks` | `byParent` | `parentTaskId` | | Subtasks |
| `tasks` | `byDueDate` | `dueDate` | | Today, overdue, upcoming |
| `tasks` | `byStatus` | `status` | | Filter status |
| `projects` | `byWorkspace` | `workspaceId` | | Daftar project |
| `projects` | `byStatus` | `status` | | Active projects |
| `databases` | `byWorkspace` | `workspaceId` | | Daftar database |
| `databaseRecords` | `byDatabase` | `databaseId` | | Jumlah dan penghapusan record satu database |
| `databaseRecords` | `byDatabasePosition` | `[databaseId, position]` | | Record berurutan |
| `databaseViews` | `byDatabase` | `databaseId` | | View satu database |
| `attachments` | `byPage` | `pageId` | | Attachment satu note |
| `attachments` | `byProject` | `projectId` | | Attachment satu project |
| `revisions` | `byPageCreatedAt` | `[pageId, createdAt]` | | Riwayat satu page |

`attachmentBlobs` sengaja tanpa index dan tidak pernah dibaca dengan `getAll()`.

Sorting dan filtering pada table view database dilakukan di memory terhadap record satu database, karena nilai property bersifat dinamis dan tidak dapat di-index.

## 4. Entity

### 4.1 Workspace

| Field | Tipe | Wajib | Catatan |
|---|---|---|---|
| `id` | string | ya | |
| `name` | string | ya | 1–200 karakter |
| `createdAt`, `updatedAt` | number | ya | |

MVP memiliki tepat satu workspace, dibuat saat first run. ID-nya disimpan di `metadata` dengan key `defaultWorkspaceId`.

### 4.2 Page

| Field | Tipe | Wajib | Catatan |
|---|---|---|---|
| `id`, `workspaceId`, `createdAt`, `updatedAt`, `rev` | — | ya | Field dasar |
| `title` | string | ya | Boleh kosong; ditampilkan sebagai "Tanpa judul" |
| `content` | Tiptap `JSONContent` | ya | Source of truth |
| `tags` | string[] | ya | Lowercase, tanpa duplikat |
| `projectId` | string | tidak | |
| `parentId` | string | tidak | Halaman yang memuatnya; tanpa ini, berada di tingkat teratas |
| `position` | number | tidak | Urutan di antara saudaranya. Baru diisi saat dipindahkan; sebelum itu `createdAt` yang dipakai |
| `pinned` | boolean | ya | |
| `archived` | boolean | ya | |
| `schemaVersion` | number | ya | Versi skema dokumen Tiptap, mulai dari 1 |

Aturan halaman bertingkat:

- Susunannya selalu dibaca lewat `PageTree`. Halaman yang induknya tidak ada tampil di tingkat teratas.
- `NoteService.move` menolak memindahkan halaman ke dalam dirinya sendiri atau ke halaman di dalamnya. Dua perangkat yang offline tetap dapat menghasilkan lingkaran; `PageTree` melepas halaman dengan ID terkecil, sehingga semua perangkat menampilkan susunan yang sama.
- Memindahkan tidak mengubah `updatedAt`, tetapi menaikkan `rev`.
- Mengarsipkan, mengembalikan, dan menghapus berlaku juga untuk semua halaman di dalamnya yang keadaannya sama. Halaman aktif di dalam halaman yang diarsipkan tidak ikut terhapus bersama arsipnya.

### 4.3 Task

| Field | Tipe | Wajib | Catatan |
|---|---|---|---|
| Field dasar | — | ya | |
| `title` | string | ya | 1–500 karakter |
| `description` | string | tidak | Teks polos |
| `status` | `todo` \| `in_progress` \| `done` \| `cancelled` | ya | |
| `priority` | `low` \| `medium` \| `high` \| `urgent` | ya | Default `medium` |
| `projectId`, `pageId`, `parentTaskId` | string | tidak | |
| `dueDate` | number | tidak | Tanggal tanpa jam (§1) |
| `completedAt` | number | tidak | Diisi saat status menjadi `done`, dihapus saat keluar dari `done`; menyimpan `done` berulang tidak mengubahnya |
| `position` | number | ya | Urutan dalam daftar; diisi waktu pembuatan, sehingga task baru berada di akhir |

Aturan yang ditegakkan `TaskService`:

- Subtask hanya satu tingkat: `parentTaskId` tidak boleh menunjuk task yang juga punya parent.
- Subtask selalu memakai `projectId` parent-nya. Mengganti project parent mengubah semua subtask dalam transaksi yang sama, dan project subtask tidak dapat diganti sendiri. `pageId` subtask boleh berbeda.
- Mengubah urutan berarti menukar `position` dua task.
- `projectId` dan `pageId` yang baru diisi harus menunjuk record yang masih ada, diperiksa di dalam transaksi.

### 4.4 Project

| Field | Tipe | Wajib | Catatan |
|---|---|---|---|
| Field dasar | — | ya | |
| `name` | string | ya | 1–200 karakter |
| `description` | string | tidak | |
| `status` | `active` \| `on_hold` \| `completed` | ya | |
| `archived` | boolean | ya | Terpisah dari status |
| `color` | string | tidak | Nama token `--project-*` di `styles/tokens.css`: `red`, `orange`, `yellow`, `green`, `blue`, atau `purple` |
| `startDate`, `dueDate` | number | tidak | Tanggal tanpa jam (§1) |

### 4.5 WorkspaceDatabase

| Field | Tipe | Wajib | Catatan |
|---|---|---|---|
| Field dasar | — | ya | |
| `name` | string | ya | 1–200 karakter |
| `properties` | `DatabaseProperty[]` | ya | Urutan array adalah urutan kolom default |

`DatabaseProperty`: `id` (UUID), `name`, `type`, `options?` (untuk `select` dan `multi_select`). Urutan `options` dipakai saat mengurutkan.

Aturan yang ditegakkan `SchemaService`:

- Nama property 1–100 karakter dan unik di dalam database, tanpa membedakan huruf besar dan kecil.
- Property dengan pilihan memiliki minimal satu pilihan. Setiap pilihan 1–100 karakter dan unik dengan cara yang sama.
- Property terakhir tidak dapat dihapus. Database baru dibuat bersama satu property teks bernama "Nama".

### 4.6 DatabaseRecord

| Field | Tipe | Wajib | Catatan |
|---|---|---|---|
| Field dasar | — | ya | |
| `databaseId` | string | ya | |
| `values` | `Record<propertyId, unknown>` | ya | Key adalah **ID property**, bukan nama |
| `position` | number | ya | Diisi waktu pembuatan, atau tepat setelah record terakhir bila waktunya tidak lebih besar, sehingga record baru selalu di akhir dan `position` tidak pernah kembar; mengubah urutan berarti menukar `position` dua record |

Bentuk nilai per tipe property:

| Tipe property | Nilai yang valid |
|---|---|
| `text` | string |
| `number` | number terbatas (bukan `NaN` atau `Infinity`) |
| `checkbox` | boolean |
| `date` | number, tanggal tanpa jam (§1) |
| `select` | string yang ada di `options` |
| `multi_select` | string[] tanpa duplikat, semua ada di `options` |
| `url` | string dengan protokol `http` atau `https` |

Nilai kosong direpresentasikan dengan tidak adanya key. Aplikasi juga menyimpan teks kosong, daftar kosong, dan kotak yang tidak dicentang sebagai kosong, sehingga `false` tidak pernah ditulis.

Nilai yang ditulis diperiksa terhadap definisi property di transaksi yang sama; nilai yang tidak valid dan key tanpa property ditolak. Saat dibaca, keduanya dilewati agar tabel tetap dapat dibuka. Membaca tidak menghapusnya; pelaporannya bagian dari pemeriksaan integritas (§10).

Ketikan pengguna dibaca dengan aturan berikut:

- Angka mengikuti kebiasaan Indonesia: `1.250` adalah 1250 dan `12,5` adalah 12,5. Titik yang tidak mungkin pemisah ribuan, seperti pada `12.5` dan `0.125`, dibaca sebagai desimal. Paling panjang 15 digit, karena lebih dari itu tidak dapat disimpan persis.
- Alamat web tanpa protokol dilengkapi `https://` bila diawali nama domain, alamat IPv4, atau `localhost`.

### 4.7 DatabaseView

| Field | Tipe | Wajib | Catatan |
|---|---|---|---|
| Field dasar | — | ya | |
| `databaseId` | string | ya | |
| `name` | string | ya | |
| `type` | `table` \| `board` \| `gallery` | ya | MVP hanya `table` |
| `filters` | `ViewFilter[]` | ya | |
| `sorts` | `ViewSort[]` | ya | |
| `groupBy` | string | tidak | ID property; belum dipakai pada MVP |
| `visibleProperties` | string[] | ya | ID property, berurutan; property lain disembunyikan |

```ts
interface ViewSort {
  propertyId: ID;
  direction: "asc" | "desc";
}

interface ViewFilter {
  propertyId: ID;
  operator:
    | "equals" | "not_equals"
    | "contains" | "not_contains"
    | "greater_than" | "less_than"
    | "is_empty" | "is_not_empty";
  value?: unknown;
}
```

Operator yang berlaku untuk setiap tipe property:

| Tipe property | Operator | Bentuk `value` |
|---|---|---|
| `text`, `url` | `contains`, `not_contains`, `equals`, `not_equals`, `is_empty`, `is_not_empty` | Teks, juga untuk `url` |
| `number` | `equals`, `not_equals`, `greater_than`, `less_than`, `is_empty`, `is_not_empty` | Sama dengan nilai property |
| `date` | `equals`, `less_than`, `greater_than`, `is_empty`, `is_not_empty` | Sama dengan nilai property |
| `checkbox` | `equals` | boolean; kotak yang kosong dianggap `false` |
| `select` | `equals`, `not_equals`, `is_empty`, `is_not_empty` | Satu pilihan |
| `multi_select` | `contains`, `not_contains`, `is_empty`, `is_not_empty` | Satu pilihan |

Arti filter dan urutan:

- Record tampil bila cocok dengan semua filter. Teks dibandingkan tanpa membedakan huruf besar dan kecil. Nilai kosong cocok dengan `not_equals` dan `not_contains`.
- Filter yang membutuhkan `value` tetapi belum memilikinya tetap tersimpan, namun belum menyaring apa pun.
- Urutan pertama paling menentukan, dan record yang setara mengikuti `position`. Nilai kosong selalu di akhir untuk kedua arah, kecuali pada `checkbox`.

Setiap database dibuat bersama satu view table default. Bila view itu hilang atau tidak dapat dibaca, `ViewService` membuatnya kembali saat database dibuka.

Setiap kali pengaturan view diubah, atau property diubah atau dihapus, rujukan ke property yang tidak ada, filter yang tidak cocok dengan tipenya, dan urutan ganda untuk property yang sama dibuang. Bila tidak ada kolom yang tersisa, semua property ditampilkan.

### 4.8 Attachment dan AttachmentBlob

`attachments`:

| Field | Tipe | Wajib | Catatan |
|---|---|---|---|
| Field dasar | — | ya | |
| `pageId`, `projectId` | string | tidak | Pemilik saat diunggah |
| `name` | string | ya | Nama file asli, sudah dibersihkan |
| `mimeType` | string | ya | Dari allowlist |
| `size` | number | ya | Byte; batas awal 25 MB per file |

`attachmentBlobs`: `{ id, blob }`. Blob tidak pernah ditimpa; mengganti file berarti membuat attachment baru.

### 4.9 Revision

`{ id, workspaceId, pageId, content, createdAt }`. Store dibuat pada versi 1 agar fitur revision history kelak tidak memerlukan migrasi struktur.

### 4.10 Settings dan metadata

Keduanya berbentuk `{ key, value, updatedAt }`.

| Store | Key | Nilai |
|---|---|---|
| `settings` | `theme` | `light` \| `dark` \| `system` |
| `settings` | `sidebarCollapsed` | boolean |
| `settings` | `expandedPages` | string[], ID halaman yang dibuka di sidebar |
| `settings` | `backupReminderDays` | `7` \| `14` \| `30` \| `0` (mati) |
| `metadata` | `defaultWorkspaceId` | string |
| `metadata` | `lastBackupAt` | number |
| `metadata` | `storagePersisted` | boolean |
| `metadata` | `lastAttachmentCleanupAt` | number |
| `metadata` | `backupReminderSnoozedUntil` | number |
| `metadata` | `restoreInProgress` | `true` selama restore menulis lampiran |
| `metadata` | `installInviteDismissedAt` | number |
| `metadata` | `syncLink` | string, hanya di perangkat yang terhubung ke server (§11) |

Nilai `settings` yang hilang atau tidak valid dibaca sebagai default (`theme`: `system`, `sidebarCollapsed`: `false`, `expandedPages`: kosong, `backupReminderDays`: `14`) tanpa memengaruhi key lain. `theme` juga dicerminkan ke `localStorage` agar dapat diterapkan sebelum render pertama; salinan itu bukan sumber data.

`defaultWorkspaceId` dan workspace-nya dibuat dalam satu transaksi. Bila key ini kosong tetapi workspace sudah ada, workspace pertama yang dipakai.

Versi skema database tidak disimpan di `metadata`; sumbernya adalah `IDBDatabase.version`.

## 5. Relasi dan delete policy

IndexedDB tidak memiliki foreign key. Semua aturan di bawah dijalankan oleh service dalam **satu transaksi multi-store**.

| Yang dihapus | Relasi | Kebijakan |
|---|---|---|
| Project | Task, Page, Attachment (`projectId`) | Detach: `projectId` dihapus dari ketiganya |
| Task (parent) | Subtask (`parentTaskId`) | Cascade, dengan konfirmasi |
| Page | Page di dalamnya (`parentId`) | Cascade, dengan konfirmasi, bila sama-sama aktif atau sama-sama diarsipkan; selain itu detach |
| Page | Task (`pageId`) | Detach |
| Page | Revision | Cascade |
| Page | Attachment | Detach, lalu dibersihkan garbage collection |
| Page | `pageLink` di page lain | Dibiarkan; ditampilkan sebagai link rusak |
| Database | Record, View | Cascade, dengan konfirmasi |
| Property database | Nilai pada record, rujukan di view | Key property dihapus dari semua record; filter, urutan, dan kolomnya dihapus dari view |
| Workspace | — | Tidak dapat dihapus pada MVP |

Archive tidak mengubah relasi apa pun.

Detach menaikkan `rev`, agar tab yang sedang mengedit entity itu tahu datanya berubah, tetapi mempertahankan `updatedAt` karena bukan pengguna yang mengubahnya. Service menerbitkan `task.saved` dan `page.saved` untuk setiap entity yang dilepas.

**Garbage collection attachment.** Sebuah attachment dihapus bila tidak direferensikan oleh `content` page mana pun dan umurnya lebih dari 24 jam. Jeda ini melindungi attachment yang baru diunggah tetapi dokumennya belum tersimpan, serta operasi undo. GC dijalankan manual dari Settings dan otomatis saat startup paling sering sekali sehari (`lastAttachmentCleanupAt`). Bila satu page saja tidak dapat dibaca, GC dibatalkan, karena lampirannya bisa masih dipakai.

## 6. Aturan write

Setiap write oleh repository mengikuti urutan ini di dalam satu transaksi `readwrite`:

1. Baca record saat ini.
2. Jika ada dan `rev`-nya tidak sama dengan `rev` yang dikirim pemanggil, lempar `StaleWriteError`.
3. Tulis dengan `rev + 1` dan `updatedAt` baru.
4. Tunggu `tx.done`. Baru setelah itu service menerbitkan event.

Pengecualiannya detach (§5), yang tidak memeriksa `rev` dan tidak mengubah `updatedAt`.

Repository memisahkan `create` (menetapkan `rev` 1, `createdAt`, dan `updatedAt`) dari `update`. `update` terhadap entity yang sudah dihapus menghasilkan `NotFoundError`, sehingga tab lain tidak dapat menghidupkannya kembali, dan `createdAt` selalu diambil dari database. Hanya impor yang mengisi `createdAt` dan `updatedAt` sendiri saat `create`, agar tanggal dari aplikasi asal tidak hilang.

Saat membaca daftar, record yang tidak lolos skema dilewati dan dilaporkan; saat dibaca langsung dengan ID, record itu menghasilkan `ValidationError`.

Aturan transaksi:

- Jangan melakukan `await` terhadap hal selain request IndexedDB di dalam transaksi (misalnya `fetch` atau timer); transaksi akan tertutup otomatis.
- Operasi yang menyentuh lebih dari satu store membuka semua store itu dalam satu transaksi.
- Blob ditulis melalui `AttachmentStore` **sebelum** metadata dan sebelum node disisipkan ke editor, lalu dibaca ulang untuk verifikasi.

## 7. Perubahan skema property database

| Perubahan | Dampak pada record |
|---|---|
| Tambah property | Tidak ada; nilai dianggap kosong, dan property tampil sebagai kolom terakhir di semua view |
| Ganti nama property | Tidak ada, karena nilai dikunci dengan ID |
| Hapus property | Key dihapus dari semua record, dengan konfirmasi |
| Ganti nama opsi | Nilai yang memakai opsi itu ikut berganti nama |
| Hapus opsi | Opsi itu dikeluarkan dari nilai yang memakainya, dengan konfirmasi |
| Ganti tipe | Dikonversi bila aman, selain itu dikosongkan, dengan preview jumlah record terdampak |

Konversi yang dianggap aman:

| Dari | Ke | Syarat |
|---|---|---|
| `number`, `select`, `url` | `text` | — |
| `text` | `number` | Seluruh teks terbaca sebagai angka (§4.6). Nomor dan kode seperti `0812` atau `+62` dikosongkan, karena bentuknya berubah bila dibaca sebagai angka |
| `text` | `url` | Teksnya alamat web, atau dapat dilengkapi menjadi alamat web |
| `select` | `multi_select` | Opsinya dipertahankan |

Preview membedakan record yang nilainya dikonversi dari record yang kehilangan isi, termasuk `multi_select` yang hanya kehilangan sebagian opsinya.

View ikut disesuaikan: mengganti tipe membuang filter pada property itu, mengganti nama opsi memperbarui filternya, dan menghapus opsi membuang filter yang memakainya. Penghapusan dan perubahan property dijalankan dalam satu transaksi pada `databases`, `databaseRecords`, dan `databaseViews`. Record yang tidak mengisi property itu tidak ditulis ulang.

## 8. Migrasi

### 8.1 Kebijakan

- Versi skema adalah bilangan bulat yang sama dengan versi IndexedDB, dimulai dari 1.
- Setiap versi punya satu file di `infrastructure/database/migrations/` (`v1.ts`, `v2.ts`, ...).
- Migrasi dijalankan berurutan di dalam transaksi `versionchange` pada callback `upgrade`. Jika satu langkah gagal, seluruh upgrade dibatalkan dan database tetap pada versi lama.
- **Migrasi yang sudah dirilis tidak pernah diubah.** Perbaikan dilakukan dengan migrasi baru.
- Transformasi data dilakukan di transaksi upgrade yang sama dengan cursor, bukan dengan memuat seluruh store ke memory.
- Setiap migrasi punya test yang membuka fixture versi sebelumnya dan memeriksa hasilnya. Fixture (`tests/fixtures/database-v<n>.json` dan `backup-v<n>.zip`) dibuat sekali oleh aplikasi versi itu, lalu tidak pernah diubah. Saat versi skema naik, tambahkan fixture untuk versi yang baru; `tests/integration/schema-fixtures.test.ts` gagal bila ada versi tanpa fixture.
- Sebelum merilis versi dengan migrasi yang mengubah data, aplikasi menyarankan backup pada rilis sebelumnya.
- Migrasi turun versi tidak didukung. Aplikasi yang lebih lama menolak membuka database yang lebih baru dan meminta pengguna memuat ulang.

### 8.2 Bentuk kode

```ts
// infrastructure/database/migrations/migration.ts
export type Migration = (
  db: IDBPDatabase,
  tx: IDBPTransaction<unknown, string[], "versionchange">,
) => void | Promise<void>;

// infrastructure/database/migrations/index.ts
export const MIGRATIONS: MigrationList = [v1, v2];
```

Versi database sama dengan panjang `MIGRATIONS`; migrasi baru selalu ditambahkan di akhir. Tipe `db` di sini sengaja bukan `WorkspaceDB`, karena tipe itu menggambarkan versi terkini sedangkan migrasi lama bekerja pada struktur lama.

`idb` tidak menunggu callback `upgrade` yang async. Karena itu `openDatabase` memanggil `tx.abort()` secara eksplisit bila satu migrasi gagal; tanpanya, perubahan setengah jadi tetap di-commit.

```ts
// infrastructure/database/migrations/v1.ts
export const v1: Migration = (db) => {
  db.createObjectStore("workspaces", { keyPath: "id" });

  const pages = db.createObjectStore("pages", { keyPath: "id" });
  pages.createIndex("byWorkspace", "workspaceId");
  pages.createIndex("byProject", "projectId");
  pages.createIndex("byUpdatedAt", "updatedAt");
  pages.createIndex("byTag", "tags", { multiEntry: true });

  const tasks = db.createObjectStore("tasks", { keyPath: "id" });
  tasks.createIndex("byWorkspace", "workspaceId");
  tasks.createIndex("byProject", "projectId");
  tasks.createIndex("byPage", "pageId");
  tasks.createIndex("byParent", "parentTaskId");
  tasks.createIndex("byDueDate", "dueDate");
  tasks.createIndex("byStatus", "status");

  const projects = db.createObjectStore("projects", { keyPath: "id" });
  projects.createIndex("byWorkspace", "workspaceId");
  projects.createIndex("byStatus", "status");

  const databases = db.createObjectStore("databases", { keyPath: "id" });
  databases.createIndex("byWorkspace", "workspaceId");

  const records = db.createObjectStore("databaseRecords", { keyPath: "id" });
  records.createIndex("byDatabase", "databaseId");
  records.createIndex("byDatabasePosition", ["databaseId", "position"]);

  const views = db.createObjectStore("databaseViews", { keyPath: "id" });
  views.createIndex("byDatabase", "databaseId");

  const attachments = db.createObjectStore("attachments", { keyPath: "id" });
  attachments.createIndex("byPage", "pageId");
  attachments.createIndex("byProject", "projectId");

  db.createObjectStore("attachmentBlobs", { keyPath: "id" });

  const revisions = db.createObjectStore("revisions", { keyPath: "id" });
  revisions.createIndex("byPageCreatedAt", ["pageId", "createdAt"]);

  db.createObjectStore("settings", { keyPath: "key" });
  db.createObjectStore("metadata", { keyPath: "key" });
};

// infrastructure/database/migrations/v2.ts
export const v2: Migration = (_db, tx) => {
  tx.objectStore("pages").createIndex("byParent", "parentId");
};
```

Pembuatan workspace default bukan bagian dari migrasi; itu tugas service saat first run.

### 8.3 Migrasi konten dokumen

Perubahan bentuk dokumen Tiptap (misalnya mengganti nama node) tidak memakai versi database. `Page.schemaVersion` dibandingkan saat page dibuka; bila lebih lama, konten dimigrasikan di memory lalu disimpan pada save berikutnya.

## 9. Pemetaan ke backup

| Store | File di ZIP |
|---|---|
| `workspaces` | `data/workspaces.json` |
| `pages` | `data/pages.json` |
| `tasks` | `data/tasks.json` |
| `projects` | `data/projects.json` |
| `databases` | `data/databases.json` |
| `databaseRecords` | `data/database-records.json` |
| `databaseViews` | `data/database-views.json` |
| `attachments` | `data/attachments.json` |
| `attachmentBlobs` | `attachments/<id>` (satu file per blob) |
| `revisions` | `data/revisions.json` |
| `settings` | `data/settings.json` |
| `metadata` | Tidak di-backup; dikosongkan saat restore kecuali `syncLink`, lalu `lastBackupAt` diisi waktu pembuatan backup itu |

Perbedaan dari rencana awal: `data/attachments.json` ditambahkan untuk metadata, dan file blob dinamai dengan ID attachment, bukan nama file asli, agar tidak bergantung pada nama yang dikendalikan pengguna.

`manifest.json` memuat `appVersion`, `backupFormatVersion`, `schemaVersion`, `createdAt`, jumlah entity per store, dan daftar attachment (`id`, `size`).

Restore menolak backup dengan `schemaVersion` lebih baru dari aplikasi. Backup dengan `schemaVersion` lebih lama ditulis ke database sementara `personal-workspace-migration` pada versi itu, lalu dibuka dengan versi terkini sehingga migrasi di §8 yang menaikkannya. Database sementara dihapus setelahnya.

Record yang tidak lolos skema tidak masuk ke backup, dan jumlahnya disebutkan kepada pengguna. Karena `metadata` dikosongkan, ajakan memasang aplikasi yang sudah ditutup dapat muncul lagi setelah restore.

## 10. Pemeriksaan integritas

Dijalankan setelah restore dan tersedia manual di Settings:

- Setiap `workspaceId`, `projectId`, `pageId`, `parentId`, `parentTaskId`, dan `databaseId` menunjuk record yang ada.
- Setiap record `attachments` memiliki blob, dan sebaliknya.
- Setiap `attachmentId` dalam konten page memiliki record attachment.
- Setiap key dalam `DatabaseRecord.values` cocok dengan property di database-nya dan nilainya valid.
- Tidak ada subtask bertingkat lebih dari satu.
- Setiap record dapat dibaca dengan skemanya.

Hasilnya berupa laporan. Perbaikan otomatis terbatas pada detach referensi yang rusak (`projectId`, `pageId`, `parentId`, `parentTaskId`), dan hanya dengan persetujuan pengguna. Masalah lain hanya dilaporkan.

## 11. Data sinkronisasi

Hanya ada bila aplikasi dipakai dengan server sendiri (`ARCHITECTURE.md` §7.9).

**Di perangkat**, database `personal-workspace-sync` terpisah dari data pengguna, sehingga tidak ikut di-backup dan tidak menaikkan versi skema:

| Store | Key | Isi |
|---|---|---|
| `bases` | `[store, key]` | Versi record yang terakhir sama-sama dimiliki perangkat dan server: `seq`, isinya, dan `stamp` (`rev:updatedAt`) untuk mengenali perubahan di perangkat. `seq` 0 berarti sudah dikirim tetapi belum pasti diterima |
| `link` | `"link"` | `serverId`, `deviceId`, `cursor`, `isComplete`, `lastSyncedAt` |

`metadata.syncLink` menandai bahwa kedua database berpasangan. Bila tidak cocok, misalnya karena salah satunya dihapus browser, sinkronisasi dimulai dari awal dan kedua sisi digabungkan.

**Di server**, `workspace.sqlite`:

| Tabel | Isi |
|---|---|
| `rows` | Satu baris per record: `store`, `key`, `seq`, `row` (JSON; `NULL` bila terhapus), `device`, `changedAt` |
| `sessions` | Hash token setiap perangkat, `createdAt`, `usedAt` |
| `meta` | Hash kata sandi, ID server, dan identitas workspace |

Yang disamakan adalah `pages`, `tasks`, `projects`, `databases`, `databaseRecords`, `databaseViews`, `attachments`, dan `revisions`. `settings` milik setiap perangkat, dan `workspaceId` diterjemahkan karena setiap perangkat membuat ID workspace-nya sendiri. Isi lampiran berada di folder `attachments/`, satu file per ID.

Aplikasi dan server selalu dibangun bersama. Bila bentuk record berubah (§8), naikkan juga `SYNC_PROTOCOL`, agar perangkat dengan versi lama diminta memperbarui diri alih-alih mengirim record yang tidak dikenal.

Versi `workspace.sqlite` dicatat di `PRAGMA user_version`. Naikkan `SCHEMA_VERSION` di `sync-database.ts` bila bentuk tabel atau record berubah, supaya program lama menolak membukanya. Sebelum menaikkannya, server menyimpan salinan yang masih dapat dibuka program lama, misalnya `workspace.v1.sqlite`.

| Versi server | `SYNC_PROTOCOL` | Perubahan |
|---|---|---|
| 1 | 1 | — |
| 2 | 2 | `parentId` dan `position` pada page, dan isi berupa checklist serta blok lipat |
