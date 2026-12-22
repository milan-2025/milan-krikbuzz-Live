import { afterEach, describe, expect, it } from "vitest";
import type { BallMessage } from "@/shared/types";
import { templateLine } from "@/shared/commentary";
import {
  aiCommentaryFor,
  COMMENTARY_AI_TIMEOUT_MS,
  COMMENTARY_STALE_AFTER_MS,
  commentaryCollection,
  writeCommentary,
} from "@/server/ai/commentary";
import { mockProvider, setProvider, type AiProvider } from "@/server/ai/provider";
import { jobQueue } from "@/server/jobs/queue";
import { keys } from "@/server/lib/keys";
import { getRedis } from "@/server/lib/redis";
import { isAiCommentaryOn, setAiCommentary } from "@/server/services/settings";
import { DESERT_HAWKS, MONSOON_KINGS } from "@/server/sim/rosters";
import { bowlNext } from "@/server/sim/writer";
import { connectIntegrationServices, createMatch } from "../support/integration-helpers";

connectIntegrationServices();
afterEach(async () => {
  setProvider(undefined);
  await setAiCommentary(true);
});

const answering = (text: string): AiProvider => ({
  name: "fake",
  modelFor: () => "fake",
  complete: async (r) => ({ text, model: r.model, inputTokens: 0, outputTokens: 0 }),
});

/** A provider that never answers until it is aborted. */
const hanging: AiProvider = {
  name: "hanging",
  modelFor: () => "hanging",
  complete: (r) =>
    new Promise((_, reject) =>
      r.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
    ),
};

async function listen(matchId: string) {
  const subscriber = getRedis().duplicate();
  const received: Array<{ type: string; ballSeq?: number; seq?: number; text?: string }> = [];
  subscriber.on("message", (_channel, message: string) => received.push(JSON.parse(message)));
  await subscriber.subscribe(keys.matchChannel(matchId));
  return { received, stop: () => subscriber.quit() };
}

async function aBall(): Promise<BallMessage> {
  const matchId = await createMatch(MONSOON_KINGS, DESERT_HAWKS, 2);
  setProvider(null); // bowlNext queues commentary; keep it out of these tests
  const { message } = await bowlNext(matchId);
  await jobQueue({ name: "commentary", concurrency: 5, timeoutMs: 10_000, maxQueued: 12 }).idle();
  await commentaryCollection().deleteMany({ matchId });
  return message;
}

describe("writeCommentary (§8 M6 a)", () => {
  it("stores the AI line once, publishes it once, and serves it to page loads", async () => {
    const ball = await aBall();
    const feed = await listen(ball.matchId);
    setProvider(answering("What a delivery from the bowler!"));
    const first = await writeCommentary(ball, undefined);
    const again = await writeCommentary(ball, undefined);
    expect(first).toEqual({ text: "What a delivery from the bowler!", source: "ai", stored: true });
    expect(again).toMatchObject({ stored: false });
    await expect
      .poll(() => feed.received.filter((m) => m.type === "commentary"))
      .toEqual([
        { type: "commentary", ballSeq: ball.seq, text: "What a delivery from the bowler!" },
      ]);
    await feed.stop();
    expect(await commentaryCollection().countDocuments({ matchId: ball.matchId })).toBe(1);
    expect(await aiCommentaryFor(ball.matchId, [ball.seq, 999])).toEqual({
      [ball.seq]: "What a delivery from the bowler!",
    });
  });

  it("falls back to the template on an error, a failed guard, or no provider — and doesn't publish it", async () => {
    const answers: Array<AiProvider | null> = [
      { ...hanging, complete: async () => Promise.reject(new Error("503")) },
      answering("He has 9999 runs in his career now"),
      null,
    ];
    for (const provider of answers) {
      const ball = await aBall();
      const feed = await listen(ball.matchId);
      setProvider(provider);
      await expect(writeCommentary(ball, undefined)).resolves.toEqual({
        text: templateLine(ball),
        source: "template",
        stored: true,
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(feed.received.filter((m) => m.type === "commentary")).toEqual([]);
      await feed.stop();
      expect(await commentaryCollection().findOne({ matchId: ball.matchId })).toMatchObject({
        source: "template",
        text: templateLine(ball),
      });
    }
  });

  it("gives up on the AI after 4 s", async () => {
    const ball = await aBall();
    setProvider(hanging);
    const started = Date.now();
    await expect(writeCommentary(ball, undefined)).resolves.toMatchObject({ source: "template" });
    const took = Date.now() - started;
    expect(took).toBeGreaterThanOrEqual(COMMENTARY_AI_TIMEOUT_MS - 50);
    expect(took).toBeLessThan(COMMENTARY_AI_TIMEOUT_MS + 1_000);
  });

  it("skips the AI for a ball that waited too long in the queue", async () => {
    const ball = await aBall();
    let asked = false;
    setProvider({
      ...answering("Late line"),
      complete: async () => ((asked = true), Promise.reject()),
    });
    await expect(
      writeCommentary(ball, undefined, { queuedMs: COMMENTARY_STALE_AFTER_MS }),
    ).resolves.toMatchObject({ source: "template" });
    expect(asked).toBe(false);
  });

  it("asks no AI while an admin has AI commentary off (decision 8)", async () => {
    const ball = await aBall();
    let asked = 0;
    setProvider({ ...answering("x"), complete: async () => ((asked += 1), Promise.reject()) });
    expect(await isAiCommentaryOn()).toBe(true);
    await setAiCommentary(false);
    expect(await isAiCommentaryOn()).toBe(false);
    await expect(writeCommentary(ball, undefined)).resolves.toMatchObject({
      source: "template",
      text: templateLine(ball),
    });
    expect(asked).toBe(0);
    await setAiCommentary(true);
    const next = await aBall();
    setProvider(answering("Back on air!"));
    await expect(writeCommentary(next, undefined)).resolves.toMatchObject({ source: "ai" });
  });

  it("keeps one line per ball in the database (unique index)", async () => {
    const ball = await aBall();
    const doc = {
      matchId: ball.matchId,
      ballSeq: ball.seq,
      text: "x",
      source: "ai" as const,
      createdAt: new Date(),
    };
    await commentaryCollection().insertOne({ ...doc });
    await expect(commentaryCollection().insertOne({ ...doc })).rejects.toMatchObject({
      code: 11000,
    });
  });
});

describe("a slow AI never slows the ball (§3, Phase 21 slow-provider test)", () => {
  it("balls are stored and broadcast at once while the AI hangs", async () => {
    const matchId = await createMatch(MONSOON_KINGS, DESERT_HAWKS, 2);
    const feed = await listen(matchId);
    setProvider(mockProvider(10_000));
    for (let i = 0; i < 3; i++) {
      const started = Date.now();
      const { message } = await bowlNext(matchId);
      await expect
        .poll(() => feed.received.some((m) => m.type === "ball" && m.seq === message.seq), {
          timeout: 1_000,
          interval: 10,
        })
        .toBe(true);
      expect(Date.now() - started).toBeLessThan(1_000);
    }
    // Each ball still gets its line: the template, once the AI's 4 s are up.
    await expect
      .poll(() => commentaryCollection().countDocuments({ matchId, source: "template" }), {
        timeout: COMMENTARY_AI_TIMEOUT_MS + 3_000,
        interval: 200,
      })
      .toBe(3);
    await feed.stop();
  });
});
