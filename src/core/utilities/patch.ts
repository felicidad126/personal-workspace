type OptionalKey<T> = {
  [K in keyof T]-?: object extends Pick<T, K> ? K : never;
}[keyof T];

/** Perubahan sebagian. Field opsional dikosongkan dengan `undefined`. */
export type Patch<T> = {
  [K in keyof T]?: K extends OptionalKey<T> ? T[K] | undefined : T[K];
};

export function omitKey<T extends object, K extends keyof T>(
  target: T,
  key: K,
): Omit<T, K> {
  const entries = Object.entries(target);
  return Object.fromEntries(entries.filter(([name]) => name !== key)) as Omit<T, K>;
}

export function applyPatch<T extends object>(target: T, patch: Patch<NoInfer<T>>): T {
  const entries = Object.entries({ ...target, ...patch });
  return Object.fromEntries(entries.filter(([, value]) => value !== undefined)) as T;
}
