import { createInterface } from "node:readline";
import { Writable } from "node:stream";

/** Bertanya di terminal tanpa menampilkan yang diketik. Ctrl+D menjawab dengan teks kosong. */
export function askHidden(
  question: string,
  {
    input = process.stdin,
    output = process.stdout,
  }: { input?: NodeJS.ReadableStream; output?: NodeJS.WritableStream } = {},
): Promise<string> {
  const terminal = createInterface({
    input,
    output: new Writable({
      write: (_chunk, _encoding, done) => {
        done();
      },
    }),
    terminal: true,
  });
  return new Promise((resolve) => {
    let answer = "";
    terminal.once("line", (line) => {
      answer = line;
      terminal.close();
    });
    terminal.once("SIGINT", () => {
      terminal.close();
      process.kill(process.pid, "SIGINT");
    });
    terminal.once("close", () => {
      output.write("\n");
      resolve(answer);
    });
    // Baru ditulis setelah terminal berhenti menampilkan ketikan.
    output.write(question);
  });
}
