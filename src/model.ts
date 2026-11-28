/** Launch Library status ids. */
export const Status = {
  GO: 1,
  TBD: 2,
  SUCCESS: 3,
  FAILURE: 4,
  HOLD: 5,
  IN_FLIGHT: 6,
  PARTIAL_FAILURE: 7,
  TBC: 8,
} as const;

/** Launch Library net_precision ids. Lower is more precise. */
export const Precision = {
  SECOND: 0,
  MINUTE: 1,
  HOUR: 2,
} as const;

/** The fields of a launch this Worker watches. */
export interface Launch {
  id: string;
  name: string;
  /** ISO 8601 UTC, as Launch Library sends it. */
  net: string;
  /** Launch Library net_precision id, or null when it isn't given. */
  netPrecision: number | null;
  status: number;
  rocketConfigId: number | null;
}

/** Launches that have happened or are happening: nothing more to alert about. */
export function isFinished(launch: Pick<Launch, "status">): boolean {
  return (
    launch.status === Status.SUCCESS ||
    launch.status === Status.FAILURE ||
    launch.status === Status.PARTIAL_FAILURE ||
    launch.status === Status.IN_FLIGHT
  );
}

/** True when the launch time is known to the hour or better. */
export function hasFirmTime(launch: Pick<Launch, "netPrecision">, finest: number = Precision.HOUR): boolean {
  return launch.netPrecision !== null && launch.netPrecision <= finest;
}
