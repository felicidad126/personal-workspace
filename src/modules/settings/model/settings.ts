import { z } from "@/core/validation";

export const themeSchema = z.enum(["system", "light", "dark"]);
export type Theme = z.infer<typeof themeSchema>;

export const BACKUP_REMINDER_DAYS = [7, 14, 30, 0] as const;
export type BackupReminderDays = (typeof BACKUP_REMINDER_DAYS)[number];

/**
 * Preferensi di store `settings`, satu entry per field. Nilai yang hilang atau rusak kembali
 * ke default: preferensi yang tidak terbaca tidak boleh menghalangi aplikasi dibuka.
 */
export const settingsSchema = z.object({
  theme: themeSchema.catch("system"),
  sidebarCollapsed: z.boolean().catch(false),
  /** Halaman yang isinya sedang dibuka di sidebar. */
  expandedPages: z.array(z.string()).catch([]),
  /** Jarak antar pengingat backup; 0 berarti tidak diingatkan. */
  backupReminderDays: z.literal(BACKUP_REMINDER_DAYS).catch(14),
});
export type Settings = z.infer<typeof settingsSchema>;
