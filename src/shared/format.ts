import { DAY_MS } from "@/core/utilities";

const DATE_TIME = new Intl.DateTimeFormat("id-ID", {
  dateStyle: "medium",
  timeStyle: "short",
});

/** Untuk tanggal kalender, yang disimpan sebagai pukul 00.00 UTC. */
const DATE = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "UTC" });

const RELATIVE_DATES = new Map([
  [-1, "kemarin"],
  [0, "hari ini"],
  [1, "besok"],
]);

/** Tanggal tanpa jam, misalnya "24 Des 2026". */
export const formatFullDate = (date: number): string => DATE.format(date);

/** Seperti `formatFullDate`, tetapi hari terdekat disebut "kemarin" atau "besok". */
export const formatDate = (date: number, today: number): string =>
  RELATIVE_DATES.get((date - today) / DAY_MS) ?? formatFullDate(date);

/** Bentuk yang dipakai atribut `value` milik `<input type="date">`. */
export const toDateInputValue = (date: number | undefined): string =>
  date === undefined ? "" : new Date(date).toISOString().slice(0, 10);

export const formatDateTime = (timestamp: number): string => DATE_TIME.format(timestamp);

const UNITS = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"] as const;

/** Ukuran ringkas untuk pengguna, misalnya "12,3 MB". */
export function formatBytes(bytes: number): string {
  const exponent = bytes < 1 ? 0 : Math.floor(Math.log10(bytes) / 3);
  const index = Math.min(exponent, UNITS.length - 1);
  return new Intl.NumberFormat("id-ID", {
    style: "unit",
    unit: UNITS[index] ?? "byte",
    maximumFractionDigits: 1,
  }).format(bytes / 1000 ** index);
}
