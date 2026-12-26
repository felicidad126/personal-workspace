import { z } from "@/core/validation";
import { idSchema, type StoreName } from "@/core/types";

/** Dinaikkan bila server dan aplikasi versi lama tidak dapat lagi saling memahami. */
export const SYNC_PROTOCOL = 1;

export const PROTOCOL_HEADER = "x-workspace-protocol";
export const DEVICE_HEADER = "x-workspace-device";

/** Database catatan sinkronisasi, yang hanya ada di perangkat yang terhubung ke server. */
export const SYNC_DATABASE_NAME = "personal-workspace-sync";

/** Entri `metadata` yang menandai data ini milik catatan sinkronisasi perangkat ini. */
export const SYNC_LINK_KEY = "syncLink";

/** Jarak tanda bahwa sambungan `events` masih hidup. */
export const HEARTBEAT_MS = 25_000;

/**
 * Store yang isinya sama di semua perangkat. `workspaces` hanya berisi nama yang selalu sama,
 * `settings` adalah preferensi per perangkat, dan isi lampiran dikirim terpisah.
 */
export const SYNC_STORES = [
  "pages",
  "tasks",
  "projects",
  "databases",
  "databaseRecords",
  "databaseViews",
  "attachments",
  "revisions",
] as const satisfies readonly StoreName[];
export type SyncStore = (typeof SYNC_STORES)[number];

export const isSyncStore = (store: string): store is SyncStore =>
  (SYNC_STORES as readonly string[]).includes(store);

const seqSchema = z.number().int().nonnegative();
const storeSchema = z.enum(SYNC_STORES);
/** Isinya diperiksa dengan skema store-nya; `null` berarti record itu dihapus. */
const rowSchema = z.record(z.string(), z.unknown()).nullable();

/** Satu record di server. `seq` naik setiap kali record mana pun berubah. */
export const remoteChangeSchema = z.object({
  store: storeSchema,
  key: idSchema,
  seq: seqSchema,
  row: rowSchema,
});
export type RemoteChange = z.infer<typeof remoteChangeSchema>;

export const pullReplySchema = z.object({
  /** Berganti bila data server dimulai dari awal lagi. */
  serverId: z.string(),
  /** Nilai `since` untuk permintaan berikutnya. */
  seq: seqSchema,
  changes: z.array(remoteChangeSchema),
  hasMore: z.boolean(),
  /** Backup otomatis terakhir di server. */
  lastBackupAt: z.number().optional(),
});
export type PullReply = z.infer<typeof pullReplySchema>;

export const pushRequestSchema = z.object({
  changes: z.array(
    z.object({
      store: storeSchema,
      key: idSchema,
      /** `seq` versi yang diubah, atau 0 bila record ini belum pernah ada di server. */
      base: seqSchema,
      row: rowSchema,
    }),
  ),
  /** Tidak menyimpan apa pun bila ada satu saja yang ditolak. */
  isAtomic: z.boolean().optional(),
});
export type PushRequest = z.infer<typeof pushRequestSchema>;
export type PushChange = PushRequest["changes"][number];

export const pushResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("saved"), seq: seqSchema }),
  /** Versi di server bukan `base`. */
  z.object({
    status: z.literal("conflict"),
    seq: seqSchema,
    row: rowSchema,
    /** Versi itu dikirim perangkat ini sendiri, tetapi jawabannya tidak pernah sampai. */
    isOwn: z.boolean(),
  }),
  z.object({ status: z.literal("invalid"), message: z.string() }),
]);
export type PushResult = z.infer<typeof pushResultSchema>;

export const pushReplySchema = z.object({
  serverId: z.string(),
  results: z.array(pushResultSchema),
});
export type PushReply = z.infer<typeof pushReplySchema>;

export const sessionReplySchema = z.object({
  protocol: z.number().int(),
  isSignedIn: z.boolean(),
});
export type SessionReply = z.infer<typeof sessionReplySchema>;
