import type { ServerResponse } from "node:http";
import { HEARTBEAT_MS } from "@/modules/sync/model/protocol";

interface Listener {
  response: ServerResponse;
  device: string;
  isAllowed: () => boolean;
}

/** Sambungan yang memberi tahu perangkat lain begitu ada perubahan. */
export class LiveUpdates {
  readonly #listeners = new Set<Listener>();
  readonly #heartbeat: NodeJS.Timeout;

  constructor(heartbeatMs = HEARTBEAT_MS) {
    this.#heartbeat = setInterval(() => {
      for (const listener of this.#listeners) {
        // Sesinya bisa sudah dicabut setelah sambungan ini dibuka.
        if (listener.isAllowed()) listener.response.write(": hidup\n\n");
        else listener.response.end();
      }
    }, heartbeatMs);
    this.#heartbeat.unref();
  }

  add(listener: Listener): void {
    const { response } = listener;
    response.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
    });
    response.write("retry: 5000\n\n");
    this.#listeners.add(listener);
    response.on("close", () => this.#listeners.delete(listener));
  }

  /** `device` yang membuat perubahan ini sudah mengetahuinya. */
  announce(seq: number, device: string): void {
    for (const listener of this.#listeners) {
      if (listener.device !== device) listener.response.write(`data: ${seq}\n\n`);
    }
  }

  close(): void {
    clearInterval(this.#heartbeat);
    for (const { response } of this.#listeners) response.end();
  }
}
