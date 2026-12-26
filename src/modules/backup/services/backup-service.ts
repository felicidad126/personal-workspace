import type { DomainEvent, EventBus } from "@/core/events";
import type { Timestamp } from "@/core/types";
import { createStore, DAY_MS, systemClock, type Clock } from "@/core/utilities";
import type { BackupStore, RecordCounts } from "../model/backup-format";
import type {
  BackupStorage,
  CreatedBackup,
  OnProgress,
  OpenedBackup,
} from "../model/backup-storage";
import { isBackupDue } from "../model/reminder";
import { checkIntegrity, type IntegrityReport, type WorkspaceRows } from "./integrity";

const LAST_BACKUP_KEY = "lastBackupAt";
const SNOOZED_UNTIL_KEY = "backupReminderSnoozedUntil";

/** Bagian store metadata yang diperlukan modul ini. */
interface Metadata {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

export interface BackupServiceDeps {
  storage: BackupStorage<WorkspaceRows>;
  metadata: Metadata;
  events: EventBus<DomainEvent>;
  appVersion: string;
  /** Saat data mulai ada, untuk mengingatkan pengguna yang belum pernah membuat backup. */
  workspaceCreatedAt: Timestamp;
  /** Data ini juga dipakai perangkat lain, jadi memulihkan backup mengganti semuanya. */
  isShared?: boolean;
  /** Menulis perubahan yang masih tertunda agar ikut dicadangkan. */
  savePending: () => Promise<unknown>;
  clock?: Clock;
}

interface BackupState {
  /** `undefined` bila belum pernah, atau sebelum `load` selesai. */
  lastBackupAt: Timestamp | undefined;
  isCreating: boolean;
  progress: number | undefined;
}

const SAVED_EVENTS = {
  pages: "page.saved",
  tasks: "task.saved",
} as const satisfies Partial<Record<BackupStore, DomainEvent["type"]>>;

/** Data yang dibuat pengguna; workspace dan pengaturan selalu ada. */
const USER_STORES = ["pages", "tasks", "projects", "databases"] as const;

export class BackupService {
  readonly #deps: BackupServiceDeps;
  readonly #clock: Clock;
  readonly #state = createStore<BackupState>({
    lastBackupAt: undefined,
    isCreating: false,
    progress: undefined,
  });
  #creating: Promise<CreatedBackup> | undefined;
  #isRestoring = false;

  constructor(deps: BackupServiceDeps) {
    this.#deps = deps;
    this.#clock = deps.clock ?? systemClock;
  }

  get state(): BackupState {
    return this.#state.get();
  }

  get isShared(): boolean {
    return this.#deps.isShared ?? false;
  }

  /** Termasuk selama `workspace.restored` diterbitkan di tab ini. */
  get isRestoring(): boolean {
    return this.#isRestoring;
  }

  subscribe(listener: () => void): () => void {
    return this.#state.subscribe(listener);
  }

  /** Memuat waktu backup terakhir, yang bisa berasal dari tab lain. */
  async load(): Promise<void> {
    this.#state.set({ lastBackupAt: await this.#timestamp(LAST_BACKUP_KEY) });
  }

  /** Membuat satu file berisi seluruh workspace. Permintaan yang bersamaan digabung. */
  create(): Promise<CreatedBackup> {
    this.#creating ??= this.#create().finally(() => {
      this.#creating = undefined;
      this.#state.set({ isCreating: false, progress: undefined });
    });
    return this.#creating;
  }

  /** Selesai setelah backup yang sedang dibuat berakhir, berhasil atau tidak. */
  async whenIdle(): Promise<void> {
    await this.#creating?.catch(() => undefined);
  }

  open(file: Blob, onProgress: OnProgress): Promise<OpenedBackup> {
    return this.#deps.storage.open(file, onProgress);
  }

  count(): Promise<RecordCounts> {
    return this.#deps.storage.count();
  }

  hasUserData = (counts: RecordCounts): boolean =>
    USER_STORES.some((store) => counts[store] > 0);

  /** Mengganti seluruh data. Setelah selesai, semua tab harus memuat ulang aplikasi. */
  async restore(backup: OpenedBackup, onProgress: OnProgress): Promise<void> {
    const metadata = { [LAST_BACKUP_KEY]: backup.manifest.createdAt };
    this.#isRestoring = true;
    try {
      await this.#deps.storage.restore(backup, metadata, onProgress);
      this.#deps.events.publish({ type: "workspace.restored" });
    } finally {
      this.#isRestoring = false;
    }
  }

  discardInterruptedRestore(): Promise<void> {
    return this.#deps.storage.discardInterruptedRestore();
  }

  async checkIntegrity(): Promise<IntegrityReport> {
    await this.#deps.savePending();
    return checkIntegrity(await this.#deps.storage.readAll());
  }

  /** Melepas link rusak di laporan, lalu memeriksa ulang. */
  async repair({ repairable }: IntegrityReport): Promise<IntegrityReport> {
    for (const { store, id } of await this.#deps.storage.detach(repairable)) {
      if (store === "pages" || store === "tasks") {
        this.#deps.events.publish({ type: SAVED_EVENTS[store], id });
      }
    }
    return this.checkIntegrity();
  }

  /** Membaca metadata terbaru, karena tab lain bisa baru saja membuat backup. */
  async isReminderDue(reminderDays: number, isPersisted: boolean): Promise<boolean> {
    await this.load();
    const isDue = isBackupDue({
      reminderDays,
      isPersisted,
      since: this.state.lastBackupAt ?? this.#deps.workspaceCreatedAt,
      snoozedUntil: (await this.#timestamp(SNOOZED_UNTIL_KEY)) ?? 0,
      now: this.#clock(),
    });
    return isDue && this.hasUserData(await this.count());
  }

  /** Menunda pengingat sampai besok. */
  snoozeReminder(): Promise<void> {
    return this.#deps.metadata.set(SNOOZED_UNTIL_KEY, this.#clock() + DAY_MS);
  }

  async #create(): Promise<CreatedBackup> {
    const { storage, metadata, appVersion, savePending } = this.#deps;
    this.#state.set({ isCreating: true });
    await savePending();
    const createdAt = this.#clock();
    const backup = await storage.create({ appVersion, createdAt }, (progress) => {
      this.#state.set({ progress });
    });
    await metadata.set(LAST_BACKUP_KEY, createdAt);
    this.#state.set({ lastBackupAt: createdAt });
    return backup;
  }

  async #timestamp(key: string): Promise<Timestamp | undefined> {
    const value = await this.#deps.metadata.get(key);
    return typeof value === "number" ? value : undefined;
  }
}
