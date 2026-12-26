import type { ID } from "@/core/types";

/** Tujuan alamat di dalam file yang diimpor bersama file lainnya. */
export interface ImportReferences {
  page(href: string): { id: ID; name: string } | undefined;
  attachment(href: string): { id: ID; name: string; isImage: boolean } | undefined;
}

const ID_ATTRIBUTES = ["data-attachment-image", "data-attachment-file", "data-page-link"];
const PARAGRAPHS = "p, h1, h2, h3, h4, h5, h6, summary";
const SPLITTABLE = new Set("A B DEL EM H1 H2 H3 H4 H5 H6 I P S SPAN STRONG".split(" "));

/** Menghubungkan tautan dan gambar di `body` dengan halaman dan lampiran yang diimpor. */
export function linkReferences(body: Element, references: ImportReferences): void {
  // ID di dalam file berasal dari workspace lain, jadi tidak boleh dipercaya.
  for (const name of ID_ATTRIBUTES) {
    body.querySelectorAll(`[${name}]`).forEach((element) => {
      element.removeAttribute(name);
    });
  }
  body.querySelectorAll("img").forEach((image) => {
    const source = image.getAttribute("src") ?? "";
    const attachment = references.attachment(source);
    if (attachment) {
      const { id, isImage } = attachment;
      const block = isImage ? createImage(image, id) : createFile(image, id);
      image.replaceWith(block);
      liftBlock(block);
    } else if (!image.alt && !source.includes(":")) {
      // Yang tidak ikut diimpor tetap terlihat pernah ada di sini.
      image.alt = fileNameOf(source);
    }
  });
  body.querySelectorAll("a[href]").forEach((link) => {
    const href = link.getAttribute("href") ?? "";
    const page = references.page(href);
    if (page) {
      replacePageLink(link, page);
      return;
    }
    const attachment = references.attachment(href);
    if (attachment) replaceFileLink(link, attachment);
  });
}

function createImage(image: HTMLImageElement, id: ID): Element {
  const block = image.ownerDocument.createElement("img");
  block.dataset.attachmentImage = id;
  block.alt = image.alt;
  return block;
}

function createFile(element: Element, id: ID): Element {
  const block = element.ownerDocument.createElement("div");
  block.dataset.attachmentFile = id;
  return block;
}

/**
 * Tautan ke halaman selalu menampilkan judulnya, jadi teks lain disimpan di depannya. Judul
 * blok lipat hanya memuat teks, jadi tautannya menjadi baris pertama isinya.
 */
function replacePageLink(link: Element, { id, name }: { id: ID; name: string }): void {
  const pageLink = link.ownerDocument.createElement("a");
  pageLink.dataset.pageLink = id;
  const summary = link.closest("summary");
  if (summary) {
    const paragraph = link.ownerDocument.createElement("p");
    paragraph.append(pageLink);
    summary.after(paragraph);
    link.replaceWith(link.textContent.trim() ? link.textContent : name);
    return;
  }
  const isTitle =
    !link.textContent.trim() || lettersOf(link.textContent) === lettersOf(name);
  if (isTitle) link.replaceWith(pageLink);
  else link.replaceWith(...link.childNodes, " (", pageLink, ")");
}

/** Kalimat yang menyebut lampiran tetap utuh; lampirannya tampil setelah kalimat itu. */
function replaceFileLink(link: Element, { id, name }: { id: ID; name: string }): void {
  const block = createFile(link, id);
  const isNamed = !link.textContent.trim() || link.textContent.trim() === name;
  if (isAlone(link) && !link.closest("summary")) {
    link.after(block);
    if (isNamed) link.remove();
    else link.replaceWith(...link.childNodes);
    liftBlock(block);
    return;
  }
  const paragraph = link.closest(PARAGRAPHS);
  if (paragraph) paragraph.after(block);
  else link.after(block);
  link.replaceWith(...link.childNodes);
}

/** Apakah `link` memenuhi barisnya sendiri. */
function isAlone({ previousSibling, nextSibling }: Element): boolean {
  const before = previousSibling?.textContent ?? "";
  const after = nextSibling?.textContent ?? "";
  return /(?:^|\n)[ \t]*$/.test(before) && /^[ \t]*(?:\n|$)/.test(after);
}

/** Mengeluarkan blok dari paragraf yang memuatnya; teks di kedua sisinya tetap terpisah. */
function liftBlock(block: Element): void {
  block.closest("summary")?.after(block);
  for (
    let parent = block.parentElement;
    parent && SPLITTABLE.has(parent.tagName);
    parent = block.parentElement
  ) {
    const rest = parent.cloneNode() as Element;
    while (block.nextSibling) rest.append(block.nextSibling);
    parent.after(block);
    if (!isEmpty(rest)) block.after(rest);
    if (isEmpty(parent)) parent.remove();
  }
  // Butir daftar selalu diawali paragraf. Tanpa itu bloknya keluar dari daftar.
  const isInItem = block.parentElement?.tagName === "LI";
  if (isInItem && !hasTextBefore(block))
    block.before(block.ownerDocument.createElement("p"));
}

function hasTextBefore({ previousSibling }: Node): boolean {
  if (!previousSibling) return false;
  return (
    previousSibling.nodeName === "P" ||
    Boolean(previousSibling.textContent?.trim()) ||
    hasTextBefore(previousSibling)
  );
}

const isEmpty = (element: Element): boolean =>
  !element.textContent.trim() && !element.querySelector("img, a[data-page-link]");

const lettersOf = (text: string): string =>
  text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

function fileNameOf(source: string): string {
  const name = source.split(/[?#]/)[0]?.split("/").at(-1) ?? "";
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}
