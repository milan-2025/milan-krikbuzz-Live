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

describe("GET /match/:id (Live tab)", () => {
  it(
    "shows the score bar, the batters and bowler, this over, the feed and the 4 tabs",
    async () => {
      const { status, html } = await page("/match/demo");
      expect(status).toBe(200);
      const visible = text(html);
      expect(visible).toContain("MNK v DHK");
      expect(visible).toMatch(/LIVE|Innings break|Finished/);
      expect(visible).toContain("CRR");
      expect(visible).toContain("Commentary");
      expect(visible).toMatch(/Over \d+/);
      for (const label of ["Live", "Predict", "Chat", "Ask AI"]) expect(visible).toContain(label);
      // The Live tab's ask box (design, phone page 2).
      expect(html).toContain('placeholder="Ask anything about this match"');
      // The page carries this cycle's deliveries so the browser can keep the scoreboard live.
      expect(html).toContain("nonStrikerId");
    },
    PAGE_TIMEOUT_MS,
  );

  it("never shows raw codes or jargon to fans", async () => {
    const visible = text((await page("/match/demo")).html);
    for (const word of ["innings_break", "WebSocket", "bucket", "undefined", "NaN"]) {
      expect(visible).not.toContain(word);
    }
  });
});

describe("match centre on desktop + the theme toggle (Phase 14)", () => {
  it(
    "has the scorecard switch, the Predict + Leaderboard and Chat panels, and a Dark mode switch",
    async () => {
      const { html } = await page("/match/demo");
      const visible = text(html);
      for (const label of ["Commentary", "Scorecard", "Leaderboard"]) {
        expect(visible).toContain(label);
      }
      expect(html).toMatch(/aria-label="Predict and leaderboard"/);
      // §10 Performance: the Chat panel's code is lazy-loaded in the browser into this slot.
      expect(html).toMatch(/aria-label="Chat panel"/);
      expect(html).toContain('role="switch"');
      expect(visible).toContain("Dark mode");
    },
    PAGE_TIMEOUT_MS,
  );

  it("serves light by default: the page itself never picks dark", async () => {
    const { html } = await page("/");
    expect(text(html)).toContain("Dark mode");
    expect(html).not.toMatch(/<html[^>]*data-theme="dark"/);
  });
});

describe("GET /login (Phase 15)", () => {
  it(
    "shows the sign-in form with labelled fields and no role choice",
    async () => {
      const { status, html } = await page("/login");
      expect(status).toBe(200);
      const visible = text(html);
      for (const label of ["Welcome back", "Email", "Password", "Sign in", "New here?"]) {
        expect(visible).toContain(label);
      }
      expect(html).toMatch(/autoComplete="current-password"|autocomplete="current-password"/);
      expect(html).not.toMatch(/name="role"/);
    },
    PAGE_TIMEOUT_MS,
  );

  it("?mode=join shows the create-account form with a clear Join free button", async () => {
    const visible = text((await page("/login?mode=join")).html);
    for (const label of ["Join Krikbuzz Live, free", "Your name", "Join free"]) {
      expect(visible).toContain(label);
    }
  });
});
