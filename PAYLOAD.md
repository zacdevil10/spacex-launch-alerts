# Alert payload, version 1

Every alert is an FCM **data-only** message with Android priority `high`, sent to a topic. The
app builds the notification itself, so it can use the phone's time zone and clock format and
apply quiet hours. All values are strings, because FCM data values must be.

| Field | Types | Meaning |
| --- | --- | --- |
| `v` | all | Payload version, `"1"`. The app drops any version it doesn't know. |
| `type` | all | `reminder`, `scrub` or `new_date`. The app ignores types it doesn't know. |
| `launch_id` | all | Launch Library launch id. The app opens this launch when the alert is tapped. |
| `name` | all | Launch name as Launch Library gives it, for example `Falcon 9 Block 5 \| USSF-380`. |
| `net` | all | Launch time, ISO 8601 UTC with no milliseconds, for example `2026-11-29T04:39:00Z`. |
| `old_net` | `scrub`, `new_date` | Launch time before the change, same format. |
| `sent_at` | all | When the Worker sent it, same format. |

`samples/` holds one example of each type. The app keeps copies of these as test fixtures, so
change both repos together.

## Types

- **`reminder`**: the launch is an hour away (T-1h). Sent to `all-t1h`. Expires at `net`, so it is
  never delivered late.
- **`scrub`**: the launch moved later while on hold or within 3 hours of its old time. Sent to
  `all-changes`. Expires after 6 hours.
- **`new_date`**: the launch moved by an hour or more, the old or new time is within 14 days, and
  the new time is known to the hour or better. Sent to `all-changes`. Expires after 6 hours.

Staging sends the same messages to `staging-all-t1h` and `staging-all-changes`. `POST /test`
sends a sample to the staging topics with `launch_id` set to `test-launch`, which matches no real
launch, so the app should open its launch list for it. With `launch=next` it uses a real stored
launch instead.

## Changing the format

Adding a field the app can ignore keeps `v` the same. Removing a field, renaming one, or changing
what one means bumps `v`, and the Worker must keep sending the old version until app versions that
only understand it are no longer in use.
