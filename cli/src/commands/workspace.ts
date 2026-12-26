import { SearchIndex } from "@/infrastructure/search/search-index";
import { SEARCH_TYPES } from "@/modules/search/model/search-document";
import { BACKUP_REMINDER_DAYS, themeSchema } from "@/modules/settings/model/settings";
import { dataCommand } from "../engine/context";
import { namesOf, present } from "../engine/fields";

const SEARCH_LIMIT = 50;

const REMINDERS = BACKUP_REMINDER_DAYS.map(String);

export const workspaceCommands = {
  info: dataCommand({
    summary: "Ringkasan isi workspace",
    async run({ workspace, backup, tasks, today }) {
      const counts = await backup.count();
      const open = (await tasks.list()).filter(
        ({ status }) => status === "todo" || status === "in_progress",
      );
      return {
        workspace: workspace.name,
        notes: counts.pages,
        tasks: counts.tasks,
        openTasks: open.length,
        overdueTasks: open.filter(
          ({ dueDate }) => dueDate !== undefined && dueDate < today,
        ).length,
        projects: counts.projects,
        databases: counts.databases,
        records: counts.databaseRecords,
        attachments: counts.attachments,
      };
    },
  }),

  search: dataCommand({
    summary: "Mencari di catatan, tugas, dan project",
    args: ["text"],
    options: { type: { type: SEARCH_TYPES, help: "Hanya jenis ini" } },
    async run({ searchSources }, input) {
      const index = new SearchIndex();
      for (const source of searchSources) {
        for await (const documents of source.batches()) {
          for (const document of documents) index.upsert(document);
        }
      }
      const { hits } = index.query({
        text: input.text,
        limit: SEARCH_LIMIT,
        ...present({ type: input.type }),
      });
      return hits.map(({ id, type, title, excerpt, inactiveLabel }) =>
        present({
          id,
          type,
          title: title || "Tanpa judul",
          excerpt,
          state: inactiveLabel,
        }),
      );
    },
  }),

  "attachment list": dataCommand({
    summary: "Daftar lampiran",
    async run(context) {
      const names = await namesOf(context);
      return (await context.attachments.list()).map(
        ({ id, name, mimeType, size, pageId }) =>
          present({ id, name, type: mimeType, size, note: names.get(pageId ?? "") }),
      );
    },
  }),

  "settings get": dataCommand({
    summary: "Pengaturan aplikasi",
    async run({ settings }) {
      const { theme, backupReminderDays } = await settings.load();
      return { theme, "backup-reminder": String(backupReminderDays) };
    },
  }),

  "settings set": dataCommand({
    summary: "Mengubah pengaturan; tampil setelah aplikasi dimuat ulang",
    options: {
      theme: { type: themeSchema.options, help: "Tema tampilan" },
      "backup-reminder": {
        type: REMINDERS,
        help: "Jarak pengingat backup dalam hari; 0 mematikannya",
      },
    },
    writes: true,
    needsOption: true,
    async run({ settings }, input) {
      const { theme, "backup-reminder": reminder } = input;
      if (theme) await settings.set("theme", theme);
      const days = BACKUP_REMINDER_DAYS.find((value) => String(value) === reminder);
      if (days !== undefined) await settings.set("backupReminderDays", days);
    },
  }),

  check: dataCommand({
    summary: "Memeriksa tautan rusak, lampiran hilang, dan data yang tidak terbaca",
    async run({ backup }) {
      const { issues, repairable } = await backup.checkIntegrity();
      return { issues: Object.fromEntries(issues), repairable: repairable.length };
    },
  }),

  repair: dataCommand({
    summary: "Melepas tautan rusak yang ditemukan “check”",
    writes: true,
    async run({ backup }) {
      const { issues } = await backup.repair(await backup.checkIntegrity());
      return { issues: Object.fromEntries(issues) };
    },
  }),
};
