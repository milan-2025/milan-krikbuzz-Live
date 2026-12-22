import type { InningsSummaryView } from "@/client/commentary";
import type { Scoreboard } from "@/shared/scoreboard";
import type { BallMessage, Delivery, PublicMatch } from "@/shared/types";

/**
 * The offline scorecard (§13.11 Extra 2): the latest scoreboard, the last 30 balls with their
 * commentary and the last innings summary, saved on every update. With no network the match
 * page shows them under a banner, and the live feed catches up from `lastSeq` once back online.
 */
export const SNAPSHOT_BALLS = 30;
/** Only the few matches opened most recently are kept. */
export const SNAPSHOTS_KEPT = 5;

export interface MatchSnapshot {
  matchId: string;
  /** When the page last had the live score (epoch ms). */
  savedAt: number;
  /** As at `savedAt`: the status and cycle are the live ones. */
  match: PublicMatch;
  /** The cycle's deliveries, so the full scoreboard and scorecard can be rebuilt. */
  deliveries: Delivery[];
  /** The last balls for the feed, oldest first. */
  recent: BallMessage[];
  /** AI lines for `recent`, by seq. */
  commentary: Record<number, string>;
  /** The latest innings summary, if there is one. */
  summaries: InningsSummaryView[];
  lastSeq: number;
  /** A one-line score for lists, e.g. "Desert Hawks 142/3 (16.2 ov)". */
  headline: string;
}

export type SnapshotInput = Omit<MatchSnapshot, "savedAt" | "recent" | "summaries"> & {
  /** The feed's balls in any order; only the latest SNAPSHOT_BALLS are kept. */
  feed: readonly BallMessage[];
  summaries: readonly InningsSummaryView[];
};

/** Trims the page's state down to what the offline view needs. */
export function makeSnapshot(input: SnapshotInput, now: number): MatchSnapshot {
  const recent = [...input.feed].sort((a, b) => a.seq - b.seq).slice(-SNAPSHOT_BALLS);
  const commentary: Record<number, string> = {};
  for (const ball of recent) {
    const line = input.commentary[ball.seq];
    if (line !== undefined) commentary[ball.seq] = line;
  }
  const last = [...input.summaries].sort((a, b) => a.innings - b.innings).at(-1);
  return {
    matchId: input.matchId,
    savedAt: now,
    match: input.match,
    deliveries: input.deliveries.filter((d) => d.cycle === input.match.cycle),
    recent,
    commentary,
    summaries: last ? [last] : [],
    lastSeq: input.lastSeq,
    headline: input.headline,
  };
}

/** "Desert Hawks 142/3 (16.2 ov)", the result once the match is over, or nothing yet. */
export function snapshotHeadline(match: PublicMatch, scoreboard: Scoreboard): string {
  if (scoreboard.matchComplete && scoreboard.result) return scoreboard.result;
  if (scoreboard.lastSeq === 0) return "Not started yet";
  const team =
    [match.teamA, match.teamB].find((t) => t.shortName === scoreboard.battingTeam)?.name ??
    scoreboard.battingTeam;
  return `${team} ${scoreboard.runs}/${scoreboard.wickets} (${scoreboard.overs} ov)`;
}

/** The saved copy is used only when it has more of the match than the page that loaded. */
export function isNewer(snapshot: MatchSnapshot | null, page: { lastSeq: number }): boolean {
  return snapshot !== null && snapshot.lastSeq > page.lastSeq;
}

/** Shown where an action needs the server while the browser is offline. */
export const OFFLINE_PREDICT = "You're offline. Guesses open again when you're back online.";
export const OFFLINE_ASK = "You're offline. You can ask again when you're back online.";

/** "You're offline. Showing the last score from 10:42 AM." */
export function offlineBanner(savedAt: number, locale?: string): string {
  const time = new Date(savedAt).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  return `You're offline. Showing the last score from ${time}.`;
}

/** Where snapshots live. IndexedDB in the browser; tests use an in-memory one. */
export interface SnapshotBackend {
  get(matchId: string): Promise<MatchSnapshot | undefined>;
  put(snapshot: MatchSnapshot): Promise<void>;
  all(): Promise<MatchSnapshot[]>;
  remove(matchId: string): Promise<void>;
}

/** Storage can be missing, full or blocked (private mode): the page never fails because of it. */
const STORAGE_TIMEOUT_MS = 2_000;

function withTimeout<T>(work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("storage timed out")), STORAGE_TIMEOUT_MS);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export class SnapshotStore {
  constructor(private readonly backend: SnapshotBackend | null) {}

  /** Saves unless the stored copy already has later balls (e.g. this page came from a cache). */
  async save(snapshot: MatchSnapshot): Promise<boolean> {
    if (!this.backend) return false;
    const backend = this.backend;
    try {
      return await withTimeout(
        (async () => {
          const stored = await backend.get(snapshot.matchId);
          if (stored && stored.lastSeq > snapshot.lastSeq) return false;
          await backend.put(snapshot);
          const all = await backend.all();
          const old = all.sort((a, b) => b.savedAt - a.savedAt).slice(SNAPSHOTS_KEPT);
          await Promise.all(old.map((s) => backend.remove(s.matchId)));
          return true;
        })(),
      );
    } catch {
      return false;
    }
  }

  async load(matchId: string): Promise<MatchSnapshot | null> {
    if (!this.backend) return null;
    try {
      return (await withTimeout(this.backend.get(matchId))) ?? null;
    } catch {
      return null;
    }
  }

  /** Newest first. */
  async list(): Promise<MatchSnapshot[]> {
    if (!this.backend) return [];
    try {
      return (await withTimeout(this.backend.all())).sort((a, b) => b.savedAt - a.savedAt);
    } catch {
      return [];
    }
  }
}

const DB_NAME = "krikbuzz";
const STORE = "snapshots";

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

/** A small IndexedDB backend: one object store, keyed by match id. */
export function indexedDbBackend(factory: IDBFactory): SnapshotBackend {
  let opening: Promise<IDBDatabase> | null = null;
  const open = () => {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = factory.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE, { keyPath: "matchId" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
      req.onblocked = () => reject(new Error("IndexedDB open blocked"));
    }).catch((error: unknown) => {
      opening = null; // try again next time
      throw error;
    });
    return opening;
  };
  const store = async (mode: IDBTransactionMode) =>
    (await open()).transaction(STORE, mode).objectStore(STORE);
  return {
    get: async (matchId) =>
      request<MatchSnapshot | undefined>((await store("readonly")).get(matchId)),
    put: async (snapshot) => {
      await request((await store("readwrite")).put(snapshot));
    },
    all: async () => request<MatchSnapshot[]>((await store("readonly")).getAll()),
    remove: async (matchId) => {
      await request((await store("readwrite")).delete(matchId));
    },
  };
}

let browserStore: SnapshotStore | null = null;

/** The page's store (null-backed where IndexedDB is missing, e.g. on the server). */
export function snapshotStore(): SnapshotStore {
  browserStore ??= new SnapshotStore(
    typeof indexedDB === "undefined" ? null : indexedDbBackend(indexedDB),
  );
  return browserStore;
}
