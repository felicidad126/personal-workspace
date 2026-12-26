import "fake-indexeddb/auto";
import { randomUUID } from "node:crypto";
import { createEventBus, type DomainEvent } from "@/core/events";
import { openDatabase, type Database } from "@/infrastructure/database/db";
import { createEngine, type Engine } from "../engine/engine";
import { provideDom } from "./dom";

export interface MemoryEngine {
  db: Database;
  engine: Engine;
}

/** Service aplikasi di atas IndexedDB di memori, yang diisi lebih dulu oleh `fill`. */
export async function openInMemory(
  fill?: (db: Database) => Promise<void>,
): Promise<MemoryEngine> {
  provideDom();
  const db = await openDatabase({ name: randomUUID() });
  try {
    await fill?.(db);
    const events = createEventBus<DomainEvent>(console.error);
    return { db, engine: await createEngine(db, events) };
  } catch (error) {
    db.close();
    throw error;
  }
}
