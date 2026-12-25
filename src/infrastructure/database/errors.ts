import { z } from "@/core/validation";
import { AppError, PersistenceError, QuotaError, ValidationError } from "@/core/errors";

/** Mengubah error IndexedDB dan Zod menjadi `AppError`; `AppError` diteruskan apa adanya. */
export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof Error && error.name === "QuotaExceededError") {
    return new QuotaError("Storage penuh", { cause: error });
  }
  if (error instanceof z.ZodError) {
    return new ValidationError("Data tidak lolos skema", { cause: error });
  }
  return new PersistenceError("Operasi penyimpanan gagal", { cause: error });
}
