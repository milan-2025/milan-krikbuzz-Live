import { describe, expect, it } from "vitest";
import { JobQueue, Limiter } from "./queue";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function queue(options: Partial<ConstructorParameters<typeof JobQueue>[0]> = {}) {
  return new JobQueue({
    name: "test",
    concurrency: 2,
    timeoutMs: 1_000,
    maxQueued: 10,
    ...options,
  });
}

describe("JobQueue (§11.1 point 6)", () => {
  it("runs at most `concurrency` jobs at once and finishes them all", async () => {
    const q = queue({ concurrency: 2 });
    let running = 0;
    let most = 0;
    for (let i = 0; i < 6; i++) {
      q.enqueue(`job${i}`, async () => {
        running += 1;
        most = Math.max(most, running);
        await sleep(20);
        running -= 1;
      });
    }
    await q.idle();
    expect(most).toBe(2);
    expect(q.stats).toMatchObject({ running: 0, queued: 0, done: 6, failed: 0 });
  });

  it("enqueue returns at once, before the job has run", () => {
    const q = queue();
    let ran = false;
    q.enqueue("job", async () => {
      ran = true;
    });
    expect(ran).toBe(false);
    return q.idle();
  });

  it("never throws: a failing job is counted and the next one still runs", async () => {
    const q = queue({ concurrency: 1 });
    let after = false;
    q.enqueue("bad", async () => {
      throw new Error("boom");
    });
    q.enqueue("sync-bad", (() => {
      throw new Error("thrown before any promise");
    }) as never);
    q.enqueue("good", async () => {
      after = true;
    });
    await q.idle();
    expect(after).toBe(true);
    expect(q.stats).toMatchObject({ failed: 2, done: 1 });
  });

  it("abandons a job past its timeout, aborts its signal and frees the slot", async () => {
    const q = queue({ concurrency: 1, timeoutMs: 50 });
    let aborted = false;
    q.enqueue("hangs", ({ signal }) => {
      signal.addEventListener("abort", () => (aborted = true));
      return new Promise(() => {});
    });
    let next = false;
    q.enqueue("next", async () => {
      next = true;
    });
    const started = Date.now();
    await q.idle();
    expect(Date.now() - started).toBeLessThan(500);
    expect(aborted).toBe(true);
    expect(next).toBe(true);
    expect(q.stats).toMatchObject({ timedOut: 1, done: 1 });
  });

  it("drops the oldest waiting jobs past maxQueued", async () => {
    const q = queue({ concurrency: 1, maxQueued: 2 });
    const ran: string[] = [];
    const job = (label: string) => async () => {
      ran.push(label);
      await sleep(5);
    };
    for (const label of ["a", "b", "c", "d", "e"]) q.enqueue(label, job(label));
    await q.idle();
    // "a" started at once; "b" and "c" were pushed out by "d" and "e".
    expect(ran).toEqual(["a", "d", "e"]);
    expect(q.stats.dropped).toBe(2);
  });

  it("tells a job how long it waited for a slot", async () => {
    let clock = 1_000;
    const q = queue({ concurrency: 1, now: () => clock });
    const waits: number[] = [];
    q.enqueue("first", async ({ queuedMs }) => {
      waits.push(queuedMs);
      clock += 700;
    });
    q.enqueue("second", async ({ queuedMs }) => {
      waits.push(queuedMs);
    });
    await q.idle();
    expect(waits).toEqual([0, 700]);
  });
});

describe("Limiter", () => {
  it("hands out `limit` slots, refuses the next, and reuses released ones", () => {
    const l = new Limiter(2);
    const a = l.tryAcquire();
    const b = l.tryAcquire();
    expect(a && b).toBeTruthy();
    expect(l.tryAcquire()).toBeNull();
    a!();
    a!(); // releasing twice frees only one slot
    expect(l.inUse).toBe(1);
    expect(l.tryAcquire()).not.toBeNull();
    expect(l.tryAcquire()).toBeNull();
  });
});
