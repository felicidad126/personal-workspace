import { html, nothing, type TemplateResult } from "lit-html";
import { downloadBlob } from "@/shared/download";
import { formatBytes } from "@/shared/format";
import type { BackupStore, RecordCounts } from "../model/backup-format";
import type { BackupService } from "../services/backup-service";
import type { IntegrityReport, IssueKind } from "../services/integrity";

/** Membuat backup, mengunduhnya, dan mengembalikan kalimat hasilnya. */
export async function downloadBackup(backup: BackupService): Promise<string> {
  const { file, manifest, invalidRecords, unreadableFiles } = await backup.create();
  const name = backupFileName(new Date(manifest.createdAt));
  downloadBlob(file, name);
  return [
    `“${name}” (${formatBytes(file.size)}) diunduh.`,
    invalidRecords > 0 &&
      `${invalidRecords} data rusak tidak ikut karena tidak akan bisa dipulihkan.`,
    unreadableFiles > 0 && `${unreadableFiles} lampiran tidak ikut karena isinya hilang.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Waktu setempat, agar urutan nama file sama dengan urutan pembuatannya. */
export function backupFileName(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())];
  const time = pad(date.getHours()) + pad(date.getMinutes());
  return `personal-workspace-${day.join("-")}-${time}.zip`;
}

export const COUNT_LABELS = {
  pages: "Catatan",
  tasks: "Tugas",
  projects: "Project",
  databases: "Database",
  databaseRecords: "Baris database",
  attachments: "Lampiran",
} as const satisfies Partial<Record<BackupStore, string>>;

export const countedStores = Object.keys(COUNT_LABELS) as (keyof typeof COUNT_LABELS)[];

/** Misalnya "12 catatan, 3 tugas"; yang kosong tidak disebut. */
export const summarizeCounts = (counts: RecordCounts): string =>
  countedStores
    .filter((store) => counts[store] > 0)
    .map((store) => `${formatCount(counts[store])} ${COUNT_LABELS[store].toLowerCase()}`)
    .join(", ") || "tidak ada data";

export const formatCount = (count: number): string => count.toLocaleString("id-ID");

const ISSUE_TEXTS: Record<IssueKind, string> = {
  "broken-link": "tautan ke data yang sudah tidak ada.",
  "nested-subtask": "subtugas berada di bawah subtugas lain.",
  orphan: "data kehilangan induknya, jadi tidak tampil di mana pun.",
  "missing-file": "lampiran kehilangan isinya.",
  "unowned-file": "file lampiran tidak dimiliki catatan atau project mana pun.",
  "invalid-value": "isian database tidak cocok dengan kolomnya, jadi tampil kosong.",
  "invalid-record": "data tidak dapat dibaca.",
};

/** Hasil pemeriksaan, dengan tombol perbaikan bila ada link yang dapat dilepas. */
export const integrityResult = (
  { issues, repairable }: IntegrityReport,
  onRepair: () => void,
): TemplateResult =>
  issues.size === 0
    ? html`<p>Tidak ada masalah. Semua tautan dan lampiran utuh.</p>`
    : html`<div class="integrity-result">
        <ul class="issue-list">
          ${[...issues].map(
            ([kind, count]) => html`<li>${formatCount(count)} ${ISSUE_TEXTS[kind]}</li>`,
          )}
        </ul>
        ${
          repairable.length > 0
            ? html`
                <p class="field-hint">
                  Melepas tautan yang rusak hanya mengosongkan hubungannya. Catatan,
                  tugas, dan lampirannya tetap ada.
                </p>
                <button class="button" type="button" @click=${onRepair}>
                  Lepas tautan yang rusak
                </button>
              `
            : nothing
        }
      </div>`;
