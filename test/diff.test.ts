import { describe, expect, it } from "vitest";
import { detectChanges } from "../src/diff";
import type { Launch } from "../src/model";
import { at, DAY, HOUR, launch, MINUTE, shifted } from "./helpers";

const NET = "2026-12-01T12:00:00Z";

function changesFor(before: Launch, after: Launch, now: number) {
  return detectChanges(new Map([[before.id, before]]), [after], now).map((c) => c.type);
}

describe("detectChanges", () => {
  it("finds nothing for a launch seen for the first time", () => {
    expect(detectChanges(new Map(), [launch()], at(NET) - DAY)).toEqual([]);
  });

  it("finds nothing when nothing changed", () => {
    expect(changesFor(launch(), launch(), at(NET) - HOUR)).toEqual([]);
  });

  it("calls a slip of a day, an hour before launch, a scrub", () => {
    expect(changesFor(launch(), launch({ net: shifted(NET, DAY) }), at(NET) - HOUR)).toEqual(["scrub"]);
  });

  it("calls a slip after T-0 passed without a launch a scrub", () => {
    expect(changesFor(launch(), launch({ net: shifted(NET, DAY) }), at(NET) + 10 * MINUTE)).toEqual(["scrub"]);
  });

  it("calls a slip after a hold a scrub, however far off the old time was", () => {
    const held = launch({ status: 5, net: shifted(NET, 2 * DAY) });
    expect(changesFor(held, launch({ status: 2, net: shifted(NET, 3 * DAY) }), at(NET))).toEqual(["scrub"]);
  });

  it("calls a slip days ahead a new date", () => {
    expect(changesFor(launch(), launch({ net: shifted(NET, 2 * DAY) }), at(NET) - 3 * DAY)).toEqual(["new_date"]);
  });

  it("calls a launch moving earlier a new date, not a scrub", () => {
    expect(changesFor(launch(), launch({ net: shifted(NET, -2 * HOUR) }), at(NET) - 3 * HOUR)).toEqual(["new_date"]);
  });

  it("calls a launch getting a firm time inside two weeks a new date", () => {
    const vague = launch({ netPrecision: 7, net: "2026-12-31T00:00:00Z" });
    const firm = launch({ netPrecision: 1, net: "2026-12-10T14:00:00Z" });
    expect(changesFor(vague, firm, at("2026-12-01T00:00:00Z"))).toEqual(["new_date"]);
  });

  it("stays quiet about far-off and vague moves", () => {
    const now = at("2026-12-01T00:00:00Z");
    const farFirm = launch({ net: "2027-02-01T12:00:00Z" });
    expect(changesFor(farFirm, launch({ net: "2027-02-03T12:00:00Z" }), now)).toEqual([]);
    const vague = launch({ netPrecision: 7, net: "2026-12-31T00:00:00Z" });
    expect(changesFor(vague, launch({ netPrecision: 7, net: "2027-01-31T00:00:00Z" }), now)).toEqual([]);
  });

  it("records holds and small shifts as Plus-only changes", () => {
    expect(changesFor(launch(), launch({ status: 5 }), at(NET) - 10 * MINUTE)).toEqual(["hold"]);
    expect(changesFor(launch(), launch({ net: shifted(NET, 20 * MINUTE) }), at(NET) - HOUR)).toEqual(["small_shift"]);
  });

  it("reports a hold and a scrub together", () => {
    expect(changesFor(launch(), launch({ status: 5, net: shifted(NET, DAY) }), at(NET) - 10 * MINUTE)).toEqual([
      "hold",
      "scrub",
    ]);
  });

  it("ignores launches that have lifted off or finished", () => {
    expect(changesFor(launch(), launch({ status: 6, net: shifted(NET, 2 * MINUTE) }), at(NET))).toEqual([]);
    expect(changesFor(launch(), launch({ status: 3, net: shifted(NET, 2 * HOUR) }), at(NET))).toEqual([]);
  });

  it("carries the old time", () => {
    const [change] = detectChanges(
      new Map([["launch-1", launch()]]),
      [launch({ net: shifted(NET, DAY) })],
      at(NET) - HOUR,
    );
    expect(change.oldNet).toBe(NET);
    expect(change.launch.net).toBe("2026-12-02T12:00:00Z");
  });
});
