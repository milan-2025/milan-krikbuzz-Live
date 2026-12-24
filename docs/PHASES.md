# Krikbuzz Live — Short build phases

Each phase is sized for about 15–20 minutes of work and ends with something you can test by hand.
These phases split up the 14 phases in `architecture.md` §13 (shown in brackets). The order is the
same. A phase is done only when `pnpm test` and `pnpm lint` pass; it ends with a local git commit.

Effort: **M** = medium is fine. **H** = use high (tricky concurrency, a fixed contract, or a
correctness-critical algorithm).

| # | Phase | Effort | How you can test it by hand |
|---|---|---|---|
| 1 ✅ | **Skeleton** [§13.1]: Next.js + custom `server.ts`, TS strict, ESLint/Prettier, Vitest, `errors.ts` + route wrapper, `GET /api/health` | M | `pnpm dev` → open `/` and `/api/health` |
| 2 ✅ | **Infra** [§13.1]: `docker-compose.dev.yml` (Mongo `rs0` on :27018 + Redis), zod env validation, `.env.example`, pino logger, `globalThis` Mongo/Redis singletons, boot order, `/api/health/deep`, process handlers, graceful shutdown (503) | M | `docker compose up`, `/api/health/deep`, Ctrl+C shutdown log |
| 3 ✅ | **Shared logic I** [§13.2]: types, zod schemas, overs helpers, bucket + scoring (10/3/0) | M | `pnpm test` |
| 4 ✅ | **Shared logic II** [§13.2]: `computeScoreboard` + edge-case tests (wides, no-balls, byes, wickets on extras, all-out, chase) | H | `pnpm test` |
| 5 ✅ | **Auth** [§13.3]: users, signup/login, bcrypt, JWT, `requireUser`/`requireRole`, `ADMIN_EMAILS`, login rate limit, `seed-admin` | M | curl signup/login; contract tests |
| 6 ✅ | **Matches + balls store** [§13.4]: demo match seed (fictional teams), atomic `seq`, Redis recent-balls + scoreboard cache, `GET /matches`, `/matches/:id`, `/balls?since` | M | curl the three endpoints |
| 7 ✅ | **Simulator engine** [§13.4]: seeded RNG, weighted outcomes, T20 rules, strike rotation, bowler rules, innings/cycle change (pure, unit-tested) | H | `pnpm test`; a script prints a whole simulated match |
| 8 ✅ | **Leader lock + sim loop + `/simulate`** [§13.4]: Redis leader lock, over-started key, pause/resume/reset/speed/next | H | balls appear every 2.5s via `/balls`; admin `/simulate` |
| 9 ✅ | **WS hub** [§13.5]: `/ws` upgrade, Redis pub/sub, per-match socket sets, serialize-once chunked fan-out, ping/pong, `status` | M | `pnpm ws:watch` prints live balls |
| 10 ✅ | **Catch-up + 100k settings** [§13.5]: subscribe→buffer→backfill→flush, Redis cache vs Mongo paging, backpressure, connection caps, accept rate, `dev:scale` cross-copy test | H | reconnect with `since`; ball from copy A reaches copy B |
| 11 ✅ | **Client foundation** [§13.6]: Tailwind + design tokens (light/dark), Inter, app header, API client, WS client (backoff + jitter, `lastSeq`, gap fill) | M | `/dev` preview: header, tokens and live feed in both themes; unit tests for API + WS clients |
| 12 ✅ | **Home page** [§13.6]: live match card, upcoming empty state, "During a match you can" | M | open `/` on phone width and desktop |
| 13 ✅ | **Live tab (phone)** [§13.6]: score header, batters/bowler, over chips, commentary feed, connection pill, bottom tabs, motion, `aria-live` | M | watch the score tick live; kill server → "Reconnecting…" |
| 14 ✅ | **Match centre (desktop) + theme toggle** [§13.6]: ≥1024px layout, scorecard, side-panel slots, dark toggle | M | resize browser; toggle theme |
| 15 ✅ | **Auth UI** [§13.3/6]: create account / sign in sheet, errors inline, token storage, "sign in when needed" | M | sign up, sign in, wrong password, duplicate email |
| 16 ✅ | **Predictions server** [§13.7]: Lua lock+HSETNX, `POST /predictions` (201/409/423/400), 1s Mongo flusher, `predictions` WS messages | H | contract tests; curl a prediction |
| 17 ✅ | **Scoring + leaderboard** [§13.7]: idempotent over scoring, `ZINCRBY`, ties, `scores` persistence, `GET /leaderboard`, throttled WS broadcast | H | predict, wait an over, see points |
| 18 ✅ | **Predict tab UI** [§13.7]: question card, your last overs, leaderboard with your row pinned, desktop panel | M | play the game in the browser |
| 19 ✅ | **Chat server** [§13.8]: stands, `POST /chat`, sliding-window rate limit, local moderation, publish + 500 ms batches, `insertMany` flusher, TTL | M | contract tests (201/422/429) |
| 20 ✅ | **Chat tab UI** [§13.8]: stand header, messages, quick reactions, input, wicket dividers, desktop panel | M | chat between two browsers |
| 21 ✅ | **AI base + commentary** [§13.9]: provider adapter (+ mock), job runner (timeouts, concurrency), commentary worker + template fallback, LLM moderation step | H | feed shows AI lines; slow-provider test |
| 22 ✅ | **Ask tools** [§13.9]: `getScore`, `getTopScorers`, … `getFallOfWickets`, unit-tested | M | `pnpm test` |
| 23 ✅ | **Ask route** [§13.9]: tool selection, number guard + retry + template, refusal, rate limit, 8s timeout | H | curl questions incl. "will it rain?" |
| 24 ✅ | **Ask tab UI** [§13.9]: example chips, answer bubbles (no tables: decision 9), Live-tab ask box, desktop panel | M | ask in the browser |
| 25 ✅ | **Innings summary** [§13.10]: facts → LLM → 3 highlights (guarded), template fallback, feed card | M | `/simulate` to end an innings |
| 26 ✅ | **PWA + offline scorecard** [§13.11]: manifest, Serwist, IndexedDB cache, offline banner | M | `pnpm preview` → install app; go offline in DevTools |
| 27 ✅ | **Wicket push** [§13.11]: VAPID, `/push/subscribe`, batched push job, per-subscriber throttle, iOS tip | M | `pnpm preview` → 🔔 on the match page, allow, force a wicket |
| 28 ✅ | **Voice Ask** [§13.11]: mic button, `SpeechRecognition` (en-IN / hi-IN), show heard text, `speechSynthesis` | M | Chrome/Edge: Ask AI → 🎙️, speak, check the words, tap Ask; the answer is read aloud |
| 29 ✅ | **Polish + a11y** [§13.12]: every loading/empty/error state, focus rings, keyboard nav, reduced motion, sound toggle, Lighthouse | M | Lighthouse report |
| 30 ✅ | **E2E** [§13.12]: Playwright mobile: watch, sign up, predict, chat, ask | M | `pnpm test:e2e` |
| 31 ✅ | **Ops jobs + metrics** [§11]: retention/archive job, `/internal/metrics`, event-loop lag, AI token logging | M | hit `/internal/metrics` |
| 32 ✅ | **Build + Docker + CI** [§13.13]: `pnpm build`/`start`, multi-stage Dockerfile, `ci.yml`, `app-a`/`app-b` on :4001/:4002 in `docker-compose.dev.yml` (§7; until then `pnpm dev:scale` runs the two copies locally) | M | `docker build` + run the image locally |
| 33 ✅ | **Deploy configs** [§13.13]: Stage A compose + Caddyfile, `deploy.sh`/`rollback.sh`, `ssh-gate.sh`, `tune-sysctl.sh`, Mongo config + users + backup + restore (`deploy/db/README.md`), WireGuard, `deploy.yml` (deploys only once the variable `DOMAIN` is set), Stage B configs | H | dry-run deploy against a local compose |
| 34 ✅ | **README + load-test scripts** [§13.13/14]: `README.md` (setup, env, deploy, disaster recovery, QA notes), k6 `watch.js` + `predict.js`, `load-fans.mjs` (test fans), `server-stats.sh`, local load smoke | M | README “Load tests” → “Try it on one computer” |
| 35 ✅ | **Go live (Stage A)** [§13.13]: you buy servers; I guide hardening, Mongo install, backup restore test, first deploy, crash drills | H | production smoke test |
| 36 ✅ | **Load tests** [§13.14]: Stage A measured up to 25k (results below). The 100k test waits for Stage B | H | k6 results |

## Decisions (rule: when the design PDFs and `architecture.md` disagree, `architecture.md` wins)

The user decided on 2026-12-21 that `architecture.md` is the plan. The design PDFs are used for
layout and screen content only where `architecture.md` says nothing.

1. **Visual direction (phase 11 on).** Follow `architecture.md` §10: bold and vibrant, a deep
   night-stadium dark option, electric green for runs, gold for boundaries, hot red for wickets,
   team colours on the score bar, score 40px+, rounded cards with soft shadows / glassy panels and
   subtle gradients. Moments: FOUR gold flash + "4" burst, SIX number fly-up + confetti, WICKET red
   pulse + short screen shake + "OUT!" stamp, rolling score digits, pulsing LIVE dot. Effects under
   1.5s, one at a time, transform/opacity only, colour-only under `prefers-reduced-motion`, WCAG AA.
2. **Changing a prediction (phase 16).** Follow the contract: a second prediction for the same over
   is `409 already_predicted`. The UI says "Your guess is saved ✅" (§10), not "you can change it".
3. **"Notify me" on upcoming matches (phase 12).** Shown, and backed by web push: tapping it asks
   for notification permission and subscribes through `POST /api/push/subscribe` with that match's
   id. Phase 12 shows the button; phase 27 makes it subscribe, because web push needs the service
   worker from phase 26. Until then a tap explains that alerts are coming soon. Phase 27: done.
   Home lists no upcoming match yet, so its "Notify me" follows the live (demo) match: the fan
   gets that match's wicket alerts. Once upcoming matches exist it uses the first of them.
4. **Tab label.** `architecture.md`: **Live · Predict · Chat · Ask AI**.
5. **Default theme.** Always light, whatever the system setting is. Dark only when the user turns
   it on with the toggle (phase 14), and that choice is saved. (User decision; `architecture.md`
   §10 updated to match.)
6. **Predicting innings 2 before it opens (phase 16).** §6 has no code for this, so it is
   `400 validation_error` ("That innings hasn't started yet"), not a new code. `423` stays for
   overs that have started or are past, and for an innings (or cycle) that is over: the simulator
   closes an innings before the ball that ends it is stored, and closes the old cycle before a
   new one starts, so overs that will never be bowled can't be predicted.
7. **Claude as a fourth AI provider (user, phase 21).** `AI_PROVIDER=anthropic` sits beside
   §8 M6's groq, gemini and openrouter, through the official `@anthropic-ai/sdk`. Fast model
   `claude-haiku-5-5` (commentary, moderation, summaries), smart model `claude-opus-5-5` (Ask);
   `AI_MODEL_FAST` / `AI_MODEL_SMART` override them. `AI_PROVIDER=mock` exists for tests only and
   is refused in production; every test setup forces it, so tests never call a real AI.
8. **Admin switch for AI commentary (user, phase 21), to control AI spend.** A new admin-only
   `GET /api/admin/settings` → `{ settings: { aiCommentary } }` and `POST /api/admin/settings
   { aiCommentary: boolean }` (401/403/400 as in §6), plus an `/admin` page linked from the
   account menu for admins. Stored in Redis (`settings:ai-commentary-off`), so every copy sees it
   at once; read per ball inside the commentary job, never on the ball path. On by default
   (as §8 M6 describes); off means template lines and no AI calls for commentary. Chat
   moderation and Ask AI are not affected. If the setting can't be read, commentary uses templates.
9. **Ask answers are bubbles without tables (phase 24).** The phone design (page 5) shows a
   table under some answers, but §6 fixes the response as `{ answer }` and §10 says "answers as
   chat bubbles", so the answer text carries the facts. The design's "From stored ball data · up
   to 12.4 overs" note is shown under each answer. On desktop the Ask panel sits under "At the
   crease" in the centre column (the design puts it after the feed, which is 60 balls long).
10. **Breaks after an innings: off (user, 2026-12-24).** §9.1 holds as written: "no long pauses
    between innings or between cycles: the gap must stay under 3s". From 2026-12-22 until then there
    was a 30 s break after innings 1 and 60 s after the match. The code stays, but both settings are
    now 0 by default: `SIM_INNINGS_BREAK_MS` and `SIM_MATCH_BREAK_MS`. When one is set, the auto
    loop waits that long, so fans can read the innings summary. A floating timer, top right,
    says "Innings 2 starts in 0:29" / "Next match starts in 0:59". The break end is in Redis
    (`sim:break:<match>`, every copy honours it) and is sent as an extra `resumesAt` (ISO time) on
    the §7 `status` message (no field renamed). `/simulate next` still bowls at once (QA) and ends
    the break.

11. **Old predictions are archived too** (the user's decision; §11.3 doesn't mention them). They
    move to `predictionsArchive` with the balls of the same cycle and are deleted after 30 days.
    Points and the leaderboard live in `scores`, so fans lose nothing.
12. **A small AI bill (user, 2026-12-24).** The demo match plays day and night, so commentary and
    summaries would be paid for with nobody there. Now: (a) the AI writes them only while at least
    one fan, on any copy, has the match open (the stand counts in Redis); (b) summaries use the fast
    model instead of the smart one; (c) AI commentary stops after `AI_COMMENTARY_DAILY_LIMIT` lines
    a day (default 4,000, nearly 3 hours of play; days are UTC). Otherwise the built-in lines are
    used, also when Redis can't answer. Free providers were looked at and don't fit: the match has
    about 34,500 balls a day, Groq's free plan allowed 100 requests.
13. **Commentary says only what was recorded (user, 2026-12-24).** A ball has no shot, line and length
    or fielder, but the AI and the built-in lines both made them up. The instructions are stricter, a
    word check in code (`inventedDetails`) rejects such lines, and the built-in lines are rewritten.
    On about 60 real balls with Haiku, lines with an invented detail fell from 32 of 61 to 7 of 62, and
    the check stops those: fans get the built-in line for that ball.

## Going live (phase 35)

Live since 2026-12-23 at <https://milan-krikbuzz.tech>: two Hostinger servers in Malaysia with 4 vCPU and
16 GB each, four app copies. That is the smallest server-1 architecture.md §2 allows; phase 36
measured what it holds. AI commentary was switched off before launch; an admin can turn it on at `/admin`.

| Check | Result |
| --- | --- |
| Smoke test, HTTPS, closed ports, key-only login | Pass |
| The bowling copy killed, 40 fans watching | No ball missed or repeated, fans back in 3 s, play paused for 8 s |
| Rollback and return, 20 fans watching | No ball missed or repeated |
| Each whole server restarted, 20 fans watching | Site back by itself after 42 s (server-1) and 24 s (server-2), no ball missed |
| Restore of the nightly backup on another computer | 21,411 records, none failed; the app ran on the copy |

Found on the way: MongoDB 8 can't be trusted on Ubuntu 26.04 (use 24.04), `age` now makes long keys that
Ubuntu's version can't read, and the browser key for alerts must match the server's.

## Load test results (phase 36)

Measured on 2026-12-24 on the live Stage A servers (4 vCPU / 16 GB each, four copies). k6 ran on server-2
beside MongoDB, which stayed almost idle. Hostinger's CPUs are shared: at times server-2 lost up to 16 %
to other customers, so the numbers are a little pessimistic.

| Test | Result | Pass |
| --- | --- | --- |
| 10,000 fans watching | 95 % of balls within 0.42 s, 99 % within 0.61 s | ✅ |
| 15,000 | 0.77 s, 1.07 s | ✅ |
| **20,000** | **0.89 s, 1.34 s** | ✅ |
| 25,000 | 1.11 s, 1.71 s: over the 1 s limit, but nobody dropped, no ball missed | ❌ |
| 20,000, the bowling copy killed | All 5,000 fans back within 8.4 s, no ball missed or repeated | ✅ |
| 10,000 for 30 minutes | 6.5 million balls, none missed, memory steady | ✅ |
| 3,000 guesses in 5 s | All saved, slowest answer 0.28 s | ✅ |
| 5,000 guesses in 5 s | All saved, but 5 % took over 0.73 s, the slowest 1.54 s (limit 0.5 s) | ❌ |
| 2,500 guesses while 10,000 watch | All saved, 99 % within 0.48 s, the slowest 0.61 s | nearly |
| New visitors opening the page | 50 a second: 95 % within 0.15 s. 100: 0.83 s, CPU at 80–90 %. 150: too many | 100/s |

What this means:

1. **People arriving cost more than people watching.** 20,000 watching used about 40 % of server-1, but
   100 page views a second nearly fill it. If everybody arrives in the same minute, that is the limit, not 20,000.
2. **Guesses are far from §12's 50,000 in 5 s**, about 150 a second per copy against the 1,250 needed on
   Stage B. The cost is Next.js's work per request, not our code. Before the 100k test, answer
   `POST /predictions` in `server.ts` before Next.js (same contract, same code behind it).
3. Reconnect storms are fine at this size, although each new connection reads the match from MongoDB twice.
4. Caddy takes a copy out after one health check slower than 2 s, so overload could take all of them out
   at once. It didn't happen here. `health_fails 2` in both Caddyfiles would soften it.
5. Not tested: the 2-hour soak and everything above 25,000, which need Stage B and separate load machines.

## Local environment notes

- MongoDB 8.3 is installed as a Windows service on :27017 (standalone). The dev compose MongoDB
  uses **:27018** so the two don't clash.
- Redis comes from Docker Desktop (`docker-compose.dev.yml`).
- **PWA (phase 26).** The service worker is registered only in production builds, so `pnpm dev`
  never serves pages from a cache. To try installing and offline mode run **`pnpm preview`**: it
  builds into `.next-preview` and serves it on http://localhost:3100 with the same `.env` (so it
  can run next to `pnpm dev`). Service workers need `localhost` or HTTPS, so a phone on the LAN
  (`http://192.168…`) gets no offline mode. The worker never caches `/api` or `/ws`; the offline
  score comes from IndexedDB (`krikbuzz` → `snapshots`, the 5 most recent matches).
- **Wicket push (phase 27).** `.env` needs `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
  `VAPID_SUBJECT` (mailto:…) and `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (the same public key, built into
  the page). Make a pair with `npx web-push generate-vapid-keys`. Without keys push is simply
  off. Tests always run with no keys and a fake sender. Like offline mode, alerts need the
  production build (`pnpm preview`). Only the browsers' push services are accepted as
  endpoints (FCM, Mozilla, Windows, Apple), so the server can't be made to call other sites.
- **Voice Ask (phase 28).** The mic shows only where the browser has speech recognition (Chrome,
  Edge, Safari; not Firefox). Recognition in Chrome/Edge runs on the browser maker's servers, so
  it needs the internet; the app itself never records audio. The heard words go into the box and
  are sent only when the fan taps Ask; only answers to spoken questions are read aloud.
- **Polish + a11y (phase 29).** Match sounds (bat crack on a boundary, crowd cheer on a wicket)
  are made in the browser, start **off**, and the Sound switch on the match page remembers the
  choice (`krikbuzz:sound`). "Skip to content" is the first Tab stop on every page. Lighthouse
  (mobile, production build, this laptop): accessibility 100 and best practices 100 on Home and
  the match page; performance 84–92 on Home and 70–83 on the match page. Most of what's left is
  React starting the page plus the live demo match re-rendering while Lighthouse measures, and
  the scores swing a lot with how busy the laptop is. The match page has no `loading.tsx` on
  purpose: a streamed loading screen would turn an unknown match's 404 into a 200.
- **E2E (phase 30).** `pnpm test:e2e` drives a phone-sized Chromium through watch, offline and
  back, sign up, predict, chat and ask. First time on a computer:
  `pnpm exec playwright install chromium-headless-shell`. It starts its own server on :3997 with
  an empty database (`krikbuzz_e2e`, Redis DB 4), so it can run next to `pnpm dev`. That is a
  development server because the mock AI is refused in production; no test uses the real AI or
  sends a real push. To watch it: `pnpm test:e2e --ui`. A failed test leaves a screenshot and a
  trace in `test-results/`. `E2E_BASE_URL=https://…` runs it against a server that is already up
  (this creates real accounts and chat messages there, and asks its real AI).
- **Archive + metrics (phase 31).** Once a day one copy moves the demo match's balls and commentary
  older than the previous 2 cycles to `ballsArchive` / `commentaryArchive` (deleted after 30 days).
  `pnpm archive` does it now. `GET /internal/metrics` shows this copy's sockets, ball delivery
  time, event-loop lag, memory, AI use (calls, errors, tokens, how often a template stood in) and
  the last archive run. Counts start at zero when the copy starts; times cover the last 5 minutes
  (event-loop lag: the last minute; on Windows an idle copy reads about 11 ms, because Windows
  timers tick in 16 ms steps). It answers only requests made straight to the app from a
  private address: anything with `X-Forwarded-For` (all traffic through Caddy) gets a 404, so
  **phase 33's Caddyfile must keep sending that header** (Caddy does by default).
- **Production build + Docker + CI (phase 32).** `pnpm build` makes `.next/` and `dist/server.js`;
  `pnpm start` runs them with `.env`. The image: `docker build -t krikbuzz:local .` (Node 24,
  non-root, no secrets inside; `NEXT_PUBLIC_VAPID_PUBLIC_KEY` is a build argument because it is
  built into the page, so **phase 33's deploy.yml must pass it**). Two copies like production, on
  :4001 and :4002: `docker compose -f docker-compose.dev.yml --profile app up -d --build --wait`;
  stop them with `docker compose -f docker-compose.dev.yml --profile app rm -sf app-a app-b`. They
  use `.env`, so a real AI key there is really used. `docker stop` needs up to 30 s of grace
  (`stop_grace_period: 35s`). CI (`.github/workflows/ci.yml`) runs on every push and pull request
  and needs no GitHub secrets.
