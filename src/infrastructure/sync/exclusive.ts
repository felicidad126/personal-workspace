const LOCK_TIMEOUT_MS = 5 * 60_000;

/** Menjalankan `work` bergantian dengan semua tab lain yang memakai nama yang sama. */
export async function exclusive<T>(name: string, work: () => Promise<T>): Promise<T> {
  const { locks } = navigator as { locks?: LockManager };
  if (!locks) return work();
  // Tab yang dibekukan sistem operasi bisa menahan kuncinya terus.
  const signal = AbortSignal.timeout(LOCK_TIMEOUT_MS);
  return locks.request(name, { signal }, work);
}
