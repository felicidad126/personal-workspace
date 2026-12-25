import type { ID } from "../types";

/** Pembuat ID yang dapat diganti saat test. */
export type IdGenerator = () => ID;

export const newId: IdGenerator = () => crypto.randomUUID();
