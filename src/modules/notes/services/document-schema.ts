import { mergeAttributes, Node, type Extensions } from "@tiptap/core";
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import { Link } from "@tiptap/extension-link";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableCell, TableHeader, TableKit } from "@tiptap/extension-table";
import { StarterKit } from "@tiptap/starter-kit";
import { isSafeLink, normalizeLink } from "../model/link";

/** Gambar yang isinya ada di `AttachmentStore`. Dokumen hanya menyimpan ID-nya. */
export const AttachmentImage = Node.create({
  name: "attachmentImage",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => ({
    attachmentId: dataAttribute("data-attachment-image"),
    alt: { default: "" },
  }),
  parseHTML: () => [{ tag: "img[data-attachment-image]" }],
  renderHTML: ({ HTMLAttributes }) => ["img", HTMLAttributes],
});

export const AttachmentFile = Node.create({
  name: "attachmentFile",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => ({ attachmentId: dataAttribute("data-attachment-file") }),
  parseHTML: () => [{ tag: "div[data-attachment-file]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", HTMLAttributes],
});

/** Tautan ke catatan lain. Judulnya dibaca saat ditampilkan, jadi tidak pernah usang. */
export const PageLink = Node.create({
  name: "pageLink",
  group: "inline",
  inline: true,
  atom: true,
  addAttributes: () => ({ pageId: dataAttribute("data-page-link") }),
  parseHTML: () => [{ tag: "a[data-page-link]" }],
  renderHTML: ({ HTMLAttributes }) => ["a", mergeAttributes(HTMLAttributes)],
});

function dataAttribute(name: string) {
  return {
    default: null,
    parseHTML: (element: HTMLElement) => element.getAttribute(name),
    renderHTML: (attributes: Record<string, unknown>) => ({
      [name]: Object.values(attributes)[0],
    }),
  };
}

/** `target`, `rel`, dan `class` selalu ditentukan aplikasi, bukan dokumen dari luar. */
const SafeLink = Link.extend({
  addAttributes: () => ({ href: { default: null }, title: { default: null } }),
}).configure({
  openOnClick: false,
  defaultProtocol: "https",
  isAllowedUri: isSafeLink,
  shouldAutoLink: (url) => normalizeLink(url) !== undefined,
  HTMLAttributes: { target: "_blank", rel: "noopener noreferrer" },
});

/** Editor membuat satu kolom per angka ini, jadi angka raksasa akan membuatnya macet. */
const MAX_SPAN = 100;

const spanAttribute = (name: "colspan" | "rowspan") => ({
  default: 1,
  parseHTML: (element: HTMLElement) => {
    const span = Number.parseInt(element.getAttribute(name) ?? "", 10);
    return Math.min(Math.max(span || 1, 1), MAX_SPAN);
  },
  validate: (value: unknown) => {
    if (typeof value !== "number" || !(value >= 1 && value <= MAX_SPAN)) {
      throw new RangeError(`${name} di luar batas`);
    }
  },
});

const spanAttributes = {
  colspan: spanAttribute("colspan"),
  rowspan: spanAttribute("rowspan"),
};

/**
 * Node dan mark yang boleh ada di dalam catatan. Skema ini sekaligus menjadi allowlist untuk
 * HTML dari luar: apa pun yang tidak terdaftar di sini hilang saat diparse.
 */
export const baseExtensions = (): Extensions => [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    // Markdown tidak mengenal garis bawah.
    underline: false,
    link: false,
    dropcursor: { color: false, class: "drop-cursor" },
    // Enter di akhir judul sudah membuat paragraf baru.
    trailingNode: { notAfter: ["heading"] },
  }),
  SafeLink,
  TaskList,
  TaskItem.configure({
    nested: true,
    a11y: {
      checkboxLabel: ({ firstChild }) =>
        `Selesai: ${firstChild?.textContent.trim() || "butir kosong"}`,
    },
  }),
  // Terbuka atau tertutupnya tidak disimpan: melipat blok bukan menyunting catatan.
  Details.configure({
    renderToggleButton: ({ element, isOpen, node: { firstChild } }) => {
      element.ariaExpanded = String(isOpen);
      element.ariaLabel = `Isi ${firstChild?.textContent.trim() || "blok lipat"}`;
    },
  }),
  DetailsSummary,
  DetailsContent,
  TableKit.configure({
    table: { renderWrapper: true },
    tableCell: false,
    tableHeader: false,
  }),
  TableCell.extend({
    addAttributes() {
      return { ...this.parent?.(), ...spanAttributes };
    },
  }),
  TableHeader.extend({
    addAttributes() {
      return { ...this.parent?.(), ...spanAttributes };
    },
  }),
];
