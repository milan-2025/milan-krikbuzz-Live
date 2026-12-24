# Krikbuzz Live

A live cricket match centre that fans install on their phone: ball-by-ball score, a prediction game,
stand chat, and "Ask AI" about the match. A demo match plays around the clock.

It is one Next.js app with its own server (`server.ts`) that serves the pages, the API and the live
WebSocket feed. Several identical copies run side by side, sharing MongoDB (what is stored) and Redis
(what is live).

- **Design and rules:** [docs/architecture.md](docs/architecture.md)
- **Build phases and decisions:** [docs/PHASES.md](docs/PHASES.md)

Contents: [Run it locally](#run-it-locally) · [Settings](#settings) · [Tests](#tests) ·
[Deploy](#deploy) · [Running the live site](#running-the-live-site) ·
[Disaster recovery](#disaster-recovery) · [Load tests](#load-tests) · [Notes for QA](#notes-for-the-qa-team)

## Run it locally

You need Node 24, pnpm 9 (`corepack enable`) and Docker.

```
pnpm install
cp .env.example .env          # then set JWT_SECRET; the file says how to make one
docker compose -f docker-compose.dev.yml up -d
pnpm dev                      # http://localhost:3000
```

Without an AI key the app still works: commentary and summaries use templates.

**Admin account:** put your email in `ADMIN_EMAILS`, restart, and create an account with it. To make
an existing account an admin: `ADMIN_PASSWORD='…' pnpm seed:admin you@example.com "Your name"` (this
also sets its password).

| Command                    | What it does                                                          |
| -------------------------- | --------------------------------------------------------------------- |
| `pnpm dev`                 | One copy with live reload                                             |
| `pnpm dev:scale`           | Two copies, on ports 4001 and 4002                                    |
| `pnpm preview`             | The production build on port 3100, to try installing and offline mode |
| `pnpm build`, `pnpm start` | Build and run the production version                                  |
| `pnpm ws:watch`            | Print the live feed in the terminal                                   |
| `pnpm archive`             | Archive old demo matches now instead of tonight                       |

## Settings

Every setting is explained in [.env.example](.env.example). The app refuses to start if one is wrong,
and says which. You must set these:

| Setting                    | Notes                                                         |
| -------------------------- | ------------------------------------------------------------- |
| `MONGODB_URI`, `REDIS_URL` | On server-1 `REDIS_URL` is made from `REDIS_PASSWORD` for you |
| `JWT_SECRET`               | 32+ characters. Changing it signs everybody out               |

Optional, but needed for the full app: `AI_PROVIDER` + `AI_API_KEY` (AI features), the `VAPID_*` keys
(wicket alerts) and `ADMIN_EMAILS`.

**Secrets never go into git or GitHub.** Production values live only in `/opt/krikbuzz/.env` on the
server.

## Tests

```
pnpm lint && pnpm typecheck
pnpm test             # needs the Docker MongoDB and Redis; uses its own databases
pnpm test:e2e         # a real browser; the first time: pnpm exec playwright install chromium
```

The AI is always mocked in tests, so they cost nothing.

To check a deployed site, use `node scripts/smoke-test.mjs https://<domain>`. **Never point the contract
tests (`TEST_BASE_URL`) at the live site:** they create accounts, need test-only admin accounts and
restart the demo match.

## Deploy

A merge to `main` runs the tests, builds the image and updates the live copies one at a time, so fans
notice nothing. If a new copy doesn't become healthy, it goes back to the old version and the deploy
stops. If the site then fails its smoke test, every copy goes back.

These steps are for the current set-up, **Stage A**: server-1 runs the app, server-2 the database.
Stage B, five servers for 100,000 fans, is described in architecture.md §2; its files are in
`deploy/lb`, `deploy/app` and `deploy/redis`.

### First time: server-2 (database)

Follow [deploy/db/README.md](deploy/db/README.md), including the backups. If the provider has no private
network, set up the tunnel in [deploy/wireguard/](deploy/wireguard/) first.

### First time: server-1 (app)

On Ubuntu LTS, as root:

1. **Basics.** Create a non-root user for yourself with your SSH key and turn off password login. Then
   `apt install fail2ban unattended-upgrades`, and install Docker from
   <https://docs.docker.com/engine/install/ubuntu/>.
2. **Firewall** (`ufw` and at the provider): 80 and 443 from everywhere, 22 as strictly as you can. The
   GitHub deploy needs 22 as well; its addresses change, so keys-only plus `fail2ban` is the fallback.
3. **DNS.** Point the A records of the domain and of its `www` address at this server.
4. **Files.** From your computer, copy these to `/opt/krikbuzz/`:
   - `deploy/stage-a/docker-compose.yml` and `Caddyfile`
   - `scripts/*.sh` and `scripts/load-fans.mjs`, into `/opt/krikbuzz/scripts/`
   - `deploy/stage-a/env.example`, as `/opt/krikbuzz/.env`. Fill it in.
5. **Limits:** `/opt/krikbuzz/scripts/tune-sysctl.sh`, then reboot.
6. **Deploy user:**
   ```
   adduser --disabled-password --gecos "" deploy && usermod -aG docker deploy
   chown -R deploy:deploy /opt/krikbuzz && chmod 600 /opt/krikbuzz/.env
   ```
   Make a key for GitHub on your computer (`ssh-keygen -t ed25519 -f github-deploy -N ""`) and put the
   public half in `/home/deploy/.ssh/authorized_keys`, on one line. The key can then only deploy and
   roll back:
   ```
   restrict,command="/opt/krikbuzz/scripts/ssh-gate.sh" ssh-ed25519 AAAA… github-deploy
   ```
7. **Image access.** Make a GitHub token that can only read packages, and as `deploy` run
   `docker login ghcr.io`.
8. **Start** as `deploy`, in `/opt/krikbuzz`: `docker compose up -d caddy redis`, then
   `./scripts/deploy.sh <tag>`. The tag is the full commit id of a build under _Packages_ on GitHub.

### First time: GitHub

In the repository's _Settings_:

| Where                              | Name                                                                           | Value                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| Actions → Variables                | `NEXT_PUBLIC_VAPID_PUBLIC_KEY`                                                 | Same as `VAPID_PUBLIC_KEY` on the server                              |
| Environment `production` → Secrets | `SSH_HOST`, `SSH_USER`                                                         | server-1's address, `deploy`                                          |
|                                    | `SSH_PRIVATE_KEY`                                                              | The file `github-deploy`                                              |
|                                    | `SSH_KNOWN_HOSTS`                                                              | `ssh-keyscan <server-1>`; compare it with the key shown on the server |
|                                    | `NOTIFY_TELEGRAM_TOKEN` + `NOTIFY_TELEGRAM_CHAT_ID`, or `NOTIFY_SLACK_WEBHOOK` | Optional                                                              |
| Actions → Variables                | `DOMAIN`                                                                       | The domain. **Set this last: it turns automatic deploys on**          |

Protect `main` so that `ci` must pass, and turn on approval for `production` if your plan has it.

### Everyday deploys

| To                       | Do this                                                                                   |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| Deploy                   | Merge to `main`                                                                           |
| Deploy by hand           | `./scripts/deploy.sh <tag>` on server-1, or _Actions → deploy → Run workflow_             |
| Go back one version      | `./scripts/rollback.sh` on server-1, or run the workflow with an older tag                |
| Apply a change in `.env` | `./scripts/deploy.sh "$(cat DEPLOYED_TAG)"`                                               |
| Change the Caddyfile     | Copy it over, then `docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile` |

Deploys refuse to start while a real match is live; the demo match doesn't count. `--force` overrides.

## Running the live site

- **Is it up?** `/api/health` checks one copy. `/api/health/deep` also checks MongoDB and Redis. Point an
  uptime monitor such as UptimeRobot at both.
- **How are the copies doing?** `./scripts/server-stats.sh` on server-1. For everything, including AI use:
  `docker compose exec app-a node -e 'fetch("http://127.0.0.1:3000/internal/metrics").then(r=>r.text()).then(console.log)'`
- **Logs:** `docker compose logs -f --tail 100 app-a`
- **AI costs too much?** Sign in as admin and turn AI commentary off on `/admin`.
- **Set alerts** at the provider for disk (70 % and 85 %), CPU and memory on both servers.

## Disaster recovery

| What happened         | What to do                                                                                                                                |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| One copy crashed      | Nothing: Docker restarts it, and its fans move to the others in seconds                                                                   |
| A bad version is live | `./scripts/rollback.sh`                                                                                                                   |
| Every copy is down    | `docker compose ps`, then the logs. Usually MongoDB can't be reached or `.env` has a mistake                                              |
| Redis was wiped       | Restart the copies: `docker compose restart app-a`, then b, c, d. Balls come back from MongoDB, but the live leaderboard starts from zero |
| server-1 is lost      | Set up a new one with the steps above, point DNS at it, use the `.env` from your password manager. No match data is lost                  |
| server-2 is lost      | [deploy/db/README.md, "After losing server-2"](deploy/db/README.md#after-losing-server-2). Up to a day of data is lost                    |

Keep copies of `/opt/krikbuzz/.env` and the backup key in a password manager: a backup can't be opened
without that key. **Test a restore every month** with
[these steps](deploy/db/README.md#monthly-test).

## Load tests

The scripts are in [test/load/](test/load/) and need [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/).
Each prints ✓ or ✗ for every pass rule in architecture.md §12.

**Only test a site you are responsible for, and tell the hosting provider first.** Thousands of
connections from a few machines look like an attack.

### Fans watching

```
k6 run -e BASE_URL=https://<domain> -e FANS=20000 -e RAMP=10m -e HOLD=5m test/load/watch.js
```

| Test            | How                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------ |
| Steps           | `FANS` 10,000 → 20,000 → 30,000 on Stage A; 50,000 → 100,000 on Stage B                                      |
| Reconnect storm | During `HOLD`, on the server: `docker kill krikbuzz-app-a-1`, a little later `docker start krikbuzz-app-a-1` |
| Soak            | `-e HOLD=2h`, and watch that memory doesn't keep growing                                                     |

It passes when 95 % of balls arrive in under 1 s and 99 % in under 2 s, and no fan missed a ball or got
one twice.

- **Use several machines.** One can hold about 25,000–50,000 connections. Give each its share of `FANS`
  and start them together. Run `sudo scripts/tune-sysctl.sh` on each, then sign in again.
- **Clocks must agree** between those machines and the servers (`timedatectl` shows "synchronized: yes"),
  because delivery time is measured between them. `clock_wrong` tells you when they don't.
- `starts_lost_by_k6` counts a fault in k6 itself, which now and then drops the first messages of a new
  connection. A few are normal and are not counted as missed balls.

### The rush of guesses before an over

It needs signed-in fans. Make them on server-1, so that the secret stays there:

```
cd /opt/krikbuzz
docker compose exec -T app-a node --input-type=module - tokens 50000 < scripts/load-fans.mjs > tokens.txt
```

Copy `tokens.txt` to the load machine and delete it from the server. It works like a password for those
test fans for a day.

```
k6 run -e BASE_URL=https://<domain> -e TOKENS=$PWD/tokens.txt test/load/predict.js
```

With several machines, give each its own part: `-e FANS=25000 -e OFFSET=0`, then `-e OFFSET=25000`.
It passes when every guess is saved and answered in under 0.5 s. Then check that they reached MongoDB,
and remove the test fans, who are on the public leaderboard until you do:

```
docker compose exec -T app-a node --input-type=module - count   < scripts/load-fans.mjs
docker compose exec -T app-a node --input-type=module - cleanup < scripts/load-fans.mjs
```

Run `cleanup` once the over they guessed has been bowled; otherwise they get points afterwards.

### Fans arriving

`watch.js` only opens the live feed. Loading the page costs the server more, so test that too, with
`RATE` new fans a second:

```
k6 run -e BASE_URL=https://<domain> -e RATE=50 test/load/arrive.js
```

### Watch the servers meanwhile

Run `scripts/server-stats.sh` on each app server: `lag p99` must stay under 100 ms and `heap` under 80 %.
On server-2 run `mongostat`.

### Try it on one computer

This only shows that the scripts and the app work together; a laptop says nothing about real capacity.

```
docker compose -f docker-compose.dev.yml --profile app up -d --build --wait
docker run --rm --network krikbuzz-dev_default -v "$PWD/test/load:/load" grafana/k6 \
  run -e BASE_URL=http://app-a:3000 -e FANS=500 -e RAMP=10s -e HOLD=90s /load/watch.js
docker compose -f docker-compose.dev.yml --profile app rm -sf app-a app-b
```

The 90 seconds are there to outlast a break in the match. On Windows, run it from PowerShell. These two copies use the database from your `.env` set-up, and your
AI key if there is one.

## Notes for the QA team

- **Base URL:** `https://<domain>`, for the site, `/api/*` and `wss://<domain>/ws`. The API contract is
  architecture.md §6 and the WebSocket messages are in §7.
- **The match is called `demo`** and never stops. There is a ball at least every 3 seconds, except for a
  30-second break between innings and 60 seconds between matches. A timer shows on screen and
  `resumesAt` is in the `status` message.
- **Limits you will meet:** 10 sign-ups or log-ins per minute from one IP address, 5 chat messages per
  10 seconds, and 10 AI questions per minute. All answer `429` with `Retry-After`. For the load tests,
  use the test fans above instead of signing up thousands.
- **Ask for an admin account** to use `POST /api/matches/demo/simulate`: pause, resume, change the speed,
  bowl the next ball or start again.
- **For 100,000 fans, first move to Stage B.** Stage A today (4 vCPU / 16 GB) passes
  every rule with 20,000 fans watching and about 2,500 guesses in 5 seconds; the results are in
  [docs/PHASES.md](docs/PHASES.md#load-test-results-phase-36).
- **One machine can't open 100,000 connections.** Use several, go from 0 to 100,000 over about 10 minutes,
  and measure on the fans' side, as the scripts do.
