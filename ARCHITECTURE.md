# Architecture

A summary of how Krikbuzz Live is built and why. The full design, with the API contract and the WebSocket
protocol, is in [docs/architecture.md](docs/architecture.md); later decisions are in
[docs/PHASES.md](docs/PHASES.md).

Contents: [Diagram](#diagram) · [How one ball reaches a fan](#how-one-ball-reaches-a-fan) ·
[Reconnecting](#reconnecting) · [Data model](#data-model) · [Predictions](#predictions) ·
[AI and its guardrails](#ai-and-its-guardrails) · [Security](#security) · [Trade-offs](#trade-offs) ·
[Where things are](#where-things-are)

## Diagram

What runs today at <https://milan-krikbuzz.tech> ("Stage A", two servers):

```
          Fans' phones and browsers (installable PWA)
             HTTPS: pages + /api/*     WSS: /ws?matchId=&since=
                              │
┌─────────────────────────────▼──────────────────────────────┐
│ server-1 (public)                                          │
│                                                            │
│   Caddy: HTTPS, load balancing, health checks              │
│     │                                                      │
│     ├─► app-a ─┐   each copy is the same program:          │
│     ├─► app-b ─┤   Next.js pages + API + WebSocket hub     │
│     ├─► app-c ─┤   one of them, the leader, also runs      │
│     └─► app-d ─┘   the ball simulator                      │
│            │                                               │
│          Redis: live messages between copies, latest       │
│                 balls, locks, guesses, leaderboard         │
└────────────┬───────────────────────────────┬───────────────┘
             │ WireGuard tunnel              │ HTTPS, never on
             │                               │ the ball's path
┌────────────▼───────────────┐     ┌─────────▼──────────────┐
│ server-2 (not public)      │     │ Claude API             │
│ MongoDB 8, replica set rs0 │     │ Haiku and Opus         │
└────────────┬───────────────┘     └────────────────────────┘
             │ every night, encrypted
             ▼
     Backblaze B2 storage
```

"Stage B" is the same program on five servers (one load balancer, two app servers, Redis and MongoDB each on
their own). Its files are in `deploy/lb`, `deploy/app`, `deploy/redis` and `deploy/db`. It is designed for
100,000 fans but has not been run.

## How one ball reaches a fan

1. The leader marks the over as started in Redis if this is its first ball. That locks guesses for the over.
2. It takes the next `seq` and stores the ball in **one MongoDB transaction**, so a failed write can't leave
   a gap in the numbers.
3. It adds the ball to the recent-balls list in Redis and publishes it on the channel `match:<id>`.
4. Every copy hears it and sends it to its own fans. The message is turned into text once per copy, not once
   per fan.
5. Only then do the slower jobs start: AI commentary, scoring guesses, the leaderboard, wicket alerts and the
   innings summary. None of them can delay a ball.

**The rule behind this:** code that wants to reach fans publishes to Redis and never touches a socket. So one
copy and fifty copies work the same way.

There is always exactly one leader. It holds a lock in Redis that runs out after 10 seconds unless renewed. If
the leader dies, another copy takes over and works out the state of play from the stored balls.

## Reconnecting

A fan who lost the connection comes back with `since=<last seq seen>`. The server then:

1. **subscribes** the socket to live balls first, but holds them in a buffer;
2. **sends the missed balls**, from Redis, or from MongoDB if the fan was away for long;
3. **sends the buffer**, skipping anything already sent, and switches to live.

Subscribing before reading is what closes the gap: a ball bowled during step 2 is in the buffer. The browser
also ignores a `seq` it already has and, if it ever sees a gap, fetches it with `GET /balls?since=`.

## Data model

MongoDB is the record of what happened. Redis holds what is live.

| MongoDB collection  | One document is                                             | Unique on                            |
| ------------------- | ----------------------------------------------------------- | ------------------------------------ |
| `users`             | an account: email, bcrypt hash, name, role `fan` or `admin` | email                                |
| `matches`           | a match: teams, players, status, cycle, innings, `lastSeq`  | id                                   |
| `balls`             | one delivery, with the score just after it                  | match + `seq`                        |
| `commentary`        | the line for one ball, marked `ai` or `template`            | match + ball                         |
| `predictions`       | one fan's guess for one over, with its points               | match + cycle + innings + over + fan |
| `scores`            | a fan's leaderboard total                                   | match + fan                          |
| `chatMessages`      | an approved chat message; deleted after 7 days              | none                                 |
| `inningsSummaries`  | a summary and three highlights                              | match + cycle + innings              |
| `pushSubscriptions` | one browser that wants wicket alerts                        | the browser's push address           |
| `*Archive`          | balls, commentary and guesses of old demo matches, 30 days  | none                                 |

How they relate:

```
matches 1 ──< balls 1 ──0..1 commentary
   │ 1
   ├──< inningsSummaries
   ├──< predictions >── 1 users
   ├──< scores      >── 1 users
   ├──< chatMessages >─ 1 users
   └──< pushSubscriptions
```

Three choices matter most:

- **Balls are the truth and the score is worked out from them**, by one pure function,
  `computeScoreboard` in `src/shared/scoreboard.ts`. Nothing adds up runs anywhere else. The scoreboard kept in
  Redis is only a copy, and the calculated one wins.
- **`seq` never resets.** The demo match starts again under a new `cycle` number, but `seq` keeps counting, so
  `since` always means one thing.
- **Unique indexes are the last safety net.** Even if a job runs twice, there can't be two balls with one
  number, two guesses for one over or two summaries of one innings.

Redis holds the last 1,000 balls, the current scoreboard, locks, rate limits, guesses for the over, the
leaderboard (a sorted set), recent chat for each stand, and two queues (streams) of guesses and chat messages on
their way to MongoDB.

## Predictions

A guess is one small Lua script in Redis: "has the over started? If not, store this fan's guess unless there is
one." Because it runs as a single step, a guess can't slip in after the first ball and nobody can guess twice.
The answer is `201`, `409` or `423` straight away, and the guess is written to MongoDB about a second later.

The right range earns 10 points, the range next to it 3. Scoring keeps track of who has been given points for
an over, so it can stop halfway and run again without paying anyone twice.

## AI and its guardrails

| Feature         | Model | If it is slow, down or wrong                             |
| --------------- | ----- | -------------------------------------------------------- |
| Commentary      | Haiku | A template line; an admin can switch the AI off          |
| Chat moderation | Haiku | The built-in word and pattern check decides, after 1.5 s |
| Ask AI          | Opus  | An answer built from the facts by a template             |
| Innings summary | Haiku | A summary built from the facts by a template             |

**Cost.** The match plays day and night, so the AI writes commentary and summaries only while at least one fan
has the match open, and commentary has a daily limit (4,000 lines). Otherwise the templates are used.

**How invented numbers are stopped.** For a question, the model may only choose one of 12 fixed functions, such
as `getTopScorers`. Our code runs it on the stored balls and gives the model the facts to put into words. Before
the answer goes out, every number in it must appear in those facts. If one doesn't, the model gets one more try,
and after that a template answers. Questions that aren't about this match are politely refused. Commentary and
summaries go through the same number check. Commentary is also checked for details nobody recorded, such as the
shot or a fielder.

The model never writes a database query and never sees the database. Tests use a fake AI, so they are free and
give the same result every time.

## Security

- Passwords are hashed with bcrypt. Logins are signed tokens (JWT) that last 7 days.
- Roles are checked on the server for every protected route. Sign-up always makes a fan, and a `role` in the
  request is ignored.
- Every request body is checked with zod. Sign-up, login, chat, Ask AI and push are rate-limited.
- MongoDB and Redis can't be reached from the internet. Secrets live in one file on the server, never in git,
  GitHub or the Docker image.

## Trade-offs

| We chose                                             | Because                                                          | The price                                                                                                                                  |
| ---------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| One program for pages, API and live feed             | One thing to build, deploy and scale                             | It can't run on Vercel. When a copy crashes, its fans lose everything for a few seconds until they reconnect to another                    |
| WebSockets instead of asking again and again         | Balls arrive at once, and an idle fan costs almost nothing       | Reconnecting and catching up had to be built with care                                                                                     |
| Our own MongoDB and Redis on two rented servers      | Fixed, low cost and full control                                 | Backups, updates and security are our job. Each server is a single point of failure: if one is down, so is the site                        |
| One MongoDB member instead of three                  | Budget; a replica set of one still gives transactions            | No automatic failover. If the disk is lost, we go back to last night's backup                                                              |
| Guesses go to Redis first                            | Thousands arrive in the last seconds before an over              | If Redis crashes, up to about a second of guesses can be lost                                                                              |
| Chat is allowed when the AI check is unavailable     | A slow AI must not stop the chat                                 | Only the built-in check protects the chat for that time                                                                                    |
| AI text is checked by fixed rules, not by another AI | Exact, fast and free                                             | It compares numbers and, in commentary, looks for words that can't be known. A wrong statement in other words can still get through        |
| Fans are put in "stands" for chat                    | One room for 20,000 people would be unreadable and costly        | A fan sees only the messages of their own stand                                                                                            |
| Next.js answers the API too                          | One framework, with shared types from the database to the screen | Each request costs more. New visitors are the first limit: about 100 pages a second on today's server, reached long before the live feed's |

**Measured** on the live servers: 20,000 fans watching at once with 95 % of balls delivered within 0.89 s. At
25,000 it was 1.11 s, over our one-second limit, with no ball missed. All results are in
[docs/PHASES.md](docs/PHASES.md#load-test-results-phase-36).

**Next, for 100,000 fans:** move to Stage B, answer guesses before they reach Next.js, and test it with
several load machines.

## Where things are

| Folder           | What is in it                                                                     |
| ---------------- | --------------------------------------------------------------------------------- |
| `server.ts`      | Starts Next.js, the WebSocket hub and the background jobs                         |
| `src/app`        | Pages and API routes                                                              |
| `src/client`     | Browser code: the live connection, offline score, voice, sounds                   |
| `src/components` | The user interface                                                                |
| `src/shared`     | Code for both sides: types, checks, scoreboard and points rules                   |
| `src/server`     | `sim` (match), `ws` (live hub), `ai`, `services` (data), `jobs`, `lib`            |
| `src/worker`     | The service worker: offline mode and alerts                                       |
| `test`           | `integration`, `contract` and `e2e` tests, and `load`; unit tests sit by the code |
| `deploy`         | Settings for each server                                                          |
