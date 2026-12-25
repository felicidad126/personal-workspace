/** URL absolut dengan protokol http atau https. */
export const isWebUrl = (text: string): boolean =>
  ["http:", "https:"].includes(URL.parse(text)?.protocol ?? "");

/** Nama domain, alamat IPv4, atau `localhost`, diikuti port, jalur, atau akhir teks. */
const HOST =
  /^(?:(?:[^\s/?#:@.]+\.)+\p{L}[\p{L}\d-]+|\d{1,3}(?:\.\d{1,3}){3}|localhost)(?=$|[/?#:])/iu;

/**
 * Melengkapi masukan seperti `contoh.id/halaman` menjadi URL. Mengembalikan `undefined`
 * bila hasilnya bukan alamat web.
 */
export function toWebUrl(input: string): string | undefined {
  const text = input.trim();
  if (!text || /\s/.test(text)) return undefined;
  if (isWebUrl(text)) return text;
  const candidate = `https://${text}`;
  return HOST.test(text) && isWebUrl(candidate) ? candidate : undefined;
}
