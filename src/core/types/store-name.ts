/** Seluruh object store di `personal-workspace-db`. */
export const STORE_NAMES = [
  "workspaces",
  "pages",
  "tasks",
  "projects",
  "databases",
  "databaseRecords",
  "databaseViews",
  "attachments",
  "attachmentBlobs",
  "revisions",
  "settings",
  "metadata",
] as const;

export type StoreName = (typeof STORE_NAMES)[number];
