# Launch alerts Worker: guide for AI agents

This is the Cloudflare Worker that sends launch alerts to Max-Q, an unofficial SpaceX launch
tracker for Android (`uk.co.zac_h.spacex`, formerly called SpaceX Launch Tracker). It polls
[Launch Library](https://thespacedevs.com/llapi), works out what changed, and sends each alert
once to a Firebase Cloud Messaging topic. It is TypeScript on Cloudflare Workers with a D1
database, and has no runtime dependencies.

[HANDOFF.md](HANDOFF.md) is the dated companion to this file: what is in progress, what was
decided and why, and what to do next. This file holds what stays true; that one goes stale.
`CLAUDE.md` only imports this file, so edit this one. [README.md](README.md) is for people and
covers first-time setup. [PAYLOAD.md](PAYLOAD.md) is the message format.

**Every change keeps both files current.** This is the developer's rule, and it applies to every
pull request in this repository, whoever or whatever writes it:

- When a change makes something in this file wrong or incomplete (a file, a command, a rule, a
  threshold, a secret's name), fix it in the same pull request. Fix README.md and PAYLOAD.md the
  same way.
- Update HANDOFF.md in the same pull request too: move what the change finishes out of its open
  pull requests and next steps, record a new decision with its reason, and add any new gotcha.
  When the facts it is dated against have moved, update its date line.
- A change the app has to know about (the payload, topic names, when alerts are sent, `/status`)
  also needs a pull request in the app repository, which has its own `AGENTS.md` and
  `HANDOFF.md` describing this Worker.
- A change that touches nothing these files describe leaves them alone.

## Goals and constraints

- **What it is for.** Free launch alerts for a free, open source (GPL-3.0) hobby app by one
  developer: a reminder an hour before a launch, and a message when a launch is scrubbed or
  moves to a new date.
- **It must cost nothing to run.** Everything fits Cloudflare's free plan (Workers, D1, cron
  triggers) and Firebase Cloud Messaging, which is free. Don't add anything that needs a paid
  plan or a card on file: no Queues, Durable Objects, paid Workers features or third-party
  services with a bill. The free plan also limits CPU time per run, which is why the Google
  access token is cached (see [How a run works](#how-a-run-works)).
- **No users and no devices are stored.** Phones subscribe to FCM topics, and the Worker sends to
  a topic. There are no device tokens, accounts or analytics, and D1 holds only public launch
  data. Keep it that way.
- **The repository is public.** Nothing secret goes in it: see [Secrets](#secrets).
- **Launch Library limits calls.** Production uses a key that allows 45 calls an hour, and the
  schedule uses at most 12. Without a key the limit is 15 an hour per IP address, which Workers
  can't rely on because they share outgoing addresses.
- **A merge to `main` deploys to production at once.** Open a pull request and leave the merge to
  the developer.

## The three repositories

All three are public.

| Repository | What it is | Default branch | A merge to it |
| --- | --- | --- | --- |
| `zacdevil10/spacex-launch-alerts` | This Worker | `main` | Deploys to production |
| `zacdevil10/SpaceX-Launch-Tracker` | The Android app (phone, tablet, TV, Wear OS) | `master`, with work going to `dev` | `dev`: a test build. `master`: a release to Play's testing tracks |
| `zacdevil10/SpaceX-Launch-Tracker-Web` | The static website that verifies the app's links | `master` | Publishes the live site |

What the app does with an alert lives in its `:core:notifications` module: it parses the payload,
drops stale and repeated alerts, applies quiet hours and builds the notification, including the
link the notification opens. The Worker sends no notification text and no link.

## Environments

`wrangler.toml` defines three sets of settings. None of it is secret.

| | Local and tests (top level) | `staging` | `production` |
| --- | --- | --- | --- |
| Worker name | `spacex-launch-alerts` | `spacex-launch-alerts-staging` | `spacex-launch-alerts` |
| `LL_BASE_URL` | `https://lldev.thespacedevs.com/2.3.0/` | the same development server | `https://ll.thespacedevs.com/2.3.0/` |
| `TOPIC_PREFIX` | `staging-` | `staging-` | empty |
| `DRY_RUN` | `"true"` | `"false"` | `"false"` |
| D1 database | a local one | `spacex-launch-alerts-staging` | `spacex-launch-alerts` |
| Firebase project (`FCM_SERVICE_ACCOUNT`) | none | the app's dev project | the app's prod project |
| Launch Library key | none | none | `LL_API_KEY` |

- The development server is not rate limited and its data can be stale, so staging never shows
  what production would do with live data.
- The app's `dev` flavour subscribes to the `staging-` topics and its `prod` flavour to the real
  ones. FCM topics belong to one Firebase project, so **a message sent with the wrong project's
  service account is accepted and reaches nobody**.
- Each environment's Worker answers at its `workers.dev` address. `GET /status` there is public.

## Files

| File | What it holds |
| --- | --- |
| `src/index.ts` | The entry point: the `scheduled` handler calls `tick`, and `fetch` routes `GET /status` and `POST /test` |
| `src/run.ts` | `tick`, one cron run: poll if due, record changes, record due reminders, send what is unsent |
| `src/schedule.ts` | `shouldPoll` and `pollInterval`: whether this run calls Launch Library |
| `src/launchLibrary.ts` | `fetchUpcoming`, `parseUpcoming`, `parseRetryAfter`. Never throws |
| `src/diff.ts` | `detectChanges`: scrub, new date, hold and small shift, from the last poll and this one |
| `src/reminders.ts` | `dueReminders`: which launches are due their T-1h reminder |
| `src/payload.ts` | `PAYLOAD_VERSION`, `AlertPayload`, `changePayload`, `reminderPayload` |
| `src/fcm.ts` | `FcmClient`: signs the service account JWT, caches the access token, sends to a topic |
| `src/store.ts` | `Store`: every D1 query, and `prune` |
| `src/status.ts` | `GET /status` |
| `src/testSend.ts` | `POST /test` |
| `src/config.ts` | Every threshold, the topic names, the Launch Library query and the user agent |
| `src/model.ts` | `Launch`, the Launch Library `Status` and `Precision` ids, `isFinished`, `hasFirmTime` |
| `src/env.ts` | `Env`: the bindings, variables and secrets the Worker reads |
| `migrations/` | D1 migrations, applied in order by the deploy and by the tests |
| `samples/` | One example payload of each type. The app keeps copies as test fixtures |
| `test/` | Vitest tests, `helpers.ts` (`fakeFetch`), `fakeGoogle.ts`, and a saved Launch Library response in `fixtures/` |

The D1 tables are `launches` (the last state seen for each upcoming launch), `polls` (one row per
Launch Library request), `alerts` (every alert decided on, with `sent_at` and `error`) and `cache`
(short-lived values, such as the Google access token).

## How a run works

The cron trigger fires every minute in every environment. Most runs only read the database.

1. **Poll, if due** (`shouldPoll`). The gap between Launch Library calls depends on the nearest
   launch with a time known to the hour or better: 15 minutes normally, 10 when it is 1 to 6
   hours away, 5 when it is under an hour away, up to an hour past its time, or any launch is on
   hold (`POLL_INTERVALS`). After a `429` the Worker waits for `Retry-After` if that is longer.
   The query is `UPCOMING_QUERY`, the same SpaceX search the app uses, 25 launches.
2. **Record changes** (`detectChanges`), comparing the response with the `launches` table. A
   launch seen for the first time produces nothing.
   - `scrub`: the time moved later by an hour or more while the launch was on hold or within 3
     hours of its old time (`SCRUB_WINDOW_MS`). Launch Library has no scrubbed status.
   - `new_date`: the time moved by an hour or more (`SHIFT_THRESHOLD_MS`), the old or new time is
     within 14 days (`NEW_DATE_HORIZON_MS`), the new time is in the future and known to the hour
     or better.
   - `hold` and `small_shift` (under an hour) are stored with no topic and never sent. They are
     kept so rules for future paid alerts can be checked against real data.
3. **Record due reminders** (`dueReminders`), from the stored launches with no API call: the
   launch is Go, its time is known to the minute, and it is between 60 and 55 minutes away. A
   run that misses that window skips the reminder rather than send it late.
4. **Send** every unsent alert under 30 minutes old (`SEND_RETRY_WINDOW_MS`), unless `DRY_RUN`
   is `"true"`. FCM `429` and `5xx` are retried on the next run. Any other rejection is written
   to `alerts.error` and not retried. A reminder whose launch time has passed is not sent.

Rules that hold across those steps:

- **An alert is stored before it is sent**, and sent from the database. Its primary key
  (`launch_id`, `type`, `net`) is what stops the same alert going twice, so don't send anything
  that hasn't been through `Store.recordAlert`.
- **Messages are data-only with Android priority `high`**, so the app builds the notification.
  A reminder's time to live runs out at launch time, and a change's after 6 hours
  (`CHANGE_TTL_MS`), so a phone that was offline never gets one late.
- **The Google access token is cached in D1 for 55 minutes**, keyed by the service account's
  project and email, so a run normally signs nothing. Signing a JWT every minute would not fit
  the free plan's CPU limit.
- **`prune` runs after each successful poll**: polls older than 30 days and alerts older than 90
  days are deleted, and launches missing from the latest response are removed.
- **Time is passed in.** `tick`, `status` and `testSend` take `now`, and everything that fetches
  takes a `fetcher`, so tests control both. Keep new code the same way.

## The payload and the app

[PAYLOAD.md](PAYLOAD.md) is the contract with the app, version 1. Topics are `all-t1h`
(reminders) and `all-changes` (scrubs and new dates), each with `TOPIC_PREFIX` in front.

- The app drops a payload version or `type` it doesn't know. So a new type is safe to send to
  old app versions, but a new field must be one the app can ignore.
- Removing or renaming a field, or changing what one means, bumps `PAYLOAD_VERSION`, and the
  Worker must keep sending the old version until app versions that only read it are out of use.
- `samples/*.json` are copied into the app as test fixtures. Change them in both repositories
  together.
- The app shows each launch, type and time once. `POST /test` with `launch=` moves the time by a
  few seconds for that reason.

## Endpoints

- **`GET /status`** is public and read-only: `dryRun`, `usingApiKey`, `canSend`, the last poll,
  poll and throttle counts for a day and a fortnight, and the 20 most recent alerts with
  `sent_at`. It is the first thing to check when an alert seems missing. It must never return a
  secret or anything about a user.
- **`POST /test?type=reminder|scrub|new_date`** sends a sample alert. It needs the header
  `X-Test-Secret` to match `TEST_SECRET`, answers 404 when that secret isn't set, and **only
  ever sends to the `staging-` topics**, even on the production Worker
  (`TEST_TOPIC_PREFIX`). `&launch=next` or `&launch=<id>` uses a stored launch so a tap opens a
  real launch page. Sent from production it goes through the prod Firebase project, where no
  dev build is listening, so test against staging.
- Everything else answers 404.

## Secrets

Never commit, print or log a secret, and never read `.dev.vars` or a service account key into a
hosted tool. To set one, give the developer the command so the value never passes through anyone
else. Names are fine to write down, values never.

| Name | Where | What it is |
| --- | --- | --- |
| `FCM_SERVICE_ACCOUNT` | Worker secret, per environment | The whole JSON key of a Firebase service account. Without it alerts are stored and not sent |
| `LL_API_KEY` | Worker secret, production | Launch Library key. Without it the free, unkeyed API is used |
| `TEST_SECRET` | Worker secret, optional | Turns on `POST /test` |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | GitHub Actions secrets, read by the `staging` and `production` deploy environments | Used by the Deploy workflow. Without them it deploys nothing and says so |

```sh
npx wrangler secret put LL_API_KEY --env production
npx wrangler secret put FCM_SERVICE_ACCOUNT --env staging < key.json   # then delete key.json
```

For `npm run dev`, the developer copies `.dev.vars.example` to `.dev.vars` on their own machine.
`.dev.vars` is ignored by git. The D1 `database_id` values in `wrangler.toml` are not secrets.

## Build, test and run

Node 22 (what CI uses) and npm. There is no build step: Wrangler bundles `src/index.ts` when it
deploys. Everything below needs no keys and no network beyond the npm registry, so it runs on any
machine, cloud sandboxes included.

```sh
npm ci
npm run lint         # Biome: lint rules and formatting together (biome ci .)
npm run lint:fix     # applies Biome's safe fixes and formatting
npm run typecheck    # tsc --noEmit
npm test             # Vitest inside the Workers runtime, with a local D1 database
npx vitest run test/diff.test.ts          # one file
npm run dev          # local Worker on http://localhost:8787, in dry run
curl "http://localhost:8787/__scheduled"  # with npm run dev: run the cron once
curl "http://localhost:8787/status"
npx wrangler deploy --dry-run --env staging   # check the bundle builds, deploys nothing
```

Before pushing, run lint, typecheck and the tests. CI (`.github/workflows/ci.yml`) runs the same
three on every pull request.

- Tests run in the real Workers runtime through `@cloudflare/vitest-plugin`.
  `vitest.config.ts` reads `migrations/` and `test/apply-migrations.ts` applies them, so a new
  migration is tested without extra setup.
- Network calls are faked: `fakeFetch` in `test/helpers.ts` for Launch Library and
  `test/fakeGoogle.ts` for Google's token endpoint and FCM. The second throws "Illegal
  invocation" when `fetch` is called as a method of another object, as the real runtime does.
- `test/fixtures/upcoming.json` is a saved Launch Library response, trimmed to the fields the
  Worker reads. Tests build scrubs, holds and new dates by editing copies of it in memory.
- Every behaviour change comes with a test beside the ones for the file it changes.

### Deploying

Nothing is deployed from a laptop or a sandbox.

| What | How |
| --- | --- |
| Production | Merge to `main`. The Deploy workflow runs the tests, applies D1 migrations, then deploys |
| Staging | In the Actions tab, run **Deploy** on any branch with `environment` set to `staging` |

A migration is applied to the remote database before the new code deploys, so the code already
running must keep working with the new schema. Add columns and tables; don't rename or drop
what the running Worker reads. Migrations are numbered files in `migrations/` and are never
edited once merged.

## Conventions

- TypeScript in strict mode, ES modules, no runtime dependencies. Use what the Workers runtime
  provides (`fetch`, `crypto.subtle`) before reaching for a package.
- Biome formats and lints: 2 spaces, double quotes, 120 character lines, organised imports.
  Markdown, `samples/` and `test/fixtures/` are left alone. A deliberate exception gets a
  `biome-ignore` comment with its reason, as `parseUpcoming` has.
- Thresholds and names live in `src/config.ts` with a comment saying what each means. Don't
  put a number inline in the logic.
- Functions that can fail in expected ways return a result (`FetchResult`, `SendResult`) rather
  than throw, so one failure never stops a run from sending what it can.
- Logs are one JSON object per line with an `event` field (`alert`, `plus_change`, `sent`,
  `send_failed`, `send_skipped`, `poll_failed`). Never log a secret or a token.
- All times in D1 and in payloads are ISO 8601 UTC strings. Payload times have no milliseconds.
- Comments explain why, in full sentences.
- Workflows pin every action to a full commit SHA with the version in a trailing comment. Never
  reference an action by tag or branch.
- Dependabot opens weekly pull requests: npm minor and patch updates as one, majors on their
  own, and GitHub Actions as one.

## Branching and pull requests

- Branch from `main` and open a pull request against `main`. Write the title as a plain sentence
  about what changes.
- Don't merge pull requests. The developer reviews and merges every one, and a merge here is a
  production deploy.
- Merge `main` into an open pull request's branch only when the two conflict. Never rebase or
  force-push a branch that has a pull request open.
- Test anything that sends on staging first: deploy the branch to staging, then use
  `POST /test` or wait for the development server's data to change.

## Rules and do nots

- **Don't commit or print secrets**, and don't read them into a hosted tool. See
  [Secrets](#secrets).
- **Don't store anything about users or devices.** No tokens, no accounts, no analytics.
- **Don't add a `pull_request_target` trigger** to a workflow. It would hand the deploy secrets
  to pull requests from forks.
- **Don't let `POST /test` reach the real topics**, and don't weaken its secret check.
- **Don't send a reminder late.** Outside its five minute window it is skipped.
- **Don't send `hold` or `small_shift`.** They are recorded for a paid tier that isn't built or
  decided.
- **Don't call `fetch` as a method of another object** (`this.fetcher(...)`). The Workers runtime
  throws "Illegal invocation". Wrap it in an arrow function, as `FcmClient` does.
- **Don't raise how often the Worker polls** without counting the calls against the key's 45 an
  hour, and remember the schedule's worst case is 12.
- **Don't turn `DRY_RUN` back on in staging or production** without being asked: alerts would
  silently stop.
- **Don't add a service that costs money**, or a runtime dependency without a good reason.
- **Don't use SpaceX's trademarks as branding.** The app was renamed Max-Q because the developer
  doesn't own that brand. Launch names from Launch Library pass through as data.
