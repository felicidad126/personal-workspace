import { PassThrough } from "node:stream";
import { expect, it } from "vitest";
import { askHidden } from "../../server/src/ask-hidden";

it("baru bertanya setelah terminal berhenti menampilkan ketikan", async () => {
  const log: string[] = [];
  const input = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: (isRaw: boolean) => log.push(isRaw ? "sembunyi" : "tampil"),
  });
  const output = new PassThrough();
  output.on("data", (chunk: Buffer) => log.push(chunk.toString()));

  const answer = askHidden("Kata sandi: ", { input, output });
  input.write("rahasib\x7fa\r");
  expect(await answer).toBe("rahasia");
  await new Promise(setImmediate);
  expect(log).toEqual(["sembunyi", "Kata sandi: ", "tampil", "\n"]);
});

it("menjawab dengan teks kosong bila masukannya berakhir", async () => {
  const input = new PassThrough();
  const answer = askHidden("Kata sandi: ", { input, output: new PassThrough() });
  input.end();
  expect(await answer).toBe("");
});
