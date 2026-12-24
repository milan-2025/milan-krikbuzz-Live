// Fans opening the match page: RATE new fans a second. watch.js only opens the live feed, but a new
// fan loads the page first, which costs the server more. How to run it: README.md, "Load tests".
//
//   k6 run -e BASE_URL=https://<domain> -e RATE=50 test/load/arrive.js
//
// Only the page itself is loaded: scripts and styles never change, so Caddy or the browser has them.
import http from "k6/http";
import { BASE_URL, MATCH_ID, number } from "./config.js";

const RATE = number("RATE", 50);

export const options = {
  scenarios: {
    arrivals: {
      executor: "constant-arrival-rate",
      rate: RATE,
      duration: "20s",
      preAllocatedVUs: RATE * 2,
      maxVUs: RATE * 5,
    },
  },
  summaryTrendStats: ["med", "p(95)", "p(99)", "max"],
  thresholds: {
    http_req_failed: ["rate==0"],
    http_req_duration: ["p(95)<1000"],
    dropped_iterations: ["count==0"],
  },
};

export default function openPage() {
  http.get(`${BASE_URL}/match/${MATCH_ID}`, { tags: { name: "match page" } });
}
