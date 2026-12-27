/** Commit yang dibangun, dengan waktunya. Berganti di setiap pembaruan, berbeda dengan versi. */
export interface Commit {
  id: string;
  date: number;
}

/** Diisi vite.config.ts. */
declare const __COMMIT__: Commit | null;

export const COMMIT = __COMMIT__ ?? undefined;
