import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { THEME_BOOT_SCRIPT, THEME_STORAGE_KEY } from "./theme-script";

/** Runs the boot script in a tiny fake browser and returns the theme it set on <html>. */
function boot({ saved = null, systemDark }: { saved?: string | null; systemDark: boolean }) {
  const documentElement = { dataset: {} as Record<string, string> };
  runInNewContext(THEME_BOOT_SCRIPT, {
    document: { documentElement },
    localStorage: { getItem: (key: string) => (key === THEME_STORAGE_KEY ? saved : null) },
    window: {
      addEventListener: () => {},
      matchMedia: () => ({ matches: systemDark, addEventListener: () => {} }),
    },
  });
  return documentElement.dataset.theme;
}

describe("theme boot script", () => {
  it("is light by default, even when the system is set to dark", () => {
    expect(boot({ systemDark: false })).toBe("light");
    expect(boot({ systemDark: true })).toBe("light");
  });

  it("uses dark only when the user chose it", () => {
    expect(boot({ saved: "dark", systemDark: false })).toBe("dark");
    expect(boot({ saved: "light", systemDark: true })).toBe("light");
    expect(boot({ saved: "something-else", systemDark: true })).toBe("light");
  });
});
