/**
 * Dev tool: connect to the live feed and print every message, one line each.
 *   pnpm ws:watch                                  (ws://localhost:3000, match "demo")
 *   pnpm ws:watch ws://localhost:3001 demo 120     (another copy, from seq 120)
 * Type "ping" + Enter to send {"type":"ping"}. Ctrl+C to quit.
 */
import { createInterface } from "node:readline";
import { WebSocket } from "ws";
import { deliveryLabel } from "../src/shared/overs";
import type { BallMessage, ServerMessage } from "../src/shared/types";

const [base = "ws://localhost:3000", matchId = "demo", since] = process.argv.slice(2);
const url = new URL("/ws", base);
url.searchParams.set("matchId", matchId);
if (since) url.searchParams.set("since", since);

const time = () => new Date().toISOString().slice(11, 23);

const EXTRA_SHORT = { wide: "wd", noball: "nb", bye: "b", legbye: "lb" } as const;

/** "4", "W", "1wd", "2nb" … */
function outcome(ball: BallMessage): string {
  if (ball.wicket) return "W";
  if (!ball.extras.type) return String(ball.runsBat);
  return `${ball.totalRuns}${EXTRA_SHORT[ball.extras.type]}`;
}

function describe(message: ServerMessage): string {
  switch (message.type) {
    case "ball": {
      const { seq, innings, over, ballInOver, legal, scoreboard: s } = message;
      const lag = Date.now() - Date.parse(message.createdAt);
      return (
        `ball  #${seq}  inn ${innings} ${deliveryLabel(over, ballInOver, legal)}  ${outcome(message).padEnd(3)}  ` +
        `${message.bowler.name} to ${message.batter.name}  ->  ${s.runs}/${s.wickets} (${s.overs})  ` +
        `[${lag} ms after write]`
      );
    }
    case "status":
      return `status  ${message.status}  cycle ${message.cycle}  innings ${message.innings}`;
    default:
      return JSON.stringify(message);
  }
}

console.log(`${time()}  connecting to ${url.toString()}`);
const ws = new WebSocket(url);
ws.on("open", () => console.log(`${time()}  connected`));
ws.on("message", (data) => console.log(`${time()}  ${describe(JSON.parse(String(data)))}`));
ws.on("unexpected-response", (_req, res) => {
  let body = "";
  res.on("data", (chunk: Buffer) => (body += chunk.toString()));
  res.on("end", () => {
    console.error(`${time()}  refused: HTTP ${res.statusCode} ${body}`);
    process.exit(1);
  });
});
ws.on("close", (code, reason) => {
  console.log(`${time()}  closed: ${code} ${reason.toString()}`);
  process.exit(0);
});
ws.on("error", (error) => {
  console.error(`${time()}  error: ${error.message}`);
  process.exit(1);
});

createInterface({ input: process.stdin }).on("line", (line) => {
  if (line.trim() === "ping") ws.send(JSON.stringify({ type: "ping" }));
});
