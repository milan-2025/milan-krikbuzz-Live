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
| 9 | **WS hub** [§13.5]: `/ws` upgrade, Redis pub/sub, per-match socket sets, serialize-once chunked fan-out, ping/pong, `status` | M | `wscat` / test page shows live balls |
| 10 | **Catch-up + 100k settings** [§13.5]: subscribe→buffer→backfill→flush, Redis cache vs Mongo paging, backpressure, connection caps, accept rate, `dev:scale` cross-copy test | H | reconnect with `since`; ball from copy A reaches copy B |
| 11 | **Client foundation** [§13.6]: Tailwind + design tokens (light/dark), Inter, app header, API client, WS client (backoff + jitter, `lastSeq`, gap fill) | M | header renders in both themes; unit tests for WS client |
| 12 | **Home page** [§13.6]: live match card, upcoming empty state, "During a match you can" | M | open `/` on phone width and desktop |
| 13 | **Live tab (phone)** [§13.6]: score header, batters/bowler, over chips, commentary feed, connection pill, bottom tabs, motion, `aria-live` | M | watch the score tick live; kill server → "Reconnecting…" |
| 14 | **Match centre (desktop) + theme toggle** [§13.6]: ≥1024px layout, scorecard, side-panel slots, dark toggle | M | resize browser; toggle theme |
| 15 | **Auth UI** [§13.3/6]: create account / sign in sheet, errors inline, token storage, "sign in when needed" | M | sign up, sign in, wrong password, duplicate email |
| 16 | **Predictions server** [§13.7]: Lua lock+HSETNX, `POST /predictions` (201/409/423/400), 1s Mongo flusher, `predictions` WS messages | H | contract tests; curl a prediction |
| 17 | **Scoring + leaderboard** [§13.7]: idempotent over scoring, `ZINCRBY`, ties, `scores` persistence, `GET /leaderboard`, throttled WS broadcast | H | predict, wait an over, see points |
| 18 | **Predict tab UI** [§13.7]: question card, your last overs, leaderboard with your row pinned, desktop panel | M | play the game in the browser |
| 19 | **Chat server** [§13.8]: stands, `POST /chat`, sliding-window rate limit, local moderation, publish + 500 ms batches, `insertMany` flusher, TTL | M | contract tests (201/422/429) |
| 20 | **Chat tab UI** [§13.8]: stand header, messages, quick reactions, input, wicket dividers, desktop panel | M | chat between two browsers |
| 21 | **AI base + commentary** [§13.9]: provider adapter (+ mock), job runner (timeouts, concurrency), commentary worker + template fallback, LLM moderation step | H | feed shows AI lines; slow-provider test |
| 22 | **Ask tools** [§13.9]: `getScore`, `getTopScorers`, … `getFallOfWickets`, unit-tested | M | `pnpm test` |
| 23 | **Ask route** [§13.9]: tool selection, number guard + retry + template, refusal, rate limit, 8s timeout | H | curl questions incl. "will it rain?" |
| 24 | **Ask tab UI** [§13.9]: example chips, answer bubbles + tables, Live-tab ask box, desktop panel | M | ask in the browser |
| 25 | **Innings summary** [§13.10]: facts → LLM → 3 highlights (guarded), template fallback, feed card | M | `/simulate` to end an innings |
| 26 | **PWA + offline scorecard** [§13.11]: manifest, Serwist, IndexedDB cache, offline banner | M | install app; go offline in DevTools |
| 27 | **Wicket push** [§13.11]: VAPID, `/push/subscribe`, batched push job, per-subscriber throttle, iOS tip | M | allow notifications, force a wicket |
| 28 | **Voice Ask** [§13.11]: mic button, `SpeechRecognition` (en-IN / hi-IN), show heard text, `speechSynthesis` | M | speak a question in Chrome |
| 29 | **Polish + a11y** [§13.12]: every loading/empty/error state, focus rings, keyboard nav, reduced motion, sound toggle, Lighthouse | M | Lighthouse report |
| 30 | **E2E** [§13.12]: Playwright mobile: watch, sign up, predict, chat, ask | M | `pnpm test:e2e` |
| 31 | **Ops jobs + metrics** [§11]: retention/archive job, `/internal/metrics`, event-loop lag, AI token logging | M | hit `/internal/metrics` |
| 32 | **Build + Docker + CI** [§13.13]: `pnpm build`/`start`, multi-stage Dockerfile, `ci.yml` | M | `docker build` + run the image locally |
| 33 | **Deploy configs** [§13.13]: Stage A compose + Caddyfile, `deploy.sh`/`rollback.sh`, `tune-sysctl.sh`, Mongo config + backup, WireGuard, `deploy.yml`, Stage B configs | H | dry-run deploy against a local compose |
| 34 | **README + load-test scripts** [§13.13/14]: setup, env, deploy, disaster recovery, QA notes, k6 scripts, local load smoke | M | run k6 locally at small scale |
| 35 | **Go live (Stage A)** [§13.13]: you buy servers; I guide hardening, Mongo install, backup restore test, first deploy, crash drills | H | production smoke test |
| 36 | **Load tests** [§13.14]: 10k → 20k → 30k on Stage A; Stage B for 100k | H | k6 results |

## Open questions to settle before the phase that needs them

1. **Visual direction (before phase 11).** The design PDFs are calm and neutral: grey surfaces, no
   shadows, colour only for meaning, short motion (200 ms slide, 1 s tint). `architecture.md` §10
   asks for bold and vibrant: confetti, screen shake, glassy panels. Plan: follow the design PDFs,
   and keep the celebrations inside the Foundations motion spec.
2. **Changing a prediction (before phase 16).** The Predict screen says "Saved. You can change it
   until the over starts", but the fixed contract says a second prediction for the same over is
   `409 already_predicted`. One of the two has to change.
3. **"Notify me" for upcoming matches (before phase 12).** No backing feature is in the
   architecture. Options: hide it, or reuse web push to subscribe.
4. **Ask tab label.** The design says "Ask"; `architecture.md` says "Ask AI". Plan: follow the design.

## Local environment notes

- MongoDB 8.3 is installed as a Windows service on :27017 (standalone). The dev compose MongoDB
  uses **:27018** so the two don't clash.
- Redis comes from Docker Desktop (`docker-compose.dev.yml`).
