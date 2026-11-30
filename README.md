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

The reminder is recorded when a Go launch with a time to the minute is between 55 and 60 minutes
away, and expires at launch time. Changes expire after 6 hours. Each alert is stored first and sent
from the database, so a failed send (FCM `429` or `5xx`) is retried on the next run for up to 30
minutes. A rejected message is marked failed and not retried.

**Dry run.** While `DRY_RUN` is `"true"` alerts are logged and stored but never sent. Both
environments send. Production ran in dry run first, against the real API, which showed the free
limit of 15 calls an hour doesn't hold up from Cloudflare's shared IP addresses, so production
needs `LL_API_KEY`.

`GET /status` shows the last poll, poll and throttle counts for the last day and fortnight, and
the 20 most recent alerts. It is public and holds only public launch data.

`POST /test?type=reminder|scrub|new_date` sends a sample alert, to the `staging-` topics only,
so a dev build can be tested without waiting for a launch. Add `&launch=next` to use the soonest
upcoming launch the Worker has stored (or `&launch=<id>` for a given one), so tapping the alert
opens a real launch page. The app shows each alert once, so these sends shift the time by a few
seconds to count as new. It needs the header
`X-Test-Secret: <TEST_SECRET>` and is off when `TEST_SECRET` isn't set.

## Development

```sh
npm ci
npm test            # Vitest inside the Workers runtime, with a local D1 database
npm run typecheck
npm run lint        # Biome: lint rules and formatting. npm run lint:fix applies the safe fixes
npm run dev         # local Worker; trigger the cron with curl "http://localhost:8787/__scheduled"
```

Tests use a saved Launch Library response and need no keys or network.

## Secrets

This repo is public, so secrets never go in it.

- For `npm run dev`, copy `.dev.vars.example` to `.dev.vars` on your own machine. `.dev.vars` is
  ignored by git.
- Worker secrets are set with `npx wrangler secret put <NAME> --env <staging|production>`:
  - `FCM_SERVICE_ACCOUNT`: the whole JSON key of a Firebase service account (Firebase console,
    Project settings, Service accounts, Generate new private key). Pipe the file in rather than
    pasting it: `npx wrangler secret put FCM_SERVICE_ACCOUNT --env staging < key.json`, then
    delete the downloaded file. Without it alerts wait in the database unsent.
  - `TEST_SECRET`: any long random string, for `POST /test`. Optional.
  - `LL_API_KEY`, needed in production. Without it the Worker uses the free API, which staging can use against the development server.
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
