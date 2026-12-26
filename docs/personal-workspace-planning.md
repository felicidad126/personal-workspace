# Personal Workspace --- Technical Specification & Implementation Plan

**Status:** Proposed baseline --- revisi 2 (lihat §18)\
**Product direction:** Personal Workspace\
**Architecture:** Local-first, offline-capable, modular monolith\
**Deployment:** Static hosting + PWA\
**Primary storage:** IndexedDB

------------------------------------------------------------------------

## 1. Product Vision

Personal Workspace adalah aplikasi produktivitas pribadi yang
menggabungkan Notes, Tasks, Projects, dan Databases dalam satu
workspace.

Prinsip utama:

-   **Local-first:** data utama tersimpan di perangkat pengguna.
-   **Offline-capable:** fitur inti tetap dapat digunakan setelah
    aplikasi dan asetnya berhasil di-cache.
-   **No account / no cloud:** MVP tidak memerlukan autentikasi,
    backend, atau cloud sync. Setelah MVP, server milik pengguna
    sendiri dapat dipakai untuk menyamakan data antar-perangkat
    (`ARCHITECTURE.md` §7.9).
-   **Modular monolith:** satu aplikasi dan satu deployment, tetapi kode
    dipisahkan berdasarkan domain.
-   **Data integrity first:** perubahan data, backup, restore, dan
    migrasi harus dirancang sejak awal.

Referensi produk: - Notion: workspace dan database. - Obsidian:
pengelolaan catatan dan pengetahuan. - Todoist: task management.

Referensi tersebut digunakan sebagai inspirasi UX, bukan sebagai target
untuk menyalin seluruh fitur produk.

## 2. Product Scope

### 2.1 Modul utama

#### A. Notes & Documents

**MVP** - Rich text editor berbasis TipTap. - Heading, bold, italic,
lists, quote, code block. - Tables. - Inline images dan attachment. -
Tags. - Pin dan archive. - Internal links antar-note. - Document
templates dasar. - Autosave dan status penyimpanan.

**Pengembangan berikutnya** - Backlinks. - Revision history. - Advanced
templates. - Knowledge graph jika memang dibutuhkan.

#### B. Tasks & Productivity

**MVP** - Create, read, update, delete task. - Subtasks. - Status:
`todo`, `in_progress`, `done`, `cancelled`. - Priority: `low`, `medium`,
`high`, `urgent`. - Due date. - Relasi task dengan project dan page. -
List view.

**Pengembangan berikutnya** - Kanban view. - Recurring tasks. -
Reminders dan notifikasi. - Calendar view.

#### C. Projects

**MVP** - Create, edit, archive, dan delete project. - Project
description. - Project status. - Project due date. - Project detail
page. - Daftar task terkait. - Notes terkait project.

**Pengembangan berikutnya** - Progress analytics. - Project templates. -
Milestones.

#### D. Databases

**MVP** - Custom database. - Custom properties. - Table view. - Record
CRUD. - Sorting dan filtering. - Validasi nilai berdasarkan tipe
property.

**Pengembangan berikutnya** - Board view. - Gallery view. - Grouping. -
Relation antar-database. - Formula dan rollup jika kebutuhan sudah
jelas.

#### E. Dashboard & Command Center

**MVP** - Today's tasks. - Overdue tasks. - Upcoming deadlines. - Active
projects. - Recently edited notes. - Quick capture. - Global command
palette.

Dashboard harus membaca data dari service/repository yang sama dengan
modul lain. Jangan menyimpan duplikasi data dashboard sebagai sumber
utama.

#### F. Search

**MVP** - Global search untuk title dan content notes. - Search task dan
project. - Search tags. - Highlight hasil pencarian. - Command palette
dengan shortcut `Cmd/Ctrl + K`.

**Pengembangan berikutnya** - Advanced filters. - Search berdasarkan
database properties. - Saved searches.

#### G. Backup & Settings

**MVP** - Full workspace export. - Full workspace restore. - Theme:
light, dark, system. - Storage monitoring. - Preferensi aplikasi.

### 2.2 Non-features MVP

Tidak termasuk dalam MVP: - Multi-user dan collaboration. - Cloud
synchronization. - Authentication/account. - Real-time collaboration. -
Public sharing. - Plugin marketplace. - AI assistant internal.

Fitur-fitur tersebut hanya dipertimbangkan setelah core application
stabil dan kebutuhan nyata sudah tervalidasi.

------------------------------------------------------------------------

## 3. Architecture

### 3.1 Architecture style

Gunakan **modular monolith** di frontend:

1.  UI tidak mengakses IndexedDB secara langsung.
2.  Semua perubahan data melewati application service/use case.
3.  Repository menjadi satu-satunya jalur akses persistence.
4.  Setiap domain memiliki tanggung jawab dan tipe data sendiri.
5.  Search index adalah derived data/cache, bukan sumber utama.
6.  Perubahan lintas entity menggunakan transaksi IndexedDB jika
    konsistensi data mengharuskannya.

### 3.2 Logical layers

``` text
Presentation Layer
  Dashboard / Notes / Tasks / Projects / Databases / Settings
                 |
                 v
Application Layer
  Services / Use Cases / Commands / Queries
                 |
                 v
Domain Modules
  Notes / Tasks / Projects / Databases / Attachments / Backup
                 |
                 v
Repository & Data Access Layer
  Repositories / Transactions / Migrations
                 |
                 v
Browser Platform
  IndexedDB / Blob / Service Worker / Web Crypto API
```

Search service menggunakan data yang diekstrak dari entity utama dan
membangun index yang dapat dibuat ulang.

### 3.3 Technology stack

  -----------------------------------------------------------------------
  Layer                   Technology              Purpose
  ----------------------- ----------------------- -----------------------
  Language                TypeScript              Strict typing

  Build                   Vite                    Development dan static
                                                  build

  UI                      Vanilla TypeScript      Tanpa framework pada
                                                  MVP

  Templating              lit-html                Rendering DOM
                                                  deklaratif, bukan
                                                  framework

  Rich text               Tiptap v3 (core MIT)    Editor headless; UI
                                                  dibuat sendiri

  Database                IndexedDB               Primary local storage

  DB wrapper              idb                     Promise-based IndexedDB
                                                  API

  Validation              Zod                     Runtime validation

  Search                  FlexSearch 0.8.x        Full-text search di
                                                  Web Worker

  Styling                 CSS Variables           Design tokens dan
                                                  theming

  ID                      `crypto.randomUUID()`   Entity identifiers

  Attachments             Blob via                Binary file storage
                          AttachmentStore         yang dapat diganti

  Offline                 vite-plugin-pwa         Asset caching dan
                          (Workbox)               offline app shell

  Unit test               Vitest                  Business logic

  Test database           fake-indexeddb          IndexedDB in-memory
                                                  untuk Vitest

  E2E test                Playwright              Browser workflows

  Lint                    ESLint                  Code quality

  Formatting              Prettier                Consistent formatting

  Backup archive          fflate                  ZIP export/import
  -----------------------------------------------------------------------

**Keputusan:** jangan menambahkan React, Vue, Next.js, backend, atau
database server pada MVP. Evaluasi ulang hanya jika kompleksitas UI atau
kebutuhan produk benar-benar membutuhkannya.

**Catatan stack (revisi 1):**

-   **lit-html** dipakai hanya sebagai lapisan templating (`html` +
    `render`), bukan framework. State dan alur data tetap dikelola
    service sendiri. Pola komponen ditetapkan di Phase 0 agar tabel
    dinamis, command palette, dan dashboard tidak ditulis dengan
    manipulasi DOM manual.
-   **Tiptap v3** bersifat headless: toolbar, bubble menu, dan kontrol
    tabel dibuat sendiri. Hanya gunakan extension berlisensi MIT;
    jangan memakai Pro extension atau layanan Conversion berbayar.
-   **Markdown import/export:** gunakan `@tiptap/markdown` jika
    lisensinya terverifikasi MIT pada awal Phase 2. Jika tidak, gunakan
    paket komunitas `tiptap-markdown` (MIT) atau serializer sendiri.
    Ini open item, lihat §18.
-   **FlexSearch 0.8.x** memiliki API berbeda dari 0.7; abaikan tutorial
    lama. MVP memakai Document index in-memory di Web Worker yang
    dibangun ulang saat startup. Index persisten tidak diperlukan pada
    MVP.
-   **idb** dipertahankan karena tipis dan sesuai dengan aturan
    repository sebagai satu-satunya jalur persistence.

------------------------------------------------------------------------

## 4. Database Design

### 4.1 Database name

`personal-workspace-db`

Gunakan satu database IndexedDB dengan object store terpisah berdasarkan
domain.

  Object store        Purpose
  ------------------- --------------------------------------------
  `workspaces`        Workspace metadata
  `pages`             Notes dan documents
  `tasks`             Tasks dan subtasks
  `projects`          Project metadata
  `databases`         Database definitions dan property schema
  `databaseRecords`   Database rows/records
  `databaseViews`     Table, board, gallery view configuration
  `attachments`       Metadata attachment (tanpa blob)
  `attachmentBlobs`   Isi biner attachment, key = attachment ID
  `revisions`         Page/document snapshots
  `settings`          User preferences
  `metadata`          Schema version, migration, backup metadata

### 4.2 General data conventions

-   Primary key menggunakan UUID.
-   Timestamp menggunakan epoch milliseconds.
-   Setiap entity utama memiliki `id`, `workspaceId`, `createdAt`, dan
    `updatedAt`.
-   Tambahkan index untuk query yang sering digunakan, misalnya
    `workspaceId`, `projectId`, `databaseId`, `updatedAt`, dan
    `dueDate`.
-   IndexedDB tidak menyediakan foreign-key constraints seperti
    relational database. Referential integrity harus dikelola oleh
    application layer.
-   Gunakan transaksi untuk operasi yang mengubah beberapa object store.
-   Kebijakan delete untuk setiap relasi ditetapkan di §4.6.
-   Setiap entity yang dapat diedit memiliki `rev` (revision counter)
    yang bertambah pada setiap write, untuk mendeteksi stale writes.
-   Boolean bukan key IndexedDB yang valid. `pinned` dan `archived`
    tidak di-index; filternya dilakukan di memory.
-   Field opsional yang kosong dihilangkan, bukan diisi `null`.
-   Due date pada MVP tanpa jam, disimpan sebagai awal hari waktu
    lokal.
-   Jangan memanggil `getAll()` pada store yang berisi Blob. Query
    daftar attachment hanya membaca store metadata.

### 4.3 Entity relationship

``` mermaid
erDiagram
    WORKSPACE ||--o{ PAGE : contains
    WORKSPACE ||--o{ PROJECT : contains
    WORKSPACE ||--o{ TASK : contains
    WORKSPACE ||--o{ DATABASE : contains

    PROJECT ||--o{ TASK : contains
    PROJECT ||--o{ PAGE : contains
    PAGE ||--o{ REVISION : has
    PAGE ||--o{ ATTACHMENT : references

    TASK ||--o{ TASK : parent
    DATABASE ||--o{ DATABASE_RECORD : contains
    DATABASE ||--o{ DATABASE_VIEW : has

    WORKSPACE {
        string id PK
        string name
        number createdAt
        number updatedAt
    }
    PAGE {
        string id PK
        string workspaceId FK
        string projectId FK
        string title
        json content
        string[] tags
        boolean pinned
        boolean archived
        number updatedAt
    }
    PROJECT {
        string id PK
        string workspaceId FK
        string name
        string status
        number createdAt
        number updatedAt
    }
    TASK {
        string id PK
        string workspaceId FK
        string projectId FK
        string pageId FK
        string parentTaskId FK
        string title
        string status
        string priority
        number dueDate
    }
    DATABASE {
        string id PK
        string workspaceId FK
        string name
        json properties
    }
    DATABASE_RECORD {
        string id PK
        string databaseId FK
        json values
    }
    DATABASE_VIEW {
        string id PK
        string databaseId FK
        string type
        json configuration
    }
```

Relasi di atas adalah relasi logis. Implementasi harus mengelola
konsistensinya di service/repository layer.

### 4.4 TypeScript domain models

``` typescript
import type { JSONContent } from "@tiptap/core";

type ID = string;
type Timestamp = number;

interface Workspace {
  id: ID;
  name: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

interface BaseEntity {
  id: ID;
  workspaceId: ID;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  rev: number; // bertambah setiap write; dipakai untuk stale-write check
}

interface Page extends BaseEntity {
  title: string;
  content: JSONContent;
  tags: string[];
  projectId?: ID;
  pinned: boolean;
  archived: boolean;
  schemaVersion: number;
}

type TaskStatus =
  | "todo"
  | "in_progress"
  | "done"
  | "cancelled";

type TaskPriority =
  | "low"
  | "medium"
  | "high"
  | "urgent";

interface Task extends BaseEntity {
  title: string;
  description?: string;
  status: TaskStatus;
  priority: TaskPriority;
  projectId?: ID;
  pageId?: ID;
  parentTaskId?: ID;
  dueDate?: Timestamp;
  completedAt?: Timestamp;
  position: number;
}

interface Project extends BaseEntity {
  name: string;
  description?: string;
  status: "active" | "on_hold" | "completed";
  archived: boolean;
  color?: string;
  startDate?: Timestamp;
  dueDate?: Timestamp;
}

type PropertyType =
  | "text"
  | "number"
  | "checkbox"
  | "date"
  | "select"
  | "multi_select"
  | "url";

interface DatabaseProperty {
  id: ID;
  name: string;
  type: PropertyType;
  options?: string[];
}

interface WorkspaceDatabase extends BaseEntity {
  name: string;
  properties: DatabaseProperty[];
}

interface DatabaseRecord extends BaseEntity {
  databaseId: ID;
  values: Record<ID, unknown>; // key = DatabaseProperty.id, bukan nama
  position: number;
}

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

interface DatabaseView extends BaseEntity {
  databaseId: ID;
  name: string;
  type: "table" | "board" | "gallery";
  filters: ViewFilter[];
  sorts: ViewSort[];
  groupBy?: string;
  visibleProperties: string[];
}

// Store `attachments`: metadata saja.
interface Attachment extends BaseEntity {
  pageId?: ID;
  projectId?: ID;
  name: string;
  mimeType: string;
  size: number;
}

// Store `attachmentBlobs`: key = Attachment.id.
interface AttachmentBlob {
  id: ID;
  blob: Blob;
}

// Satu-satunya jalur akses isi biner. Implementasi MVP: IndexedDB.
// Dapat diganti ke OPFS tanpa mengubah modul lain.
interface AttachmentStore {
  put(id: ID, blob: Blob): Promise<void>;
  get(id: ID): Promise<Blob | undefined>;
  delete(id: ID): Promise<void>;
}

// Store `revisions`: disiapkan sejak awal, UI revision history
// masuk pengembangan berikutnya.
interface Revision {
  id: ID;
  workspaceId: ID;
  pageId: ID;
  content: JSONContent;
  createdAt: Timestamp;
}

// Store `settings` dan `metadata`: key-value.
interface KeyValueEntry {
  key: string;
  value: unknown;
  updatedAt: Timestamp;
}
```

**Validation requirement:** `Record<ID, unknown>` tidak boleh
dianggap valid secara otomatis. Setiap record harus divalidasi
berdasarkan property schema database yang bersangkutan. Karena nilai
dikunci dengan ID property, mengganti nama property tidak mengubah
record.

### 4.5 Database view model

Satu database dapat memiliki beberapa view yang menggunakan record yang
sama.

MVP hanya mengimplementasikan Table view. Board dan Gallery masuk fase
berikutnya.

Contoh: - Project Tracker --- Table. - Project Board --- Board. -
Resource Gallery --- Gallery.

Konfigurasi view disimpan di object store `databaseViews`, bukan
dicampur dengan record.

### 4.6 Delete policy

  Yang dihapus        Relasi                      Kebijakan
  ------------------- --------------------------- -------------------------
  Project             Task, Page (`projectId`)    Detach: `projectId` dikosongkan
  Task (parent)       Subtask (`parentTaskId`)    Cascade, dengan konfirmasi
  Page                Task (`pageId`)             Detach: `pageId` dikosongkan
  Page                Revision                    Cascade
  Page                Attachment                  Detach, lalu dibersihkan GC
  Page                Internal link dari page lain  Link ditampilkan sebagai rusak
  Database            Record, View                Cascade, dengan konfirmasi
  Property database   Nilai pada record           Nilai property dihapus
  Workspace           Semua entity                Tidak dapat dihapus pada MVP

Setiap operasi cascade dan detach dijalankan dalam satu transaksi
multi-store. Archive tidak mengubah relasi apa pun.

------------------------------------------------------------------------

## 5. Functional Requirements

### 5.1 Global navigation

-   Sidebar berisi Dashboard, Notes, Tasks, Projects, Databases, dan
    Settings.
-   Sidebar dapat collapse pada layar kecil.
-   `Cmd/Ctrl + K` membuka command palette.
-   Command palette dapat membuat note/task/project, mencari workspace,
    dan berpindah halaman.
-   Navigasi harus dapat digunakan dengan keyboard.
-   Routing berbasis hash (`#/notes/:id`) agar berjalan di static
    hosting dan offline tanpa konfigurasi rewrite.

### 5.2 Notes

-   Create, edit, archive, restore, dan delete.
-   TipTap JSON menjadi source of truth.
-   HTML dibuat saat diperlukan untuk preview/export, bukan sebagai
    sumber data kedua yang harus disinkronkan.
-   Tags dapat diekstrak atau dikelola secara konsisten.
-   Attachment disimpan sebagai Blob di object store terpisah.
-   Konten menyimpan attachment ID, bukan Base64.
-   Internal links menggunakan ID entity, bukan hanya title yang dapat
    berubah. Diimplementasikan sebagai custom node Tiptap yang
    menyimpan `pageId`; title di-resolve saat render.
-   Gambar dan file memakai custom node Tiptap dengan atribut
    `attachmentId`. Paste/drop menyimpan Blob melalui `AttachmentStore`
    lebih dulu, lalu menyisipkan node.

### 5.3 Tasks

-   Task adalah entity tersendiri, bukan sekadar teks di dalam note.
-   Mendukung subtasks, satu tingkat saja. Subtask mewarisi project
    dari parent-nya.
-   Mendukung status, priority, due date, dan position.
-   Dapat dikaitkan dengan project dan page.
-   Perubahan status `done` dapat mengisi `completedAt`.
-   Penghapusan parent task harus mengikuti kebijakan yang jelas untuk
    subtasks.

### 5.4 Projects

-   Create, edit, archive, dan delete.
-   Status: active, on_hold, completed.
-   Dapat memiliki banyak task dan page.
-   Project detail menampilkan informasi dan relasi.
-   Penghapusan project tidak boleh menghapus task/page secara tidak
    sengaja.

### 5.5 Databases

-   Database memiliki property schema.
-   Record disimpan terpisah dari definisi database.
-   Setiap nilai divalidasi berdasarkan tipe property.
-   Table view mendukung create/edit/delete record.
-   Sorting dan filtering harus konsisten.
-   Perubahan property schema harus memiliki kebijakan migrasi nilai
    record.

### 5.6 Dashboard

-   Today's tasks.
-   Overdue tasks.
-   Upcoming deadlines.
-   Active projects.
-   Recently edited notes.
-   Quick capture.

### 5.7 Search

-   Global search notes, tasks, projects, dan database sesuai scope yang
    didukung.
-   Index dibangun dari data utama.
-   Index bersifat in-memory dan dibangun ulang pada setiap startup di
    Web Worker agar UI tidak terblokir.
-   Update index dilakukan setelah transaksi data berhasil.
-   Search index tidak boleh menjadi satu-satunya tempat data disimpan.

------------------------------------------------------------------------

## 6. Persistence, Autosave & Data Integrity

### 6.1 Autosave workflow

``` mermaid
flowchart TD
    A[User changes content] --> B[Mark entity dirty]
    B --> C[Debounce 500ms]
    C --> D[Queue save per entity]
    D --> E[Validate data]
    E --> F[IndexedDB transaction]
    F --> G{Success?}
    G -->|Yes| H[Update derived search index]
    H --> I[Show Saved]
    G -->|No| J[Keep dirty state]
    J --> K[Retry with backoff]
    K --> D
```

### 6.2 Autosave rules

-   Debounce awal: 500 ms, dapat disesuaikan melalui pengujian.
-   Save harus serial per entity agar operasi lama tidak menimpa
    perubahan baru.
-   Gunakan field `rev` pada entity untuk mendeteksi stale writes:
    write ditolak jika `rev` di database lebih baru dari yang dibaca.
-   Dirty state hanya dihapus setelah transaksi berhasil.
-   Save failure harus terlihat oleh pengguna.
-   Retry harus menggunakan backoff dan batas percobaan yang wajar.
-   Flush ketika pengguna berpindah entity/halaman.
-   Jangan mengandalkan `beforeunload` atau `pagehide` sebagai jaminan
    penyimpanan.
-   Banyak tab: write dari tab dengan data usang ditolak lewat `rev`
    dan pengguna ditawari muat ulang. Perubahan disiarkan ke tab lain
    dengan `BroadcastChannel`.

### 6.3 Save states

UI harus dapat menunjukkan: - Saving... - Saved. - Unsaved changes. -
Save failed.

### 6.4 Attachment lifecycle

-   File disimpan sebagai Blob melalui interface `AttachmentStore`
    (§4.4). Metadata dan blob berada di store terpisah.
-   Implementasi MVP memakai IndexedDB. Safari memiliki riwayat bug
    penyimpanan Blob di IndexedDB, sehingga implementasi OPFS harus
    dapat dipasang tanpa mengubah modul lain jika pengujian Safari
    gagal.
-   Setelah menulis blob, baca kembali untuk memverifikasi; jika gagal,
    tampilkan error dan jangan menyisipkan node ke editor.
-   Jangan menimpa blob pada key yang sama. Penggantian file membuat
    attachment ID baru.
-   Konten editor menyimpan attachment ID.
-   Resolver internal menghasilkan object URL untuk ditampilkan.
-   Object URL harus di-revoke ketika tidak lagi digunakan.
-   Hapus attachment yang tidak direferensikan melalui
    garbage-collection routine yang aman: hanya attachment tanpa
    referensi yang berumur lebih dari 24 jam, agar unggahan baru dan
    undo tidak terhapus.
-   Validasi MIME type, ukuran file, dan file extension. Batas awal 25
    MB per file.
-   Jangan menganggap MIME type dari browser sebagai bukti keamanan
    file.

------------------------------------------------------------------------

## 7. Backup & Restore

### 7.1 Backup format

Gunakan ZIP archive:

``` text
workspace-backup.zip
├── manifest.json
├── data/
│   ├── workspaces.json
│   ├── pages.json
│   ├── tasks.json
│   ├── projects.json
│   ├── databases.json
│   ├── database-records.json
│   ├── database-views.json
│   ├── attachments.json
│   ├── revisions.json
│   └── settings.json
└── attachments/
    ├── <attachment-id>
    └── <attachment-id>
```

`attachments.json` berisi metadata attachment. File blob dinamai dengan
ID attachment, bukan nama file asli. Store `metadata` tidak di-backup
dan dibuat ulang saat restore.

Manifest minimal: - Application version. - Backup format version. -
Database schema version. - Backup timestamp. - Attachment manifest. -
Entity counts.

### 7.2 Restore workflow

1.  User memilih backup file.
2.  Validasi ZIP dan manifest.
3.  Validasi format, ukuran, dan data.
4.  Tampilkan preview jumlah entity dan attachment.
5.  Minta konfirmasi.
6.  Restore melalui transaction/batched import strategy.
7.  Verifikasi relasi dan attachment references.
8.  Rebuild search index.
9.  Tampilkan hasil restore.

Untuk dataset besar, jangan memaksakan satu transaksi yang terlalu
besar. Gunakan staged import dengan recovery strategy yang jelas.

### 7.3 Backup policy

-   Sediakan export manual.
-   Tampilkan waktu backup terakhir jika tersedia.
-   Berikan pengingat backup.
-   Jangan mengklaim backup otomatis ke file lokal dapat berjalan tanpa
    interaksi pengguna.
-   Backup harus mencakup seluruh entity dan attachment yang diperlukan
    untuk pemulihan.

------------------------------------------------------------------------

## 8. Offline & PWA

### Requirements

-   Vite digunakan untuk development dan build.
-   Production menggunakan static hosting atau static web server.
-   Service Worker dibuat dengan `vite-plugin-pwa` (Workbox) dan
    melakukan precache app shell dan aset penting.
-   Precache default hanya mencakup JS, CSS, dan HTML. Tambahkan font,
    ikon, dan gambar UI secara eksplisit ke `globPatterns`.
-   Gunakan mode update **prompt**, bukan `autoUpdate`: versi baru
    hanya aktif setelah pengguna menyetujui dan autosave sudah
    di-flush, agar kode lama tidak berjalan di atas schema baru.
-   Dependency runtime harus dibundel secara lokal, bukan bergantung
    pada CDN.
-   Core features harus tersedia offline setelah initial load dan cache
    selesai.
-   Berikan UI yang jelas ketika aplikasi sedang offline atau update
    tersedia.

**Catatan:** membuka `index.html` melalui `file://` bukan target
production yang disarankan. Gunakan `npm run dev` saat development dan
static hosting saat production.

### Storage durability

IndexedDB dapat hilang ketika browser data dibersihkan atau profil
browser dihapus. Selain itu, Safari (iOS, iPadOS, macOS) menghapus
seluruh script-writable storage sebuah situs setelah 7 hari pemakaian
Safari tanpa interaksi dengan situs tersebut. PWA yang di-install ke
home screen dilaporkan dikecualikan, tetapi hal ini tidak
didokumentasikan resmi oleh Apple dan harus diuji di perangkat nyata.

Requirements:

-   Panggil `navigator.storage.persist()` pada setiap startup dan
    simpan hasil `navigator.storage.persisted()`.
-   Tampilkan status di Settings: persistent atau best-effort, serta
    pemakaian storage dari `navigator.storage.estimate()`.
-   Jika storage tidak persistent, tampilkan ajakan install PWA dan
    pengingat backup yang lebih sering.
-   Di Safari, ajakan install PWA ditampilkan sejak penggunaan pertama.
-   Semua mekanisme di atas bukan pengganti backup.

------------------------------------------------------------------------

## 9. Security & Reliability

  Risk                     Mitigation
  ------------------------ -------------------------------------
  XSS dari imported HTML   HTML sanitization
  Unsafe URL               Protocol allowlist
  Invalid import           Runtime schema validation
  Oversized file           File size limits
  Corrupt data             Backup dan recovery
  Storage quota            Estimate dan persist request
  Lost update              Serialized save dan revision checks
  Broken attachment        Reference integrity check
  Sensitive local data     Optional encryption

### Encryption --- future feature

Jika ditambahkan: - Gunakan Web Crypto API. - Gunakan AES-GCM. - Derive
key dari passphrase dengan PBKDF2 atau implementasi Argon2id yang
teruji. - Jangan menyimpan passphrase. - Enkripsi attachment dan backup
jika fitur encryption aktif. - Jelaskan risiko kehilangan passphrase. -
Rancang key derivation, salt, nonce/IV, dan format encrypted backup
secara eksplisit.

Encryption bukan bagian MVP.

------------------------------------------------------------------------

## 10. Project Structure

``` text
personal-workspace/
├── public/
│   ├── icons/
│   └── favicon.svg
│
├── src/
│   ├── main.ts
│   │
│   ├── app/
│   │   ├── bootstrap.ts
│   │   ├── router.ts
│   │   └── shell.ts
│   │
│   ├── core/
│   │   ├── errors/
│   │   ├── events/
│   │   ├── types/
│   │   └── utilities/
│   │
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
│   │   └── settings/
│   │
│   ├── infrastructure/
│   │   ├── database/
│   │   │   ├── db.ts
│   │   │   ├── schema.ts
│   │   │   ├── migrations/
│   │   │   └── repositories/
│   │   ├── search/
│   │   ├── storage/
│   │   └── pwa/
│   │
│   ├── shared/
│   │   └── components/
│   │
│   └── styles/
│       ├── tokens.css
│       ├── global.css
│       ├── components.css
│       └── shell.css
│
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── fixtures/
│   └── e2e/
│
├── index.html
├── package.json
├── tsconfig.json
├── eslint.config.js
├── vite.config.ts
├── vitest.config.ts
└── playwright.config.ts
```

Interface repository berada di `modules/*/model/`; implementasinya di
`infrastructure/database/repositories/`. `manifest.webmanifest`
dihasilkan oleh `vite-plugin-pwa`. Modul lain hanya diakses lewat
`index.ts` modul tersebut.

### Code organization rules

-   `modules`: feature-specific UI dan business logic.
-   `core`: shared domain primitives, errors, dan utilities.
-   `infrastructure`: browser APIs, database, search implementation,
    PWA.
-   `shared`: reusable UI components dan styles.
-   `tests`: unit, integration, dan E2E tests.

Hindari file besar yang mencampur UI, business logic, dan persistence.

------------------------------------------------------------------------

## 11. Development Roadmap

Estimasi berikut untuk satu developer dan merupakan perkiraan
engineering, bukan komitmen deadline.

  Phase       Scope                                Estimate
  ----------- --------------------------- -----------------
  0           Foundation                          3--4 hari
  1           Core Workspace                      4--6 hari
  2           Notes Engine                       7--10 hari
  3           Tasks & Projects                    5--7 hari
  4           Database Engine                     5--8 hari
  5           Global Search & Dashboard           3--5 hari
  6           Backup & PWA                        4--6 hari
  7           QA & Optimization                   4--6 hari
  **Total**                                 **35--52 hari**

### Phase 0 --- Foundation

**Deliverables** - Vite + TypeScript setup. - Strict TypeScript
configuration. - ESLint dan Prettier. - IndexedDB initialization. -
Object store schema. - Migration framework. - Runtime validation. -
Global error handling. - Design tokens dan base layout. - Pola
rendering lit-html dan konvensi komponen. - Interface
`AttachmentStore` dengan implementasi IndexedDB. - Test harness Vitest
+ `fake-indexeddb`.

**Acceptance criteria** - Aplikasi dapat dijalankan dan di-build. -
Database dapat dibuat dan dibuka. - Migration awal berhasil. -
Repository dapat melakukan operasi dasar. - Error persistence
ditangani. - Stale write ditolak berdasarkan `rev`. - Satu komponen
contoh dirender dengan pola lit-html yang disepakati.

### Phase 1 --- Core Workspace

**Deliverables** - Workspace initialization. - Sidebar dan navigation. -
Dashboard shell. - Settings shell. - Local state management. - Theme
preferences. - Request persistent storage saat startup dan tampilan
statusnya di Settings.

**Acceptance criteria** - Workspace default dibuat saat first run. -
Navigation bekerja. - Preferensi tetap tersimpan setelah refresh. -
Layout responsive dasar tersedia.

### Phase 2 --- Notes Engine

**Deliverables** - Tiptap v3 integration. - Toolbar, bubble menu, dan
kontrol tabel buatan sendiri. - Create/edit/delete/archive notes. - Autosave. - Tags dan pin. - Attachment service. - Markdown/HTML
import-export (lisensi paket Markdown diverifikasi lebih dulu). -
Custom node gambar/file ber-`attachmentId`. - Custom node internal
link ber-`pageId`. - Basic note templates.

**Acceptance criteria** - Konten tetap tersimpan setelah refresh. - Save
failure tidak menghapus dirty state. - Attachment dapat dibuka
kembali. - Export Markdown dapat dibaca editor lain. - Note dapat
dihubungkan dengan project. - Internal link tetap benar setelah note
tujuan diganti judulnya. - Simpan dan buka attachment lulus di Safari
(termasuk iOS); jika tidak, pasang implementasi OPFS.

### Phase 3 --- Tasks & Projects

**Deliverables** - Task CRUD. - Subtasks. - Status dan priority. - Due
dates. - Project CRUD. - Task-project relationship. - Project detail
page. - Project-related notes.

**Acceptance criteria** - Task dapat dibuat dan diedit. - Subtasks
bekerja. - Perubahan status tersimpan. - Task tampil di project
terkait. - Penghapusan project mengikuti kebijakan relasi.

### Phase 4 --- Database Engine

**Deliverables** - Database definition. - Property schema builder. -
Record CRUD. - Dynamic table. - Sorting dan filtering. - Database view
configuration.

**Acceptance criteria** - Database dapat dibuat. - Property dapat
ditambahkan. - Nilai record divalidasi. - Record dapat dibuat, diedit,
dan dihapus. - Schema change tidak merusak record yang ada.

### Phase 5 --- Global Search & Dashboard

**Deliverables** - FlexSearch 0.8 Document index di Web Worker. - Global search. - Search
result highlighting. - Command palette. - Today's tasks. - Overdue
tasks. - Upcoming deadlines. - Active projects. - Recent notes.

**Acceptance criteria** - Search menemukan entity sesuai scope. - Index
dapat dibangun ulang. - Index diperbarui setelah save sukses. -
Dashboard menampilkan data aktual. - Command palette dapat membuka dan
membuat entity.

### Phase 6 --- Backup & PWA

**Deliverables** - Full workspace ZIP export. - Restore validation. -
Attachment packaging. - Service Worker via vite-plugin-pwa (mode
prompt). - App shell precache termasuk font dan ikon. - Ajakan install
PWA. - Offline
handling. - Storage monitoring.

**Acceptance criteria** - Backup memuat seluruh entity dan attachment. -
Restore memvalidasi data sebelum mengubah database. - Relasi tetap
konsisten setelah restore. - Core application dapat digunakan offline
setelah cache tersedia. - Storage warning ditampilkan ketika diperlukan. -
Update aplikasi hanya aktif setelah disetujui pengguna. - Data masih
ada di PWA ter-install pada iOS setelah lebih dari 7 hari tidak
dibuka.

### Phase 7 --- QA & Optimization

**Deliverables** - Unit tests. - Integration tests. - E2E tests. -
Migration tests. - Performance tests. - Security review. - Responsive
polish. - Release candidate.

**Acceptance criteria** - Tidak ada critical failure dalam core
workflows. - Concurrent save test tidak menghasilkan lost update. -
Import/export dan restore diuji. - Offline workflow diuji. - Browser
compatibility diuji.

------------------------------------------------------------------------

## 12. Non-functional Requirements

Target awal yang harus dibuktikan dengan benchmark:

  Parameter           Target
  ------------------- -------------------------------------------------
  Initial app load    \< 2 detik pada reference device
  Search              \< 200 ms pada test dataset
  Save operation      Normalnya \< 500 ms
  UI responsiveness   Tidak blocking saat indexing
  Offline             Core features tersedia setelah cache awal
  Mobile              Responsive mulai 360 px
  Accessibility       Keyboard navigation dan semantic controls
  Data integrity      Tidak ada lost update pada concurrent save test
  Browser             Chrome, Edge, Firefox, Safari versi modern

Target performa bukan jaminan universal. Catat ukuran dataset dan
perangkat referensi dalam hasil benchmark.

------------------------------------------------------------------------

## 13. Testing Strategy

### Unit tests

-   Domain validation.
-   Task status transitions.
-   Database property validation.
-   Search text extraction.
-   Backup manifest validation.
-   Migration functions.

### Integration tests

Dijalankan di Vitest dengan `fake-indexeddb`. Perilaku khusus browser
(Blob di Safari, service worker, persistence) diuji lewat Playwright
dan perangkat nyata, bukan lewat `fake-indexeddb`.

-   Repository CRUD.
-   Multi-store IndexedDB transactions.
-   Autosave queue.
-   Attachment lifecycle.
-   Search index rebuild.
-   Import/restore consistency.

### E2E tests

-   First-run workspace initialization.
-   Create/edit note dan refresh.
-   Create task dan assign project.
-   Create database dan record.
-   Global search.
-   Export dan restore backup.
-   Offline app workflow.

### Data integrity tests

-   Simulate save failures.
-   Simulate concurrent updates.
-   Simulate malformed import.
-   Simulate missing attachment.
-   Test database migration dari versi sebelumnya.
-   Test deletion policy (§4.6) untuk entity berelasi.
-   Simulate attachment write failure dan blob yang tidak terbaca.

------------------------------------------------------------------------

## 14. MVP Release Checklist

Diperiksa 2026-12-25 pada 1.0.0-rc.1. Setiap butir dijaga E2E test yang
lulus di Chromium, Firefox, dan WebKit; `core-flow.app.spec.ts`
menjalankan alur intinya dari awal sampai dipulihkan di perangkat lain.
Pengujian di perangkat Apple dan Android sungguhan masih terbuka (lihat
`IMPLEMENTATION_PLAN.md` §13).

### Workspace

Test: startup, navigation, dashboard.

-   [x] Workspace dapat dibuat dan dibuka.
-   [x] Sidebar dan navigation bekerja.
-   [x] Dashboard menampilkan informasi aktual.

### Notes

Test: notes, projects.

-   [x] Rich text editor berjalan.
-   [x] Autosave tidak kehilangan perubahan.
-   [x] Attachment tersimpan dan dapat dibuka.
-   [x] Notes dapat dihubungkan dengan project.

### Tasks & Projects

Test: tasks, projects.

-   [x] Task CRUD berjalan.
-   [x] Subtasks dan due date bekerja.
-   [x] Task dapat dikaitkan dengan project.
-   [x] Project menampilkan daftar task.

### Databases

Test: databases, database-grid.

-   [x] Custom database dapat dibuat.
-   [x] Custom property dapat ditambahkan.
-   [x] Record dapat dibuat dan diedit.
-   [x] Sorting dan filtering bekerja.

### Search & Backup

Test: search, backup.

-   [x] Global search menemukan notes dan tasks.
-   [x] Command palette bekerja.
-   [x] Full backup dapat diekspor.
-   [x] Backup dapat direstore tanpa kehilangan relasi.

### Reliability

Test: pwa, startup; migrasi di `schema-fixtures.test.ts`.

-   [x] Aplikasi dapat digunakan offline setelah cache tersedia.
-   [x] Data tetap ada setelah refresh.
-   [x] Migration berhasil diuji.
-   [x] Tidak ada critical error pada E2E test.

------------------------------------------------------------------------

## 15. Architecture Decisions to Lock

  Decision         Baseline
  ---------------- ------------------------------
  Architecture     Modular monolith
  Frontend         Vanilla TypeScript + lit-html
  Framework        No framework initially
  Database         Single IndexedDB database
  Editor           Tiptap v3 (extension MIT)
  Search           FlexSearch 0.8, in-memory
  Data format      TipTap JSON / typed entities
  Attachments      Blob via AttachmentStore
  Offline          PWA (vite-plugin-pwa, prompt)
  Backup           ZIP archive
  Workspace        Single workspace initially
  Authentication   None
  Cloud            None
  Sync             None

### Additional design decisions

1.  Page dan Task adalah entity berbeda.
2.  Database record memiliki schema sendiri.
3.  Workspace memiliki ID sejak awal meskipun MVP hanya mendukung satu
    workspace.
4.  Database view configuration disimpan terpisah di `databaseViews`.
5.  Search index dapat dibangun ulang.
6.  HTML merupakan output/derived format, bukan source of truth.
7.  Referential integrity dikelola oleh application layer.
8.  Backup dan restore merupakan bagian MVP, bukan fitur tambahan yang
    ditunda.
9.  lit-html adalah lapisan templating, bukan framework; tidak ada
    state management pihak ketiga.
10. Isi biner attachment hanya diakses melalui `AttachmentStore`.
11. Persistent storage diminta pada setiap startup; statusnya terlihat
    oleh pengguna.
12. Update service worker memakai mode prompt.
13. Delete policy mengikuti tabel §4.6.
14. Routing berbasis hash.
15. Subtask hanya satu tingkat.
16. Nilai record database dikunci dengan ID property.
17. Due date tanpa jam pada MVP.

------------------------------------------------------------------------

## 16. Recommended Implementation Order

Jangan memulai dari dashboard atau visual UI sebelum data foundation
siap.

Urutan implementasi:

1.  **Database foundation:** IndexedDB, schema, migrations,
    repositories, validation.
2.  **Core application:** routing, navigation, layout, state management.
3.  **Notes engine:** TipTap, autosave, attachments, recovery.
4.  **Productivity engine:** tasks, projects, database records.
5.  **Workspace experience:** dashboard, search, command palette, views.
6.  **Production readiness:** backup, PWA, security, testing,
    optimization.

Selesaikan satu modul secara end-to-end sebelum berpindah ke modul
berikutnya. Contohnya, Notes harus bisa dibuat, disimpan, dicari,
diekspor, dan dipulihkan sebelum pengembangan Tasks dimulai.

------------------------------------------------------------------------

## 17. Immediate Next Steps

Tiga dokumen teknis pendamping sudah dibuat dan menjadi acuan detail:

1.  `ARCHITECTURE.md` --- keputusan arsitektur, dependency, layer, dan
    aturan kode.
2.  `DATABASE_SCHEMA.md` --- entity, object store, index, relasi, dan
    migration policy.
3.  `IMPLEMENTATION_PLAN.md` --- urutan development, struktur file, task
    breakdown, dan acceptance criteria.

Jika dokumen ini dan dokumen pendamping berbeda pada hal detail,
dokumen pendamping yang berlaku. Langkah berikutnya adalah memulai
Phase 0 dari task 0.1 di `IMPLEMENTATION_PLAN.md`.

Dokumen ini menjadi baseline produk. Perubahan scope atau keputusan
arsitektur selanjutnya harus dicatat agar implementasi tetap konsisten.

------------------------------------------------------------------------

## 18. Revision Log & Open Items

### Revisi 1 --- penyesuaian pasca riset

  Area                Perubahan
  ------------------- -------------------------------------------------
  UI                  Tambah lit-html sebagai lapisan templating
  Editor              Tiptap v3; UI editor dan custom node dibuat sendiri
  Attachments         Metadata dan blob dipisah; interface `AttachmentStore`
  Search              FlexSearch 0.8, in-memory, di Web Worker
  PWA                 vite-plugin-pwa, mode prompt, `globPatterns` eksplisit
  Storage             `persist()` tiap startup; penanganan eviction Safari
  Data model          `rev`, `Workspace`, `Revision`, `KeyValueEntry`,
                      `Project.archived`, `Attachment.pageId`,
                      `DatabaseView extends BaseEntity`
  Delete policy       Ditetapkan di §4.6
  Testing             fake-indexeddb untuk integration test
  Estimasi            Phase 0: 3--4 hari; Phase 2: 7--10 hari; total 35--52

### Revisi 2 --- sinkronisasi dengan dokumen pendamping

  Area                Perubahan
  ------------------- -------------------------------------------------
  Routing             Berbasis hash
  Tasks               Subtask satu tingkat, mewarisi project parent
  Databases           Nilai record dikunci ID property; `ViewFilter` dan
                      `ViewSort` bertipe
  Konvensi data       Boolean tidak di-index; due date tanpa jam
  Attachments         Batas 25 MB; GC setelah 24 jam tanpa referensi
  Banyak tab          Penolakan lewat `rev` dan `BroadcastChannel`
  Backup              `attachments.json`; blob dinamai ID attachment
  Struktur proyek     Disamakan dengan `IMPLEMENTATION_PLAN.md`

### Open items

1.  **Lisensi `@tiptap/markdown`** belum terverifikasi. Periksa di awal
    Phase 2; fallback `tiptap-markdown` atau serializer sendiri.
2.  **Pengecualian eviction 7 hari untuk PWA ter-install di iOS** belum
    terkonfirmasi dari dokumentasi resmi. Uji di perangkat nyata pada
    Phase 6.
3.  **Blob di IndexedDB pada Safari**: putuskan IndexedDB atau OPFS
    berdasarkan hasil uji Phase 2.
4.  **API FlexSearch 0.8**: baca migration guide 0.8.0 sebelum Phase 5.
