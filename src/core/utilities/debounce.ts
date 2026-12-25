export interface Debounced<A extends unknown[]> {
  (...args: A): void;
  /** Menjalankan panggilan yang tertunda sekarang juga, bila ada. */
  flush(): void;
  cancel(): void;
}

/** Menunda `fn` sampai tidak ada panggilan baru selama `delayMs`; argumen terakhir dipakai. */
export function debounce<A extends unknown[]>(
  fn: (...args: A) => void,
  delayMs: number,
): Debounced<A> {
  let pending: { timer: ReturnType<typeof setTimeout>; args: A } | undefined;

  const cancel = () => {
    clearTimeout(pending?.timer);
    pending = undefined;
  };
  const flush = () => {
    if (!pending) return;
    const { args } = pending;
    cancel();
    fn(...args);
  };
  const debounced = (...args: A) => {
    cancel();
    pending = { timer: setTimeout(flush, delayMs), args };
  };

  return Object.assign(debounced, { flush, cancel });
}
