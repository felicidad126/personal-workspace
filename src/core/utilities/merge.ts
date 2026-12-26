type PlainObject = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is PlainObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Membandingkan dua nilai JSON tanpa memedulikan urutan key. */
export function isSameJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => isSameJson(item, b[index]));
  }
  if (!isObject(a) || !isObject(b)) return false;
  const keys = Object.keys(a).filter((key) => a[key] !== undefined);
  return (
    keys.length === Object.keys(b).filter((key) => b[key] !== undefined).length &&
    keys.every((key) => isSameJson(a[key], b[key]))
  );
}

type Side = "local" | "remote";

/**
 * Menggabungkan dua nilai JSON yang sama-sama berasal dari `base`. Yang berubah di satu sisi
 * saja dipertahankan; `prefer` menentukan pemenangnya bila keduanya mengubah nilai yang sama.
 * `undefined` berarti nilainya tidak ada.
 */
export function mergeJson(
  base: unknown,
  local: unknown,
  remote: unknown,
  prefer: Side,
): unknown {
  if (isSameJson(local, remote) || isSameJson(base, remote)) return local;
  if (isSameJson(base, local)) return remote;
  if (isObject(local) && isObject(remote)) {
    return mergeObjects(isObject(base) ? base : {}, local, remote, prefer);
  }
  const [localItems, remoteItems] = [indexById(local), indexById(remote)];
  if (localItems && remoteItems) {
    return mergeLists(indexById(base) ?? new Map(), localItems, remoteItems, prefer);
  }
  return prefer === "local" ? local : remote;
}

export function mergeObjects(
  base: PlainObject,
  local: PlainObject,
  remote: PlainObject,
  prefer: Side,
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(remote), ...Object.keys(local)])) {
    const value = mergeJson(base[key], local[key], remote[key], prefer);
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

/** Penanda satu item daftar: teksnya sendiri, atau `id` objeknya. */
const identityOf = (item: unknown): string | undefined => {
  if (typeof item === "string") return item;
  return isObject(item) && typeof item.id === "string" ? item.id : undefined;
};

/** `undefined` bila item di daftar ini tidak dapat dibedakan satu sama lain. */
function indexById(value: unknown): Map<string, unknown> | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = new Map<string, unknown>();
  for (const item of value as unknown[]) {
    const id = identityOf(item);
    if (id === undefined || items.has(id)) return undefined;
    items.set(id, item);
  }
  return items;
}

/** Menggabungkan daftar per item, misalnya tag atau kolom database. */
function mergeLists(
  base: ReadonlyMap<string, unknown>,
  local: ReadonlyMap<string, unknown>,
  remote: ReadonlyMap<string, unknown>,
  prefer: Side,
): unknown[] {
  const [first, second] = prefer === "local" ? [local, remote] : [remote, local];
  return [...new Set([...first.keys(), ...second.keys()])].flatMap((id) => {
    const merged = mergeJson(base.get(id), local.get(id), remote.get(id), prefer);
    return merged === undefined ? [] : [merged];
  });
}
