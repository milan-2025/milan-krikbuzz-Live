# Krikbuzz Live — Architecture & Build Guide

> This file is the single source of truth for the project. It is both the architecture document
> and the instructions for Claude Code. Read it fully before writing any code, and keep it
> updated when a decision changes.

---

## 1. What we are building

**Krikbuzz Live** is a real-time cricket match centre for phones. A fan opens it during a match and
keeps it open: the score updates in under a second, every ball appears in a feed with one line of
AI commentary, fans predict the runs in the next over, chat with other fans, and ask the AI
questions about the match ("who is the top scorer?") by typing or by voice.

This is a **real product for real users**, not a demo. It must handle up to 100,000 concurrent fans on the
same match, survive network drops, and scale horizontally. An external QA team will test it against
the **API contract in section 6**, which must be followed exactly.

### Product principles (apply to every screen and every decision)

1. **Simple to use, exciting to look at.** "Simple" means *easy*, never *boring*. A non-technical
   person must be able to use every feature without help (plain words, big tap targets, one main
   action per screen), **and** the app must feel exciting, alive and super cool, like a stadium in
   your pocket. People should *want* to keep it open for the whole match.
2. **Mobile-first.** Design for a 360px-wide phone first, then scale up to tablet and desktop.
3. **AI-first.** AI is the main experience, not an add-on: AI commentary is the headline of every
   ball, "Ask the match" is always one tap away, AI writes innings summaries, AI keeps chat clean.
4. **The live score is sacred.** Nothing (AI, chat, predictions, push, analytics) may ever delay or
   block a ball from reaching fans.
5. **Never invent numbers.** Every number shown or spoken by AI comes from stored data.

---

## 2. Hosting decision (important — locked)

**The product is ONE Next.js application** (custom server). It runs as several identical copies on
VPS servers in one region, with **self-hosted MongoDB on its own separate server**. There
is no Vercel and no managed database. One codebase, one domain, one deployment process.

- Next.js runs with a **custom server** (`server.ts`). Each copy of the app is one Node process
  that serves:
  - the web pages (App Router, PWA),
  - the REST API (`/api/*`, as Next.js route handlers),
  - the WebSocket hub at `/ws` (the `ws` library, attached to the same HTTP server),
  - background work (only on the simulator leader): ball simulator, AI commentary, prediction
    scoring, innings summaries, push notifications.
- **Scale target: 100,000 concurrent fans** on one match (the QA team will load-test 20k, 30k
  and up to 100k). See section 11.4 for how the system reaches it.

### Servers — current deployment: 2 servers (Stage A, decision locked)

The project starts on **two VPS servers at Hostinger in Malaysia** (close to India), to keep costs
low while the client evaluates and approves it. The code is written for the full scale-up layout
(Stage B below) from day one, so moving up is a **server/config change, never a code change**.

| Server | Size to start | Runs |
|---|---|---|
| **server-1 (app)** | **8 vCPU / 32 GB RAM**, NVMe (minimum 4 vCPU / 16 GB) | Docker: **Caddy** (public: HTTPS + load balancing + health checks), **4–6 app copies** (`app-a` … `app-f`), **Redis** (password, AOF) |
| **server-2 (db)** | 4 vCPU / 16 GB RAM, NVMe | **Self-hosted MongoDB** only (section 11.3) + the nightly off-site backup job |

- **Provider:** any VPS provider with an India region and NVMe storage (e.g. Hostinger KVM or
  Contabo). Both servers must be at the **same provider and region**. Check the **renewal**
  price (not only the first-term price) and the **monthly traffic allowance** before buying.
- **Private link between the servers:** use the provider's private network if it has one.
  If it doesn't, connect server-1 and server-2 with a **WireGuard tunnel** (`10.10.0.1` ↔
  `10.10.0.2`) and run all MongoDB traffic through it. MongoDB listens **only** on localhost +
  the private/WireGuard IP, and server-2's firewall allows port 27017 only from server-1.
- **Only server-1 is public** (ports 80/443, plus 22 from the team's IPs). Redis is reachable only
  inside server-1's Docker network.
- **Expected capacity (estimate, confirm with our own load test):**
  - 8 vCPU / 32 GB app server: about **20,000–40,000** concurrent live fans.
  - 4 vCPU / 16 GB app server: about **8,000–15,000** concurrent live fans. **Measured on
    2026-12-24: 20,000** watching pass every rule, 25,000 just miss (95 % of balls within 1.1 s).
    Guesses: about 2,500 within 5 s (`docs/PHASES.md`, "Load test results").
  - Main limits: Caddy and the app share one CPU, shared-vCPU plans can vary under load, and
    login/sign-up rushes (bcrypt) are CPU-heavy. The db server is not the bottleneck thanks to
    the Redis-first design.
  - **The 100k QA test will not pass on Stage A.** Move to Stage B (or rent Stage B servers by the
    hour for the test day) before that test. Tell the client and the QA team this upfront.
- **Single point of failure in Stage A:** if server-1 goes down, the whole app goes down
  (auto-restart + alerts limit the damage; data is safe on server-2 and in off-site backups).
- **Snapshots:** take a provider snapshot of server-2 weekly and before every MongoDB upgrade.
- **Off-site backups:** S3-compatible object storage in a **different region or provider**
  (e.g. Backblaze B2, or the provider's object storage in another region). Never only on server-2.
- For development, everything runs on one machine with `docker-compose.dev.yml`.

### Servers — scale-up target: 5 servers (Stage B, for 100k fans)

Used for the 100k load test and large real audiences. Same code, same images.

| Server | Size to start | Runs |
|---|---|---|
| **lb** (edge) | 4–8 dedicated cores / 16 GB | **Caddy** only: the only public server. HTTPS, load balances HTTP **and** WebSocket traffic directly to all 8 app copies, health checks every copy. |
| **app-1** | 8 dedicated cores / 16–32 GB | **4 app copies** (`app-a` … `app-d`) on private ports 3001–3004 |
| **app-2** | same as app-1 | **4 app copies** on private ports 3001–3004 |
| **db** | 4–6 dedicated cores / 16–32 GB, NVMe | **Self-hosted MongoDB** (server-2 from Stage A carries over) |
| **redis** | 4 vCPU / 8 GB | **Self-hosted Redis** (moved off the app server) |

- **Dedicated cores** for lb, app and db: shared-vCPU plans can be slowed down by other customers
  on the same machine. At 100k fans CPU time must be predictable.
- All five servers in the same provider + region, on a private network (or WireGuard mesh).
- **Only `lb` is public.** App servers accept traffic only from `lb`; MongoDB and Redis only from
  the app servers.
- **Load balancer:** we run our **own** edge load balancer (Caddy on `lb`). A provider-managed load
  balancer is only used if it has an SLA, WebSocket support and enough connection capacity.
- **`lb` is a single point of failure.** Mitigation: auto-restart, a tiny config rebuildable from
  `deploy/lb/`, monitoring. Upgrade path: a second edge server with a floating IP moved by
  `keepalived`, or DNS-level failover.
- **Traffic:** `lb` carries all fan traffic (100k fans ≈ 15–25 MB/s outgoing). Check the plan's
  traffic allowance.
- **Moving from Stage A to Stage B:** order the new servers → move Redis to the redis server
  (`REDIS_URL` change) → deploy app copies on app-1/app-2 → switch DNS to `lb` → retire Caddy on
  server-1 (or reuse server-1 as app-1). MongoDB on server-2 stays as it is.

**URLs:** one domain, e.g. `https://<domain>`, serves the website, `/api/*` and `wss://<domain>/ws`.
**This one URL is the base URL given to the QA team.** The browser uses relative URLs for the API
and the same origin for the WebSocket, so there is no CORS setup in normal use.

**Known trade-offs (accepted):**
- A custom server cannot be deployed on Vercel. That is fine: we host on our own servers.
- Pages, API and live feed share the same app processes. Mitigated by several copies; scale by
  adding copies or app servers (Stage B).
- If an app process crashes, its pages, API and live feed stop together *for its users*. Section
  11.1 explains how this is countered so users only see a few seconds of "Reconnecting…".
- We run our own database, so backups, security and monitoring are our job (section 11.3).

---

## 3. System diagram

**Stage A — current deployment (2 servers):**

```
                Fans' phones (PWA)   HTTPS pages + /api/*   ·   WSS /ws?matchId=&since=
                                         │
  ┌──────────────────────────── server-1 (app, public) ─────────────────────────────┐
  │  Caddy (HTTPS · load balancing · health checks on /api/health)                   │
  │     ├──► app-a ─┐                                                                │
  │     ├──► app-b  │  each copy = Next.js custom server: pages · API · WS hub       │
  │     ├──► app-c  │  (one copy is the simulator LEADER)                            │
  │     └──► app-d ─┘                                                                │
  │                 │  publish / subscribe  match:<id>, chat:<id>:<stand>            │
  │              Redis (Docker network only)                                         │
  └─────────────────┬────────────────────────────────────────────────────────────────┘
                    │  private network or WireGuard tunnel (port 27017 only)
  ┌─────────────────▼───────────────┐
  │ server-2 (db, not public)       │
  │ MongoDB replica set rs0         │──► nightly encrypted backup → off-site object storage
  └─────────────────────────────────┘
                         LLM API (always async, with timeouts)
```

**Stage B — scale-up target (5 servers, 100k fans):**

```
                     Fans' phones (PWA)
                                   │
                     ┌─────────────▼───────────────┐
                     │  lb — Caddy (TLS)           │  health checks every copy
                     └───────┬──────────────┬──────┘
                 private net │              │
          ┌──────────────────▼───┐      ┌───▼──────────────────┐
          │ app-1: app-a..app-d  │      │ app-2: app-a..app-d  │
          └─────────┬────────────┘      └────────────┬─────────┘
                    ▼                                 ▼
          ┌─────────────────────┐          ┌───────────────────────┐
          │ redis server        │          │ db server (MongoDB)   │
          └─────────────────────┘          └───────────────────────┘
```

**How one ball flows (both stages):**

1. The simulator (on the leader copy) marks the over as started in Redis if this is its first
   delivery (this locks predictions), then creates the ball.
2. The ball is written to MongoDB with the next `seq`, assigned atomically, and pushed to the
   Redis recent-balls cache.
3. The leader publishes the ball to Redis channel `match:<matchId>`.
4. **Every** copy receives it and sends it to its own connected sockets. Target: under 1 second
   end to end, normally under 200 ms.
5. *After* the broadcast, side jobs start without blocking anything: AI commentary, prediction
   scoring, leaderboard update, wicket push notification, innings summary.

**Golden rule for code that needs to reach fans** (balls, chat, commentary, leaderboard, summaries):
it **publishes to Redis**. It never touches sockets directly. Only the WS hub sends to sockets, and
it only reacts to Redis messages. This works the same with 1, 8 or 50 copies.

---

## 4. Tech stack

- **Language:** TypeScript everywhere, `strict: true`. Node 20+ LTS. pnpm.
- **One Next.js app** (App Router) with a **custom server**:
  - UI: React, Tailwind CSS, Serwist (or next-pwa) for the PWA. Lightweight CSS/SVG animations.
  - API: Next.js **route handlers** in `src/app/api/**/route.ts`, all with `runtime = "nodejs"`.
    **Never use the Edge runtime** for API routes (we need Mongo, Redis, bcrypt).
  - Realtime: `ws` (native WebSockets, **not** Socket.IO, because the contract needs a plain
    WebSocket at `/ws`), attached to the custom server's HTTP `upgrade` event for path `/ws`.
    All other upgrade requests (e.g. Next.js dev hot reload) are passed to Next's own handler.
  - Libraries: `ioredis`, `mongodb` driver (or Mongoose), `zod`, `jsonwebtoken`, `bcrypt`,
    `web-push`, `pino`.
- **Tests:** Vitest (unit), Vitest + `fetch` + `ws` client against a running server
  (contract/integration), Playwright (E2E, mobile viewport), k6 or Artillery (load).
- **Lint/format:** ESLint + Prettier.

### Custom server rules (important — read before coding)
- `server.ts` boot order: load and validate env → connect MongoDB and Redis → create indexes →
  `next.prepare()` → create the HTTP server (Next request handler) → attach the WS hub on `/ws`
  → start the leader election (the simulator and workers start only on the leader) → listen.
- **Shared singletons:** Next.js bundles route handlers separately from `server.ts`, so a plain
  module-level variable can exist twice. Create the MongoDB client, Redis clients and config
  through `globalThis`-cached getters in `src/server/lib/` so each process has exactly one
  of each.
- **Auth is a helper, not Next.js middleware.** Route handlers call `requireUser(req)` /
  `requireRole(req, "admin")`. Next.js `middleware.ts` must not be used for auth, because it
  runs in a restricted runtime.
- Dev: `tsx watch server.ts`. Prod: `next build` + compile `server.ts` with esbuild/tsc into
  `dist/server.js`, run with `node dist/server.js`. Do not rely on `output: "standalone"`; the
  Docker image ships the built app with production dependencies.
- Pure cricket logic (scoreboard, overs, bucket scoring) lives in `src/shared/` and may be imported
  by both client components and server code. It must have **no** server-only imports.

### Folder layout

```
krikbuzz-live/
├─ architecture.md              ← this file
├─ server.ts                    (custom server: Next + WS hub + leader election + workers)
├─ next.config.ts
├─ Dockerfile
├─ .github/workflows/
│  ├─ ci.yml                    (lint, typecheck, tests, build — every push and PR)
│  └─ deploy.yml                (build image → GHCR → rolling deploy — section 11.5)
├─ deploy/
│  ├─ stage-a/docker-compose.yml (server-1: caddy + app-a … app-f + redis)   ← current
│  ├─ stage-a/Caddyfile          (HTTPS + load balancing to the local copies)
│  ├─ db/                       (mongod.conf, backup script + timer, restore guide) — both stages
│  ├─ wireguard/                (example configs if there is no private network)
│  ├─ lb/                       (Stage B edge: compose + Caddyfile to all app servers)
│  ├─ app/                      (Stage B app servers: app-a … app-d)
│  └─ redis/                    (Stage B redis server: redis.conf)
├─ docker-compose.dev.yml       (local: redis + mongo; optional 2 app copies for G1 testing)
├─ scripts/
│  ├─ deploy.sh                 (rolling deploy of one image tag — sections 11.1, 11.5)
│  ├─ rollback.sh               (re-deploy the previous good tag)
│  ├─ ssh-gate.sh               (the only command GitHub's SSH key may run on a server)
│  ├─ smoke-test.mjs            (is a deployed site working? — section 11.5)
│  ├─ notify.sh                 (one message to the team on Telegram / Slack)
│  ├─ tune-sysctl.sh            (Linux limits for 100k connections — section 11.2)
│  ├─ backup-mongo.sh           (nightly off-site backup — section 11.3)
│  ├─ restore-mongo.sh          (restore one of those backups)
│  ├─ server-stats.sh           (one line per copy: fans, ball delivery, lag, heap)
│  ├─ load-fans.mjs             (makes, counts and removes the load test's signed-in fans)
│  └─ seed-admin.ts
├─ public/                      (manifest, icons, sounds)
├─ src/
│  ├─ app/
│  │  ├─ page.tsx               (home: match list)
│  │  ├─ match/[id]/page.tsx    (match centre: Live · Predict · Chat · Ask AI)
│  │  ├─ login/, signup/
│  │  └─ api/                   (route handlers — the contract in section 6)
│  │     ├─ health/route.ts
│  │     ├─ auth/signup/route.ts, auth/login/route.ts
│  │     ├─ matches/route.ts
│  │     ├─ matches/[id]/route.ts
│  │     ├─ matches/[id]/balls/route.ts
│  │     ├─ matches/[id]/predictions/route.ts
│  │     ├─ matches/[id]/leaderboard/route.ts
│  │     ├─ matches/[id]/chat/route.ts
│  │     ├─ matches/[id]/ask/route.ts
│  │     ├─ matches/[id]/simulate/route.ts
│  │     └─ push/subscribe/route.ts
│  ├─ components/               (ScoreBar, BallFeed, BallCard, Celebration, PredictCard,
│  │                             Leaderboard, Chat, AskBox, MicButton, ConnectionPill, ...)
│  ├─ client/                   (api client, ws client with reconnect + since, offline cache)
│  ├─ shared/                   (types.ts, schemas.ts, scoreboard.ts, overs.ts, scoring.ts)
│  └─ server/
│     ├─ lib/                   (config, mongo, redis, logger, errors, auth helpers — singletons)
│     ├─ ws/                    (hub, connection handler, backfill/catch-up logic)
│     ├─ sim/                   (simulator engine, leader lock, demo rosters)
│     ├─ ai/                    (provider adapter, commentary, moderation, ask tools, summary)
│     ├─ services/              (balls, scoreboard, predictions, leaderboard, chat, push)
│     └─ jobs/                  (after-ball job runner with concurrency limits + error isolation)
└─ test/                        (unit, contract, ws, e2e, load: k6 `watch.js` + `predict.js`)
```

---

## 5. Data model (MongoDB)

All timestamps are ISO dates. Field names are camelCase.

### `users`
```ts
{ _id, email (unique, lowercased), passwordHash, name, role: "fan" | "admin", createdAt }
```
- Sign-up always creates `role: "fan"`. Admins come only from the `ADMIN_EMAILS` env list
  (role set to admin at signup/login if the email is in the list) or a seed script.
  **Never** accept `role` from the request body.

### `matches`
```ts
{
  _id: "demo" | string,          // string ids; the demo match id is exactly "demo"
  title, teamA: Team, teamB: Team,
  format: "T20", oversPerInnings: 20,
  status: "upcoming" | "live" | "innings_break" | "completed",
  cycle: number,                 // demo match loops forever; each full match = one cycle
  currentInnings: 1 | 2,
  lastSeq: number,               // atomic counter for ball seq (see below)
  createdAt
}
Team = { name, shortName, players: [{ id, name, role }] }
```

### `balls` — the source of truth for everything
```ts
{
  matchId, seq,                  // seq: integer, strictly increasing per match, never reused
  cycle, innings,                // innings 1 or 2 within the cycle
  over,                          // 0-based over index (over 5 = balls shown as 5.1 … 5.6)
  ballInOver,                    // 1-based count of LEGAL balls in this over after this delivery
  legal: boolean,                // false for wide / no-ball
  battingTeam, bowlingTeam,
  batterId, nonStrikerId, bowlerId,
  runsBat: number,               // runs off the bat
  extras: { type: "wide" | "noball" | "bye" | "legbye" | null, runs: number },
  totalRuns: number,             // runsBat + extras.runs
  wicket: null | { kind: "bowled"|"caught"|"lbw"|"runout"|"stumped", playerOutId, fielderId? },
  isFour, isSix,
  scoreboard: { runs, wickets, overs, runRate },  // snapshot after this ball, computed when the
                                                 // ball is written, so REST/catch-up never recompute it
  createdAt
}
```
- **Unique index `{ matchId: 1, seq: 1 }`.** Index `{ matchId: 1, cycle: 1, innings: 1, over: 1 }`.
- **Seq assignment:** `findOneAndUpdate({_id: matchId}, {$inc: {lastSeq: 1}}, {returnDocument: "after"})`
  then insert the ball, **both in one transaction** (`rs0` makes this possible), so a failed
  insert can never leave a gap in `seq`. Only the simulator leader (or the admin simulate route,
  which goes through the same function, `recordBall` in `src/server/services/balls.ts`) writes
  balls, so there is a single writer per match.
- Seq keeps increasing across demo cycles. It is **never** reset.

### `commentary`
```ts
{ matchId, ballSeq (unique per match), text, source: "ai" | "template", createdAt }
```
Stored separately so writing commentary never touches or delays the ball document.

### `predictions`
```ts
{ matchId, cycle, innings, over, userId, bucket: "0-5" | "6-10" | "11+",
  status: "open" | "locked" | "scored", points: number | null, createdAt }
```
- **Unique index `{ matchId, cycle, innings, over, userId }`** → one prediction per fan per over.

### `scores` (leaderboard persistence; Redis sorted set is the hot copy)
```ts
{ matchId, userId, name, points, correct, close, updatedAt }
```

### `chatMessages`
```ts
{ matchId, userId, name, text, createdAt }   // only messages that passed moderation are stored
```

### `inningsSummaries`
```ts
{ matchId, cycle, innings, summary, highlights: [string, string, string], createdAt }
```

### `pushSubscriptions`
```ts
{ userId?, matchId, endpoint (unique), keys: { p256dh, auth }, createdAt }
```

### Derived data (never stored as truth)
The **scoreboard is computed from balls** by a pure function in `src/shared/scoreboard.ts`:
runs, wickets, overs (legal balls only, shown as `overs.balls`, e.g. `12.4`), run rate
(`runs / (legalBalls / 6)`, 2 decimals), current batters with runs/balls/4s/6s, current bowler
figures, last 6 balls, target and required run rate in innings 2. The server caches the latest
scoreboard per match in Redis and updates it on each ball. If a cached value and the computed
value ever disagree, the computed one wins.

---

## 6. API contract (QA tests depend on this — follow it EXACTLY)

Base URL = the single app domain (`https://<domain>`). JSON in and out. Auth = `Authorization: Bearer <token>`.

All errors use the same shape: `{ "error": { "code": "string_code", "message": "Human readable" } }`.

| Method & path | Auth | Request | Success response |
|---|---|---|---|
| `GET /api/health` | none | — | `200 { "status": "ok" }` |
| `POST /api/auth/signup` | none | `{ email, password, name }` | `201 { "token": "...", "user": { id, email, name, role } }` |
| `POST /api/auth/login` | none | `{ email, password }` | `200 { "token": "...", "user": { id, email, name, role } }` |
| `GET /api/matches` | none | — | `200 { "matches": [ { id, title, teamA, teamB, status, scoreboard } ] }` |
| `GET /api/matches/:id` | none | — | `200 { "match": {...}, "scoreboard": {...} }` (extra, for the UI) |
| `GET /api/matches/:id/balls?since=<seq>` | none | `since` defaults to 0 | `200 { "balls": [ ...every ball with seq > since, ascending ] }` |
| `POST /api/matches/:id/predictions` | fan/admin | `{ innings, over, bucket }`, bucket ∈ `"0-5"`,`"6-10"`,`"11+"` | `201 { "prediction": {...} }` |
| `GET /api/matches/:id/leaderboard` | none | — | `200 { "leaderboard": [ { rank, userId, name, points } ] }` (top 50 + caller's own row if logged in) |
| `POST /api/matches/:id/chat` | fan/admin | `{ text }` (1–280 chars) | `201 { "message": { id, userId, name, text, createdAt } }` |
| `POST /api/matches/:id/ask` | fan/admin | `{ question }` | `200 { "answer": "..." }` |
| `POST /api/matches/:id/simulate` | **admin only** | see 9.3 | `200 { "ok": true, ... }` |
| `POST /api/push/subscribe` | optional | `{ matchId, subscription }` | `201 { "ok": true }` (extra) |

### Status codes (keep in one `errors.ts` file)
- `400 validation_error` — bad body or params (zod).
- `401 unauthorized` — missing or invalid token. `401 invalid_credentials` on wrong login.
- `403 forbidden` — logged in but wrong role (e.g. a fan calling `/simulate`).
- `404 not_found` — unknown match.
- `409 email_taken` — signup with an existing email.
- `409 already_predicted` — second prediction for the same over.
- `423 prediction_locked` — the over has started, or is in the past.
- `422 message_blocked` — chat message rejected by moderation.
- `429 rate_limited` — chat rate limit hit. Include a `Retry-After` header (seconds).
- `500 internal_error` — never leak stack traces.
- `503 service_unavailable` — WebSocket upgrade refused because the copy is full, the accept rate
  was hit, or the server is shutting down (section 11.4). Sent with `Retry-After: 1`. `/ws` also
  refuses with `400 validation_error` (bad query) and `404 not_found` (unknown match).

### Ball JSON (REST and WebSocket use the same shape)
```json
{
  "type": "ball",
  "seq": 128,
  "matchId": "demo",
  "innings": 1, "over": 12, "ballInOver": 4, "legal": true,
  "batter": { "id": "p3", "name": "R. Sharma" },
  "bowler": { "id": "p17", "name": "J. Anderson" },
  "runsBat": 4, "extras": { "type": null, "runs": 0 }, "totalRuns": 4,
  "wicket": null, "isFour": true, "isSix": false,
  "scoreboard": { "runs": 104, "wickets": 2, "overs": "12.4", "runRate": 8.21 },
  "createdAt": "2026-12-21T10:00:00.000Z"
}
```
Each ball message carries a small scoreboard snapshot so the client never has to recompute it.
In REST `balls` arrays the `type` field is also present, so both use the same parser.

---

## 7. WebSocket protocol

Endpoint: `wss://<server>/ws?matchId=<id>&since=<seq>` (`since` optional, default 0). An optional
`token=<jwt>` query param identifies the user; it is not required to receive balls.

### Server → client messages
| `type` | When | Payload |
|---|---|---|
| `ball` | every delivery | ball JSON above — **`seq` strictly increasing**, no gaps, no duplicates |
| `commentary` | when AI text is ready | `{ type, ballSeq, text }` |
| `predictions` | prediction window changes | `{ type, innings, over, state: "open" \| "locked" \| "scored", result? }` |
| `leaderboard` | after an over is scored (max once per 2s) | `{ type, top: [...] }` |
| `chat` | approved chat messages for the fan's stand, batched every 500 ms | `{ type, stand, messages: [...] }` |
| `stand` | right after connecting | `{ type, stand, fans }` (e.g. `"C"`, 1842) |
| `innings_summary` | after an innings ends | `{ type, innings, summary, highlights }` |
| `status` | match state change | `{ type, status, cycle, innings }` |
| `pong` | reply to ping | `{ type }` |

**Only `ball` messages carry `seq`.** Other message types never use the `seq` field (commentary
uses `ballSeq`), so client and test logic that tracks `seq` is never confused.

### Client → server
`{ "type": "ping" }` every 25s. The server also sends WebSocket-level pings and drops dead sockets
after 60s with no reply.

### Reconnect + catch-up (M3) — the critical algorithm
On a new connection with `since = S`:
1. **Subscribe first.** Register the socket for live messages on `match:<id>`, but put incoming
   live balls into a per-connection **buffer** instead of sending them.
2. **Backfill.** Read balls with `seq > S` in ascending order from the **Redis recent-balls
   cache** (section 11.4); if `S` is older than the cache, read from MongoDB (page in chunks of
   500). Send them.
3. **Flush.** Send buffered live balls, **skipping any with `seq <= lastSentSeq`**.
4. Switch the connection to direct live mode.
5. Always track `lastSentSeq` per connection. Never send a ball with `seq <= lastSentSeq`.

This order guarantees no ball is lost between "query DB" and "go live", and nothing is sent twice
or out of order.

**Client side** (`src/client/ws.ts`): keep `lastSeq` in memory and in `localStorage`. On
disconnect, reconnect with exponential backoff and jitter (1s, 2s, 4s … max 15s) using
`since=lastSeq`. Ignore any ball with `seq <= lastSeq`. If a gap is ever detected
(`seq > lastSeq + 1`), call `GET /balls?since=lastSeq` to fill it.

### Scaling the hub (G1)
- Run many identical app copies (production: 4 per app server × 2 servers) behind the cloud load
  balancer (Caddy on the `lb` server). No sticky sessions needed: any copy can serve any fan, because catch-up
  comes from Redis/MongoDB and live data from Redis.
- Every instance subscribes to Redis channels `match:<id>` (balls, commentary, status, summary)
  and `chat:<id>:<stand>` for the stands its fans are in. Use one dedicated subscriber connection
  per copy (ioredis requires separate connections for pub and sub).
- An instance keeps `Map<matchId, Set<socket>>` and only sends to its own sockets.
- Serialize each message **once** per instance, then send the same string to all sockets.
- 100k-scale settings (no compression, chunked sends, connection caps, accept-rate limit) are
  in section 11.4.
- Backpressure: if `socket.bufferedAmount` > 1 MB, drop that socket (the client reconnects and
  catches up with `since`). A slow client must never slow down the others.
- `docker-compose.dev.yml` can run Mongo, Redis and **two** app copies on ports 4001 and 4002.
  Add a test proving a ball created via copy A reaches a WebSocket client connected to copy B.

---

## 8. Features — how each requirement is met

### M1 Auth and roles
- bcrypt (cost 10) password hashing. JWT HS256, 7-day expiry, payload `{ sub, role, name }`.
- `requireUser(req)` helper → 401; `requireRole("admin")` → 403. Roles are checked **on the
  server** for every protected route.
- Validation: valid email, password ≥ 8 chars, name 1–40 chars.
- Rate-limit login/signup (10 per minute per IP) to stop brute force.

### M2 Live feed and scoreboard
- Every delivery is stored with its `seq` before it is broadcast.
- Overs count **legal balls only**: wides and no-balls add runs but not balls. An over ends after
  its 6th legal ball.
- The scoreboard is correct to the ball: it comes from the pure `computeScoreboard(balls)`
  function, with unit tests for wides, no-balls, byes, wickets on extras, last-ball-of-over,
  all-out, and the innings-2 chase.

### M3 Realtime
See section 7. Target p95 under 1s from DB write to fan receipt. Measure it: the server adds the
`createdAt` time, the load test compares it with receive time.

### M4 Predictions
- **Over numbering:** `over` in the API is the 0-based over index, the number before the dot
  (over `5` = balls 5.1–5.6). Document this in the UI copy as "Over 6" (human 1-based label) but
  send `5`. Keep the conversion in **one** helper in `src/shared/overs.ts`.
- **Window:** fans can predict any over in the current innings that **has not started yet**.
  The UI only offers the *next* over. The over is **locked** as soon as its first delivery
  (legal or not) starts: the simulator sets Redis key `over:started:<match>:<cycle>:<inn>:<over>`
  **before** writing that ball. A prediction for a started or past over → `423 prediction_locked`.
- **Redis-first writes (needed for 100k-fan bursts):** one Lua script does the lock check and the
  insert atomically: if the over-started key exists → locked (423); else `HSETNX
  pred:<match>:<cycle>:<inn>:<over> <userId> <bucket>`; if the field already exists → `409
  already_predicted`; else 201. The API responds straight away. A flusher job on every copy
  writes new predictions to MongoDB with `bulkWrite` upserts every 1s, and the unique index below
  is the final safety net. Scoring reads the Redis hash, so it never waits for MongoDB. Redis runs
  with AOF (`appendfsync everysec`) so buffered predictions survive a Redis restart.
- **One per fan per over:** enforced by `HSETNX` (and the MongoDB unique index) → `409 already_predicted`.
- **Runs in an over** = sum of `totalRuns` (extras included) for all deliveries in that over.
- **Scoring** (runs after the over's 6th legal ball, or when the innings ends mid-over, using the runs
  so far):
  - correct bucket → **10 points**
  - bucket **next to** the correct one (either side) → **3 points**.
    Adjacency: `0-5 ↔ 6-10 ↔ 11+`. `0-5` and `11+` are **not** adjacent.
  - otherwise → 0.
  This logic lives in `src/shared/scoring.ts` with full unit tests.
- **Leaderboard:** Redis sorted set `lb:<matchId>` (ZINCRBY), persisted to `scores` in MongoDB in
  batches after each scored over.
  The demo match leaderboard is cumulative across cycles. Ties are ordered by who reached the
  score first. Broadcast top 10 over WS after each scored over.
- Scoring is idempotent: an over that is already scored is never scored again, even if the job
  runs twice or on two instances (use a Redis `SET NX` key `scored:<match>:<cycle>:<inn>:<over>`).

### M5 Fan chat
- **Rate limit:** 5 messages per 10 seconds per user per match, sliding window in Redis (sorted
  set of timestamps, or a Lua script). The 6th → `429 rate_limited` with `Retry-After`.
  Works across instances because it lives in Redis.
- **Moderation:**
  1. A fast local check: a keyword/regex list for English, Hindi and Hinglish slurs and abuse,
     plus spam patterns (links, repeated characters, phone numbers).
  2. An LLM check with a strict JSON output `{ "allowed": boolean, "reason": string }` and a
     1.5s timeout.
  3. Blocked by either → `422 message_blocked` (message not stored or broadcast). If the LLM times
     out or errors, the local check decides (fail open, so chat keeps working), and the event is
     logged.
- Approved messages are published on `chat:<matchId>:<stand>` straight away and written to MongoDB
  in batches (`insertMany` every 500 ms). Fans receive them batched (section 11.4, "stands").
  The sender's stand comes from Redis; the response shape of `POST /chat` is unchanged.
- Text is trimmed, 1–280 chars, rendered as plain text (never as HTML).

### M6 AI
**(a) Commentary, one line per ball**
- After the ball is broadcast, enqueue a commentary job. It must **never** be awaited in the
  ball path.
- Input = **only that ball's data** plus the current score snapshot (batter, bowler, runs,
  extras, wicket, over.ball, score). Prompt: one vivid line, max 20 words, no numbers that are
  not in the input, no player stats, no invented facts.
- To keep the cost down (decision 12 in PHASES.md), the AI is asked only while at least one fan has
  the match open, and at most `AI_COMMENTARY_DAILY_LIMIT` times a day. Otherwise: the template line.
- A **detail guard** in code also rejects a line that claims something no ball records (the shot, the
  line and length, a fielder, earlier balls); the template line is then used. Template lines follow
  the same rule.
- 4s timeout. On timeout or error, use a **template line** (e.g. "FOUR! Sharma finds the
  boundary."), marked `source: "template"`, so every ball always gets a line.
- Use a small concurrency limit (e.g. 5 in flight per instance). Only the simulator leader
  generates commentary, so each ball's commentary is created once and then published to all instances.

**(b) Ask the match — answers only from stored data**
- **Tool-based, not free text.** The LLM never sees raw tables and never does arithmetic. The
  server exposes fixed, tested query functions:
  `getScore`, `getTopScorers(n)`, `getBatterStats(name)`, `getBowlerFigures(name)`,
  `getTopWicketTakers(n)`, `getOverSummary(innings, over)`, `getPartnership`,
  `getExtras`, `getBoundaries`, `getRequiredRate`, `getRecentBalls(n)`, `getFallOfWickets`.
- Flow: question → LLM picks a tool + args (JSON) → server runs it on MongoDB → LLM writes a short
  answer using **only** the returned facts.
- **Number guard:** after generating, check that every number in the answer exists in the tool
  result. If not, retry once. If it still fails, use the safe template answer built straight from
  the tool result.
- **Refusal:** if no tool fits (weather, future predictions, players' private life, other matches,
  anything not in the data), answer exactly in this style:
  `"Sorry, I can only answer questions about this match's stored data, and I don't have that."`
- Rate limit Ask to 10 per minute per user. 8s total timeout with a friendly fallback message.
- Accept questions in English, Hindi or Hinglish. Answer in the same language as the question.

**AI provider adapter** (`src/server/ai/provider.ts`):
`complete({ system, user, json?, maxTokens, timeoutMs })`. Providers are chosen by env
(`AI_PROVIDER=groq|gemini|openrouter`, `AI_MODEL_FAST`, `AI_MODEL_SMART`). Use the fast model for
commentary, moderation and summaries and the smart model for Ask. Log token usage per feature.

### M7 Product quality
See section 10 (UI). Every data view has **loading**, **empty** and **error** states. Lighthouse
mobile targets: Performance ≥ 85, Accessibility ≥ 95, PWA installable.

### G2 AI innings summary
When an innings ends (all out, overs finished, or target chased), the leader runs a job that
collects the facts from the stored innings (top scorers, best bowling, boundaries, key wickets,
fastest-scoring over) and asks the LLM for a short summary + **exactly 3 highlights** using only
those facts (same number guard as Ask). It is stored in `inningsSummaries`, broadcast as
`innings_summary`, and shown as a card in the feed. If the AI fails, or nobody
is watching (decision 12 in PHASES.md), a template summary is built from the same facts.

### Extra 1: Push notifications for wickets
- Web Push with VAPID keys (`web-push` library). The user taps a "🔔 Tell me when a wicket falls"
  button, the browser asks for permission, and the subscription is saved via
  `POST /api/push/subscribe`.
- On a wicket ball, the leader enqueues one push job, e.g.: "WICKET! Sharma b Anderson 45(32) —
  IND 104/3 (12.4)". Sends are batched, concurrency-limited and never block the feed. Subscriptions
  that return 404/410 are deleted.
- For the looping demo match, limit wicket pushes per subscriber to at most 1 per 2 minutes so
  users are not spammed.
- Note for iPhone users: web push works only after "Add to Home Screen" (iOS 16.4+). Show a small
  tip about this when relevant.

### Extra 2: PWA with offline scorecard
- Web app manifest (name, icons, theme colour, `display: standalone`), installable.
- A service worker (Serwist) caches the app shell and static assets.
- The **latest scoreboard, last 30 balls with commentary and last innings summary** are saved to
  IndexedDB (or localStorage) on every update. When offline, the match page shows them with a clear
  banner: "You're offline. Showing the last score from 10:42 AM." When back online, the client
  reconnects with `since` and catches up automatically.

### Extra 3: Voice "Ask the match"
- A big mic button next to the Ask box. Uses the browser Web Speech API (`SpeechRecognition`,
  language `en-IN`, Hindi `hi-IN` option) to turn speech into text, sends it to `/ask`, and reads
  the answer aloud with `speechSynthesis`.
- Show the recognised words before sending so the user can see what was heard.
- Feature-detect it: if the browser does not support speech recognition, hide the mic button (no
  broken buttons). Ask for mic permission only after the user taps the mic.

---

## 9. Ball simulator

### 9.1 Behaviour
- Drives the always-live match with id **`demo`**. It is created at boot if missing, with two
  fictional teams (fictional player names, no real players or real team logos).
- **At least one ball every 3 seconds** (`SIM_BALL_INTERVAL_MS`, default 2500, must be ≤ 3000).
  Also no long pauses between innings or between cycles: the gap must stay under 3s.
- T20 rules: 20 overs per innings, 10 wickets, innings 2 chases the target. When the match ends,
  `cycle++` and a new match starts straight away. **Loops forever.**
- Realistic random outcomes with weighted probabilities, e.g. dot 35%, 1 run 30%, 2 runs 8%,
  3 runs 1%, four 11%, six 5%, wicket 4.5%, wide 3%, no-ball 1%, bye/leg-bye 1.5%. Plus small
  adjustments for death overs, strike rotation on odd runs and end of over, a new batter after a
  wicket, and a bowler change each over (a bowler can't bowl two overs in a row; max 4 overs).
- Seeded random generator (`SIM_SEED`) so tests can reproduce a sequence.

### 9.2 Leader election (exactly one simulator across all instances)
- Redis lock `sim:leader:demo` taken with `SET key <instanceId> NX PX 10000`, renewed every 3s.
- Only the holder runs the simulator loop and the "after-ball" jobs (commentary, scoring, push,
  summaries). If the leader dies, another instance takes the lock within about 10s and **resumes
  from the DB state** (last ball, score, batters), so there are no duplicate or skipped seqs.

### 9.3 `POST /api/matches/:id/simulate` (admin only)
Body (zod-validated):
```json
{ "action": "next" | "pause" | "resume" | "reset" | "speed",
  "outcome": { "runsBat": 4, "extras": {"type": null, "runs": 0}, "wicket": null },
  "intervalMs": 2000 }
```
- `next`: create one ball now (with an optional forced `outcome`). Useful for QA.
- `pause` / `resume`: stop/start the auto loop (honoured by the leader through a Redis flag).
- `reset`: start a new cycle (seq still continues).
- `speed`: change the interval (≤ 3000).
Returns `{ "ok": true, "ball"?: {...}, "state": {...} }`. A fan calling it → `403`.

---

## 10. UI / UX — simple to use, super cool to look at, mobile-first, AI-first

### Who the user is
Assume **every user is non-technical**. Imagine a 55-year-old cricket fan using a budget Android
phone on a patchy 4G connection, who has never used a "prediction game", sitting next to a
19-year-old who wants it to look as good as the best apps on their phone. Both must be happy:
every screen makes sense in 3 seconds **and** looks exciting.

### "Simple" ≠ "boring"
Simple means *easy to understand and use*. It does **not** mean plain, grey or empty. The look
should be bold, energetic and fun, with the feeling of a live stadium. The rule: **keep the
complexity out of the controls and put the excitement into the visuals and moments.**

**Visual style**
- A bold, vibrant colour system: a deep night-stadium background option, with bright accent
  colours (e.g. electric green for runs, gold for boundaries, hot red for wickets) and team
  colours on the score bar. Strong contrast is still required (WCAG AA).
- Big, confident typography for the score. Rounded cards, soft shadows / glassy panels, subtle
  gradients. It should feel premium and modern, not like a spreadsheet.
- A clear visual hierarchy: the score and the latest ball are always the hero.

**Moments that make it feel alive** (lightweight CSS/SVG animations, no heavy libraries):
- **FOUR:** the ball card slides in with a gold flash and a "4" burst.
- **SIX:** a bigger celebration: the number flies up, with a quick confetti/firework burst.
- **WICKET:** a red pulse across the score bar, a short screen shake, and "OUT!" stamped in big letters.
- The score digits roll/tick when they change. The "LIVE" dot pulses.
- **Predictions feel like a game:** big, colourful tappable buttons, a satisfying pop when you
  lock in your guess, a points animation ("+10 🎉") and a rank-up arrow when you climb the
  leaderboard. Top 3 get 🥇🥈🥉 badges.
- **Chat:** quick-reaction emoji buttons (👏 🔥 😱 🏏) so users can join in without typing.
- **AI feels like a friendly expert,** not a form: the Ask tab looks like chatting with a
  commentator, with a typing indicator, a friendly AI avatar, and animated mic waves while you speak.
- Optional light sound effects (bat crack, crowd cheer) — **off by default**, with an easy toggle.
- Respect `prefers-reduced-motion`: replace motion with simple colour changes. Animations must
  never block taps or hide the score, and must stay smooth (60fps, transform/opacity only) on
  low-end phones.

**But never at the cost of ease:**
- No hidden gestures, no mystery icons (always icon + text label), no tiny text, no clutter.
- Never more than one celebration at a time. Effects last under 1.5s.
- If a cool effect would confuse a non-technical user, drop the effect and keep the clarity.

### Rules
- **Plain words, no jargon.** Never show "bucket", "seq", "WebSocket", "innings_break" or "422" to
  users. Examples:
  - "How many runs in the next over?" with three big buttons: **0 to 5**, **6 to 10**, **11 or more**.
  - "Your guess is saved ✅" / "Too late — this over has started. Try the next one!"
  - "Slow down — you can send another message in 6 seconds."
  - "That message wasn't allowed. Please keep it friendly 🙏"
- **Big and clear:** base font 16px+, score 40px+, tap targets ≥ 48×48px, high contrast
  (WCAG AA), one main action per section.
- **Mobile-first layout:** a single column. A **sticky score bar** at the top (team, runs/wickets,
  overs, run rate, live dot). A **bottom tab bar** with 4 tabs and icons + labels:
  **Live · Predict · Chat · Ask AI**. On desktop (≥ 1024px), show the feed in the centre with
  Predict + Leaderboard and Chat side panels.
- **AI-first:**
  - In the Live feed, every ball card shows the **AI commentary line as the main text**, with the
    ball detail (e.g. "12.4 · 4 runs") smaller underneath. A wicket card is highlighted red, a
    boundary card green/blue.
  - An "Ask AI" button floats at the bottom-right of the Live tab. The Ask tab offers 3–4 example
    question chips ("Who is the top scorer?", "How many sixes so far?", "What does the team need
    to win?") so users don't have to think of a question. A big mic button is there for voice.
  - The AI innings summary appears as a special card with 3 highlight bullets.
- **Onboarding:** watching the score needs **no login**. Login is only asked for when the user
  tries to predict, chat or ask, using a simple bottom sheet with name, email and password and
  a clear "Join free" button.
- **States:** skeleton loaders (not spinners only), friendly empty states ("No messages yet — say
  hi! 👋"), error states with a "Try again" button, and a connection pill: "Live" (green) /
  "Reconnecting…" (amber) / "Offline" (grey).
- **Accessibility:** semantic HTML, labels on all inputs, visible focus rings, full keyboard
  navigation, an `aria-live="polite"` region announcing the score (throttled to once per ball,
  wickets announced `assertive`), alt text and `aria-label` on icon buttons, respect
  `prefers-reduced-motion`, and colour is never the only signal.
- **Performance:** small JS bundle, no heavy UI libraries, lazy-load the Chat and Ask tabs, works
  smoothly on a low-end Android phone. Use system fonts or one self-hosted font.
- Light theme by default, **whatever the system setting is**. Dark mode is used only when the user
  turns it on with the theme toggle (the choice is saved). (Decided by the user, 2026-12-21.)

### Screens
1. **Home (`/`)** — a list of match cards. The demo match is shown first with a "LIVE" badge and
   a big "Watch live" button.
2. **Match (`/match/[id]`)** — score bar + 4 tabs:
   - **Live:** ball-by-ball feed (newest on top) with AI commentary and innings summary cards.
   - **Predict:** the next-over question card, a countdown hint ("Locks when over 13 starts"), the
     result of your last guess ("You got 10 points! 🎉"), and the leaderboard with your own rank
     pinned.
   - **Chat:** messages + input at the bottom and a send button. Keep it simple.
   - **Ask AI:** example chips, a text box, a mic button, and answers as chat bubbles.
3. **Login / Signup** — bottom sheet or simple page.

---

## 11. Non-functional requirements (built for real users)

- **Scale & latency:** 100,000 concurrent WebSocket fans on one match. Ball to fan p95 < 1s,
  p99 < 2s, verified by the load test in section 12. The design scales out by adding copies and
  app servers; nothing assumes a fixed number of copies.
- **Stateless copies:** nothing important lives only in one process's memory (except socket sets
  and per-connection buffers). Locks, rate limits, leaderboards, the prediction buffer and caches
  live in Redis. Truth lives in MongoDB.
- **Resilience:** if the LLM is slow or down, AI falls back to templates and nothing else is
  affected. If Redis or MongoDB is briefly unavailable, copies reconnect automatically and
  clients catch up via `since` afterwards. Full crash protection is in section 11.1.
- **Security:** helmet-style headers, same-origin only (no open CORS; if CORS is ever needed, use
  an explicit allowlist), zod validation on every input, rate limits, JWT secret from env,
  passwords never logged, chat rendered as text, no secrets in the client bundle (AI keys stay
  server-only), max WS message size, max connections per IP.
- **Observability:** structured JSON logs (pino) with requestId and `INSTANCE_ID`, `/api/health`
  (cheap, always `{status:"ok"}`) plus `/api/health/deep` (checks Mongo and Redis). Metrics per
  copy: connected sockets, broadcast latency, event-loop lag, memory, AI latency/errors/fallback
  rate, token usage. Expose them on an internal-only `/internal/metrics` endpoint.
- **Config:** all config via env, validated at boot with zod (the app refuses to start with
  missing values).

### Environment variables
```
PORT=3000
NODE_ENV=production
PUBLIC_BASE_URL=https://<domain>
IMAGE_TAG=<git-sha>                 # set by the deploy script, never by hand
INSTANCE_ID=s1-a                    # unique per copy: s1-a … s1-f (Stage B: app1-a …, app2-a …)
NODE_OPTIONS=--max-old-space-size=2048
MONGODB_URI=mongodb://krikbuzz_app:<password>@<server-2-private-or-wireguard-ip>:27017/krikbuzz?replicaSet=rs0&authSource=krikbuzz&maxPoolSize=50
REDIS_URL=redis://:<password>@redis:6379          # Stage A: the redis container on server-1
                                                  # Stage B: redis://:<password>@<redis-private-ip>:6379
JWT_SECRET=
ADMIN_EMAILS=admin@example.com
AI_PROVIDER=groq
AI_API_KEY=
AI_MODEL_FAST=
AI_MODEL_SMART=
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:admin@example.com
SIM_ENABLED=true
SIM_BALL_INTERVAL_MS=2500
SIM_SEED=
WS_MAX_CONNECTIONS_PER_COPY=20000
WS_ACCEPT_RATE_PER_SEC=500
CHAT_STAND_SIZE=2000
RECENT_BALLS_CACHE_SIZE=1000
NEXT_PUBLIC_VAPID_PUBLIC_KEY=       # safe to expose; the client uses same-origin /api and /ws
```
Commit a `.env.example` with these keys and **no real values**. Never commit `.env`.

### 11.1 Reliability & crash protection

**The risk in plain words:** one app process does everything for its users (pages, API, live
feed, and on the leader also the simulator). If that process crashes, all of it stops *for the
fans connected to it*. Typical causes: an uncaught error, running out of memory, or an outside
service (Redis, MongoDB, the AI provider) failing in a way the code didn't expect.

**Goal:** a crash must look to users like, at worst, a few seconds of "Reconnecting…", with no
balls missed and the site never fully down. These layers achieve that, and **all of them are
required**:

1. **Many copies.** Stage A: 4–6 copies on server-1. Stage B: 4 copies on each of 2 app servers.
   If one copy dies, the rest keep serving everyone. In Stage B a whole app server can also die
   while the other keeps the match running.
2. **Health checks.** Caddy (on server-1 in Stage A, on `lb` in Stage B) checks **every copy**
   directly,
   by calling `/api/health` every 5s (timeout 2s). Traffic stops
   going to anything that doesn't answer until it recovers. `/api/health` must stay cheap and
   always return `{ "status": "ok" }` while the process is alive and accepting requests. It
   returns 503 during shutdown so traffic drains first. `/api/health/deep` (Mongo + Redis check)
   is for monitoring only, **not** for load balancing, so that a database blip never takes every
   copy out of rotation at once.
3. **Auto-restart.** Every container has `restart: always` in docker-compose. A crashed copy is
   back within seconds with no human needed. The Docker daemon is enabled at boot, so everything
   comes back after a server reboot. MongoDB and Redis run as services that also restart
   automatically.
4. **Clients reconnect and catch up.** On disconnect, the web client reconnects with backoff and
   jitter (section 7), lands on a healthy copy, sends `since=lastSeq`, and receives every missed
   ball in order. **No fan misses a ball.**
5. **Simulator failover.** The leader lock expires about 10s after the leader dies. Another copy
   (on either server) takes it and resumes from the last ball stored in MongoDB: no lost or
   duplicated seqs. The next ball must follow within ~10s of the crash.
6. **Prevent crashes in the first place:**
   - Every background job (commentary, moderation, scoring, push, summary, batch flushers) runs
     through `src/server/jobs/` with try/catch, a timeout and a concurrency limit. A failing job is
     logged and dropped; it never throws into the main process.
   - Every outside call (MongoDB, Redis, LLM, web push) has a timeout. Nothing waits forever.
   - Route handlers catch all errors and return the standard `500 internal_error` shape.
   - WS message handlers and Redis subscriber callbacks are wrapped in try/catch.
   - `process.on("unhandledRejection")` logs the error with full context.
     `process.on("uncaughtException")` logs and then **exits** (state may be corrupt). Docker
     restarts the copy and the other copies cover in the meantime.
   - Memory: `NODE_OPTIONS=--max-old-space-size=...` plus a container memory limit. Per-connection
     catch-up buffers are capped (drop the socket if exceeded). Hunt memory leaks in the soak test.
7. **Graceful shutdown (SIGTERM):** mark the copy unhealthy (`/api/health` → 503), stop accepting
   new sockets, release the simulator lock if held, flush the prediction and chat buffers, let
   in-flight requests finish (max 10s), close sockets **gradually over ~5s** with code 1012
   ("service restart") so clients don't all reconnect in the same instant, then close Redis and
   Mongo connections and exit.
8. **Alerts.** UptimeRobot (free) on `https://<domain>/api/health` and `/api/health/deep`, plus disk,
   CPU and memory alerts on every server (provider monitoring), notifying the team on
   WhatsApp/Telegram/email so problems are found before the client finds them.
9. **Rolling deploys (zero downtime).** Run by the CI/CD pipeline (section 11.5):
   `scripts/deploy.sh <image-tag>` restarts copies **one at a time**, waiting for each copy's
   `/api/health` before the next, and rolls back automatically if a copy doesn't become healthy.
   Never restart all copies at once.

**What is still a single point of failure (accepted for now, with a plan):**
- **server-1 (Stage A only):** if the whole server goes down, the app is down until it is back.
  Auto-restart, alerts and snapshots limit the damage; data is safe on server-2. Upgrade path:
  Stage B.
- **db server:** if it goes down, logins, predictions and catch-up from older balls stop; the live
  feed keeps flowing from Redis for a short time. Protection: automatic service restart, nightly
  off-site backups, monitoring. Upgrade path: a 3-node replica set (section 11.3).
- **Redis** (inside server-1 in Stage A, its own server in Stage B): if it goes down, copies can't share balls. Protection: automatic restart, AOF
  persistence, monitoring. Upgrade path: Redis Sentinel (1 primary + 1 replica + sentinels).
- **The whole region/provider:** rare; data is protected by the off-site backups.

### 11.2 Server setup and hardening (every server)
- Ubuntu LTS, SSH keys only (password login disabled), non-root deploy user, `fail2ban`,
  automatic security updates (`unattended-upgrades`).
- Provider firewall + `ufw`, **Stage A (current):**
  - server-1: 80/443 from the internet; 22 only from the team's IPs (and GitHub Actions — see
    11.5); WireGuard UDP port only from server-2 if WireGuard is used. App copies and Redis are
    **not** published on any host port; only Caddy is.
  - server-2: 27017 only from server-1's private/WireGuard IP; 22 only from the team's IPs.
    **Never** expose MongoDB or Redis to the internet.
- Provider firewall + `ufw`, **Stage B:**
  - lb: 443 (and 80 → redirect) from the internet; 22 only from the team's IPs.
  - app servers: ports 3001–3004 only from `lb`'s private IP.
  - db: 27017 and redis: 6379 only from the app servers' private IPs.
- Docker log rotation (`max-size`, `max-file`) so disks never fill up.
- **Stage A** `deploy/stage-a/docker-compose.yml` (server-1) contains: `caddy` (ports 80/443,
  cert volume), `app-a` … `app-f` (same image `ghcr.io/<org>/krikbuzz:${IMAGE_TAG}`, unique
  `INSTANCE_ID`, `restart: always`, memory limit, `ulimits: nofile: 1048576`, healthcheck, no host
  ports), and `redis` (`restart: always`, password, AOF volume, no host ports). Start with 4 copies
  on 8 vCPU; the number of copies is set by which services are enabled.
- **Stage A** `deploy/stage-a/Caddyfile`: the domain (automatic HTTPS) → `reverse_proxy app-a:3000
  app-b:3000 …` with `lb_policy least_conn`, `health_uri /api/health`, `health_interval 5s`,
  `health_timeout 2s`, `fail_duration 10s`, `lb_try_duration 5s`. WebSocket upgrades are proxied
  automatically. HTTP/2 and gzip for pages; long `Cache-Control` for `/_next/static`.
- **Scripts and styles during a deploy:** a page from an updated copy would get a 404 for its files
  from a copy that isn't updated yet. In Stage A `deploy.sh` first puts the new version's
  `/_next/static` files in a volume that Caddy serves itself; files of earlier versions stay 60
  days, so a page opened before a deploy keeps working. In Stage B `lb` asks the next copy on a 404.
- Caddy adds `X-Forwarded-For` and ignores the visitor's own. The login limit per IP and the
  privacy of `/internal/*` (which Caddy also blocks) rely on it: keep it that way.
- **Stage B:** per app server, `deploy/app/docker-compose.yml` contains `app-a` … `app-d` (same image, unique
  `INSTANCE_ID`, published only on the server's **private IP** ports 3001–3004, `restart: always`,
  memory limit, `ulimits: nofile: 1048576`, healthcheck).
- **Stage B** `deploy/lb/Caddyfile` on the `lb` server: the domain (automatic HTTPS) →
  `reverse_proxy` to all 8 upstreams (`<app-1-private-ip>:3001` … `:3004`, `<app-2-private-ip>:3001`
  … `:3004`) with `lb_policy least_conn`, `health_uri /api/health`, `health_interval 5s`,
  `health_timeout 2s`, `fail_duration 10s`, `lb_try_duration 5s`. Caddy proxies WebSocket upgrades
  automatically. TLS ends at `lb`; traffic on the private network is plain HTTP. HTTP/2 and gzip
  for pages; long `Cache-Control` for static assets under `/_next/static`.
- Linux tuning on server-1 (Stage A) or the `lb` and app servers (Stage B), in
  `scripts/tune-sysctl.sh`, applied at provisioning. The server running Caddy needs it most: at 100k fans it holds ~100k client sockets **plus** ~100k
  upstream sockets.
  ```
  fs.file-max = 2097152
  fs.nr_open = 2097152
  net.core.somaxconn = 65535
  net.ipv4.tcp_max_syn_backlog = 65535
  net.ipv4.ip_local_port_range = 1024 65535
  net.ipv4.tcp_tw_reuse = 1
  net.ipv4.tcp_fin_timeout = 15
  net.core.netdev_max_backlog = 65535
  net.netfilter.nf_conntrack_max = 1048576   # the firewall tracks every connection
  vm.overcommit_memory = 1                   # recommended by Redis
  ```
  plus `nofile 1048576` limits for Docker and Caddy. Without this, a server stops accepting fans
  after about 1,000 connections no matter how big it is. Containers don't inherit the `net.*`
  values from the host, so the compose files set them again for Caddy and the app copies (Caddy on
  `lb` uses the host's network instead).

### 11.3 Database — self-hosted MongoDB (decision locked)

**Decision:** MongoDB Community Edition (current stable 8.x), self-hosted on its **own dedicated
db VPS**. Not Atlas, and never on the same server as the app.

**Setup**
- **Ubuntu 24.04** on server-2, not 26.04: MongoDB 8 can crash on Linux kernels 6.19 to 7.0.13.
  MongoDB installed from the official MongoDB apt repository, running as a systemd service
  (`Restart=always`). Data directory on a **separate attached SSD/NVMe volume**, formatted
  **XFS** (recommended for WiredTiger), mounted with `noatime`. **Stage A exception:** Hostinger's
  VPS has a single ext4 disk, so the data is on that; use a separate XFS volume in Stage B.
- Run as a **single-node replica set `rs0`** from day one (this enables transactions and change
  streams, and makes the upgrade to 3 nodes a config change with **no code change**).
- **Security:** `security.authorization: enabled`, a replica-set keyfile, `net.bindIp` = localhost
  + the private IP only. Users: `admin` (cluster admin, used only for maintenance),
  `krikbuzz_app` (readWrite on the `krikbuzz` database only, used by the app), and `backup` (backup
  role). Strong random passwords stored only in the servers' `.env` files / secret manager.
- **Tuning:** default WiredTiger cache (about 50% of RAM); Transparent Huge Pages **on**, as
  MongoDB 8 asks (older versions wanted them off; `deploy/db/enable-transparent-huge-pages.service`); `ulimit -n 64000`+; `vm.swappiness=1`;
  slow query log at 100 ms.
- **Connection pools:** `maxPoolSize=50` per app copy (Stage A: 6 copies → max 300 connections;
  Stage B: 8 copies → max 400). Keep it
  well under the server's limits.

**Backups (mandatory before going live)**
- Nightly `mongodump --oplog --gzip` (run by the `backup` user via cron/systemd timer) →
  encrypted → uploaded **off the server** to S3-compatible object storage in another region or provider
  (e.g. Backblaze B2). Keep 14 daily + 8 weekly copies.
- Weekly provider snapshot of the db server (and before every MongoDB upgrade).
- **Monthly restore test:** restore the latest backup into a scratch MongoDB and run the contract
  tests against it. Write the steps in `README.md` (section "Disaster recovery"). A backup that
  has never been restored doesn't count.
- Alert if a nightly backup fails or the latest backup is older than 26 hours.

**Monitoring:** disk usage alerts at 70% and 85%, replication/oplog window, connections, slow
queries, CPU/RAM. Run `mongostat`/`mongotop` during load tests.

**Keeping write load low (important at 100k fans)**
- **Predictions are Redis-first**, written to MongoDB in batches (section 8, M4).
- **Chat is batched:** approved messages are published immediately but written to MongoDB with
  `insertMany` every 500 ms.
- **Leaderboard** lives in Redis and is persisted to `scores` in batches after each scored over.
- **Catch-up reads come from the Redis recent-balls cache** first, MongoDB only for older balls.
- Every query used by the app must hit an index. Check with `explain()` in tests for the main
  queries (balls since seq, predictions per over, leaderboard rows, chat recent).

**Data retention (the demo match runs 24/7)**
- `balls` + `commentary`: keep the current and previous 2 cycles of the demo match. A daily job
  moves older cycles to `ballsArchive` / `commentaryArchive` (kept 30 days, then deleted).
  `GET /balls?since=` and catch-up return balls from the retained window; `seq` never resets.
- `chatMessages`: TTL index, 7 days.
- Users, scores, push subscriptions: kept.

**Upgrade path (when the client wants no single point of failure):** add two more MongoDB VPSs as
secondaries to `rs0` (a 3-node replica set with automatic failover), and list all three hosts in
`MONGODB_URI`. No application code changes.

### 11.4 Scaling to 100,000 fans

**Stage A (2 servers) handles an estimated 20k–40k concurrent fans on an 8 vCPU / 32 GB app
server.** Everything below is built into the code from day one, so it works on Stage A too; the
100k target needs the Stage B servers (section 2).

The QA team will test 20k, 30k and up to 100k concurrent users. There is no hard 100k limit in
WebSockets; the limits come from processes, the OS, proxies and fan-out patterns. Each is handled:

1. **Enough processes.** One Node copy comfortably holds about 20–30k idle sockets while sending a
   ball to all of them every 2.5s. 8 copies across 2 servers → about 12.5k each at 100k fans, with
   headroom. Each copy enforces `WS_MAX_CONNECTIONS_PER_COPY`; when full it refuses the upgrade
   (HTTP 503) so the client retries and Caddy on `lb` sends it to a less busy copy.
2. **Proxy connection limits.** Each fan connection is also an `lb` → app connection, so the ports
   between `lb` and one copy are limited (roughly 28–64k). Spreading across 8 copies
   and widening `ip_local_port_range` keeps every pair far below the limit.
3. **OS limits.** Applied by `scripts/tune-sysctl.sh` and Docker `ulimits` (section 11.2).
4. **Reconnect storms ("thundering herd").** When a copy or server restarts, tens of thousands of
   phones reconnect at once, all asking for missed balls.
   - Catch-up is served from the **Redis recent-balls cache**: a Redis list `balls:recent:<matchId>`
     holding the last `RECENT_BALLS_CACHE_SIZE` balls (already serialized JSON). Backfill and
     `GET /balls?since=` use it when `since >= oldestCachedSeq - 1`, otherwise they fall back to
     MongoDB. The cache is rebuilt from MongoDB on boot if empty.
   - Client reconnect delays use **full jitter** (random 0…backoff), starting with a random
     0–3s delay on the first retry.
   - Each copy accepts at most `WS_ACCEPT_RATE_PER_SEC` new connections per second. Extra
     upgrades are refused with HTTP 503 and retried by the client.
   - Graceful shutdown closes sockets gradually (section 11.1).
5. **Chat at 100k → "stands".** One room of 100k people is unreadable and very expensive
   (each message × 100k sockets).
   - Every fan is placed in a **stand** of up to `CHAT_STAND_SIZE` (2,000) fans: "Stand A",
     "Stand B", … Assignment is automatic (fill the least-full open stand) and remembered in Redis
     per user/device for the match, so a fan keeps the same stand after reconnecting.
   - Chat is published on `chat:<matchId>:<stand>`. Each copy subscribes only to the stands of
     the fans connected to it.
   - Chat is sent to clients in **batches every 500 ms** (`{ type: "chat", messages: [...] }`).
   - The UI shows "You're in Stand C 🏟️ — 1,842 fans here", which fits the stadium feel.
   - **Balls, scores, commentary, predictions, leaderboard and summaries still go to everyone.**
     Only chat is split. The REST contract (`POST /chat`) is unchanged.
6. **Cheap fan-out.**
   - `perMessageDeflate: false` on the WS server (compression costs far more CPU than it saves
     for small messages at this scale).
   - Serialize each message **once** per copy and send the same string to every socket. Send in
     chunks with `setImmediate` between chunks of ~1,000 sockets so the event loop stays
     responsive.
   - `maxPayload` 4 KB for client → server messages; `clientTracking: false` (the hub keeps its
     own `Map<matchId, Set<socket>>`).
   - Leaderboard broadcasts at most every 2s, top 10 only (each client asks for its own rank via
     REST when the Predict tab is open).
   - Server pings every 30s, with jitter per socket so pings don't all fire together.
7. **Prediction bursts.** Just before each over, a large share of 100k fans predict within a few
   seconds. Predictions go to Redis first (section 8, M4), so the API answers in milliseconds and
   MongoDB receives a few bulk writes instead of tens of thousands of single writes.
8. **Two app servers behind the `lb` server.** This doubles capacity and means a whole server
   can fail without stopping the match. Add a third app server if the load test shows less than
   30% headroom at 100k.
9. **Plan B (only if load tests prove it necessary):** replace `ws` with **uWebSockets.js** for
   the WS hub only. It holds far more connections per process, but integrates less neatly with the
   Next.js custom server, so it is not the default.

**Notes for the QA team (put these in `README.md`):** a single machine cannot open 100k sockets.
The load test needs several load-generator machines (e.g. distributed k6). Ramp up gradually
(e.g. 0 → 100k over 10 minutes) and measure from the clients' side.

### 11.5 CI/CD — GitHub Actions (decision locked)

**Decision:** CI/CD runs on **GitHub Actions**, images are stored in **GitHub Container Registry
(GHCR)**, and deploys are rolling, one copy at a time, over SSH. No Coolify or other PaaS layer
(it can't run several copies of one app with rolling updates the way this project needs, and it
would use CPU/RAM on our servers). Builds never run on the production servers.

**Branching and protection**
- `main` is always deployable. Work happens on feature branches → pull request → review → merge.
- Branch protection on `main`: the `ci` workflow must pass; no direct pushes; at least one approval
  when more than one developer works on the repo.
- A GitHub **Environment** named `production` holds the deploy secrets and can require a manual
  approval before each deploy (recommended: on).

**Workflow 1 — `.github/workflows/ci.yml`** (on every push and pull request)
1. Checkout, set up Node (LTS) and pnpm with dependency caching.
2. `pnpm install --frozen-lockfile`.
3. `pnpm lint` and `pnpm typecheck`.
4. Unit tests (`src/shared`, services).
5. Start **MongoDB as a single-node replica set** (`mongod --replSet rs0` in a Docker container,
   then `rs.initiate()`) and **Redis** as job services, then run the contract, WebSocket and AI
   tests (mocked AI provider) against a real running `server.ts` (`pnpm test`).
6. `pnpm build` (Next.js build + compiled `server.ts`) to prove the app builds.
7. Upload test reports as artifacts. Fail fast: any failing step stops the pipeline.

**Workflow 2 — `.github/workflows/deploy.yml`** (on push to `main` after `ci` passes, and
`workflow_dispatch` with an optional `tag` input for manual redeploys/rollbacks)
1. **Build** the Docker image with Buildx (multi-stage `Dockerfile`, production dependencies only,
   runs as a non-root user, has a `HEALTHCHECK`, contains **no secrets**). Use the GitHub Actions
   build cache.
2. **Push** to GHCR as `ghcr.io/<org>/krikbuzz:<git-sha>` and also tag `:main`. Every deploy uses
   the immutable `<git-sha>` tag, never `latest`.
3. **Wait for approval** (the `production` environment), if enabled.
4. **Deploy:** SSH into server-1 as the restricted `deploy` user (key and pinned host key from
   secrets) and run `scripts/deploy.sh <git-sha>`. Stage B: `SSH_HOST` lists both app servers and
   they are updated **one server at a time**. The key can only run `scripts/ssh-gate.sh`, which
   accepts `deploy <tag>` and `rollback` and keeps a deploy going if the connection drops.
   This job is skipped until the repository variable `DOMAIN` is set.
5. **Smoke test** from the runner: `GET https://<domain>/api/health` → `{"status":"ok"}`,
   `GET /api/matches` returns the demo match, and a WebSocket connection to `/ws?matchId=demo`
   receives a `ball` bowled just now within 10s (after the pause, if a break is on). If the smoke test fails → run `scripts/rollback.sh` and fail the
   workflow.
6. **Notify** the team (Telegram/Slack/email) with the result, tag and commit message.

**`scripts/deploy.sh <tag>`** (lives in the repo, copied to the server; safe to run by hand)
1. Refuse to run if another deploy is in progress (lock file).
2. **Deploy freeze check:** call an internal endpoint; if a real (non-demo) match is live and
   `--force` was not given, stop and report. The demo match does not block deploys.
3. `docker pull ghcr.io/<org>/krikbuzz:<tag>` (the server logs in to GHCR with a **read-only**
   token).
4. For each copy in order (`app-a`, `app-b`, …):
   restart only that copy with `IMAGE_TAG=<tag>` (`docker compose up -d --no-deps app-x`) →
   wait up to 60s for its Docker healthcheck / `/api/health` to pass → wait 10s more so its
   sockets settle → next copy.
   If a copy does not become healthy: put that copy back on the previous tag, stop, exit non-zero.
   The copies not yet updated were never touched, so fans keep being served.
   The version each copy runs is recorded in `docker-compose.override.yml`, so a plain
   `docker compose up -d` never changes it.
5. On success, write the tag to `/opt/krikbuzz/DEPLOYED_TAG` (and keep the previous one in
   `PREVIOUS_TAG`), then prune old images (keep the last 5).

**`scripts/rollback.sh`** runs `deploy.sh "$(cat /opt/krikbuzz/PREVIOUS_TAG)"`, or, after a deploy
that stopped halfway, puts every copy back on `DEPLOYED_TAG`. A rollback is the
same rolling process, so it is also zero-downtime. It can also be triggered from GitHub with
`workflow_dispatch` and a `tag`.

**Secrets and config**
- GitHub secrets (in the `production` environment): `SSH_PRIVATE_KEY`, `SSH_HOST`,
  `SSH_KNOWN_HOSTS`, `SSH_USER`, `NOTIFY_*`. The GHCR push uses the built-in `GITHUB_TOKEN`.
- The app's runtime secrets (`MONGODB_URI`, `JWT_SECRET`, `AI_API_KEY`, VAPID keys…) live **only
  on the server** in `/opt/krikbuzz/.env` (permissions 600), never in GitHub or the image.
- The `deploy` user can only run Docker commands for this project (no root, no password login).
  SSH on server-1 allows keys only; if the provider firewall can't allowlist GitHub's runner IP
  ranges, keep SSH open with keys only + `fail2ban`, or use a self-hosted runner later.

**Database changes in deploys**
- Index creation is idempotent and runs at boot.
- During a rolling deploy, old and new copies run side by side for a minute, so data changes must
  be **backward compatible** (expand → migrate → contract over separate deploys). Never rename or
  remove a field that the running version still reads in the same deploy.
- Data migrations are separate, versioned scripts in `scripts/migrations/`, run by hand (with a
  fresh backup first), never automatically during a match.

**What the pipeline does not change automatically:** Caddy, MongoDB, Redis and OS configuration.
These are changed rarely, by hand, following the steps in `README.md`, and committed to `deploy/`.

---

## 12. Testing plan

1. **Unit (src/shared):** scoreboard edge cases, overs/legal balls, run rate, bucket mapping,
   scoring (10 / 3 / 0, adjacency, partial last over), over-number helpers.
2. **Contract tests (test/contract):** one test per row in section 6, checking exact
   status codes and response shapes: health, signup/login (token + user), duplicate email, wrong
   password, balls `since`, predictions (success, 409 duplicate, 423 locked, 400 bad bucket),
   leaderboard shape, chat (201, 422 abuse, 429 on the 6th message within 10s), ask (answer field,
   refusal for unanswerable questions), simulate (403 for fan, 200 for admin).
3. **WebSocket tests:** receives `type:"ball"` with increasing seq; reconnect with `since` gets all
   missed balls in order and then live ones, with no duplicates (run while the sim is producing
   balls); cross-instance delivery via Redis (two app copies).
4. **AI tests:** with a mocked provider — commentary never blocks a ball (provider sleeps 10s,
   ball still arrives in < 1s), template fallback, the number guard rejects invented numbers, and
   refusals happen.
5. **Load tests (distributed k6, several load-generator machines):**
   - Steps at 20k, 30k, 50k and 100k concurrent sockets on `demo`, ramping 0 → 100k over ~10 min.
   - Pass criteria at 100k: ball delivery p95 < 1s, p99 < 2s, no missed or duplicated seqs on
     sampled clients, event-loop lag < 100 ms, no copy above 80% memory.
   - Prediction burst: 50k predictions within 5s before an over; all answered < 500 ms, none lost.
   - Reconnect storm: kill one copy, then a whole app server, during the 100k test; all clients
     recover and catch up with no missed balls.
   - Soak: 50k sockets for 2 hours, watching memory (leak check), disk and MongoDB load.
6. **E2E (Playwright, mobile viewport):** watch live without login, sign up, predict, chat, ask.

---

## 13. Build order (phases) — work through these in order

Finish each phase, with its tests passing, before starting the next. Commit at the end of each phase.

1. **Foundation:** single Next.js app + custom `server.ts`, TypeScript, lint, env validation,
   `globalThis` singletons for Mongo/Redis, `docker-compose.dev.yml` (MongoDB as single-node
   replica set `rs0` + Redis, same as production),
   `/api/health`, error handling and process handlers (section 11.1 point 6).
2. **Shared cricket logic:** types, zod schemas, `computeScoreboard`, overs helpers, scoring —
   with unit tests.
3. **Auth + roles (M1).**
4. **Balls + simulator + leader lock (M2, section 9)**, `GET /matches`, `GET /balls?since`,
   `/simulate`.
5. **WebSocket hub on `/ws` in the custom server + catch-up (with Redis recent-balls cache) +
   Redis pub/sub across copies (M3, G1) + 100k settings from section 11.4.**
6. **Web client v1:** home, match page, score bar, live feed, connection pill, reconnect logic.
7. **Predictions (Redis-first + batch flusher) + leaderboard (M4)** server + Predict tab.
8. **Chat + rate limit + moderation + stands + batching (M5)** server + Chat tab.
9. **AI (M6):** provider adapter, commentary worker, Ask with tools + number guard, Ask tab.
10. **Innings summary (G2).**
11. **PWA + offline scorecard, push for wickets, voice Ask (extras).**
12. **Polish (M7):** all loading/empty/error states, accessibility pass, Lighthouse, E2E, load test.
13. **Deploy (Stage A):** order server-1 and server-2 in the same region (Malaysia, section 2), set up the private network
    or WireGuard tunnel, and harden both servers (sections 2, 11.2);
    install and secure MongoDB (`rs0`, auth, keyfile, private IP only) and set up + **test-restore**
    the nightly off-site backup (11.3); install Redis with password + AOF; Dockerfile and
    `deploy/stage-a` compose file + Caddyfile; `tune-sysctl.sh`; the CI/CD pipeline (11.5) with
    `scripts/deploy.sh` and `rollback.sh`; monitoring
    and alerts. Smoke test against the production URL, run the crash drills (kill one copy, then
    a whole app server, during live play), and write `README.md` with setup, env, deploy,
    disaster recovery and QA load-test notes.
14. **Load testing (section 12, item 5):** on Stage A run 10k → 20k → 30k and record the measured
    limit. Before the 100k QA test, move to Stage B (section 2) and run 50k → 100k until all pass
    criteria are met.

---

## 14. Rules for Claude Code (how to work on this repo)

- **The API contract (section 6) and the WebSocket rules (section 7) are fixed.** Do not rename
  fields, paths or status codes. If something seems wrong, stop and ask instead of changing them.
- Never put anything slow (AI, push, DB aggregation, leaderboard) in the path between
  "ball stored" and "ball broadcast".
- Never let the AI produce numbers that don't come from data. Ask, summaries and commentary all
  go through the guards described above.
- Cricket rules logic lives **only** in `src/shared/` as pure functions. Don't duplicate it in
  client or server code.
- Validate every external input with zod. Return errors in the standard shape.
- UI check for every screen: (1) "Would a non-technical fan understand this in 3 seconds?" and
  (2) "Does this look exciting and super cool, not plain or boring?" Both answers must be yes.
  Simple controls, exciting visuals (section 10). Mobile-first CSS (base styles for phones,
  `md:`/`lg:` for bigger).
- Write tests alongside code. A phase is done only when `pnpm test` and `pnpm lint` pass.
- Use small, focused files and clear names. No dead code, no commented-out code.
- Never commit secrets. Keep AI keys server-side only.
- This is **one Next.js app with a custom server**. Don't add a separate backend service, don't
  add Express/Fastify, and don't target Vercel or the Edge runtime.
- The database is **self-hosted MongoDB** (section 11.3). Don't introduce Atlas-only features
  (Atlas Search, Atlas Triggers, Data API). Use the standard MongoDB driver and features only.
- Design for 100k concurrent fans (section 11.4): no per-fan loops that touch MongoDB, no
  unbatched hot-path writes, and every query uses an index.
- Code that needs to reach fans publishes to Redis; only the WS hub writes to sockets (section 3).
- Every background job and outside call must be wrapped with error handling and a timeout
  (section 11.1). One bad AI response or push failure must never crash the process.
- Don't use real player names, real team logos or copyrighted cricket branding in seed data or UI.
- When a decision in this file changes, update this file in the same commit.
- Never deploy by building on the server. All deploys go through GitHub Actions and
  `scripts/deploy.sh` (section 11.5); keep `ci.yml` green.

### Commands (keep these working)
```
pnpm install
docker compose -f docker-compose.dev.yml up -d   # Mongo + Redis locally
pnpm dev             # one app copy (pages + API + WS) on :3000
pnpm dev:scale       # two app copies on :4001 and :4002 (for G1 / failover tests)
pnpm test            # all unit + contract + ws tests
pnpm lint
pnpm build           # next build + compile server.ts
pnpm start           # node dist/server.js
# Deploys are done by GitHub Actions on merge to main (section 11.5).
./scripts/deploy.sh <image-tag>   # manual fallback on server-1: rolling deploy, one copy at a time
./scripts/rollback.sh             # re-deploy the previous good tag
```

### Definition of done (whole project)
- Every Mandatory item (M1–M7), G1, G2 and all three extras are working in production.
- Every contract test passes against the production server URL.
- The demo match runs 24/7 with a ball at least every 3s and survives one copy being killed
  (Stage A crash drill passed; in Stage B, also one whole app server).
- Stage A's measured capacity is documented; the 100k-fan load test passes on Stage B
  (section 12, item 5); a backup has been restored successfully.
- A merge to `main` deploys automatically through the CI/CD pipeline with zero downtime, and a
  rollback has been tested.
- A non-technical person can watch, predict, chat and ask (by voice too) on a phone without help,
  and finds the app exciting enough to keep it open for the whole match.
