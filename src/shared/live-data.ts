import type { DomainEvent, DomainEventType, EventBus, Unsubscribe } from "@/core/events";

/**
 * Menjalankan `load` sekarang dan setiap kali salah satu event terjadi, sampai dihentikan.
 * Event yang datang selama pemuatan digabung menjadi satu pemuatan ulang, sehingga hasil
 * yang lebih lama tidak pernah menimpa yang baru.
 */
export function keepLoaded(
  events: EventBus<DomainEvent>,
  types: readonly DomainEventType[],
  load: () => Promise<void>,
  onError: (error: unknown) => void,
): Unsubscribe {
  let isLoading = false;
  let isOutdated = false;
  let isStopped = false;

  const run = async () => {
    isOutdated = true;
    if (isLoading) return;
    isLoading = true;
    while (isOutdated && !isStopped) {
      isOutdated = false;
      try {
        await load();
      } catch (error) {
        onError(error);
      }
    }
    isLoading = false;
  };

  const subscriptions = types.map((type) => events.subscribe(type, () => void run()));
  void run();
  return () => {
    isStopped = true;
    for (const unsubscribe of subscriptions) unsubscribe();
  };
}
