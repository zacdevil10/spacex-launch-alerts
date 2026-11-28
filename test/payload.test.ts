import { describe, expect, it } from "vitest";
import newDateSample from "../samples/new_date.json";
import reminderSample from "../samples/reminder.json";
import scrubSample from "../samples/scrub.json";
import { changePayload, PAYLOAD_VERSION, toIso } from "../src/payload";
import { at, launch } from "./helpers";

describe("changePayload", () => {
  it("matches the documented scrub sample", () => {
    const payload = changePayload(
      {
        type: "scrub",
        launch: launch({ id: scrubSample.launch_id, name: scrubSample.name, net: "2026-11-30T04:15:00Z" }),
        oldNet: "2026-11-29T04:39:00Z",
      },
      at("2026-11-29T04:14:00Z"),
    );
    expect({ ...payload, sent_at: toIso(payload.sent_at) }).toEqual(scrubSample);
  });

  it("uses only string values, as FCM data requires", () => {
    const payload = changePayload({ type: "new_date", launch: launch(), oldNet: "2026-11-30T12:00:00Z" }, Date.now());
    for (const value of Object.values(payload)) expect(typeof value).toBe("string");
  });
});

describe("samples", () => {
  it("all carry the current version and the shared fields", () => {
    for (const sample of [scrubSample, newDateSample, reminderSample]) {
      expect(sample.v).toBe(String(PAYLOAD_VERSION));
      expect(Object.keys(sample)).toEqual(expect.arrayContaining(["v", "type", "launch_id", "name", "net", "sent_at"]));
    }
    expect(reminderSample).not.toHaveProperty("old_net");
  });
});
