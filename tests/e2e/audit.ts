import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { expect, type Page } from "@playwright/test";
import type * as Axe from "axe-core";
import { overflowOf } from "./support";

const axeSource = readFile(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);

/** Aturan WCAG 2.2 AA dan praktik baik dari axe, ditambah halaman yang meluber. */
export async function expectAccessible(page: Page, state: string): Promise<void> {
  await page.evaluate(await axeSource);
  const violations = await page.evaluate(async () => {
    const { axe } = window as unknown as { axe: typeof Axe };
    // Animasi yang masih berjalan membuat kontrasnya terbaca salah.
    await Promise.all(document.getAnimations().map(({ finished }) => finished));
    const result = await axe.run({ rules: { "target-size": { enabled: true } } });
    return result.violations.map(
      ({ id: rule, nodes }) => `${rule}: ${nodes.map(({ html }) => html).join("\n")}`,
    );
  });
  expect.soft(violations, state).toEqual([]);
  expect.soft(await overflowOf(page), `${state} meluber`).toBe(0);
}
