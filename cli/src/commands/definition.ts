/**
 * - `file`: jalur file yang isinya dibaca CLI, atau `-` untuk masukan standar.
 * - `ref`: ID, awal ID, atau judul data lain.
 * - `list`: dapat ditulis berulang.
 * - `pairs`: `Nama=nilai`, dapat ditulis berulang.
 * - daftar teks: hanya menerima salah satunya.
 */
export type OptionType =
  "text" | "file" | "ref" | "date" | "boolean" | "list" | "pairs" | readonly string[];

export interface Option {
  type: OptionType;
  help: string;
  /** Teks kosong atau `none` mengosongkan isinya, dan sampai di perintah sebagai `null`. */
  clearable?: boolean;
}

export type Options = Readonly<Record<string, Option>>;

type ValueOf<T extends OptionType> = T extends "date"
  ? number
  : T extends "boolean"
    ? boolean
    : T extends "list"
      ? string[]
      : T extends "pairs"
        ? Record<string, unknown>
        : T extends readonly (infer Choice)[]
          ? Choice
          : string;

/** Argumen ditulis sebagai `nama`, `nama?` bila boleh kosong, atau `nama...` bila banyak. */
type ArgumentsOf<A extends string> = {
  [K in A as K extends `${string}?` | `${string}...` ? never : K]: string;
} & {
  [K in A as K extends `${infer Name}?` ? Name : never]?: string;
} & {
  [K in A as K extends `${infer Name}...` ? Name : never]: string[];
};

export type InputOf<A extends readonly string[], O extends Options> = ArgumentsOf<
  A[number]
> & {
  [K in keyof O]?:
    ValueOf<O[K]["type"]> | (O[K] extends { clearable: true } ? null : never);
};

export interface Command<Context> {
  summary: string;
  args: readonly string[];
  options: Options;
  /** Mengubah data, sehingga perubahannya dilaporkan dan dapat di-undo. */
  writes: boolean;
  /** Tidak berguna tanpa satu pun opsi. */
  needsOption: boolean;
  run: (context: Context, input: never) => Promise<unknown>;
}

export type Commands<Context> = Readonly<Record<string, Command<Context>>>;

/** Menurunkan tipe `input` dari argumen dan opsi yang dideklarasikan. */
export const commandFor =
  <Context>() =>
  <
    const A extends readonly string[] = [],
    // eslint-disable-next-line @typescript-eslint/no-generated-empty-object-type -- tanpa opsi
    const O extends Options = Record<never, never>,
  >(definition: {
    summary: string;
    args?: A;
    options?: O;
    writes?: boolean;
    needsOption?: boolean;
    run: (context: Context, input: InputOf<A, O>) => Promise<unknown>;
  }): Command<Context> => ({
    args: [],
    options: {},
    writes: false,
    needsOption: false,
    ...definition,
  });
