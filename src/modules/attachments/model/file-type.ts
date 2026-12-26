import { FileRejectedError } from "@/core/errors";

/**
 * Jenis file yang boleh disimpan. HTML dan SVG sengaja tidak ada: bila dibuka dari aplikasi
 * ini, skrip di dalamnya berjalan dengan akses ke semua data.
 */
const MIME_TYPES = {
  avif: "image/avif",
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  csv: "text/csv",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  epub: "application/epub+zip",
  json: "application/json",
  m4a: "audio/mp4",
  md: "text/markdown",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  odp: "application/vnd.oasis.opendocument.presentation",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odt: "application/vnd.oasis.opendocument.text",
  pdf: "application/pdf",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  rtf: "application/rtf",
  txt: "text/plain",
  wav: "audio/wav",
  webm: "video/webm",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  zip: "application/zip",
};
const TYPE_BY_EXTENSION = new Map<string, string>(Object.entries(MIME_TYPES));

export const MAX_ATTACHMENT_BYTES = 25_000_000;

/** Nilai `accept` untuk pemilih file. */
export const ACCEPTED_FILES = Object.keys(MIME_TYPES)
  .map((extension) => `.${extension}`)
  .join(",");

const typeOf = (name: string): string | undefined =>
  TYPE_BY_EXTENSION.get(/\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? "");

/**
 * Untuk metadata yang tidak berasal dari `inspectFile`, misalnya dari backup. Nama dan jenis
 * harus cocok, agar program tidak dapat diunduh dengan menyamar sebagai teks.
 */
export const isAcceptedFile = ({
  name,
  mimeType,
}: {
  name: string;
  mimeType: string;
}): boolean => typeOf(name) === mimeType && cleanFileName(name) === name;

export const isImage = (mimeType: string): boolean => mimeType.startsWith("image/");

/**
 * Memeriksa file lalu menentukan nama dan jenis yang akan disimpan. Jenis diambil dari
 * ekstensi, bukan dari `file.type`, sehingga isi yang menyamar tidak pernah disajikan
 * sebagai jenis di luar daftar.
 */
export function inspectFile(file: Pick<File, "name" | "size">): {
  name: string;
  mimeType: string;
} {
  const name = cleanFileName(file.name);
  const mimeType = typeOf(name);
  if (!mimeType) throw new FileRejectedError(name, "unsupported");
  if (file.size === 0) throw new FileRejectedError(name, "empty");
  if (file.size > MAX_ATTACHMENT_BYTES) throw new FileRejectedError(name, "too-large");
  return { name, mimeType };
}

/** Nama yang aman dipakai lagi sebagai nama file saat diunduh. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).at(-1) ?? "";
  // eslint-disable-next-line no-control-regex -- karakter kontrol memang yang dibuang
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").trim();
  if (cleaned.length <= 200) return cleaned || "lampiran";
  const extension = /\.[^.]{1,10}$/.exec(cleaned)?.[0] ?? "";
  return `${cleaned.slice(0, 200 - extension.length)}${extension}`;
}
