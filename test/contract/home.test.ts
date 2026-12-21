import { describe, expect, it } from "vitest";
import { baseUrl } from "../support/http";

/** The first request compiles the page in dev mode, which can take a while. */
const PAGE_TIMEOUT_MS = 120_000;

const page = async (path: string) => {
  const res = await fetch(`${baseUrl()}${path}`);
  return { status: res.status, html: await res.text() };
};

/** The page's visible text, roughly: tags and scripts removed, entities decoded. */
const text = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

describe("GET / (Home)", () => {
  it(
    "shows the live demo match card with both fictional teams and Watch live",
    async () => {
      const { status, html } = await page("/");
      expect(status).toBe(200);
      const visible = text(html);
      expect(visible).toContain("Live now");
      expect(visible).toContain("Monsoon Kings");
      expect(visible).toContain("Desert Hawks");
      expect(visible).toMatch(/LIVE|Innings break|Finished/);
      expect(html).toContain('href="/match/demo"');
      expect(visible).toContain("Watch live");
    },
    PAGE_TIMEOUT_MS,
  );

  it("shows Upcoming with the empty state and Notify me, and what fans can do", async () => {
    const visible = text((await page("/")).html);
    expect(visible).toContain("Upcoming");
    expect(visible).toContain("No other matches scheduled yet");
    expect(visible).toContain("Notify me");
    expect(visible).toContain("During a match you can");
    for (const feature of ["Predict", "Chat", "Ask AI"]) expect(visible).toContain(feature);
  });

  it("never shows raw codes or jargon to fans", async () => {
    const visible = text((await page("/")).html);
    for (const word of ["innings_break", "seq", "WebSocket", "bucket", "undefined", "null"]) {
      expect(visible).not.toContain(word);
    }
  });

  it(
    "the Watch live link leads to a page, and an unknown match is a 404",
    async () => {
      expect((await page("/match/demo")).status).toBe(200);
      expect((await page("/match/no-such-match")).status).toBe(404);
    },
    PAGE_TIMEOUT_MS,
  );
});
