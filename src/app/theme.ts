import type { Theme } from "@/modules/settings";

/** Dibaca juga oleh script inline di index.html; keduanya harus sama. */
const STORAGE_KEY = "color-scheme";
const FOLLOW_SYSTEM = "light dark";

/**
 * Menerapkan tema ke dokumen. Sumber utamanya tetap store `settings`; `localStorage` hanya
 * cermin yang dapat dibaca sinkron sebelum render pertama, sehingga tema tidak berkedip.
 */
export function applyTheme(theme: Theme): void {
  setColorScheme(theme === "system" ? FOLLOW_SYSTEM : theme);
  try {
    if (theme === "system") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Tanpa cermin, tema tetap diterapkan setelah database dibuka.
  }
}

/** Mengikuti perubahan tema dari tab lain. */
export function followThemeFromOtherTabs(): void {
  window.addEventListener("storage", ({ key, newValue }) => {
    if (key === STORAGE_KEY) setColorScheme(newValue ?? FOLLOW_SYSTEM);
  });
}

function setColorScheme(content: string): void {
  document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", content);
}
