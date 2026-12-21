/** Theme choice (§10): light by default, dark follows the system unless the user picked one. */
export type ThemeChoice = "light" | "dark" | "system";

export const THEME_STORAGE_KEY = "krikbuzz:theme";

/**
 * Runs inline in <head> before the first paint, so the page never flashes the wrong theme.
 * Kept as a plain string (no imports, no TypeScript-only syntax) because it is not bundled.
 */
export const THEME_BOOT_SCRIPT = `(function () {
  var key = ${JSON.stringify(THEME_STORAGE_KEY)};
  var media = window.matchMedia("(prefers-color-scheme: dark)");
  function apply() {
    var choice = null;
    try { choice = localStorage.getItem(key); } catch (e) {}
    var dark = choice === "dark" || (choice !== "light" && media.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }
  apply();
  media.addEventListener("change", apply);
  window.addEventListener("storage", function (event) { if (event.key === key) apply(); });
})();`;
