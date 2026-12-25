import { expect, it, vi } from "vitest";
import { createEventBus, type DomainEvent } from "@/core/events";
import { connectTabs } from "@/infrastructure/events/connect-tabs";

it("meneruskan event ke tab lain sekali saja, dan menolak pesan yang tidak dikenal", async () => {
  const tabs = [vi.fn(), vi.fn(), vi.fn()].map((listener) => {
    const events = createEventBus<DomainEvent>(vi.fn());
    events.subscribeAll(listener);
    connectTabs(events);
    return { events, listener };
  });
  const event: DomainEvent = { type: "page.saved", id: crypto.randomUUID() };
  const stranger = new BroadcastChannel("pw-events");
  stranger.postMessage({ type: "page.saved", id: "../bukan-uuid" });

  tabs[0]?.events.publish(event);
  await new Promise((resolve) => setTimeout(resolve, 50));
  stranger.close();

  for (const { listener } of tabs) {
    expect(listener).toHaveBeenCalledExactlyOnceWith(event);
  }
});
