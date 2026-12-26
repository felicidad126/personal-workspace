import { DAY_MS, today as currentDay } from "@/core/utilities";

const NAMED_DAYS: Record<string, number> = {
  yesterday: -1,
  kemarin: -1,
  today: 0,
  "hari ini": 0,
  "hari-ini": 0,
  tomorrow: 1,
  besok: 1,
  lusa: 2,
};

const DAYS_PER_UNIT: Record<string, number> = { d: 1, h: 1, w: 7, m: 7 };

/**
 * Membaca `2026-12-31`, `hari ini`, `besok`, atau jarak seperti `+3d` dan `+2w`. Tanggal
 * yang tidak ada, seperti 31 Februari, ditolak dan bukan digeser.
 */
export function parseDay(input: string, today = currentDay()): number | undefined {
  const text = input.trim().toLowerCase();
  const named = NAMED_DAYS[text];
  if (named !== undefined) return today + named * DAY_MS;

  const [, sign, amount, unit = ""] = /^([+-])(\d{1,4})([dhwm])$/.exec(text) ?? [];
  if (amount) {
    const days = Number(amount) * (DAYS_PER_UNIT[unit] ?? 1);
    return today + (sign === "-" ? -days : days) * DAY_MS;
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return undefined;
  const date = Date.parse(text);
  return !Number.isNaN(date) && new Date(date).toISOString().startsWith(text)
    ? date
    : undefined;
}
