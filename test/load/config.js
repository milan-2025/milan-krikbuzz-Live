// Shared by the k6 load tests. Settings come from the command line: k6 run -e FANS=1000 …

export const BASE_URL = (__ENV.BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
export const MATCH_ID = __ENV.MATCH_ID || "demo";
export const MATCH_URL = `${BASE_URL}/api/matches/${MATCH_ID}`;

export function number(name, fallback) {
  const value = Number(__ENV[name] || fallback);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${name} must be a whole number`);
  return value;
}

/** "90s", "10m" or "2h" in milliseconds. */
export function duration(name, fallback) {
  const [, amount, unit] = /^(\d+)(s|m|h)$/.exec(__ENV[name] || fallback) || [];
  if (!amount) throw new Error(`${name} must look like 90s, 10m or 2h`);
  return Number(amount) * { s: 1_000, m: 60_000, h: 3_600_000 }[unit];
}
