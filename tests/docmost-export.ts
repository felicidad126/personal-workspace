import { strToU8, Zip, ZipDeflate } from "fflate";

/** PNG 1×1 piksel. */
export const PNG_BYTES = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (letter) => letter.charCodeAt(0),
);

/** ZIP yang ditulis mengalir seperti buatan Docmost: ukuran file hanya ada di daftar isinya. */
export function zipOf(
  files: Record<string, string | Uint8Array>,
): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(chunk);
  });
  for (const [path, content] of Object.entries(files)) {
    const file = new ZipDeflate(path);
    zip.add(file);
    file.push(typeof content === "string" ? strToU8(content) : content, true);
  }
  zip.end();
  const bytes = new Uint8Array(chunks.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}

const details = (position: string, day: number) => ({
  pageId: crypto.randomUUID(),
  slugId: `slug${day}`,
  icon: null,
  position,
  parentPath: null,
  createdAt: `2026-0${day}-01T00:00:00.000Z`,
  updatedAt: `2026-0${day}-02T00:00:00.000Z`,
});

/**
 * Ekspor satu space Docmost, dengan bentuk yang sama seperti buatan `export.service.ts`,
 * termasuk garis miring di depan dan ganda pada letak lampirannya.
 */
export const docmostFiles = (): Record<string, string | Uint8Array> => ({
  "Panduan Server/": "",
  "Panduan Server.md": [
    "# Panduan Server",
    "Mulai dari [Pasang & atur](Panduan%20Server/Pasang%20%26%20atur.md), lalu baca [langkah cadangan](Panduan%20Server/Cadangan.md).",
    "![Denah](files/0193a/denah%20rak.png)",
    "[manual.pdf](files/0193b/manual.pdf)",
    ":::warning\nJangan matikan **server** saat memperbarui.\n\n- satu\n:::",
    "- [x] Pasang Node\n- [ ] Atur Tailscale",
    '<details markdown="1">\n<summary>Rincian perangkat</summary>\n\nRAM **8 GB**\n\n</details>',
    "Lihat catatan kaki[^1].",
    "[^1]: Sumber",
  ].join("\n\n"),
  "/files/0193a/denah rak.png": PNG_BYTES,
  "/files/0193b/manual.pdf": strToU8("%PDF-1.7 isi"),
  "/files/0193c/diagram.drawio.svg": "<svg xmlns='http://www.w3.org/2000/svg'/>",
  "Panduan Server/Pasang & atur.md":
    "# Pasang & atur\n\nKembali ke [Panduan Server](../Panduan%20Server.md).\n\n![](files/0193c/diagram.drawio.svg)\n\n![](files/0193d/hilang.png)",
  "Panduan Server//files/0193c/diagram.drawio.svg":
    "<svg xmlns='http://www.w3.org/2000/svg'/>",
  "Panduan Server/Cadangan.md": "# Cadangan\n\n```sh\n:::info\n[^1]: tetap\n```",
  "Resep.md": "# Resep\n\nNasi goreng, lihat [Panduan Server](Panduan%20Server.md)",
  "docmost-metadata.json": JSON.stringify({
    exportedAt: "2026-12-26T00:00:00.000Z",
    source: "docmost",
    version: "0.24.0",
    pages: {
      "Panduan%20Server.md": details("a2", 1),
      "Panduan%20Server/Pasang%20%26%20atur.md": details("Zz", 2),
      "Panduan%20Server/Cadangan.md": details("a0", 3),
      "Resep.md": details("a1", 4),
    },
  }),
});
