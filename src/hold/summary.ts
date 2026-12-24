/**
 * What the hold's log says: how often a stop came with unreviewed interface work, how often the agent was sent
 * back, how long that cost, and how often a hand-off carried the report line. It is how the hold is judged when
 * its review date comes round.
 */
import { type HoldRow, holdsFile, readRows } from "./store";

const tally = <Key extends string>(rows: HoldRow[], key: (row: HoldRow) => Key | null) => {
  const counts = new Map<Key, number>();
  for (const row of rows) {
    const name = key(row);
    if (name !== null) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};

const section = (title: string, counts: [string, number][]) =>
  counts.length ? [title, ...counts.map(([name, count]) => `  ${name} ${count}`)] : [];

/** The value a share of the sorted values are at or below. */
const percentile = (sorted: number[], share: number) =>
  sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * share) - 1))] ?? 0;

const spread = (values: number[], share: number, name: string) => {
  const sorted = [...values].sort((a, b) => a - b);
  return `median ${Math.round(percentile(sorted, 0.5))}, ${name} ${Math.round(percentile(sorted, share))}`;
};

const unreviewed = new Set(["never-reviewed", "changed-after-review"]);
const isHold = (row: HoldRow) => row.outcome === "hold-first" || row.outcome === "hold-last";

/** The summary as lines of text. */
export function summary(home: string): string[] {
  const rows = readRows<HoldRow>(holdsFile(home)).filter((row) => row && typeof row.event === "string");
  if (rows.length === 0) return ["Nothing is logged yet."];
  const stops = rows.filter((row) => row.event === "stop");
  const publishes = rows.filter((row) => row.event === "publish");
  const errors = rows.filter((row) => row.event === "error");
  const lines = [
    `Loupe hold log: ${rows.length} rows, ${rows[0]!.at.slice(0, 10)} to ${rows.at(-1)!.at.slice(0, 10)}`,
    ...section("By event", tally(rows, (row) => row.event)),
    ...section("Stops by state", tally(stops, (row) => row.state)),
    ...section("Stops by host", tally(stops, (row) => row.host)),
    ...section("Stops by project", tally(stops, (row) => row.project ?? "(no project)")),
    ...section("Publishes by state", tally(publishes, (row) => row.state)),
  ];

  const held = stops.filter(isHold);
  const wouldHold = stops.filter((row) => row.would === "hold-first" || row.would === "hold-last");
  lines.push(
    `Stops held: ${held.length} (first ${held.filter((row) => row.outcome === "hold-first").length}, last ${held.filter((row) => row.outcome === "hold-last").length})`,
    `Stops that would have been held outside a live project: ${wouldHold.length} (first ${wouldHold.filter((row) => row.would === "hold-first").length}, last ${wouldHold.filter((row) => row.would === "hold-last").length})`,
    `Publishes refused: ${publishes.filter((row) => row.outcome === "refuse").length}; would have been refused outside a live project: ${publishes.filter((row) => row.would === "refuse").length}`,
    // Not held for, because the files in the folder do not hold it. Counted to say how much goes by this way.
    `Stops that left committed interface work on another branch: ${rows.filter((row) => row.event === "elsewhere").length}`,
  );

  const open = stops.filter((row) => unreviewed.has(row.state));
  const carried = open.filter((row) => row.reportLine).length;
  lines.push(
    open.length
      ? `Report line on stops with unreviewed changes: ${carried} of ${open.length} (${Math.round((carried / open.length) * 100)}%)`
      : "Report line on stops with unreviewed changes: no such stop yet",
  );

  // What a hold costs: the time until the same session next tries to stop.
  const gaps: number[] = [];
  for (const [index, row] of stops.entries()) {
    if (!isHold(row)) continue;
    const next = stops.slice(index + 1).find((later) => later.session === row.session && later.host === row.host);
    if (next) gaps.push((Date.parse(next.at) - Date.parse(row.at)) / 1000);
  }
  lines.push(
    gaps.length
      ? `Seconds from a hold to the next stop: ${spread(gaps, 0.9, "90th percentile")} (${gaps.length} measured)`
      : "Seconds from a hold to the next stop: none measured",
  );
  // A row for work left on another branch is written partway through a stop's run, and is not a run of its own.
  const times = rows
    .filter((row) => row.event !== "elsewhere")
    .map((row) => row.ms)
    .filter((ms) => typeof ms === "number");
  if (times.length) lines.push(`Milliseconds per run: ${spread(times, 0.95, "95th percentile")}`);
  lines.push(`Errors: ${errors.length}`);
  for (const [message, count] of tally(errors, (row) => row.error ?? "unknown").slice(0, 5)) lines.push(`  ${count} × ${message}`);
  return lines;
}
