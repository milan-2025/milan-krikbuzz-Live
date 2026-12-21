import { describe, expect, it } from "vitest";
import { createRng, hashSeed, pickOne, pickWeighted } from "./rng";

const draw = (seed: string | number, n = 5) => {
  const rng = createRng(seed);
  return Array.from({ length: n }, () => rng.next());
};

describe("createRng", () => {
  it("repeats exactly for the same seed and differs for another", () => {
    expect(draw("demo")).toEqual(draw("demo"));
    expect(draw("demo")).not.toEqual(draw("demo2"));
    expect(draw(42)).toEqual(draw(42));
  });

  it("stays in [0, 1) and is roughly uniform", () => {
    const values = draw("uniform", 20_000);
    expect(values.every((v) => v >= 0 && v < 1)).toBe(true);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    expect(mean).toBeGreaterThan(0.48);
    expect(mean).toBeLessThan(0.52);
  });

  it("hashes string seeds to 32-bit numbers", () => {
    expect(hashSeed("demo")).toBe(hashSeed("demo"));
    expect(hashSeed("demo")).toBeGreaterThanOrEqual(0);
    expect(hashSeed("demo")).toBeLessThan(2 ** 32);
  });
});

describe("pickWeighted / pickOne", () => {
  it("follows the weights", () => {
    const rng = createRng("weights");
    const counts = { a: 0, b: 0, c: 0 };
    for (let i = 0; i < 30_000; i++) counts[pickWeighted(rng, { a: 1, b: 2, c: 0 })] += 1;
    expect(counts.c).toBe(0);
    expect(counts.b / counts.a).toBeGreaterThan(1.85);
    expect(counts.b / counts.a).toBeLessThan(2.15);
  });

  it("pickOne picks from the list and refuses an empty one", () => {
    const rng = createRng(1);
    expect(["x", "y"]).toContain(pickOne(rng, ["x", "y"]));
    expect(() => pickOne(rng, [])).toThrow();
  });
});
