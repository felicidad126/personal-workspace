import type { Toaster } from "@/shared/components/toaster";
import { describeError } from "@/shared/error-message";

export type ErrorReporter = (error: unknown) => void;

/** Mencatat error lengkap ke console dan menampilkan pesan ramah lewat toast. */
export function createErrorReporter(toaster: Toaster): ErrorReporter {
  return (error) => {
    console.error(error);
    toaster.show(describeError(error));
  };
}

/** Jaring terakhir untuk error yang tidak ditangani di tempat lain. */
export function installGlobalErrorHandlers(report: ErrorReporter): void {
  window.addEventListener("error", (event) => {
    report(event.error ?? event.message);
  });
  window.addEventListener("unhandledrejection", (event) => {
    report(event.reason);
  });
}
