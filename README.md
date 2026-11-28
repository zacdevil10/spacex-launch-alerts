# SpaceX Launch Alerts

A Cloudflare Worker that watches [Launch Library](https://thespacedevs.com/llapi) and sends
launch alerts to the [SpaceX Launch Tracker](https://github.com/zacdevil10/SpaceX-Launch-Tracker)
app through Firebase Cloud Messaging topics. It keeps no user data: phones subscribe to topics,
and the Worker sends each alert once to a topic.

Free alerts:

- a reminder one hour before each SpaceX launch with a firm time (`all-t1h`)
- a scrub, or a move to a new date (`all-changes`)

The message format is in [PAYLOAD.md](PAYLOAD.md).

## How it works

A cron trigger runs every minute. Most runs only read the database. The Worker calls Launch
Library on an adaptive schedule, about 4 times an hour when no launch is close:

| Next launch with a firm time | Poll every |
| --- | --- |
| More than 6 hours away | 15 minutes |
| 1 to 6 hours away | 10 minutes |
| Under 1 hour, just past its time, or on hold | 5 minutes |

Each poll is compared with the last one kept in D1. Scrubs and new dates become alerts. Holds and
shifts under an hour are recorded for future Plus alerts but not sent. After a `429` the Worker
waits for the `Retry-After` time.

**Dry run.** While `DRY_RUN` is `"true"` (the default everywhere for now) alerts are logged and
stored but never sent. Production runs this way first, against the real API, to check whether the
free limit of 15 calls an hour holds up from Cloudflare's shared IP addresses.

`GET /status` shows the last poll, poll and throttle counts for the last day and fortnight, and
the 20 most recent alerts. It is public and holds only public launch data.

## Development

```sh
npm ci
npm test            # Vitest inside the Workers runtime, with a local D1 database
npm run typecheck
npm run dev         # local Worker; trigger the cron with curl "http://localhost:8787/__scheduled"
```

Tests use a saved Launch Library response and need no keys or network.

## Secrets

This repo is public, so secrets never go in it.

- For `npm run dev`, copy `.dev.vars.example` to `.dev.vars` on your own machine. `.dev.vars` is
  ignored by git.
- Worker secrets are set with `npx wrangler secret put <NAME> --env <staging|production>`:
  - `LL_API_KEY`, optional. Without it the Worker uses the free API.
- Deploy credentials are GitHub Actions secrets: `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.
- Turn on secret scanning and push protection under Settings, Code security.

## Setup (once)

1. `npx wrangler login`
2. Create the databases and put each printed `database_id` into `wrangler.toml`:
   ```sh
   npx wrangler d1 create spacex-launch-alerts-staging
   npx wrangler d1 create spacex-launch-alerts
   ```
3. Create a Cloudflare API token with **Workers Scripts: Edit** and **D1: Edit** on your account,
   and add it and your account id as the GitHub Actions secrets above.

## Deploying

Merging into `main` runs the tests, applies database migrations and deploys to production.
Staging deploys from the Actions tab: run **Deploy** and pick `staging`. Without the Cloudflare
secrets the deploy job does nothing and says so.

## Licence

GPL-3.0, like the app.
