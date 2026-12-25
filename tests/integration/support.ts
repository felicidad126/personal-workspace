import "fake-indexeddb/auto";
import { afterEach } from "vitest";
import type { ID, NewEntity } from "@/core/types";
import {
  openDatabase,
  type Database,
  type OpenDatabaseOptions,
} from "@/infrastructure/database/db";
import type { Page } from "@/modules/notes/model/page";
import { EMPTY_DOCUMENT } from "@/modules/notes/model/rich-text";
import type { Project } from "@/modules/projects/model/project";
import type { Task } from "@/modules/tasks/model/task";

export const WORKSPACE_ID: ID = crypto.randomUUID();

const opened: Database[] = [];

/** Membuka database dengan nama unik, sehingga setiap test mulai dari keadaan kosong. */
export async function openTestDatabase(
  options: OpenDatabaseOptions = {},
): Promise<Database> {
  const db = await openDatabase({ name: `test-${crypto.randomUUID()}`, ...options });
  opened.push(db);
  return db;
}

afterEach(() => {
  for (const db of opened.splice(0)) db.close();
});

export const newProject = (overrides: Partial<Project> = {}): NewEntity<Project> => ({
  workspaceId: WORKSPACE_ID,
  name: "Renovasi",
  status: "active",
  archived: false,
  ...overrides,
});

export const newTask = (overrides: Partial<Task> = {}): NewEntity<Task> => ({
  workspaceId: WORKSPACE_ID,
  title: "Beli cat",
  status: "todo",
  priority: "medium",
  position: 0,
  ...overrides,
});

export const newPage = (overrides: Partial<Page> = {}): NewEntity<Page> => ({
  workspaceId: WORKSPACE_ID,
  title: "Catatan",
  content: EMPTY_DOCUMENT,
  tags: [],
  pinned: false,
  archived: false,
  schemaVersion: 1,
  ...overrides,
});
