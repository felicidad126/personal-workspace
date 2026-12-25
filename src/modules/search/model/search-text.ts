/**
 * Aturan kapan sebuah kata cocok dengan yang diketik. Dipakai bersama oleh index, potongan
 * isi, dan penanda hasil, sehingga yang ditandai selalu sama dengan yang ditemukan.
 */

/** Kata yang lebih panjang, misalnya data base64 yang tertempel, dipotong. */
const MAX_WORD_LENGTH = 32;

const WORD = /[\p{L}\p{N}\p{M}]+/gu;

/**
 * Awalan Indonesia, hanya bila sisanya masih cukup panjang untuk menjadi kata. `bel-` dan
 * `pel-` hanya ada pada turunan "ajar".
 */
const PREFIX =
  /^(?:me(?:ng|ny|n|m)?|pe(?:ng|ny|n|m|r|l(?=ajar))?|be(?:r|l(?=ajar))?|ter?|di|ke|se)(?=\p{L}{3})/u;
const MAX_PREFIXES = 3;

/** Huruf pertama yang luluh setelah awalan: menulis → tulis, mengirim → kirim. */
const MELTED = /^[mp]e(ng|ny|n|m)(?=[aeiou]\p{L}{2})/u;
const MELTED_LETTERS: Record<string, string> = { ng: "k", ny: "s", n: "t", m: "p" };

const fold = (text: string): string =>
  text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();

/** Kata-kata dalam `text`, tanpa huruf besar, tanda baca, dan aksen. */
export const wordsOf = (text: string): string[] =>
  (fold(text).match(WORD) ?? []).map((word) => word.slice(0, MAX_WORD_LENGTH));

interface Variant {
  text: string;
  /** Awal varian di dalam kata; `undefined` bila hurufnya berbeda dari kata aslinya. */
  start?: number;
}

function variantsOf(word: string): Variant[] {
  const variants: Variant[] = [{ text: word, start: 0 }];
  let rest = word;
  for (let count = 0; count < MAX_PREFIXES; count += 1) {
    const melted = MELTED.exec(rest);
    if (melted) {
      const letter = MELTED_LETTERS[melted[1] ?? ""] ?? "";
      variants.push({ text: letter + rest.slice(melted[0].length) });
    }
    const next = rest.replace(PREFIX, "");
    if (next === rest) break;
    rest = next;
    variants.push({ text: rest, start: word.length - rest.length });
  }
  return variants;
}

/** Bentuk yang diindeks: setiap kata beserta kata dasarnya, tanpa pengulangan. */
export const indexTermsOf = (text: string): string[] => [
  ...new Set(
    wordsOf(text).flatMap((word) => variantsOf(word).map(({ text: term }) => term)),
  ),
];

/** Bagian `word` yang cocok dengan salah satu `queries`, sebagai `[awal, akhir]`. */
function matchIn(word: string, queries: readonly string[]): [number, number] | undefined {
  const [folded = ""] = wordsOf(word);
  for (const query of queries) {
    const variant = variantsOf(folded).find(({ text }) => text.startsWith(query));
    if (!variant) continue;
    // Setelah aksen dibuang, posisi hurufnya tidak lagi sama; seluruh kata ditandai.
    if (variant.start === undefined || fold(word).length !== word.length) {
      return [0, word.length];
    }
    return [variant.start, variant.start + query.length];
  }
  return undefined;
}

export interface TextSegment {
  text: string;
  isMatch: boolean;
}

/** Memecah `text` menjadi bagian yang cocok dan yang tidak, sesuai urutan aslinya. */
export function highlight(text: string, queries: readonly string[]): TextSegment[] {
  const segments: TextSegment[] = [];
  let end = 0;
  const push = (from: number, to: number, isMatch: boolean) => {
    if (to > from) segments.push({ text: text.slice(from, to), isMatch });
  };
  for (const { 0: word, index } of queries.length > 0 ? text.matchAll(WORD) : []) {
    const range = matchIn(word, queries);
    if (!range) continue;
    push(end, index + range[0], false);
    push(index + range[0], index + range[1], true);
    end = index + range[1];
  }
  push(end, text.length, false);
  return segments;
}

/** Huruf yang ditampilkan sebelum kata pertama yang cocok. */
const LEAD_LENGTH = 40;

/** Potongan `text` di sekitar kata pertama yang cocok, atau awalnya bila tidak ada. */
export function excerptAround(
  text: string,
  queries: readonly string[],
  maxLength: number,
): string {
  if (text.length <= maxLength) return text;
  let matchStart = 0;
  for (const { 0: word, index } of text.matchAll(WORD)) {
    if (matchIn(word, queries)) {
      matchStart = index;
      break;
    }
  }
  const from =
    matchStart > LEAD_LENGTH ? wordStartAfter(text, matchStart - LEAD_LENGTH) : 0;
  const start = Math.min(from, matchStart);
  const cut = text.slice(start, start + maxLength);
  const isEnd = start + maxLength >= text.length;
  const body = isEnd ? cut : cut.replace(/\s+\S*$/, "");
  return `${start > 0 ? "…" : ""}${body}${isEnd ? "" : "…"}`;
}

function wordStartAfter(text: string, index: number): number {
  const space = text.indexOf(" ", index);
  return space < 0 ? index : space + 1;
}
