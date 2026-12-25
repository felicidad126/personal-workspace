import { toWebUrl } from "@/core/utilities";

const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

/** Hanya URL absolut dengan protokol yang tidak dapat menjalankan kode. */
export const isSafeLink = (url: string): boolean =>
  SAFE_PROTOCOLS.has(URL.parse(url)?.protocol ?? "");

/**
 * Alamat yang tidak dapat keluar dari tempatnya di Markdown. Browser membuang baris baru di
 * dalam alamat, jadi `isSafeLink` meloloskannya.
 */
export const encodeLink = (url: string): string =>
  url
    .trim()
    .replace(/[\t\n\r]/g, "")
    .replace(/[\s<>"`]/g, encodeURIComponent);

/**
 * Melengkapi masukan pengguna seperti `contoh.id` atau `nama@contoh.id` menjadi URL.
 * Mengembalikan `undefined` bila hasilnya tidak aman atau bukan URL.
 */
export function normalizeLink(input: string): string | undefined {
  const text = input.trim();
  if (/\s/.test(text)) return undefined;
  if (isSafeLink(text)) return text;
  return /^[^/@:]+@[^/@]+$/.test(text) ? `mailto:${text}` : toWebUrl(text);
}
