import { describe, expect, it } from "vitest";
import {
  METRICS_WINDOW_MS,
  metricsReport,
  recordAiCall,
  recordAiOutcome,
  recordAiTokens,
  Samples,
} from "./metrics";

const sources = {
  instanceId: "a",
  imageTag: "t",
  sockets: () => 7,
  maxSockets: 100,
  jobs: () => ({}),
};

describe("Samples", () => {
  it("gives percentiles of what was recorded", () => {
    const samples = new Samples(200);
    for (let ms = 100; ms >= 1; ms--) samples.add(ms, 0);
    expect(samples.summary(0)).toEqual({ count: 100, p50: 50, p95: 95, p99: 99, max: 100 });
  });

  it("is null when empty, and forgets samples older than the window", () => {
    const samples = new Samples();
    expect(samples.summary(0)).toBeNull();
    samples.add(900, 0);
    samples.add(10, METRICS_WINDOW_MS);
    expect(samples.summary(METRICS_WINDOW_MS + 1)).toMatchObject({ count: 1, max: 10 });
    expect(samples.summary(METRICS_WINDOW_MS * 3)).toBeNull();
  });

  it("keeps only the newest samples, so memory never grows", () => {
    const samples = new Samples(3);
    for (const ms of [999, 1, 2, 3]) samples.add(ms, 0);
    expect(samples.summary(0)).toMatchObject({ count: 3, max: 3 });
  });
});

describe("metricsReport", () => {
  it("adds up each AI feature: calls, errors, tokens and the fallback rate", () => {
    recordAiCall("unit", 100, true);
    recordAiCall("unit", 300, false);
    recordAiTokens("unit", 40, 5);
    recordAiTokens("unit", 60, 7);
    for (const outcome of ["ai", "ai", "ai", "fallback"] as const) recordAiOutcome("unit", outcome);
    expect(metricsReport(sources).ai.unit).toMatchObject({
      calls: 2,
      errors: 1,
      latencyMs: { count: 2, max: 300 },
      inputTokens: 100,
      outputTokens: 12,
      answeredByAi: 3,
      answeredByFallback: 1,
      fallbackPercent: 25,
    });
  });

  it("notices a blocked event loop, and reports sockets and memory", async () => {
    metricsReport(sources); // starts the lag monitor
    await new Promise((resolve) => setTimeout(resolve, 60));
    const until = performance.now() + 250;
    while (performance.now() < until);
    await new Promise((resolve) => setTimeout(resolve, 60));
    const report = metricsReport(sources);
    expect(report.eventLoopLagMs.max).toBeGreaterThan(150);
    expect(report.sockets).toMatchObject({ connected: 7, max: 100 });
    expect(report.memory.heapUsedPercent).toBeGreaterThan(0);
    expect(report.memory.heapUsedPercent).toBeLessThan(100);
  });
});
