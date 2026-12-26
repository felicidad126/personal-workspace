import type { ID } from "@/core/types";
import { attachmentIdsOf, plainTextOf, titleOf, type Page } from "@/modules/notes";
import { normalizeTag } from "@/modules/notes/model/page";
import { PageTree } from "@/modules/notes/model/page-tree";
import { walkNodes, type RichTextNode } from "@/modules/notes/model/rich-text";
import { confirmLoss, dataCommand, quoteAll, type DataContext } from "../engine/context";
import {
  isoTime,
  namesOf,
  noteIdOf,
  patchOf,
  present,
  projectIdOf,
} from "../engine/fields";
import { findMany, findOne } from "../engine/references";
import { CliError } from "../errors";

/** Tiptap baru dimuat bila isi catatan benar-benar dibaca atau ditulis sebagai Markdown. */
const loadConverter = () => import("@/modules/notes/services/document-converter");

const FORMATS = ["markdown", "html", "json", "text"] as const;

const CONTENT_OPTIONS = {
  content: { type: "text", help: "Isi dalam Markdown" },
  "content-file": { type: "file", help: "File Markdown berisi catatan, atau - (stdin)" },
} as const;

const viewOf = (page: Page, names: ReadonlyMap<ID, string>) =>
  present({
    id: page.id,
    title: titleOf(page),
    tags: page.tags.length > 0 ? page.tags : undefined,
    parent: names.get(page.parentId ?? ""),
    project: names.get(page.projectId ?? ""),
    pinned: page.pinned || undefined,
    archived: page.archived || undefined,
    updatedAt: isoTime(page.updatedAt),
  });

/** Halaman yang tampil di dalam `page`: yang sama-sama aktif atau sama-sama diarsipkan. */
const treeAround = async ({ notes }: DataContext, page: Page): Promise<PageTree<Page>> =>
  new PageTree((await notes.list()).filter(({ archived }) => archived === page.archived));

const find = async ({ notes }: DataContext, reference: string): Promise<Page> =>
  findOne(await notes.list(), reference, "catatan", titleOf);

/** Tag dalam bentuk yang disimpan, tanpa pengulangan. */
function tagsFrom(input: readonly string[]): string[] {
  const tags = input.map(normalizeTag);
  if (tags.includes("")) throw new CliError("invalid_input", "Tag tidak boleh kosong.");
  return [...new Set(tags)];
}

/** Judul yang akan dibuang, agar heading pertama di isi yang sebenarnya tetap ada. */
const UNUSED_TITLE = "# -\n\n";

/**
 * Isi baru dari salah satu opsi, atau `undefined` bila tidak diminta. Heading pertama
 * menjadi judul, sama seperti hasil `note get`, kecuali bila judulnya disebut sendiri.
 */
async function importContent(input: {
  title?: string;
  content?: string;
  "content-file"?: string;
}): Promise<{ title: string; content: RichTextNode } | undefined> {
  const { title, content, "content-file": fromFile } = input;
  if (content !== undefined && fromFile !== undefined) {
    throw new CliError("usage", "Pakai salah satu: --content atau --content-file.");
  }
  const source = content ?? fromFile;
  if (source === undefined) return undefined;
  const { importMarkdown } = await loadConverter();
  const imported = importMarkdown(source);
  if (!title || !imported.title || imported.title === title) return imported;
  return { title, content: importMarkdown(UNUSED_TITLE + source).content };
}

/** Lampiran dan tautan catatan yang tidak dapat ditulis ulang dari Markdown. */
const countEmbeds = (document: RichTextNode): number =>
  attachmentIdsOf(document).size +
  [...walkNodes(document)].filter(({ type }) => type === "pageLink").length;

async function exportNote(
  { notes, attachments }: DataContext,
  page: Page,
  format: "markdown" | "html",
): Promise<string> {
  const titles = new Map((await notes.list()).map((other) => [other.id, titleOf(other)]));
  const files = new Map((await attachments.list()).map(({ id, name }) => [id, name]));
  const { exportHtml, exportMarkdown } = await loadConverter();
  const write = format === "html" ? exportHtml : exportMarkdown;
  return write(page.title, page.content, {
    pageTitle: (id) => titles.get(id),
    attachment: (id) => {
      const name = files.get(id);
      return name === undefined ? undefined : { name, src: encodeURI(name) };
    },
  });
}

export const noteCommands = {
  "note list": dataCommand({
    summary: "Daftar catatan, yang terbaru diubah lebih dulu",
    options: {
      tag: { type: "text", help: "Hanya yang memiliki tag ini" },
      project: { type: "ref", help: "Hanya catatan project ini" },
      parent: { type: "ref", help: "Hanya yang tepat di dalam catatan ini" },
      pinned: { type: "boolean", help: "Hanya yang disematkan" },
      archived: { type: "boolean", help: "Hanya yang diarsipkan" },
    },
    async run(context, input) {
      const projectId = await projectIdOf(context, input.project);
      const parentId = await noteIdOf(context, input.parent);
      const tag = input.tag && normalizeTag(input.tag);
      const names = await namesOf(context);
      return (await context.notes.list())
        .filter(
          (page) =>
            page.archived === (input.archived ?? false) &&
            (input.pinned === undefined || page.pinned === input.pinned) &&
            (!tag || page.tags.includes(tag)) &&
            (!projectId || page.projectId === projectId) &&
            (!parentId || page.parentId === parentId),
        )
        .map((page) => viewOf(page, names));
    },
  }),

  "note get": dataCommand({
    summary: "Isi satu catatan",
    args: ["note"],
    options: {
      format: { type: FORMATS, help: "Bentuk isinya; bawaannya markdown" },
    },
    async run(context, input) {
      const page = await find(context, input.note);
      const { format = "markdown" } = input;
      const content =
        format === "json"
          ? page.content
          : format === "text"
            ? plainTextOf(page.content)
            : await exportNote(context, page, format);
      const children = (await treeAround(context, page)).childrenOf(page.id);
      return {
        ...viewOf(page, await namesOf(context)),
        ...(children.length > 0 && {
          pages: children.map((child) => ({ id: child.id, title: titleOf(child) })),
        }),
        content,
      };
    },
  }),

  "note add": dataCommand({
    summary: "Membuat catatan; tanpa judul, # pertama di isinya menjadi judul",
    args: ["title?"],
    options: {
      ...CONTENT_OPTIONS,
      tag: { type: "list", help: "Tag" },
      project: { type: "ref", help: "Project pemiliknya" },
      parent: { type: "ref", help: "Catatan yang akan memuatnya" },
      pinned: { type: "boolean", help: "Sematkan" },
    },
    writes: true,
    async run(context, input) {
      const imported = await importContent(input);
      const { id } = await context.notes.create({
        title: input.title ?? imported?.title ?? "",
        ...present({
          content: imported?.content,
          tags: input.tag && tagsFrom(input.tag),
          projectId: await projectIdOf(context, input.project),
          parentId: await noteIdOf(context, input.parent),
        }),
      });
      if (input.pinned) await context.notes.update(id, { pinned: true });
      return { id };
    },
  }),

  "note update": dataCommand({
    summary: "Mengubah catatan; hanya opsi yang ditulis yang berubah",
    args: ["note"],
    options: {
      title: { type: "text", help: "Judul baru" },
      ...CONTENT_OPTIONS,
      append: { type: "text", help: "Tambahkan Markdown ini di akhir isinya" },
      tag: { type: "list", help: "Ganti semua tag dengan ini" },
      "add-tag": { type: "list", help: "Tambah tag" },
      "remove-tag": { type: "list", help: "Lepas tag" },
      project: { type: "ref", help: "Project", clearable: true },
      parent: {
        type: "ref",
        help: "Pindahkan ke dalam catatan ini, atau none untuk tingkat teratas",
        clearable: true,
      },
      pinned: { type: "boolean", help: "Sematkan, atau --no-pinned" },
      archived: { type: "boolean", help: "Arsipkan, atau --no-archived" },
    },
    writes: true,
    needsOption: true,
    async run(context, input) {
      const page = await find(context, input.note);
      const replacement = await importContent(input);
      const lost = replacement ? countEmbeds(page.content) : 0;
      if (lost > 0) {
        confirmLoss(
          context,
          `Catatan ini memuat ${lost} lampiran atau tautan catatan yang hilang bila isinya diganti. Lanjutkan? (Pakai --append atau “note replace” untuk mempertahankannya.)`,
        );
      }
      const addition =
        input.append === undefined
          ? undefined
          : (await loadConverter()).importMarkdown(UNUSED_TITLE + input.append).content;
      const content = replacement?.content ?? page.content;

      const removed = new Set(tagsFrom(input["remove-tag"] ?? []));
      const tags = tagsFrom([...(input.tag ?? page.tags), ...(input["add-tag"] ?? [])]);
      const next: Page = {
        ...page,
        title: input.title ?? (replacement?.title || page.title),
        tags: tags.filter((tag) => !removed.has(tag)),
        content: addition ? joinDocuments(content, addition) : content,
      };
      if (JSON.stringify(next) !== JSON.stringify(page)) await context.notes.save(next);
      const properties = patchOf({
        projectId: await projectIdOf(context, input.project),
        pinned: input.pinned,
        archived: input.archived,
      });
      if (Object.keys(properties).length > 0) {
        await context.notes.update(page.id, properties);
      }
      const parentId = await noteIdOf(context, input.parent);
      if (parentId !== undefined) {
        await context.notes.move(page.id, { parentId: parentId ?? undefined });
      }
      return { id: page.id };
    },
  }),

  "note replace": dataCommand({
    summary: "Mengganti teks di isi catatan tanpa mengubah format dan lampirannya",
    args: ["note", "text", "replacement"],
    writes: true,
    async run(context, input) {
      const page = await find(context, input.note);
      if (!input.text)
        throw new CliError("usage", "Teks yang dicari tidak boleh kosong.");
      const { document, count } = replaceText(
        page.content,
        input.text,
        input.replacement,
      );
      if (count === 0) {
        throw new CliError(
          "not_found",
          `Teks “${input.text}” tidak ada di catatan ini, atau terpotong oleh format seperti tebal.`,
        );
      }
      await context.notes.save({ ...page, content: document });
      return { id: page.id, replaced: count };
    },
  }),

  "note delete": dataCommand({
    summary:
      "Menghapus catatan beserta isinya; tugas yang terkait dilepas, bukan dihapus",
    args: ["notes..."],
    writes: true,
    async run(context, input) {
      const all = await context.notes.list();
      const chosen = findMany(all, input.notes, "catatan", titleOf);
      const targets = new Set(chosen.map(({ id }) => id));
      const inner = new Set<ID>();
      for (const page of chosen) {
        const tree = await treeAround(context, page);
        for (const { id } of tree.descendantsOf(page.id)) inner.add(id);
      }
      const others = [...inner].filter((id) => !targets.has(id)).length;
      confirmLoss(
        context,
        `Hapus catatan ${quoteAll(chosen.map(titleOf))}${others > 0 ? ` beserta ${others} halaman di dalamnya` : ""}?`,
      );
      for (const id of targets) if (!inner.has(id)) await context.notes.delete(id);
    },
  }),
};

/** Paragraf kosong di akhir dokumen, tempat kursor menunggu, tidak ikut dipertahankan. */
function joinDocuments(first: RichTextNode, second: RichTextNode): RichTextNode {
  const blocks = [...(first.content ?? [])];
  while (blocks.at(-1)?.type === "paragraph" && !blocks.at(-1)?.content?.length) {
    blocks.pop();
  }
  const [next, ...rest] = second.content ?? [];
  const last = blocks.at(-1);
  if (!last || !next || !isSameList(last, next)) {
    return { ...first, content: [...blocks, ...(next ? [next] : []), ...rest] };
  }
  const items = [...(last.content ?? []), ...(next.content ?? [])];
  return {
    ...first,
    content: [...blocks.slice(0, -1), { ...last, content: items }, ...rest],
  };
}

/** Butir yang ditambahkan setelah daftar sejenis melanjutkan daftar itu, seperti di editor. */
const isSameList = (last: RichTextNode, next: RichTextNode): boolean =>
  last.type === next.type &&
  ["bulletList", "orderedList", "taskList"].includes(last.type);

function replaceText(
  document: RichTextNode,
  text: string,
  replacement: string,
): { document: RichTextNode; count: number } {
  let count = 0;
  const visit = (node: RichTextNode): RichTextNode[] => {
    if (node.text !== undefined) {
      const parts = node.text.split(text);
      count += parts.length - 1;
      // Dokumen tidak boleh memuat teks kosong.
      const next = parts.join(replacement);
      return next ? [{ ...node, text: next }] : [];
    }
    return [node.content ? { ...node, content: node.content.flatMap(visit) } : node];
  };
  const [next = document] = visit(document);
  return { document: next, count };
}
