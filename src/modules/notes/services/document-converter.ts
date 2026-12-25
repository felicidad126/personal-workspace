import { getSchema, Node } from "@tiptap/core";
import { DOMParser as DocumentParser, DOMSerializer } from "@tiptap/pm/model";
import MarkdownIt from "markdown-it";
import type { ID } from "@/core/types";
import type { RichTextNode } from "../model/rich-text";
import { baseExtensions } from "./document-schema";
import { encodeLink, isSafeLink } from "../model/link";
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
const exportSchema = getSchema([...baseExtensions(), ExportImage]);
// HTML di dalam Markdown diizinkan karena melewati skema yang sama dengan impor HTML.
const markdown = new MarkdownIt({ html: true, linkify: true });
// Hanya alamat dengan protokol yang menjadi tautan; "catatan.id" tetap teks.
markdown.linkify.set({ fuzzyLink: false, fuzzyEmail: false });

/**
 * Mengubah HTML asing menjadi isi catatan. HTML hanya diparse di dokumen inert, sehingga
 * skrip tidak berjalan dan gambar tidak diunduh, lalu disaring oleh skema dokumen.
 */
export function importHtml(html: string): ImportedDocument {
  const { body, title } = parseInert(html);
  body.querySelectorAll("svg, iframe, template").forEach((element) => {
    element.remove();
  });
  body.querySelectorAll("img").forEach(replaceImage);
  body.querySelectorAll("pre > code").forEach((code) => {
    code.textContent = code.textContent.replace(/\n$/, "");
  });
  body.querySelectorAll<HTMLInputElement>("input[type=checkbox]").forEach((input) => {
    input.replaceWith(input.checked ? "☑ " : "☐ ");
  });

  const heading = body.firstElementChild;
  const hasTitleHeading = heading?.tagName === "H1";
  if (hasTitleHeading) heading.remove();

  return {
    title: cleanTitle(hasTitleHeading ? heading.textContent : title),
    content: DocumentParser.fromSchema(importSchema).parse(body).toJSON() as RichTextNode,
  };
}

export const importMarkdown = (source: string): ImportedDocument =>
  importHtml(markdown.render(source));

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
function replaceImage(image: HTMLImageElement): void {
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

const parseInert = (html: string): Document =>
  new DOMParser().parseFromString(html, "text/html");

const cleanTitle = (title: string): string => title.replace(/\s+/g, " ").trim();
