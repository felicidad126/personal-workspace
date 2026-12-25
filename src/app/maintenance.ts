import { systemClock, type Clock } from "@/core/utilities";
import type { AttachmentService } from "@/modules/attachments";
import type { KeyValueRepository } from "@/modules/settings";

const LAST_CLEANUP_KEY = "lastAttachmentCleanupAt";
const DAY_MS = 24 * 60 * 60 * 1000;

/** Membersihkan lampiran tanpa rujukan paling sering sekali sehari. */
export async function cleanUpAttachmentsDaily(
  attachments: Pick<AttachmentService, "collectGarbage">,
  metadata: KeyValueRepository,
  clock: Clock = systemClock,
): Promise<void> {
  const now = clock();
  const last = await metadata.get(LAST_CLEANUP_KEY);
  if (typeof last === "number" && last <= now && now - last < DAY_MS) return;
  await attachments.collectGarbage();
  await metadata.set(LAST_CLEANUP_KEY, now);
}
