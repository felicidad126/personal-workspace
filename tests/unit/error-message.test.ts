import { describe, expect, it } from "vitest";
import * as errors from "@/core/errors";
import { describeError } from "@/shared/error-message";

const UNKNOWN = describeError(new Error("apa saja"));

describe("describeError", () => {
  it.each<[string, Error, string]>([
    ["InputError", new errors.InputError("Isi judulnya."), "Isi judulnya."],
    ["QuotaError", new errors.QuotaError("x"), "Kosongkan ruang"],
    ["SchemaVersionError", new errors.SchemaVersionError("x"), "versi aplikasi"],
    ["PersistenceError", new errors.PersistenceError("x"), "gagal diakses"],
    ["StaleWriteError", new errors.StaleWriteError("pages", "a", 1, 2), "di tempat lain"],
    ["NotFoundError", new errors.NotFoundError("pages", "a"), "tidak ditemukan"],
    ["ValidationError", new errors.ValidationError("x"), "tidak sesuai format"],
    ["BackupTooLargeError", new errors.BackupTooLargeError("x"), "terlalu besar"],
  ])("menjelaskan %s", (_name, error, expected) => {
    expect(describeError(error)).toContain(expected);
  });

  it.each(["empty", "too-large", "unsupported"] as const)(
    "menyebut nama file yang ditolak karena %s",
    (reason) => {
      expect(describeError(new errors.FileRejectedError("a.exe", reason))).toMatch(
        /^“a\.exe” .+\.$/,
      );
    },
  );

  it.each(["not-a-backup", "damaged", "newer-version"] as const)(
    "menjelaskan backup yang ditolak karena %s",
    (reason) => {
      const message = describeError(new errors.ImportError(reason, "detail teknis"));
      expect(message).toContain("ackup");
      expect(message).not.toContain("detail teknis");
    },
  );

  it.each([
    "offline",
    "signed-out",
    "wrong-password",
    "too-many-attempts",
    "outdated",
    "failed",
  ] as const)("menjelaskan kegagalan sinkronisasi karena %s", (problem) => {
    const message = describeError(new errors.SyncError(problem, "detail teknis"));
    expect(message).toMatch(/\. .+\.$/);
    expect(message).not.toContain("detail teknis");
  });

  it("tidak membocorkan detail teknis atau ID", () => {
    const secret = "7d1c-rahasia";
    const all = [
      new errors.PersistenceError(secret),
      new errors.NotFoundError("pages", secret),
      new errors.StaleWriteError("pages", secret, 1, 2),
      new errors.ValidationError(secret),
      new Error(secret),
      secret,
    ];
    for (const error of all) expect(describeError(error)).not.toContain(secret);
  });

  it.each([undefined, null, "teks", {}])("tetap menjawab untuk %s", (thrown) => {
    expect(describeError(thrown)).toBe(UNKNOWN);
  });

  it("memiliki pesan khusus untuk setiap jenis error aplikasi", () => {
    const described = new Set([
      "InputError",
      "QuotaError",
      "SchemaVersionError",
      "PersistenceError",
      "StaleWriteError",
      "NotFoundError",
      "ValidationError",
      "FileRejectedError",
      "ImportError",
      "BackupTooLargeError",
      "SyncError",
    ]);
    const known = Object.keys(errors).filter((name) => name !== "AppError");
    expect(known.filter((name) => !described.has(name))).toEqual([]);
  });
});
