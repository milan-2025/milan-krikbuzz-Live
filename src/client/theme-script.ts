/**
 * Theme choice. The app is always light by default, whatever the phone or computer is set to
 * (the user's decision, 2026-12-21). Dark is used only when the user picks it with the toggle.
 */
export type ThemeChoice = "light" | "dark";

export const THEME_STORAGE_KEY = "krikbuzz:theme";

/**
 * Runs inline in <head> before the first paint, so the page never flashes the wrong theme.
 * Kept as a plain string (no imports, no TypeScript-only syntax) because it is not bundled.
 * It never reads the system colour scheme.
 */
export const THEME_BOOT_SCRIPT = `(function () {
  var key = ${JSON.stringify(THEME_STORAGE_KEY)};
  function apply() {
    var choice = null;
    try { choice = localStorage.getItem(key); } catch (e) {}
    document.documentElement.dataset.theme = choice === "dark" ? "dark" : "light";
  }
  apply();
  window.addEventListener("storage", function (event) { if (event.key === key) apply(); });
})();`;
