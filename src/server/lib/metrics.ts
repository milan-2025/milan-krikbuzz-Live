import { monitorEventLoopDelay, type IntervalHistogram } from "node:perf_hooks";
import { getHeapStatistics } from "node:v8";
import type { JobStats } from "@/server/jobs/queue";

/**
 * Numbers about THIS copy (architecture.md §11 "Observability"): sockets, broadcast latency,
 * event-loop lag, memory, AI latency / errors / fallback rate and token usage. They live in
 * memory, start at zero when the copy starts, and are read at `GET /internal/metrics`.
 * Recording must never throw or wait: it is called on the ball path.
 */

/** Percentiles look back this far, so they describe now and not last night. */
export const METRICS_WINDOW_MS = 5 * 60_000;

export interface Timing {
  /** Samples in the last 5 minutes (at most the newest `size`). */
  count: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

/** The latest `size` durations, kept in a ring so memory never grows. */
export class Samples {
  private readonly ring: Array<{ at: number; ms: number }> = [];
  private next = 0;

  constructor(private readonly size = 500) {}

  add(ms: number, now = Date.now()): void {
    this.ring[this.next] = { at: now, ms: Math.max(0, ms) };
    this.next = (this.next + 1) % this.size;
  }

  /** null when nothing was recorded in the window. */
  summary(now = Date.now()): Timing | null {
    const values = this.ring
      .filter((s) => now - s.at <= METRICS_WINDOW_MS)
      .map((s) => s.ms)
      .sort((a, b) => a - b);
    if (values.length === 0) return null;
    // Nearest rank: the smallest value that at least p% of the samples don't exceed.
    const at = (p: number) => round(values[Math.ceil((p / 100) * values.length) - 1]!);
    return { count: values.length, p50: at(50), p95: at(95), p99: at(99), max: at(100) };
  }
}

class AiFeature {
  calls = 0;
  errors = 0;
  inputTokens = 0;
  outputTokens = 0;
  ai = 0;
  fallback = 0;
  readonly latency = new Samples();
}

const LAG_RESOLUTION_MS = 20;
const LAG_WINDOW_MS = 60_000;

/** How late the event loop runs its timers. Read as the last full minute, or the first one so far. */
class EventLoopLag {
  private readonly histogram: IntervalHistogram = monitorEventLoopDelay({
    resolution: LAG_RESOLUTION_MS,
  });
  private lastMinute: Omit<Timing, "count"> | null = null;

  constructor() {
    this.histogram.enable();
    setInterval(() => {
      this.lastMinute = this.read();
      this.histogram.reset();
    }, LAG_WINDOW_MS).unref();
  }

  summary(): Omit<Timing, "count"> {
    return this.lastMinute ?? this.read();
  }

  private read(): Omit<Timing, "count"> {
    // The histogram holds the time between two ticks, so an idle loop reads as the resolution.
    const lag = (ns: number) => round(Math.max(0, ns / 1e6 - LAG_RESOLUTION_MS));
    const h = this.histogram;
    if (h.count === 0) return { p50: 0, p95: 0, p99: 0, max: 0 };
    return {
      p50: lag(h.percentile(50)),
      p95: lag(h.percentile(95)),
      p99: lag(h.percentile(99)),
      max: lag(h.max),
    };
  }
}

export interface RetentionRun {
  finishedAt: string;
  balls: number;
  commentary: number;
  predictions: number;
  ms: number;
}

class Metrics {
  /** From the ball being created to it being written to this copy's last socket. */
  readonly ballDelivery = new Samples(1000);
  /** The part of it spent writing to this copy's sockets. */
  readonly fanout = new Samples(1000);
  readonly eventLoopLag = new EventLoopLag();
  readonly ai = new Map<string, AiFeature>();
  slowSocketsDropped = 0;
  retention: RetentionRun | null = null;
}

/** One per process (route handlers are bundled apart from server.ts). */
const globalForMetrics = globalThis as typeof globalThis & { __krikbuzzMetrics?: Metrics };

export function metrics(): Metrics {
  return (globalForMetrics.__krikbuzzMetrics ??= new Metrics());
}

function aiFeature(feature: string): AiFeature {
  const { ai } = metrics();
  let found = ai.get(feature);
  if (!found) ai.set(feature, (found = new AiFeature()));
  return found;
}

/** One call to the AI provider ended. */
export function recordAiCall(feature: string, ms: number, ok: boolean): void {
  const f = aiFeature(feature);
  f.calls += 1;
  if (!ok) f.errors += 1;
  f.latency.add(ms);
}

export function recordAiTokens(feature: string, inputTokens: number, outputTokens: number): void {
  const f = aiFeature(feature);
  f.inputTokens += inputTokens;
  f.outputTokens += outputTokens;
}

/** What the fan got in the end: the AI's words, or a template / local check instead. */
export function recordAiOutcome(feature: string, outcome: "ai" | "fallback"): void {
  aiFeature(feature)[outcome] += 1;
}

export interface MetricsSources {
  instanceId: string;
  imageTag: string;
  sockets: () => number;
  maxSockets: number;
  jobs: () => Record<string, JobStats>;
}

const MB = 1024 * 1024;

/** The body of `GET /internal/metrics`. Durations are in milliseconds. */
export function metricsReport(sources: MetricsSources, now = Date.now()) {
  const m = metrics();
  const memory = process.memoryUsage();
  const heapLimit = getHeapStatistics().heap_size_limit;
  return {
    instanceId: sources.instanceId,
    imageTag: sources.imageTag,
    at: new Date(now).toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    sockets: {
      connected: sources.sockets(),
      max: sources.maxSockets,
      slowDropped: m.slowSocketsDropped,
    },
    broadcastMs: { ballDelivery: m.ballDelivery.summary(now), fanout: m.fanout.summary(now) },
    eventLoopLagMs: m.eventLoopLag.summary(),
    memory: {
      rssMb: Math.round(memory.rss / MB),
      heapUsedMb: Math.round(memory.heapUsed / MB),
      heapLimitMb: Math.round(heapLimit / MB),
      heapUsedPercent: round((memory.heapUsed / heapLimit) * 100),
    },
    ai: Object.fromEntries(
      [...m.ai].map(([feature, f]) => {
        const answers = f.ai + f.fallback;
        return [
          feature,
          {
            calls: f.calls,
            errors: f.errors,
            latencyMs: f.latency.summary(now),
            inputTokens: f.inputTokens,
            outputTokens: f.outputTokens,
            answeredByAi: f.ai,
            answeredByFallback: f.fallback,
            fallbackPercent: answers === 0 ? null : round((f.fallback / answers) * 100),
          },
        ];
      }),
    ),
    jobs: sources.jobs(),
    retention: m.retention,
  };
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
