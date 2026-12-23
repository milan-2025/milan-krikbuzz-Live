// Is a deployed site really working? (architecture.md §11.5, workflow 2 step 5)
//   node scripts/smoke-test.mjs https://<domain>
// Health, the demo match, and a live ball over the WebSocket within 10 seconds.
const base = new URL(process.argv[2] ?? "http://localhost:3000");
const BALL_WAIT_MS = 10_000;

async function getJson(path) {
  const res = await fetch(new URL(path, base), { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`GET ${path} answered ${res.status}`);
  return res.json();
}

/** Waits for a ball that is bowled now: the server first replays the ones after `since`. */
function liveBall(since) {
  const url = new URL(`/ws?matchId=demo&since=${since}`, base);
  url.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const fail = (message) => () => reject(new Error(message));
    let timer = setTimeout(fail("no live ball within 10 seconds"), BALL_WAIT_MS);
    socket.onerror = fail("the WebSocket could not connect");
    socket.onclose = fail("the WebSocket closed before a ball arrived");
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.type === "status" && message.resumesAt) {
        // Between innings or matches nobody bowls for a minute at most: wait for play to resume.
        const pause = Math.min(Math.max(Date.parse(message.resumesAt) - Date.now(), 0), 90_000);
        console.log(`in a break, play resumes in ${Math.ceil(pause / 1000)} s`);
        clearTimeout(timer);
        timer = setTimeout(fail("no live ball after the break"), pause + BALL_WAIT_MS);
      }
      if (message.type !== "ball") return;
      clearTimeout(timer);
      socket.onclose = null;
      socket.close();
      resolve(message.seq);
    };
  });
}

try {
  const health = await getJson("/api/health");
  if (health.status !== "ok") throw new Error(`health says ${JSON.stringify(health)}`);
  console.log("health: ok");
  const { matches } = await getJson("/api/matches");
  if (!matches.some((match) => match.id === "demo")) throw new Error("the demo match is missing");
  console.log("demo match: ok");
  const { balls } = await getJson("/api/matches/demo/balls?since=0");
  console.log(`live ball: ok (ball ${await liveBall(balls.at(-1)?.seq ?? 0)})`);
} catch (error) {
  console.error(`SMOKE TEST FAILED: ${error.message}`);
  process.exitCode = 1;
}
