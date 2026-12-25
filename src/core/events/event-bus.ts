export type Unsubscribe = () => void;

export interface EventBus<E extends { type: string }> {
  publish(event: E): void;
  subscribe<K extends E["type"]>(
    type: K,
    listener: (event: Extract<E, { type: K }>) => void,
  ): Unsubscribe;
  subscribeAll(listener: (event: E) => void): Unsubscribe;
}

/**
 * Event bus sinkron. Listener yang gagal tidak menghentikan listener lain; kegagalannya
 * diteruskan ke `onListenerError`.
 */
export function createEventBus<E extends { type: string }>(
  onListenerError: (error: unknown) => void,
): EventBus<E> {
  type Entry = { type: string | undefined; listener: (event: E) => void };
  let entries: readonly Entry[] = [];

  const add = (entry: Entry): Unsubscribe => {
    entries = [...entries, entry];
    return () => {
      entries = entries.filter((other) => other !== entry);
    };
  };

  return {
    publish(event) {
      for (const { type, listener } of entries) {
        if (type !== undefined && type !== event.type) continue;
        try {
          listener(event);
        } catch (error) {
          onListenerError(error);
        }
      }
    },
    subscribe: (type, listener) =>
      add({ type, listener: listener as (event: E) => void }),
    subscribeAll: (listener) => add({ type: undefined, listener }),
  };
}
