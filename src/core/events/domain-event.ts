import { z } from "@/core/validation";
import { idSchema } from "../types";

/**
 * Diterbitkan service setelah transaksi commit. Event hanya membawa ID: pelanggan membaca
 * data terbaru dari service, sehingga event dari tab lain tidak pernah membawa salinan usang.
 */
export const domainEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.enum([
      "page.saved",
      "page.deleted",
      "task.saved",
      "task.deleted",
      "project.saved",
      "project.deleted",
      // Mencakup definisi property, beserta record dan view yang ikut disesuaikan.
      "database.saved",
      "database.deleted",
      "record.saved",
      "record.deleted",
      "view.saved",
    ]),
    id: idSchema,
  }),
  z.object({ type: z.literal("workspace.restored") }),
]);
export type DomainEvent = z.infer<typeof domainEventSchema>;
export type DomainEventType = DomainEvent["type"];
