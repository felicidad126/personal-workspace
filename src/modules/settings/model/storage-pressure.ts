import type { StorageStatus } from "./device-storage";

const NEARLY_FULL = 0.8;

/** Perkiraan browser tidak persis, jadi peringatan diberikan jauh sebelum benar-benar penuh. */
export const isStorageNearlyFull = ({
  usage = 0,
  quota = 0,
}: Pick<StorageStatus, "usage" | "quota">): boolean =>
  quota > 0 && usage / quota >= NEARLY_FULL;
