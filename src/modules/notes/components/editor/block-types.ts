import type { Editor } from "@tiptap/core";
import type { TemplateResult } from "lit-html";
import {
  bulletListIcon,
  checklistIcon,
  codeBlockIcon,
  databasesIcon,
  detailsIcon,
  dividerIcon,
  fileIcon,
  headingIcon,
  linkIcon,
  notesIcon,
  orderedListIcon,
  quoteIcon,
  textIcon,
} from "@/shared/components/icons";
import { insertDetails } from "./details";

/** Yang membutuhkan dialog atau halaman lain. */
export interface EditorActions {
  editLink: () => void;
  pickFiles: () => void;
  pickPage: () => void;
  addPage: () => void;
}

export interface BlockType {
  label: string;
  icon: TemplateResult;
  /** Kata lain yang mungkin diketik saat mencarinya, termasuk sebutan bahasa Inggrisnya. */
  keywords: string;
  apply: (editor: Editor, actions: EditorActions) => void;
}

export const HEADING_LEVELS = [1, 2, 3] as const;

const run = (editor: Editor) => editor.chain().focus();

export const insertTable = (editor: Editor): boolean =>
  run(editor).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();

/** Semua bentuk blok yang dapat dipilih dari menu `/`. */
export const BLOCK_TYPES: readonly BlockType[] = [
  {
    label: "Teks",
    icon: textIcon,
    keywords: "paragraf text",
    apply: (editor) => run(editor).setParagraph().run(),
  },
  ...HEADING_LEVELS.map((level) => ({
    label: `Judul ${level}`,
    icon: headingIcon,
    keywords: `heading h${level}`,
    apply: (editor: Editor) => run(editor).setHeading({ level }).run(),
  })),
  {
    label: "Daftar butir",
    icon: bulletListIcon,
    keywords: "bullet list",
    apply: (editor) => run(editor).toggleBulletList().run(),
  },
  {
    label: "Daftar bernomor",
    icon: orderedListIcon,
    keywords: "numbered list angka",
    apply: (editor) => run(editor).toggleOrderedList().run(),
  },
  {
    label: "Checklist",
    icon: checklistIcon,
    keywords: "centang todo to-do tugas",
    apply: (editor) => run(editor).toggleTaskList().run(),
  },
  {
    label: "Blok lipat",
    icon: detailsIcon,
    keywords: "toggle details sembunyikan",
    apply: insertDetails,
  },
  {
    label: "Kutipan",
    icon: quoteIcon,
    keywords: "quote",
    apply: (editor) => run(editor).toggleBlockquote().run(),
  },
  {
    label: "Blok kode",
    icon: codeBlockIcon,
    keywords: "code",
    apply: (editor) => run(editor).toggleCodeBlock().run(),
  },
  { label: "Tabel", icon: databasesIcon, keywords: "table", apply: insertTable },
  {
    label: "Garis pemisah",
    icon: dividerIcon,
    keywords: "divider",
    apply: (editor) => run(editor).setHorizontalRule().run(),
  },
  {
    label: "Gambar atau file…",
    icon: fileIcon,
    keywords: "image foto lampiran unggah upload",
    apply: (_, { pickFiles }) => {
      pickFiles();
    },
  },
  {
    label: "Halaman baru di dalam",
    icon: notesIcon,
    keywords: "page catatan",
    apply: (_, { addPage }) => {
      addPage();
    },
  },
  {
    label: "Tautan ke catatan…",
    icon: linkIcon,
    keywords: "page link halaman",
    apply: (_, { pickPage }) => {
      pickPage();
    },
  },
];
