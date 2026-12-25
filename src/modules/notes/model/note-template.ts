import type { Page } from "./page";
import type { RichTextNode } from "./rich-text";

export interface NoteTemplate {
  label: string;
  create: (now: Date) => Pick<Page, "title" | "content" | "tags">;
}

const heading = (text: string): RichTextNode => ({
  type: "heading",
  attrs: { level: 2 },
  content: [{ type: "text", text }],
});
const paragraph: RichTextNode = { type: "paragraph" };
const bullets: RichTextNode = {
  type: "bulletList",
  content: [{ type: "listItem", content: [paragraph] }],
};
const document = (...content: RichTextNode[]): RichTextNode => ({ type: "doc", content });

const longDate = (date: Date): string =>
  new Intl.DateTimeFormat("id-ID", { dateStyle: "full" }).format(date);

export const NOTE_TEMPLATES: readonly NoteTemplate[] = [
  {
    label: "Catatan rapat",
    create: (now) => ({
      title: `Rapat ${longDate(now)}`,
      tags: ["rapat"],
      content: document(
        heading("Peserta"),
        bullets,
        heading("Pembahasan"),
        paragraph,
        heading("Keputusan"),
        bullets,
        heading("Tindak lanjut"),
        bullets,
        paragraph,
      ),
    }),
  },
  {
    label: "Jurnal harian",
    create: (now) => ({
      title: longDate(now),
      tags: ["jurnal"],
      content: document(
        heading("Hari ini"),
        paragraph,
        heading("Yang berjalan baik"),
        bullets,
        heading("Untuk besok"),
        bullets,
        paragraph,
      ),
    }),
  },
];
