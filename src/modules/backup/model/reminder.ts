import type { Timestamp } from "@/core/types";
import { DAY_MS } from "@/core/utilities";

/** Batas saat browser boleh menghapus data tanpa bertanya. */
const MAX_DAYS_WITHOUT_PERSISTENCE = 7;

interface ReminderInput {
  /** 0 berarti pengguna mematikan pengingat. */
  reminderDays: number;
  isPersisted: boolean;
  /** Backup terakhir, atau saat workspace dibuat bila belum pernah ada backup. */
  since: Timestamp;
  snoozedUntil: Timestamp;
  now: Timestamp;
}

/** Apakah sudah waktunya mengingatkan untuk membuat backup. */
export function isBackupDue(input: ReminderInput): boolean {
  const { reminderDays, isPersisted, since, snoozedUntil, now } = input;
  if (reminderDays === 0 || now < snoozedUntil) return false;
  const days = isPersisted
    ? reminderDays
    : Math.min(reminderDays, MAX_DAYS_WITHOUT_PERSISTENCE);
  return now - since >= days * DAY_MS;
}
