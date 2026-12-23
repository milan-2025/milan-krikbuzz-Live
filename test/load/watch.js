// Fans watching the match live (architecture.md §12 point 5): the 20k–100k steps, the reconnect
// storm and the soak test. How to run it: README.md, "Load tests".
//
//   k6 run -e BASE_URL=https://<domain> -e FANS=20000 -e RAMP=10m -e HOLD=5m test/load/watch.js
//
// Each fan behaves like the app: remembers the last ball, reconnects after a random wait, and asks
// for the balls it missed. The clocks of this machine and the servers must agree (use NTP).
import http from "k6/http";
import exec from "k6/execution";
import { sleep } from "k6";
import { Counter, Trend } from "k6/metrics";
import { WebSocket } from "k6/websockets";
import { BASE_URL, MATCH_ID, MATCH_URL, duration, number } from "./config.js";

const FANS_PER_VU = number("FANS_PER_VU", 10);
const VUS = Math.ceil(number("FANS", 100) / FANS_PER_VU);
const FANS = VUS * FANS_PER_VU;
const RAMP_MS = duration("RAMP", "30s");
const HOLD_MS = duration("HOLD", "1m");
const PING_EVERY_MS = 25_000;
// The longest pause in play is a minute, between two matches.
const SILENT_AFTER_MS = 90_000;

const joined = new Counter("fans_joined");
const balls = new Counter("balls_received");
const delivery = new Trend("ball_delivery_ms");
const missed = new Counter("balls_missed");
const repeated = new Counter("balls_repeated");
const silent = new Counter("fans_silent");
const early = new Counter("clock_wrong");
const refused = new Counter("connections_refused");
const lost = new Counter("connections_lost");
const recovery = new Trend("recovery_ms");
// k6 (seen in v2.4) now and then discards what arrives in the instant a socket opens. The server
// always sends "status" before the first ball, so a gap on a socket that never got one happened
// here, not on the server. One in thousands is normal; more than that would hide a real fault.
const lostByK6 = new Counter("starts_lost_by_k6");

export const options = {
  scenarios: {
    fans: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: `${RAMP_MS}ms`, target: VUS },
        { duration: `${HOLD_MS}ms`, target: VUS },
      ],
      gracefulStop: "30s",
    },
  },
  summaryTrendStats: ["med", "p(95)", "p(99)", "max"],
  thresholds: {
    fans_joined: [`count==${FANS}`],
    balls_received: ["count>0"],
    ball_delivery_ms: ["p(95)<1000", "p(99)<2000"],
    balls_missed: ["count==0"],
    balls_repeated: ["count==0"],
    fans_silent: ["count==0"],
    starts_lost_by_k6: [`count<=${Math.ceil(FANS / 500)}`],
    // Balls "arriving before they were bowled" mean the clocks disagree and the times are wrong.
    clock_wrong: ["count==0"],
  },
};

function latestSeq(since) {
  const res = http.get(`${MATCH_URL}/balls?since=${since}`, { tags: { name: "balls" } });
  if (res.status !== 200) return since;
  const list = res.json("balls");
  return list.length ? list[list.length - 1].seq : since;
}

export function setup() {
  const res = http.get(MATCH_URL);
  if (res.status !== 200) exec.test.abort(`${MATCH_URL} answered ${res.status}`);
  return { seq: latestSeq(0) };
}

// The fans of one VU get the same text at about the same time: read it once.
let lastText = "";
let lastMessage = null;
function parse(text) {
  if (text !== lastText) {
    lastText = text;
    lastMessage = JSON.parse(text);
  }
  return lastMessage;
}

/** The app's waits (src/client/ws.ts): 0–3 s at first, then up to 1, 2, 4 … 15 s. */
function retryDelay(attempt) {
  return Math.random() * (attempt <= 1 ? 3_000 : Math.min(15_000, 1_000 * 2 ** (attempt - 2)));
}

function watch(startSeq, endsAt) {
  let seq = startSeq;
  let attempt = 0;
  let everJoined = false;
  let brokenAt = 0;
  let lastBallAt = 0;

  function connect() {
    if (Date.now() >= endsAt) return;
    const url = `${BASE_URL.replace(/^http/, "ws")}/ws?matchId=${MATCH_ID}&since=${seq}`;
    const socket = new WebSocket(url);
    let openedAt = 0;
    let greeted = false;
    let ended = false;
    const timers = [];

    socket.onopen = () => {
      openedAt = lastBallAt = Date.now();
      attempt = 0;
      if (!everJoined) joined.add(1);
      everJoined = true;
      timers.push(
        setInterval(() => {
          socket.send('{"type":"ping"}');
          if (Date.now() - lastBallAt > SILENT_AFTER_MS) {
            silent.add(1);
            lastBallAt = Date.now();
          }
        }, PING_EVERY_MS),
      );
      timers.push(setTimeout(() => end(true), Math.max(0, endsAt - Date.now())));
    };

    socket.onmessage = ({ data }) => {
      const now = Date.now();
      if (brokenAt) {
        recovery.add(now - brokenAt);
        brokenAt = 0;
      }
      const message = parse(data);
      if (message.type === "status") greeted = true;
      if (message.type !== "ball") return;
      balls.add(1);
      lastBallAt = now;
      if (message.seq <= seq) {
        repeated.add(1);
        return;
      }
      if (message.seq > seq + 1 && !greeted) {
        lostByK6.add(1);
      } else if (message.seq > seq + 1) {
        missed.add(message.seq - seq - 1);
        const connectedFor = Math.round((now - openedAt) / 1000);
        console.warn(`gap: ball ${seq} then ${message.seq}, ${connectedFor} s after connecting`);
      }
      greeted = true;
      seq = message.seq;
      // Older balls are the catch-up after connecting; only live ones say how fast delivery is.
      const bowledAt = Date.parse(message.createdAt);
      if (bowledAt < openedAt) return;
      delivery.add(Math.max(0, now - bowledAt));
      if (now - bowledAt < -20) early.add(1);
    };

    function end(finished) {
      if (ended) return;
      ended = true;
      for (const timer of timers) clearTimeout(timer);
      if (finished) {
        socket.close();
        return;
      }
      if (openedAt) {
        lost.add(1);
        brokenAt = Date.now();
      } else {
        refused.add(1);
      }
      attempt += 1;
      setTimeout(connect, retryDelay(attempt));
    }
    socket.onclose = () => end(false);
    socket.onerror = () => end(false);
  }

  // Spread this VU's fans out instead of connecting them in the same instant.
  setTimeout(connect, Math.random() * 1_000);
}

export default function openPage(data) {
  const endsAt = exec.scenario.startTime + RAMP_MS + HOLD_MS;
  if (endsAt - Date.now() < 5_000) {
    sleep(5);
    return;
  }
  // Like opening the page: start from the latest ball.
  const seq = latestSeq(data.seq);
  for (let i = 0; i < FANS_PER_VU; i++) watch(seq, endsAt);
}
