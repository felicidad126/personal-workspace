/** Browser yang hanya dapat memasang aplikasi lewat menunya sendiri. */
export type ManualInstall = "ios" | "macos";

/**
 * Cara memasang aplikasi ini. `prompt`: browser menawarkan dialog pemasangan.
 * `unavailable`: browser tidak menawarkannya, atau aplikasi sudah terpasang di luar tab ini.
 */
export type InstallMethod = "installed" | "prompt" | "unavailable" | ManualInstall;

export interface AppInstaller {
  readonly method: InstallMethod;
  /** Membuka dialog pemasangan milik browser. Hanya untuk `method` bernilai `prompt`. */
  prompt(): Promise<void>;
  subscribe(listener: () => void): () => void;
}

export const isManualInstall = (method: InstallMethod): method is ManualInstall =>
  method === "ios" || method === "macos";

/**
 * Safari menghapus data situs yang lama tidak dibuka, jadi pemasangan selalu disarankan. Di
 * browser lain hanya bila penyimpanannya belum permanen.
 */
export const shouldInviteToInstall = (
  method: InstallMethod,
  isPersisted: boolean,
): boolean => isManualInstall(method) || (method === "prompt" && !isPersisted);
