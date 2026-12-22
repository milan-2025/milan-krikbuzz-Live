import { afterEach, describe, expect, it, vi } from "vitest";
import { computeScoreboard } from "@/shared/scoreboard";
import type { BallMessage, Delivery, PublicMatch, Team } from "@/shared/types";
import {
  SNAPSHOTS_KEPT,
  SnapshotStore,
  isNewer,
  makeSnapshot,
  offlineBanner,
  snapshotHeadline,
  type MatchSnapshot,
  type SnapshotBackend,
  type SnapshotInput,
} from "./offline-store";

const team = (shortName: string, name: string): Team => ({
  name,
  shortName,
  players: Array.from({ length: 11 }, (_, i) => ({
    id: `${shortName}${i + 1}`,
    name: `${shortName} Player ${i + 1}`,
    role: "batter" as const,
  })),
});

const match: PublicMatch = {
  id: "demo",
  title: "Test",
  teamA: team("AAA", "Alpha Hawks"),
  teamB: team("BBB", "Bravo Lions"),
  format: "T20",
  oversPerInnings: 20,
  status: "live",
  cycle: 2,
  currentInnings: 1,
};

const ball = (seq: number) => ({ seq, innings: 1 }) as BallMessage;
const delivery = (seq: number, cycle: number): Delivery =>
  ({ seq, cycle, matchId: "demo" }) as Delivery;

function input(extra: Partial<SnapshotInput> = {}): SnapshotInput {
  return {
    matchId: "demo",
    match,
    deliveries: [],
    feed: [],
    commentary: {},
    summaries: [],
    lastSeq: 0,
    headline: "",
    ...extra,
  };
}

describe("makeSnapshot", () => {
  it("keeps the last 30 balls, oldest first, with only their commentary", () => {
    const feed = Array.from({ length: 40 }, (_, i) => ball(40 - i)); // newest first, like the page
    const commentary = { 5: "too old", 11: "kept", 40: "latest" };
    const snapshot = makeSnapshot(input({ feed, commentary, lastSeq: 40 }), 1_000);
    expect(snapshot.recent.map((b) => b.seq)).toEqual(Array.from({ length: 30 }, (_, i) => i + 11));
    expect(snapshot.commentary).toEqual({ 11: "kept", 40: "latest" });
    expect(snapshot.savedAt).toBe(1_000);
    expect(snapshot.lastSeq).toBe(40);
  });

  it("keeps only the last innings summary and this cycle's deliveries", () => {
    const s1 = { innings: 1 as const, summary: "one", highlights: [] };
    const s2 = { innings: 2 as const, summary: "two", highlights: [] };
    const snapshot = makeSnapshot(
      input({ summaries: [s2, s1], deliveries: [delivery(1, 1), delivery(2, 2)] }),
      0,
    );
    expect(snapshot.summaries).toEqual([s2]);
    expect(snapshot.deliveries.map((d) => d.seq)).toEqual([2]);
    expect(makeSnapshot(input(), 0).summaries).toEqual([]);
  });
});

describe("isNewer", () => {
  it("uses the saved copy only when it has later balls than the page", () => {
    const saved = { lastSeq: 50 } as MatchSnapshot;
    expect(isNewer(saved, { lastSeq: 40 })).toBe(true);
    expect(isNewer(saved, { lastSeq: 50 })).toBe(false);
    expect(isNewer(saved, { lastSeq: 60 })).toBe(false);
    expect(isNewer(null, { lastSeq: 0 })).toBe(false);
  });
});

describe("offlineBanner", () => {
  it("says when the score is from", () => {
    const at = new Date(2026, 11, 22, 10, 42).getTime();
    // The space before AM differs between ICU versions.
    expect(offlineBanner(at, "en-US")).toMatch(
      /^You're offline\. Showing the last score from 10:42\sAM\.$/u,
    );
  });
});

describe("snapshotHeadline", () => {
  it("names the batting side with its score", () => {
    const board = computeScoreboard(
      [
        {
          matchId: "demo",
          seq: 7,
          cycle: 2,
          innings: 1,
          over: 0,
          ballInOver: 1,
          legal: true,
          battingTeam: "AAA",
          bowlingTeam: "BBB",
          batterId: "AAA1",
          nonStrikerId: "AAA2",
          bowlerId: "BBB11",
          runsBat: 4,
          extras: { type: null, runs: 0 },
          totalRuns: 4,
          wicket: null,
          isFour: true,
          isSix: false,
          createdAt: new Date(0).toISOString(),
        },
      ],
      { battingFirst: match.teamA, bowlingFirst: match.teamB, oversPerInnings: 20, cycle: 2 },
    );
    expect(snapshotHeadline(match, board)).toBe("Alpha Hawks 4/0 (0.1 ov)");
  });

  it("says when nothing has been bowled, and gives the result at the end", () => {
    const empty = computeScoreboard([], {
      battingFirst: match.teamA,
      bowlingFirst: match.teamB,
      oversPerInnings: 20,
      cycle: 2,
    });
    expect(snapshotHeadline(match, empty)).toBe("Not started yet");
    expect(
      snapshotHeadline(match, { ...empty, matchComplete: true, result: "Bravo Lions won" }),
    ).toBe("Bravo Lions won");
  });
});

function memoryBackend(): SnapshotBackend & { data: Map<string, MatchSnapshot> } {
  const data = new Map<string, MatchSnapshot>();
  return {
    data,
    get: async (id) => data.get(id),
    put: async (s) => {
      data.set(s.matchId, s);
    },
    all: async () => [...data.values()],
    remove: async (id) => {
      data.delete(id);
    },
  };
}

const snap = (matchId: string, lastSeq: number, savedAt: number) =>
  ({ matchId, lastSeq, savedAt }) as MatchSnapshot;

describe("SnapshotStore", () => {
  afterEach(() => vi.useRealTimers());

  it("saves and loads a match's snapshot", async () => {
    const store = new SnapshotStore(memoryBackend());
    expect(await store.save(snap("a", 5, 1))).toBe(true);
    expect(await store.load("a")).toMatchObject({ lastSeq: 5 });
    expect(await store.load("missing")).toBeNull();
  });

  it("never replaces a snapshot with older balls (a page served from the cache)", async () => {
    const backend = memoryBackend();
    const store = new SnapshotStore(backend);
    await store.save(snap("a", 50, 1));
    expect(await store.save(snap("a", 40, 2))).toBe(false);
    expect(backend.data.get("a")?.lastSeq).toBe(50);
    expect(await store.save(snap("a", 50, 3))).toBe(true); // same balls, e.g. new commentary
  });

  it(`keeps only the ${SNAPSHOTS_KEPT} most recently saved matches`, async () => {
    const backend = memoryBackend();
    const store = new SnapshotStore(backend);
    for (let i = 1; i <= SNAPSHOTS_KEPT + 2; i++) await store.save(snap(`m${i}`, 1, i));
    expect([...backend.data.keys()].sort()).toEqual(["m3", "m4", "m5", "m6", "m7"]);
    expect((await store.list()).map((s) => s.matchId)).toEqual(["m7", "m6", "m5", "m4", "m3"]);
  });

  it("never throws when storage is missing, broken or stuck", async () => {
    expect(await new SnapshotStore(null).save(snap("a", 1, 1))).toBe(false);
    expect(await new SnapshotStore(null).load("a")).toBeNull();
    expect(await new SnapshotStore(null).list()).toEqual([]);

    const broken: SnapshotBackend = {
      get: () => Promise.reject(new Error("quota")),
      put: () => Promise.reject(new Error("quota")),
      all: () => Promise.reject(new Error("quota")),
      remove: () => Promise.reject(new Error("quota")),
    };
    const store = new SnapshotStore(broken);
    expect(await store.save(snap("a", 1, 1))).toBe(false);
    expect(await store.load("a")).toBeNull();
    expect(await store.list()).toEqual([]);

    vi.useFakeTimers();
    const stuck = new SnapshotStore({ ...broken, get: () => new Promise(() => {}) });
    const loading = stuck.load("a");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await loading).toBeNull();
  });
});
