import type { Migration } from "./migration";

/** Struktur awal. Jangan diubah setelah dirilis; perbaikan dibuat sebagai migrasi baru. */
export const v1: Migration = (db) => {
  db.createObjectStore("workspaces", { keyPath: "id" });

  const pages = db.createObjectStore("pages", { keyPath: "id" });
  pages.createIndex("byWorkspace", "workspaceId");
  pages.createIndex("byProject", "projectId");
  pages.createIndex("byUpdatedAt", "updatedAt");
  pages.createIndex("byTag", "tags", { multiEntry: true });

  const tasks = db.createObjectStore("tasks", { keyPath: "id" });
  tasks.createIndex("byWorkspace", "workspaceId");
  tasks.createIndex("byProject", "projectId");
  tasks.createIndex("byPage", "pageId");
  tasks.createIndex("byParent", "parentTaskId");
  tasks.createIndex("byDueDate", "dueDate");
  tasks.createIndex("byStatus", "status");

  const projects = db.createObjectStore("projects", { keyPath: "id" });
  projects.createIndex("byWorkspace", "workspaceId");
  projects.createIndex("byStatus", "status");

  const databases = db.createObjectStore("databases", { keyPath: "id" });
  databases.createIndex("byWorkspace", "workspaceId");

  const records = db.createObjectStore("databaseRecords", { keyPath: "id" });
  records.createIndex("byDatabase", "databaseId");
  records.createIndex("byDatabasePosition", ["databaseId", "position"]);

  const views = db.createObjectStore("databaseViews", { keyPath: "id" });
  views.createIndex("byDatabase", "databaseId");

  const attachments = db.createObjectStore("attachments", { keyPath: "id" });
  attachments.createIndex("byPage", "pageId");
  attachments.createIndex("byProject", "projectId");

  db.createObjectStore("attachmentBlobs", { keyPath: "id" });

  const revisions = db.createObjectStore("revisions", { keyPath: "id" });
  revisions.createIndex("byPageCreatedAt", ["pageId", "createdAt"]);

  db.createObjectStore("settings", { keyPath: "key" });
  db.createObjectStore("metadata", { keyPath: "key" });
};
