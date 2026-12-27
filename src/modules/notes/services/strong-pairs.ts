import type { StateInline } from "markdown-it";

type Delimiter = StateInline["delimiters"][number];

const ASTERISK = 0x2a;

/**
 * Memasangkan `**` yang tersisa di paragraf yang sudah memuat tulisan tebal. Docmost memutus
 * tulisan tebal di sekitar sebutan orang, misalnya `**PIC (**@budi**) sejak Mei**`, sedangkan
 * Markdown menganggap dua `**` terakhir itu hanya dapat menutup. Tanpa ini keduanya tertinggal
 * sebagai teks.
 */
export function pairLeftoverStrong({ tokens, delimiters }: StateInline): boolean {
  const pairs = delimiters.flatMap(({ end }, start) => (end < 0 ? [] : [{ start, end }]));
  const paired = new Set(pairs.flatMap(({ start, end }) => [start, end]));
  const isLeftover = (index: number): boolean =>
    [index, index + 1].every((each) => !paired.has(each) && isCloser(delimiters[each]));
  const leftovers = delimiters
    .map((_, index) => index)
    .filter(
      (index) =>
        isLeftover(index) &&
        delimiters[index]?.token === (delimiters[index + 1]?.token ?? 0) - 1,
    );

  while (leftovers.length > 1) {
    const [start = 0, end = 0] = leftovers;
    const isInside = (index: number) => index > start && index < end;
    const next = tokens[(delimiters[start + 1]?.token ?? 0) + 1];
    const canPair =
      pairs.some((pair) => pair.end < start && isStrong(delimiters[pair.end])) &&
      pairs.every((pair) => isInside(pair.start) === isInside(pair.end)) &&
      next?.type !== "softbreak" &&
      !/^\s/.test(next?.content ?? "");
    if (canPair) {
      Object.assign(delimiters[start] ?? {}, { end: end + 1 });
      Object.assign(delimiters[start + 1] ?? {}, { end });
    }
    leftovers.splice(0, canPair ? 2 : 1);
  }
  return true;
}

const isStrong = (delimiter: Delimiter | undefined): boolean =>
  delimiter?.marker === ASTERISK && delimiter.length === 2;

const isCloser = (delimiter: Delimiter | undefined): boolean =>
  isStrong(delimiter) && delimiter?.close === true && !delimiter.open;
