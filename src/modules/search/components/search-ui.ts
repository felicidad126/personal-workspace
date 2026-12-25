import { html, nothing, type TemplateResult } from "lit-html";
import { notesIcon, projectsIcon, tasksIcon } from "@/shared/components/icons";
import type { SearchHit, SearchType } from "../model/search-document";
import { highlight } from "../model/search-text";

export const TYPE_LABELS: Record<SearchType, string> = {
  note: "Catatan",
  task: "Tugas",
  project: "Project",
};

export const TYPE_ICONS: Record<SearchType, TemplateResult> = {
  note: notesIcon,
  task: tasksIcon,
  project: projectsIcon,
};

/** Catatan boleh belum berjudul. */
export const hitTitle = ({ title }: Pick<SearchHit, "title">): string =>
  title || "Tanpa judul";

/** Teks dengan bagian yang cocok ditandai. */
export const marked = (text: string, words: readonly string[]): TemplateResult =>
  html`${highlight(text, words).map(({ text: part, isMatch }) =>
    isMatch ? html`<mark>${part}</mark>` : part,
  )}`;

/** Jenis, keadaan, dan tag; yang tidak ada dilewati. */
export const hitFacts = (
  { type, inactiveLabel, tags }: SearchHit,
  words: readonly string[],
): TemplateResult => html`
  <span>${TYPE_LABELS[type]}</span>
  ${inactiveLabel ? html`<span>${inactiveLabel}</span>` : nothing}
  ${tags.map((tag) => html`<span>#${marked(tag, words)}</span>`)}
`;
