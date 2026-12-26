import { createInterface, type Interface } from "node:readline/promises";
import { text as readAll } from "node:stream/consumers";
import { DATA_COMMANDS } from "./commands";
import type { Command, Option } from "./commands/definition";
import { SESSION_COMMANDS } from "./commands/session";
import type { ChangeSummary } from "./engine/change-set";
import { CliError, toFailure, type Failure } from "./errors";
import { fullPath, readFileOrFail } from "./files";
import { catalogOf, describeAll, describeCommand, GLOBAL_OPTIONS, NAME } from "./help";
import { describeChanges, describeData } from "./output";
import { askHidden } from "../../server/src/ask-hidden";
import {
  ownValue,
  parseLine,
  readInput,
  readServerUrl,
  readUrl,
  splitWords,
  type ParsedLine,
} from "./parse";
import { CLI_VERSION, Session } from "./session";

const COMMANDS: Readonly<Record<string, Command<never>>> = {
  ...SESSION_COMMANDS,
  ...DATA_COMMANDS,
};

const EXIT_CODES: Partial<Record<Failure["code"], number>> = {
  usage: 2,
  confirmation_required: 3,
};

const DECLINED = "Dibatalkan. Tidak ada yang berubah.";

interface Outcome {
  data?: unknown;
  /** Hanya untuk perintah yang mengubah data. */
  changes?: ChangeSummary[];
  unreadable?: number;
  /** Pengganti `data` untuk dibaca manusia. */
  text?: string;
  notices?: string[];
}

class Cli {
  /** Pesan selama perintah berjalan, misalnya letak salinan file asli. */
  readonly #notices: string[] = [];
  readonly #session = new Session({
    notify: (message) => this.#notices.push(message),
    askPassword: () => this.#askPassword(),
  });
  /** Hanya ada bila perintahnya diketik di terminal. */
  #terminal: Interface | undefined;
  /** Opsi umum yang berlaku untuk setiap baris REPL. */
  #defaults: readonly string[] | undefined;

  /** Menjalankan satu perintah dan mengembalikan kode keluar proses. */
  async run(command: readonly string[] | string, wantsJson: boolean): Promise<number> {
    let isJson = wantsJson;
    try {
      const tokens =
        typeof command === "string"
          ? [...(this.#defaults ?? []), ...splitWords(command)]
          : command;
      isJson ||= tokens.includes("--json");
      const outcome = await this.#dispatch(tokens, isJson);
      print({ ...outcome, notices: this.#notices.splice(0) }, isJson);
      return 0;
    } catch (error) {
      const failure = toFailure(error);
      if (isJson) console.log(JSON.stringify({ ok: false, error: failure }));
      else console.error(describeFailure(failure));
      return EXIT_CODES[failure.code] ?? 1;
    }
  }

  /** Membaca perintah baris demi baris sampai “exit” atau masukannya habis. */
  async repl(defaults: readonly string[], isJson: boolean): Promise<number> {
    this.#defaults = defaults;
    const isInteractive = process.stdin.isTTY && !isJson;
    const terminal = createInterface({
      input: process.stdin,
      ...(isInteractive && { output: process.stdout, prompt: "workspace> " }),
    });
    if (isInteractive) {
      this.#terminal = terminal;
      console.log(
        `${NAME} ${CLI_VERSION}\nKetik “help” untuk bantuan, “exit” untuk keluar.`,
      );
      terminal.prompt();
    }

    let exitCode = 0;
    for await (const line of terminal) {
      const command = line.trim();
      if (command === "exit" || command === "quit") break;
      if (command && !command.startsWith("#")) {
        const code = await this.run(command, isJson);
        if (!isInteractive) exitCode ||= code;
      }
      if (isInteractive) terminal.prompt();
    }
    terminal.close();
    return exitCode;
  }

  close(): Promise<void> {
    return this.#session.close();
  }

  async #dispatch(tokens: readonly string[], isJson: boolean): Promise<Outcome> {
    const { leading, rest } = splitLeadingOptions(tokens);
    if (rest[0] === "help" || rest.length === 0) return help(rest.slice(1));
    const { name, command, args } = findCommand(rest);
    const line = parseLine([...leading, ...args], {
      ...command.options,
      ...GLOBAL_OPTIONS,
    });
    if (line.options.has("help")) return help([name]);

    const input = await readInput(command, line, (path) => this.#readText(path));
    await this.#applyGlobals(line);
    const attempt = () => this.#execute(name, command, input, args);
    try {
      return await attempt();
    } catch (error) {
      const failure = toFailure(error);
      if (failure.code !== "confirmation_required" || isJson) throw error;
      const answer = await this.#confirm(failure.message);
      if (answer === undefined) throw error;
      if (!answer) {
        throw new CliError("confirmation_required", DECLINED);
      }
      this.#session.confirmed = true;
      return attempt();
    }
  }

  async #execute(
    name: string,
    command: Command<never>,
    input: Record<string, unknown>,
    args: readonly string[],
  ): Promise<Outcome> {
    if (name in DATA_COMMANDS) {
      const { data, summary, unreadable } = await this.#session.run(
        name,
        input,
        labelOf(name, args),
      );
      return { data, unreadable, ...(command.writes && { changes: summary }) };
    }
    const data = await command.run(this.#session as never, input as never);
    if (!command.writes) return { data };
    const { command: reverted, summary } = data as {
      command: string;
      summary: ChangeSummary[];
    };
    const verb = name === "undo" ? "Dikembalikan" : "Diterapkan lagi";
    return {
      data: { command: reverted },
      changes: summary,
      text: `${verb}: ${reverted}\n${describeChanges(summary)}`,
    };
  }

  async #applyGlobals({ options }: ParsedLine): Promise<void> {
    const last = (name: string) => options.get(name)?.at(-1);
    const [file, url, server] = [last("file"), last("url"), last("server")];
    const isBrowser = last("browser") === true || url !== undefined;
    if (
      [file !== undefined, server !== undefined, isBrowser].filter(Boolean).length > 1
    ) {
      throw new CliError("usage", "Pakai salah satu: --file, --browser, atau --server.");
    }
    const session = this.#session;
    session.confirmed = last("yes") === true;
    session.override = undefined;
    if (file !== undefined) {
      session.override = { type: "file", path: await fullPath(String(file)) };
    } else if (server !== undefined) {
      session.override = { type: "server", url: readServerUrl(String(server)) };
    } else if (isBrowser) {
      session.override = {
        type: "browser",
        url: url === undefined ? await session.appUrl() : readUrl(String(url)),
      };
    }
  }

  /** `undefined` bila tidak ada orang yang dapat ditanya. */
  async #confirm(question: string): Promise<boolean | undefined> {
    if (!process.stdin.isTTY || !process.stderr.isTTY) return undefined;
    const terminal =
      this.#terminal ?? createInterface({ input: process.stdin, output: process.stderr });
    try {
      const answer = await terminal.question(`${question} [y/T] `);
      return ["y", "ya", "yes"].includes(answer.trim().toLowerCase());
    } finally {
      if (terminal !== this.#terminal) terminal.close();
    }
  }

  /** `undefined` bila tidak ada orang yang dapat ditanya. */
  async #askPassword(): Promise<string | undefined> {
    // Terminal yang sedang membaca perintah akan menampilkan yang diketik.
    if (this.#defaults || !process.stdin.isTTY || !process.stderr.isTTY) return undefined;
    return askHidden("Kata sandi: ", { output: process.stderr });
  }

  async #readText(path: string): Promise<string> {
    if (path !== "-") return (await readFileOrFail(path)).toString("utf8");
    if (this.#defaults) {
      throw new CliError("usage", "“-” tidak dapat dipakai di mode interaktif.");
    }
    return readAll(process.stdin);
  }
}

/** Opsi umum boleh ditulis sebelum nama perintah, misalnya `--json task list`. */
function splitLeadingOptions(tokens: readonly string[]) {
  let end = 0;
  while (tokens[end]?.startsWith("-")) {
    const [name = "", value] = tokens[end]?.slice(2).split("=", 2) ?? [];
    const isText = ownValue<Option>(GLOBAL_OPTIONS, name)?.type === "text";
    end += isText && value === undefined ? 2 : 1;
  }
  return { leading: tokens.slice(0, end), rest: tokens.slice(end) };
}

const MAX_LABEL_LENGTH = 120;

/** Perintah seperti yang diketik, untuk riwayat undo. Isi catatan yang panjang dipotong. */
function labelOf(name: string, args: readonly string[]): string {
  const words = args.map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg));
  const label = [name, ...words].join(" ").replace(/\s+/g, " ");
  return label.length > MAX_LABEL_LENGTH
    ? `${label.slice(0, MAX_LABEL_LENGTH - 1)}…`
    : label;
}

function findCommand(tokens: readonly string[]) {
  for (const length of [2, 1]) {
    const name = tokens.slice(0, length).join(" ");
    const command = ownValue(COMMANDS, name);
    if (command) return { name, command, args: tokens.slice(length) };
  }
  const [group = ""] = tokens;
  const related = Object.keys(COMMANDS).filter((name) => name.startsWith(`${group} `));
  throw new CliError(
    "usage",
    related.length > 0
      ? `Tulis salah satu: ${related.join(", ")}.`
      : `Tidak ada perintah “${group}”. Jalankan “help” untuk daftarnya.`,
  );
}

function help(words: readonly string[]): Outcome {
  const topic = words.filter((word) => !word.startsWith("-")).join(" ");
  const chosen = Object.fromEntries(
    Object.entries(COMMANDS).filter(
      ([name]) => !topic || name === topic || name.startsWith(`${topic} `),
    ),
  );
  const [first] = Object.entries(chosen);
  if (!first) throw new CliError("usage", `Tidak ada perintah “${topic}”.`);
  return {
    data: catalogOf(chosen),
    text: first[0] === topic ? describeCommand(...first) : describeAll(chosen),
  };
}

function print(outcome: Outcome, isJson: boolean): void {
  const { data, changes, unreadable = 0, text, notices = [] } = outcome;
  if (isJson) {
    console.log(
      JSON.stringify({
        ok: true,
        data: data ?? null,
        ...(changes && { changes }),
        ...(unreadable > 0 && { unreadable }),
        ...(notices.length > 0 && { notices }),
      }),
    );
    return;
  }
  // Setelah perubahan, `data` hanya berisi ID yang sudah disebut di daftar perubahannya.
  console.log(text ?? (changes ? describeChanges(changes) : describeData(data)));
  if (unreadable > 0) {
    notices.push(`${unreadable} data tidak dapat dibaca dan dilewati. Jalankan “check”.`);
  }
  // Ke keluaran kesalahan, agar tidak tercampur dengan hasil yang disalurkan.
  for (const notice of notices) console.error(notice);
}

function describeFailure({ code, message, details }: Failure): string {
  const { candidates = [] } = (details ?? {}) as {
    candidates?: { id: string; title: string }[];
  };
  return [
    message,
    ...candidates.map(({ id, title }) => `  ${id}  ${title}`),
    ...(code === "confirmation_required" && message !== DECLINED
      ? ["Tambahkan --yes untuk menyetujuinya."]
      : []),
  ].join("\n");
}

async function main(): Promise<void> {
  // `cli … | head` menutup keluaran lebih dulu; itu bukan kegagalan.
  process.stdout.on("error", () => process.exit(0));
  const tokens = process.argv.slice(2);
  if (tokens.includes("--version")) {
    console.log(CLI_VERSION);
    return;
  }
  const isJson = tokens.includes("--json");
  const { rest } = splitLeadingOptions(tokens);
  const isRepl =
    rest.length === 0 && !tokens.some((token) => ["--help", "-h"].includes(token));
  const cli = new Cli();
  try {
    process.exitCode = await (isRepl
      ? cli.repl(tokens, isJson)
      : cli.run(tokens, isJson));
  } finally {
    await cli.close();
  }
}

await main();
