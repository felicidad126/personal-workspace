import type { Command, Option, Options } from "./commands/definition";

export const NAME = "cli-anything-personal-workspace";

type AnyCommand = Pick<Command<never>, "summary" | "args" | "options" | "writes">;

export const GLOBAL_OPTIONS = {
  json: { type: "boolean", help: "Cetak hasilnya sebagai satu baris JSON" },
  yes: { type: "boolean", help: "Setujui penghapusan tanpa ditanya (-y)" },
  file: { type: "text", help: "Pakai file backup ini untuk perintah ini saja" },
  browser: { type: "boolean", help: "Pakai aplikasi di Chrome untuk perintah ini saja" },
  url: { type: "text", help: "Alamat aplikasi, bila bukan alamat resminya" },
  server: { type: "text", help: "Pakai server ini untuk perintah ini saja" },
  help: { type: "boolean", help: "Tampilkan bantuan (-h)" },
} as const satisfies Options;

const usageOf = (name: string, { args }: AnyCommand): string =>
  [
    name,
    ...args.map((arg) => (arg.endsWith("?") ? `[${arg.slice(0, -1)}]` : `<${arg}>`)),
  ].join(" ");

const PLACEHOLDERS: Record<string, string> = {
  text: "teks",
  file: "file",
  ref: "id|judul",
  date: "tanggal",
  list: "teks",
  pairs: "Kolom=nilai",
};

const optionUsage = (name: string, { type }: Option): string =>
  type === "boolean"
    ? `--${name}`
    : `--${name} <${typeof type === "string" ? (PLACEHOLDERS[type] ?? type) : type.join("|")}>`;

function noteOf({ type, clearable }: Option): string {
  const notes = [
    ...(type === "list" || type === "pairs" ? ["dapat diulang"] : []),
    ...(clearable ? ["none mengosongkan"] : []),
  ];
  return notes.length > 0 ? ` (${notes.join("; ")})` : "";
}

function columns(rows: readonly (readonly [string, string])[]): string {
  const width = Math.max(0, ...rows.map(([left]) => left.length));
  return rows.map(([left, right]) => `  ${left.padEnd(width)}  ${right}`).join("\n");
}

const describeOptions = (options: Options): string =>
  columns(
    Object.entries(options).map(([name, option]) => [
      optionUsage(name, option),
      option.help + noteOf(option),
    ]),
  );

export const describeCommand = (name: string, command: AnyCommand): string =>
  [
    command.summary,
    `\nPemakaian:\n  ${NAME} ${usageOf(name, command)}`,
    ...(Object.keys(command.options).length > 0
      ? [`\nOpsi:\n${describeOptions(command.options)}`]
      : []),
    `\nOpsi umum:\n${describeOptions(GLOBAL_OPTIONS)}`,
  ].join("\n");

export const describeAll = (commands: Readonly<Record<string, AnyCommand>>): string =>
  [
    "Mengelola Personal Workspace dari baris perintah.",
    `\nPemakaian:\n  ${NAME} <perintah> [opsi]\n  ${NAME}              mode interaktif`,
    `\nPerintah:\n${columns(
      Object.entries(commands).map(([name, command]) => [
        usageOf(name, command),
        command.summary,
      ]),
    )}`,
    `\nOpsi umum:\n${describeOptions(GLOBAL_OPTIONS)}`,
    "\nData dirujuk dengan ID, awal ID, atau judulnya. Tanggal: 2026-12-31, besok, atau +3d.",
    `Rincian: ${NAME} help <perintah>`,
  ].join("\n");

/** Daftar perintah untuk dibaca program. */
export const catalogOf = (commands: Readonly<Record<string, AnyCommand>>) =>
  Object.entries(commands).map(([name, { summary, args, options, writes }]) => ({
    name,
    summary,
    args,
    options: Object.fromEntries(
      Object.entries(options).map(([option, { type, help, clearable }]) => [
        option,
        {
          ...(typeof type === "string" ? { type } : { type: "choice", choices: type }),
          help,
          ...(clearable && { clearable }),
        },
      ]),
    ),
    writes,
  }));
