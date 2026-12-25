/** Menyatukan baris menjadi satu, misalnya untuk judul yang ditempel dari tempat lain. */
export const toSingleLine = (text: string): string =>
  text.includes("\n")
    ? text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join(" ")
    : text;
