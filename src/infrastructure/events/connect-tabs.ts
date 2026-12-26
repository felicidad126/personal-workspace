import { domainEventSchema, type DomainEvent, type EventBus } from "@/core/events";

const CHANNEL = "pw-events";

/**
 * Meneruskan domain event ke tab lain, dan menerbitkan event dari tab lain di tab ini.
 * Mengembalikan fungsi untuk memutusnya.
 */
export function connectTabs(events: EventBus<DomainEvent>): () => void {
  const channel = new BroadcastChannel(CHANNEL);
  let isRelaying = false;

  events.subscribeAll((event) => {
    if (!isRelaying) channel.postMessage(event);
  });
  channel.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
    // Tab lain bisa menjalankan versi aplikasi yang berbeda.
    const event = domainEventSchema.safeParse(data);
    if (!event.success) return;
    isRelaying = true;
    events.publish(event.data);
    isRelaying = false;
  });
  return () => {
    channel.close();
  };
}
