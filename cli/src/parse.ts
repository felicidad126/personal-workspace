import type { Command, Option, Options } from "./commands/definition";
import { parseDay } from "./dates";
import { CliError } from "./errors";

export interface ParsedLine {
  positionals: string[];
  /** Nilai mentah setiap opsi, sesuai urutan penulisannya. */
  options: Map<string, (string | boolean)[]>;
}

const SHORT_NAMES: Record<string, string> = { "-y": "yes", "-h": "help" };

/** `constructor` dan sejenisnya bukan nama opsi maupun perintah. */
export const ownValue = <T>(record: Readonly<Record<string, T>>, name: string) =>
  Object.hasOwn(record, name) ? record[name] : undefined;

const usage = (message: string): never => {
  throw new CliError("usage", message);
};

/** Memisahkan opsi dari argumen. Opsi yang tidak dikenal ditolak, bukan diabaikan. */
export function parseLine(tokens: readonly string[], known: Options): ParsedLine {
  const positionals: string[] = [];
  const options = new Map<string, (string | boolean)[]>();
  const add = (name: string, value: string | boolean) => {
    options.set(name, [...(options.get(name) ?? []), value]);
  };

  const rest = [...tokens];
  for (let token = rest.shift(); token !== undefined; token = rest.shift()) {
    if (token === "--") {
      positionals.push(...rest);
      break;
    }
    const written = SHORT_NAMES[token] ? `--${SHORT_NAMES[token]}` : token;
    if (!written.startsWith("--")) {
      positionals.push(token);
      continue;
    }

    const equals = written.indexOf("=");
    const name = written.slice(2, equals < 0 ? undefined : equals);
    const negated = name.startsWith("no-") ? name.slice(3) : "";
    if (ownValue(known, negated)?.type === "boolean" && equals < 0) {
      add(negated, false);
      continue;
    }
    const option =
      ownValue(known, name) ?? usage(`Tidak ada opsi --${name} di perintah ini.`);
    if (option.type === "boolean") {
      if (equals >= 0) usage(`Tulis --${name} atau --no-${name}, tanpa nilai.`);
      add(name, true);
      continue;
    }
    const value = equals < 0 ? rest.shift() : written.slice(equals + 1);
    add(name, value ?? usage(`Isi nilai untuk --${name}.`));
  }
  return { positionals, options };
}

type ReadFile = (path: string) => Promise<string>;

/** Mengubah nilai yang diketik menjadi `input` yang diterima perintah. */
export async function readInput(
  {
    args,
    options,
    needsOption,
  }: Pick<Command<never>, "args" | "options" | "needsOption">,
  line: ParsedLine,
  readFile: ReadFile,
): Promise<Record<string, unknown>> {
  const input: Record<string, unknown> = {};
  const values = [...line.positionals];
  for (const arg of args) {
    if (arg.endsWith("...")) {
      if (values.length === 0) usage(`Isi <${arg}>.`);
      input[arg.slice(0, -3)] = values.splice(0);
    } else if (values.length > 0) {
      input[arg.replace(/\?$/, "")] = values.shift();
    } else if (!arg.endsWith("?")) usage(`Isi <${arg}>.`);
  }
  if (values.length > 0) {
    usage(
      `Argumen “${values.join(" ")}” tidak dikenal. Beri tanda kutip pada teks yang memuat spasi.`,
    );
  }

  for (const [name, written] of line.options) {
    const option = options[name];
    if (option) input[name] = await readOption(name, option, written, readFile);
  }
  if (needsOption && !Object.keys(options).some((name) => name in input)) {
    usage("Tulis minimal satu opsi yang diubah.");
  }
  return input;
}

async function readOption(
  name: string,
  { type, clearable }: Option,
  written: readonly (string | boolean)[],
  readFile: ReadFile,
): Promise<unknown> {
  if (type === "list") return written;
  if (type === "pairs")
    return Object.assign(
      {},
      ...written.map((pair) => readPair(name, String(pair))),
    ) as unknown;
  if (type === "boolean") return written.at(-1);
  if (written.length > 1) usage(`--${name} hanya boleh ditulis sekali.`);

  const text = String(written[0]);
  if (clearable && (text.trim() === "" || text === "none")) return null;
  if (type === "date") {
    return (
      parseDay(text) ??
      usage(`“${text}” bukan tanggal untuk --${name}. Tulis 2026-12-31, besok, atau +3d.`)
    );
  }
  if (type === "file") return readFile(text);
  if (typeof type === "string") return text;
  const choice = text.trim().toLowerCase();
  return type.includes(choice)
    ? choice
    : usage(`“${text}” tidak berlaku untuk --${name}. Pilihannya: ${type.join(", ")}.`);
}

/** `Nama=nilai`, atau objek JSON berisi beberapa sekaligus. */
function readPair(name: string, text: string): Record<string, unknown> {
  if (text.trimStart().startsWith("{")) {
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return usage(`JSON untuk --${name} tidak dapat dibaca.`);
    }
  }
  const equals = text.indexOf("=");
  if (equals < 1) usage(`Tulis --${name} sebagai “Kolom=nilai”.`);
  return { [text.slice(0, equals).trim()]: text.slice(equals + 1) };
}

/** Memecah satu baris REPL seperti shell: tanda kutip menyatukan, `\` mengambil apa adanya. */
export function splitWords(line: string): string[] {
  const words: string[] = [];
  let word: string | undefined;
  let quote = "";
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index] ?? "";
    if (char === "\\" && quote !== "'") {
      index += 1;
      word = (word ?? "") + (line[index] ?? "");
    } else if (quote) {
      if (char === quote) quote = "";
      else word = (word ?? "") + char;
    } else if (char === '"' || char === "'") {
      quote = char;
      word ??= "";
    } else if (/\s/.test(char)) {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else word = (word ?? "") + char;
  }
  if (quote) usage("Tanda kutipnya belum ditutup.");
  if (word !== undefined) words.push(word);
  return words;
}

export function readUrl(text: string): string {
  const url = URL.parse(text);
  if (url && ["http:", "https:"].includes(url.protocol)) return url.href;
  throw new CliError(
    "usage",
    `“${text}” bukan alamat lengkap, misalnya http://127.0.0.1:4173.`,
  );
}

/** Server menyajikan semuanya dari akar alamatnya. */
export const readServerUrl = (text: string): string => new URL(readUrl(text)).origin;
