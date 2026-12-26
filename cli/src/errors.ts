import {
  AppError,
  ImportError,
  InputError,
  NotFoundError,
  SchemaVersionError,
  StaleWriteError,
  SyncError,
  ValidationError,
} from "@/core/errors";
import type { z } from "@/core/validation";
import { describeError } from "@/shared/error-message";

export type FailureCode =
  /** Perintah atau opsinya salah tulis. */
  | "usage"
  | "not_found"
  /** Rujukan cocok dengan lebih dari satu data. */
  | "ambiguous"
  | "invalid_input"
  /** Akan menghilangkan data, dan pengguna belum menyetujuinya. */
  | "confirmation_required"
  /** Data sudah diubah pihak lain. */
  | "conflict"
  /** Belum jelas workspace mana yang dikelola. */
  | "no_target"
  | "file"
  | "browser"
  /** Server tidak dapat dihubungi, atau menolak permintaannya. */
  | "server"
  | "unexpected";

/** Bentuk kegagalan yang dicetak dengan `--json` dan dikirim dari browser. */
export interface Failure {
  code: FailureCode;
  message: string;
  details?: unknown;
}

/** Kegagalan yang pesannya ditulis untuk pengguna CLI. */
export class CliError extends AppError {
  constructor(
    readonly code: FailureCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export function toFailure(error: unknown): Failure {
  if (error instanceof CliError) {
    const { code, message, details } = error;
    return { code, message, ...(details !== undefined && { details }) };
  }
  if (error instanceof InputError) {
    return { code: "invalid_input", message: error.message };
  }
  if (error instanceof ValidationError) {
    return { code: "invalid_input", message: describeInvalid(error) };
  }
  if (error instanceof NotFoundError) {
    return { code: "not_found", message: `Data ${error.id} tidak ditemukan.` };
  }
  if (error instanceof StaleWriteError) {
    return {
      code: "conflict",
      message: "Data ini baru saja diubah di aplikasi. Jalankan perintahnya sekali lagi.",
    };
  }
  if (error instanceof SyncError) {
    return { code: "server", message: describeServerProblem(error) };
  }
  if (error instanceof ImportError) {
    return { code: "file", message: describeError(error) };
  }
  if (error instanceof SchemaVersionError) {
    return {
      code: "browser",
      message: "Data ini dibuat oleh aplikasi yang lebih baru. Perbarui CLI ini.",
    };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { code: "unexpected", message: `Kegagalan yang tidak terduga: ${message}` };
}

function describeServerProblem(error: SyncError): string {
  switch (error.problem) {
    case "signed-out":
      return "Belum masuk ke server ini. Jalankan “connect <alamat>” di terminal.";
    case "offline":
      return "Server tidak dapat dihubungi. Pastikan server berjalan. Bila perintah ini mengubah data, periksa dulu apakah perubahannya sudah tersimpan sebelum mengulanginya.";
    case "outdated":
      return "Versi CLI ini berbeda dengan versi server. Perbarui keduanya.";
    default:
      return describeError(error);
  }
}

function describeInvalid(error: ValidationError): string {
  const issue = (error.cause as z.ZodError | undefined)?.issues[0];
  return issue
    ? `Isian “${issue.path.join(".")}” ditolak: ${issue.message}`
    : `${error.message}.`;
}
