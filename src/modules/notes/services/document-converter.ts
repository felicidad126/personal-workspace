import { getSchema, Node } from "@tiptap/core";
import { DOMParser as DocumentParser, DOMSerializer } from "@tiptap/pm/model";
import type { ID } from "@/core/types";
import type { RichTextNode } from "../model/rich-text";
import {
  AttachmentFile,
  AttachmentImage,
  baseExtensions,
  PageLink,
} from "./document-schema";
import { encodeLink, isSafeLink } from "../model/link";
import { linkReferences, type ImportReferences } from "./import-references";
import { renderMarkdown } from "./markdown-parser";
import { markdownSerializer } from "./markdown-serializer";

export interface ImportedDocument {
  /** Kosong bila file tidak menyebutkan judul. */
  title: string;
  content: RichTextNode;
}

/** Hal di luar dokumen yang dirujuk isinya. `undefined` berarti sudah tidak ada. */
export interface ExportReferences {
  pageTitle(id: ID): string | undefined;
  attachment(id: ID): { name: string; src: string } | undefined;
}

/** Gambar biasa; hanya ada di file hasil ekspor, tidak pernah di catatan. */
const ExportImage = Node.create({
  name: "image",
  group: "block",
  atom: true,
  addAttributes: () => ({ src: { default: "" }, alt: { default: "" } }),
  renderHTML: ({ HTMLAttributes }) => ["img", HTMLAttributes],
});

const importSchema = getSchema(baseExtensions());
/** Lampiran dan tautan halaman hanya dikenal bila tujuannya ikut diimpor. */
const linkedSchema = getSchema([
  ...baseExtensions(),
  AttachmentImage,
  AttachmentFile,
  PageLink,
]);
const exportSchema = getSchema([...baseExtensions(), ExportImage]);

/**
 * Mengubah HTML asing menjadi isi catatan. HTML hanya diparse di dokumen inert, sehingga
 * skrip tidak berjalan dan gambar tidak diunduh, lalu disaring oleh skema dokumen.
 */
export function importHtml(
  html: string,
  references?: ImportReferences,
): ImportedDocument {
  const { body, title } = parseInert(html);
  const schema = references ? linkedSchema : importSchema;
  body.querySelectorAll("svg, iframe, template").forEach((element) => {
    element.remove();
  });
  if (references) linkReferences(body, references);
  body.querySelectorAll("img:not([data-attachment-image])").forEach(replaceImage);
  body.querySelectorAll("pre > code").forEach((code) => {
    code.textContent = code.textContent.replace(/\n$/, "");
  });
  body.querySelectorAll<HTMLInputElement>("input[type=checkbox]").forEach(markTask);
  body.querySelectorAll("ul, ol").forEach(separateTasks);
  body.querySelectorAll("details").forEach(wrapDetails);
  body.querySelectorAll("h4, h5, h6").forEach(raiseHeading);

  const heading = body.firstElementChild;
  const hasTitleHeading = heading?.tagName === "H1";
  if (hasTitleHeading) heading.remove();

  return {
    title: cleanTitle(hasTitleHeading ? heading.textContent : title),
    content: DocumentParser.fromSchema(schema).parse(body).toJSON() as RichTextNode,
  };
}

export const importMarkdown = (
  source: string,
  references?: ImportReferences,
): ImportedDocument => importHtml(renderMarkdown(source), references);

export function exportMarkdown(
  title: string,
  content: RichTextNode,
  references: ExportReferences,
): string {
  const document = toExportDocument(title, content, references);
  return `${markdownSerializer.serialize(document, { tightLists: true })}\n`;
}

export function exportHtml(
  title: string,
  content: RichTextNode,
  references: ExportReferences,
): string {
  const page = parseInert("");
  page.documentElement.lang = "id";
  const charset = page.createElement("meta");
  charset.setAttribute("charset", "utf-8");
  page.head.append(charset);
  page.title = title;
  DOMSerializer.fromSchema(exportSchema).serializeFragment(
    toExportDocument(title, content, references).content,
    { document: page },
    page.body,
  );
  return `<!doctype html>\n${page.documentElement.outerHTML}\n`;
}

function toExportDocument(
  title: string,
  content: RichTextNode,
  references: ExportReferences,
) {
  const heading = {
    type: "heading",
    attrs: { level: 1 },
    ...(title && { content: [{ type: "text", text: title }] }),
  };
  const portable = toPortable(content, references);
  return exportSchema.nodeFromJSON({
    ...portable,
    content: [heading, ...(portable.content ?? [])],
  });
}

/** Mengganti node khusus aplikasi dengan padanan yang dipahami program lain. */
function toPortable(node: RichTextNode, references: ExportReferences): RichTextNode {
  const text = (value: string): RichTextNode => ({ type: "text", text: value });
  const attachment = () => references.attachment(node.attrs?.attachmentId as ID);

  switch (node.type) {
    case "pageLink":
      return text(references.pageTitle(node.attrs?.pageId as ID) ?? "(catatan dihapus)");
    case "attachmentFile":
      return {
        type: "paragraph",
        content: [text(attachment()?.name ?? "(lampiran tidak ditemukan)")],
      };
    case "attachmentImage": {
      const image = attachment();
      const alt = (node.attrs?.alt as string) || image?.name || "gambar";
      return image
        ? { type: "image", attrs: { src: image.src, alt } }
        : { type: "paragraph", content: [text(alt)] };
    }
    case "text":
      return node.marks ? { ...node, marks: node.marks.flatMap(toPortableMark) } : node;
    case "codeBlock": {
      const language = /^[^\s`]+/.exec(
        (node.attrs?.language as string | null) ?? "",
      )?.[0];
      return { ...node, attrs: { ...node.attrs, language: language ?? null } };
    }
    default:
      return node.content
        ? { ...node, content: node.content.map((child) => toPortable(child, references)) }
        : node;
  }
}

type Mark = NonNullable<RichTextNode["marks"]>[number];

/** Alamat dari backup tidak melewati editor, jadi baru diperiksa di sini. */
function toPortableMark(mark: Mark): Mark[] {
  if (mark.type !== "link") return [mark];
  const href = mark.attrs?.href as string;
  return isSafeLink(href)
    ? [{ ...mark, attrs: { ...mark.attrs, href: encodeLink(href) } }]
    : [];
}

/** Gambar dari luar tidak dapat disimpan, jadi alamatnya dipertahankan sebagai tautan. */
function replaceImage(element: Element): void {
  const image = element as HTMLImageElement;
  const source = image.getAttribute("src") ?? "";
  if (!isSafeLink(source)) {
    image.replaceWith(image.alt);
    return;
  }
  const link = image.ownerDocument.createElement("a");
  link.href = source;
  link.textContent = image.alt || source;
  image.replaceWith(link);
}

/** Kotak centang di awal butir daftar menandai butir itu; yang lain menjadi teks. */
function markTask(input: HTMLInputElement): void {
  const item = input.closest("li");
  const before = input.ownerDocument.createRange();
  if (item) before.setStart(item, 0);
  before.setEndBefore(input);
  if (!item || before.toString().trim()) {
    input.replaceWith(input.checked ? "☑ " : "☐ ");
    return;
  }
  item.dataset.checked = String(input.checked);
  input.remove();
}

/** Catatan mengenal tiga tingkat judul. Tanpa ini, judul yang lebih kecil menjadi teks biasa. */
function raiseHeading(element: Element): void {
  const heading = element.ownerDocument.createElement("h3");
  heading.append(...element.childNodes);
  element.replaceWith(heading);
}

/** Daftar yang hanya sebagian butirnya bercentang dibagi menjadi beberapa daftar. */
function separateTasks(list: Element): void {
  const items = [...list.children];
  if (!items.some(isTask)) return;
  let current: Element | undefined;
  let wasTask: boolean | undefined;
  for (const item of items) {
    if (!current || isTask(item) !== wasTask) {
      wasTask = isTask(item);
      current = wasTask ? list.ownerDocument.createElement("ul") : cloneEmpty(list);
      if (wasTask) current.setAttribute("data-type", "taskList");
      list.before(current);
    }
    if (wasTask) {
      item.setAttribute("data-type", "taskItem");
      const content = list.ownerDocument.createElement("div");
      content.append(...item.childNodes);
      item.append(content);
    }
    current.append(item);
  }
  list.remove();
}

const isTask = (item: Element): boolean => item.hasAttribute("data-checked");
const cloneEmpty = (element: Element) => element.cloneNode() as Element;

/** Menyusun isi `<details>` seperti yang dikenal skema dokumen. */
function wrapDetails(details: Element): void {
  const summary =
    details.querySelector(":scope > summary") ??
    details.ownerDocument.createElement("summary");
  summary.remove();
  const content = details.ownerDocument.createElement("div");
  content.setAttribute("data-type", "detailsContent");
  content.append(...details.childNodes);
  details.append(summary, content);
}

const parseInert = (html: string): Document =>
  new DOMParser().parseFromString(html, "text/html");

const cleanTitle = (title: string): string => title.replace(/\s+/g, " ").trim();
