import type { Timestamp } from "../types";

/** Sumber waktu yang dapat diganti saat test. */
export type Clock = () => Timestamp;

export const systemClock: Clock = () => Date.now();
