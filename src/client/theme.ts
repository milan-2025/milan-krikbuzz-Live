import { useSyncExternalStore } from "react";

export { THEME_STORAGE_KEY, type ThemeChoice } from "./theme-script";

export type AppliedTheme = "light" | "dark";

/** Sets the theme on <html> for this page view (the saved choice comes with the toggle). */
export function applyTheme(theme: AppliedTheme): void {
  document.documentElement.dataset.theme = theme;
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
