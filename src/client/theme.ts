import { useSyncExternalStore } from "react";

import { THEME_STORAGE_KEY } from "./theme-script";

export { THEME_STORAGE_KEY, type ThemeChoice } from "./theme-script";

export type AppliedTheme = "light" | "dark";

/** Sets the theme on <html> for this page view only (the dev preview uses this). */
export function applyTheme(theme: AppliedTheme): void {
  document.documentElement.dataset.theme = theme;
}

/**
 * The theme toggle's choice: applied now and saved, so the boot script uses it on every visit
 * (and other open tabs follow, through the storage event). Light stays the default.
 */
export function saveTheme(theme: AppliedTheme): void {
  applyTheme(theme);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Private mode or storage full: the choice still holds for this page view.
  }
}

function readTheme(): AppliedTheme | null {
  const theme = document.documentElement.dataset.theme;
  return theme === "dark" || theme === "light" ? theme : null;
}

function subscribeTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

/** The theme on <html> right now; null while rendering on the server. */
export function useAppliedTheme(): AppliedTheme | null {
  return useSyncExternalStore(subscribeTheme, readTheme, () => null);
}
