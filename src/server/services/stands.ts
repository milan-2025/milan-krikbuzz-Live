import type { Redis } from "ioredis";
import { keys } from "@/server/lib/keys";
import { defineScript, runScript } from "@/server/lib/redis-script";

/**
 * Chat "stands" (§11.4 point 5): every fan sits in a stand of up to CHAT_STAND_SIZE fans, and
 * chat is shared only within a stand. Fans are counted per copy: each copy reports how many of
 * its sockets sit in each stand, and a copy that stops reporting (it crashed) drops out of the
 * totals after STAND_REPORT_STALE_MS.
 */
export const STAND_REPORT_EVERY_MS = 5_000;
export const STAND_REPORT_STALE_MS = 20_000;
/** A fan keeps their stand while they come back within a day. */
const STAND_KEPT_SECONDS = 24 * 60 * 60;

/** "A" … "Z", then "AA", "AB" … (1-based, like spreadsheet columns). */
export function standLabel(index: number): string {
  let label = "";
  for (let i = index; i > 0; i = Math.floor((i - 1) / 26)) {
    label = String.fromCharCode(65 + ((i - 1) % 26)) + label;
  }
  return label;
}

/**
 * Picks the fan's stand and (when `count` is 1) counts them in on this copy, atomically, so two
 * copies placing fans at the same moment can't overfill a stand. A remembered stand is kept even
 * if it has filled up since. Otherwise: the least-full stand with room (ties: the earliest),
 * else a new one with the first unused label. Returns {stand, fans in it}.
 */
const ASSIGN = defineScript(`
local function label(i)
  local s = ''
  while i > 0 do
    s = string.char(65 + (i - 1) % 26) .. s
    i = math.floor((i - 1) / 26)
  end
  return s
end
local function earlier(a, b)
  if #a ~= #b then return #a < #b end
  return a < b
end

local remembered, copies, own = KEYS[1], KEYS[2], KEYS[3]
local user, instance, now, stale = ARGV[1], ARGV[2], tonumber(ARGV[3]), tonumber(ARGV[4])
local size, countPrefix, count, keepFor = tonumber(ARGV[5]), ARGV[6], ARGV[7] == '1', ARGV[8]

redis.call('ZREMRANGEBYSCORE', copies, '-inf', now - stale)
redis.call('ZADD', copies, now, instance)
local totals = {}
for _, copy in ipairs(redis.call('ZRANGE', copies, 0, -1)) do
  local flat = redis.call('HGETALL', countPrefix .. copy)
  for i = 1, #flat, 2 do
    totals[flat[i]] = (totals[flat[i]] or 0) + tonumber(flat[i + 1])
  end
end

local stand = false
if user ~= '' then stand = redis.call('GET', remembered) end
if not stand then
  local best, bestCount = nil, nil
  for name, fans in pairs(totals) do
    if fans < size and (best == nil or fans < bestCount or (fans == bestCount and earlier(name, best))) then
      best, bestCount = name, fans
    end
  end
  if best == nil then
    local i = 1
    while totals[label(i)] ~= nil do i = i + 1 end
    best = label(i)
  end
  stand = best
end
if user ~= '' then redis.call('SET', remembered, stand, 'EX', keepFor) end

local fans = totals[stand] or 0
if count then
  redis.call('HINCRBY', own, stand, 1)
  redis.call('PEXPIRE', own, stale)
  fans = fans + 1
end
return {stand, fans}
`);

export interface StandSeat {
  stand: string;
  /** Fans in that stand right now, across all copies (this fan included when counted). */
  fans: number;
}

export interface StandOptions {
  redis: Redis;
  instanceId: string;
  standSize: number;
  now?: number;
}

/**
 * The stand for a fan. `userId` null (watching without signing in): a stand for this visit only.
 * `count`: a socket is joining it on this copy (the hub); false for a lookup (posting a message).
 */
export async function seatFan(
  matchId: string,
  userId: string | null,
  count: boolean,
  options: StandOptions,
): Promise<StandSeat> {
  const reply = (await runScript(
    options.redis,
    ASSIGN,
    [
      keys.standOf(matchId, userId ?? "-"),
      keys.standCopies(matchId),
      keys.standCounts(matchId, options.instanceId),
    ],
    [
      userId ?? "",
      options.instanceId,
      options.now ?? Date.now(),
      STAND_REPORT_STALE_MS,
      options.standSize,
      keys.standCounts(matchId, ""),
      count ? "1" : "0",
      STAND_KEPT_SECONDS,
    ],
  )) as [string, number];
  return { stand: reply[0], fans: Number(reply[1]) };
}

/**
 * Fans connected to a match right now, across every copy that still reports. Used to pay for
 * AI only while somebody watches (decision 12).
 */
export async function countFans(redis: Redis, matchId: string, now = Date.now()): Promise<number> {
  const copies = await redis.zrangebyscore(
    keys.standCopies(matchId),
    now - STAND_REPORT_STALE_MS,
    "+inf",
  );
  const counts = await Promise.all(
    copies.map((copy) => redis.hvals(keys.standCounts(matchId, copy))),
  );
  return counts.flat().reduce((sum, fans) => sum + Number(fans), 0);
}

/**
 * Replaces this copy's counts for a match with what it really has (sockets that closed are
 * dropped here), and marks the copy as alive. Called every STAND_REPORT_EVERY_MS by the hub.
 */
export async function reportStands(
  redis: Redis,
  matchId: string,
  instanceId: string,
  counts: ReadonlyMap<string, number>,
  now = Date.now(),
): Promise<void> {
  const own = keys.standCounts(matchId, instanceId);
  const tx = redis.multi().del(own);
  const flat = [...counts].filter(([, fans]) => fans > 0).flatMap(([stand, fans]) => [stand, fans]);
  if (flat.length > 0) tx.hset(own, ...flat).pexpire(own, STAND_REPORT_STALE_MS);
  await tx.zadd(keys.standCopies(matchId), now, instanceId).exec();
}
