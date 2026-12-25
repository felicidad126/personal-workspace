import { systemClock, type Clock } from "./clock";

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Tanggal hari ini menurut pengguna, dalam bentuk yang dijelaskan di `dateSchema`. */
export function today(clock: Clock = systemClock): number {
  const now = new Date(clock());
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}
