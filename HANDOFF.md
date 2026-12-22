# Launch alerts Worker: handoff

**Written 22 December 2026, against `main` at `4d56e3e`.**

This file is a snapshot. It says what was in progress, what was decided and why, and what comes
next, for someone picking the Worker up with no chat history. [AGENTS.md](AGENTS.md) holds what
stays true (how a run works, rules, commands), so read that first. Everything below goes stale:
check a pull request's real state before relying on it. Every pull request updates this file
where it changes what is written here, as AGENTS.md requires: update or delete an entry when it
is done, and change the date above when you do.

"The developer" below is the one person who owns the project, reviews every pull request and
merges it. Where something is marked **recommended, not decided**, an AI agent proposed it and
the developer has not said yes.

The app repository (`zacdevil10/SpaceX-Launch-Tracker`) has its own `HANDOFF.md`, which covers
the app's side of alerts and the plans that span both repositories.

## Current status

### Working

- **Production sends real alerts**, and has since 30 November 2026, when dry run was turned off
  (#12). It uses the Launch Library key and the prod Firebase project.
- **Staging sends to the `staging-` topics**, from the Launch Library development server, through
  the dev Firebase project.
- The T-1h reminder, scrub and new date alerts, the adaptive schedule, retries, `GET /status` and
  `POST /test` are all built and tested: 59 tests pass on `main`, with lint and typecheck clean.
- The app's first version with alerts is in Play's closed testing (alpha). The last production
  release of the app, v1.7.1, has no alerts, so most users don't receive any yet.

### Open pull requests

| PR | What it is | What it is waiting for |
| --- | --- | --- |
| #8 | Emails the developer when no poll has succeeded for 2 hours or sends are failing (`src/health.ts`, Cloudflare's `send_email` binding `HEALTH_EMAIL`), shows the same under `health` on `/status`, adds `POST /test?type=health`, and puts timeouts on every outgoing request (10 seconds, 5 for the email) | **Cloudflare Email Routing is not set up** (confirmed 22 December 2026). It needs a domain on the developer's Cloudflare account with Email Routing on, a verified destination address, and the secrets `HEALTH_EMAIL_FROM` and `HEALTH_EMAIL_TO` in each environment. Without the secrets it emails nothing and only logs. It was last updated on 18 December 2026 and merged cleanly with `main` on 22 December |

### Incomplete or missing

- **No timeouts on outgoing requests on `main`.** They are part of #8.
- **Nothing reports a problem to anyone on `main`.** Throttling, an outage or failing sends only
  show on `/status` and in the logs until #8 is merged and set up.
- **Nothing can report the cron itself stopping**, with or without #8. An outside heartbeat
  monitor was offered and not taken up.
- **README.md still calls the app SpaceX Launch Tracker.** The app is now Max-Q.
- **`package.json` and `USER_AGENT` in `src/config.ts` keep the name `spacex-launch-alerts`.**
  That is the repository's and the Worker's name, and nobody has asked to change it.
- **`hold` and `small_shift` changes are recorded and never sent.** See
  [Plans](#plans-written-but-not-started).

## Key decisions

Each of these was decided by the developer unless it says otherwise.

- **Alerts are pushed from a server, not scheduled on the phone.** WorkManager and alarms on
  Android run late under Doze and stop after a force stop, and a launch alert has to be on time.
- **A Cloudflare Worker with D1, because it is free.** Firebase scheduled functions were ruled
  out: they need the paid Blaze plan and a card on file. Everything must stay on free tiers.
- **Its own public repository**, at the developer's request, rather than a folder in the app's.
  Secrets live only in Cloudflare and GitHub Actions.
- **Topics, with no user database.** The app has no accounts, and the developer wants no user
  data held anywhere. One message per alert goes to a topic, and the phone decides what to do
  with it.
- **Data-only messages.** The app builds the notification, so it can use the phone's time zone
  and clock format, apply quiet hours and drop repeats. Quiet hours show an alert silently and
  never drop it.
- **Free alerts are the T-1h reminder, scrubs and new dates.** The developer wants free alerts
  to be useful on their own: a paid tier is "a nice bonus but not necessary".
- **A cron every minute with an adaptive poll**, so reminders are on time to the minute while
  Launch Library is called 4 to 12 times an hour.
- **Production uses a Launch Library key (45 calls an hour).** Production first ran in dry run
  on the free, unkeyed API to see whether 15 calls an hour would do. About 98% of polls were
  refused, because Workers share outgoing IP addresses with other Launch Library users. The
  developer added `LL_API_KEY` on 30 November 2026.
- **Store first, then send.** An alert row is written before FCM is called, so a failed send is
  retried from the database for 30 minutes and the primary key stops duplicates.
- **A reminder is skipped rather than sent late.** A reminder that says "one hour" at T-40m is
  worse than none.
- **Staging and production use different Firebase projects**, matching the app's `dev` and `prod`
  flavours, so a test can never reach a real user. `POST /test` is fixed to the `staging-`
  topics for the same reason.
- **The access token cache is keyed by service account** (#4). The first version used one key,
  and after the secret was changed to another project's account the old token was reused.
- **Health alerts go by email** through Cloudflare's `send_email` binding (#8). ntfy was
  recommended, and Discord and FCM were offered. The developer chose email.
- **Biome for lint and formatting** (#9), one tool with no plugins to keep in step.
- **Actions are pinned to commit SHAs and Dependabot keeps them current** (#7).
- **The developer sets every secret themselves.** They don't want API keys or service account
  keys held anywhere but their own machine and the services that need them, so an agent gives
  the command and never handles the value.

## Plans written but not started

Each of these is a plan an agent wrote. None is approved to build.

- **A read-only mirror of Launch Library**, so the app stops depending on the 15 calls an hour
  each phone gets. Recommended, not decided: a Worker refreshes whole datasets into D1 on a fixed
  schedule, using about 34 calls an hour of the key's 45, and the app reads the mirror and falls
  back to direct calls. Answered on 22 December 2026: the
  Cloudflare account is on the **free plan**, so the design has to fit its limits, and there is
  **no need to ask The Space Devs** first. **Undecided: whether the mirror lives in this Worker
  or a second one.** Don't start it unasked.
- **Paid "Plus" alerts**: more alert types (holds, small shifts), per-rocket topics following
  the pattern `plus-<rocket>-<kind>`, and extra reminder times such as T-24h and T-10m. The code
  has hooks for it: `FREE_CHANGES` in `src/diff.ts`, the null `topic` on Plus-only rows, and
  `rocket_config_id` on each launch. Whether there will be a paid tier at all, and as a
  subscription or a one-off, is undecided as of 22 December 2026. Topics can't be restricted to
  paying users, since anyone can subscribe to a topic, so a real paid tier would need a design
  for that.
- **Alerts for every launch provider.** The app will support more than SpaceX later, after the
  current app has been refined (the developer, 22 December 2026). When it does, `UPCOMING_QUERY`
  and the topic names here change with it. Don't start it unasked.

## Next steps

In order. Step 1 is the developer's.

1. **Set up health emails and merge #8.** Turn on Email Routing for a domain in the Cloudflare
   dashboard, verify the receiving address, then run
   `npx wrangler secret put HEALTH_EMAIL_FROM --env staging` and
   `npx wrangler secret put HEALTH_EMAIL_TO --env staging`, and the same two for `production`.
   Deploy the branch to staging and send `POST /test?type=health` to check an email arrives
   before merging.
2. **When #8 merges, update both agent docs here**: the `src/health.ts` row, the `HEALTH_EMAIL`
   binding, the two secrets, the `health` field on `/status`, `type=health` on `/test`, the
   timeouts, and this file's status. Update the app's docs where they describe #8.
3. **Rename what still says SpaceX Launch Tracker** in README.md to Max-Q.
4. **Nothing else is queued.** The plans above wait for the developer's decisions.

## Gotchas and known issues

- **An alert that didn't arrive: read `/status` first.** If the alert is listed with `sent_at`,
  the Worker did its part and the cause is on the phone: alerts are off by default in the app, a
  `dev` build only hears the `staging-` topics, and app builds up to 2.1.1 lose their topic
  subscriptions after a reinstall (fixed in 2.1.2). If it is listed with an `error`, FCM
  rejected it. If it isn't listed, the launch didn't meet the rule: a reminder needs status Go
  and a time known to the minute.
- **A send with the wrong Firebase project's key succeeds and reaches nobody.** `canSend` on
  `/status` only says a key is present and well formed, not that it is the right project's.
- **`canSend: false` with sending on means alerts pile up unsent** and are given up on after 30
  minutes each. Check it after changing `FCM_SERVICE_ACCOUNT`.
- **Without `LL_API_KEY`, production is refused nearly every poll.** `usingApiKey` on `/status`
  shows whether the key is set, and `throttledPercent` shows the effect.
- **"Illegal invocation" (Cloudflare error 1101)** comes from calling `fetch` as a method of
  another object. It reached staging once (#3), and the tests' fakes now throw the same way.
- **The development server's data can be stale or odd**, so staging may record alerts that make
  no sense, or none for days. Use `POST /test` to exercise a send.
- **A reminder is only due for five minutes.** If the cron misses minutes 60 to 55 before a
  launch, or the launch only becomes Go with a firm time inside the last 55 minutes, no reminder
  is sent, by design.
- **A scrub is inferred**, since Launch Library has no such status. A launch that moves later
  within 3 hours of its old time is called a scrub even if the provider just retimed it.
- **A launch seen for the first time never alerts**, so a new D1 database, or a launch that
  drops out of the 25 returned and comes back, starts quietly.
- **A merge to `main` deploys production, and the migration runs before the code.** See
  AGENTS.md, Deploying.
- **Some cloud sandboxes can't reach `workers.dev`**, so `/status` may have to be read from
  another machine or through a web fetch tool.
- **Dependabot's own pull requests** have been closed in favour of one hand-made update (#14)
  when several arrived together and conflicted. A grouped update is fine to redo by hand.

## Open questions

1. Does the Launch Library mirror go in this Worker or in a second one?
2. Is a paid Plus tier still the plan, and as a subscription or a one-off purchase?
3. Which domain will carry Email Routing for the health emails?
4. Is an outside heartbeat monitor wanted, so a stopped cron is noticed?
