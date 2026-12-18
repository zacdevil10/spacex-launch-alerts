import { describe, expect, it } from "vitest";
import { dueReminders } from "../src/reminders";
import { at, launch, MINUTE } from "./helpers";

const NET = "2026-12-01T12:00:00Z";
const ids = (now: number, l = launch()) => dueReminders([l], now).map((x) => x.id);

describe("dueReminders", () => {
  it("is due from 60 minutes before launch, for 5 minutes", () => {
    expect(ids(at(NET) - 61 * MINUTE)).toEqual([]);
    expect(ids(at(NET) - 60 * MINUTE)).toEqual(["launch-1"]);
    expect(ids(at(NET) - 56 * MINUTE)).toEqual(["launch-1"]);
    expect(ids(at(NET) - 55 * MINUTE)).toEqual([]);
  });

  it("needs the launch to be Go with a time to the minute", () => {
    const now = at(NET) - 60 * MINUTE;
    expect(ids(now, launch({ status: 8 }))).toEqual([]); // TBC
    expect(ids(now, launch({ status: 5 }))).toEqual([]); // Hold
    expect(ids(now, launch({ netPrecision: 2 }))).toEqual([]); // to the hour
    expect(ids(now, launch({ netPrecision: 0 }))).toEqual(["launch-1"]); // to the second
  });
});
