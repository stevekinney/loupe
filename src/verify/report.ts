import type { Ledger, Readiness, VerificationRecord } from "./record";

export function environmentLine(record: VerificationRecord): string {
  const { environment, commit } = record;
  const revision = commit
    ? `${commit.sha.slice(0, 12)}${commit.dirty ? " with uncommitted changes" : ""}`
    : "no git commit";
  const served = Object.entries(environment.listeners)
    .map(([origin, listener]) =>
      listener.checked
        ? `${origin} served from ${listener.directory}`
        : `${origin} (serving checkout not verified)`,
    )
    .join("; ");
  return `${revision}; ${environment.platform} ${environment.architecture}; ${environment.runtime}; ${environment.browser}; ${served}; ${record.tier} tier`;
}

/** The Markdown report `check` prints and saves. */
export function renderReport(
  record: VerificationRecord,
  readiness: Readiness,
  ledger: Ledger,
  comparisons: string[] = [],
): string {
  const results = record.probes.flatMap((run) => run.rows);
  const rules = [...new Set(results.map((row) => row.id))].sort();
  const passed = new Set(results.filter((row) => row.status === "pass").map((row) => row.id));
  const inactive = rules.filter((id) =>
    results.every((row) => row.id !== id || row.status === "not-applicable"),
  );
  const lines = [
    `# UI verification: ${readiness.ready ? "ready for the recorded scope" : "not ready"}`,
    "",
    rules.length
      ? `${passed.size} of ${rules.length} ${rules.length === 1 ? "rule" : "rules"} passed on at least one capture. Rules run: ${rules.join(", ")}.`
      : "No automated probe results were recorded.",
    ...(inactive.length ? [`Inapplicable on every capture: ${inactive.join(", ")}.`] : []),
    "",
    `Environment: ${environmentLine(record)}`,
    "",
    "## Captures",
    "",
    "| Cell | Verdict | Note | Capture |",
    "| --- | --- | --- | --- |",
    ...record.cells.map((cell) => {
      const verdict = ledger.verdicts[cell.id];
      const slices = cell.slices?.length ? `, ${cell.slices.length} slices` : "";
      return `| ${cell.id} | ${verdict?.result ?? "unjudged"} | ${(verdict?.note ?? "").replaceAll("|", "\\|")} | ${cell.capture} (sha256 ${cell.sha256.slice(0, 12)}${slices}) |`;
    }),
    "",
  ];
  for (const cell of record.cells)
    if (cell.expected404)
      lines.push(`- ${cell.id} expected HTTP 404 at ${cell.url} and received ${cell.status ?? "no response"}.`, "");
  const stepped = record.cells.filter((cell) => cell.steps?.length);
  if (stepped.length) {
    lines.push("## Steps", "");
    for (const cell of stepped)
      lines.push(
        `- ${cell.id}: ${(cell.steps ?? []).map((step) => `\`${step.action}\`${step.ok ? "" : " (failed)"}`).join(", then ")}`,
      );
    lines.push("");
  }
  if (Object.keys(record.requiredProbes ?? {}).length) {
    lines.push("## Required probes", "");
    for (const [page, ids] of Object.entries(record.requiredProbes ?? {}))
      lines.push(`- ${page}: ${ids.join(", ")} must pass at every captured width and theme.`);
    lines.push("");
  }
  if (record.probes.length) {
    lines.push("## Probes", "");
    for (const run of record.probes) {
      const panels = record.cells.find((cell) => cell.id === run.cell)?.panels;
      const state = panels?.map((panel) => panel.label || `panel ${panel.index + 1}`).join(" / ");
      const counts = new Map<string, number>();
      for (const row of run.rows)
        counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
      lines.push(
        `- ${run.page}${state ? ` / ${state}` : ""} at ${run.width} px${run.theme ? ` (${run.theme})` : ""}: exit ${run.exitCode}, ${[...counts].map(([status, count]) => `${count} ${status}`).join(", ")}${run.scope ? `; scope: \`${run.scope}\`` : ""}`,
      );
    }
    lines.push("");
  }
  if (comparisons.length)
    lines.push("## Against the base", "", ...comparisons, "");
  lines.push("## Blockers", "");
  lines.push(
    ...(readiness.blockers.length
      ? readiness.blockers.map((blocker) => `- ${blocker}`)
      : ["None."]),
    "",
  );
  if (readiness.warmVerdicts.length)
    lines.push(
      "## Verdicts written after a reference was opened",
      "",
      ...readiness.warmVerdicts.map((id) => `- ${id}`),
      "",
    );
  lines.push("## Not verified", "");
  lines.push(
    ...(readiness.notVerified.length
      ? readiness.notVerified.map((item) => `- ${item}`)
      : ["None."]),
    "",
  );
  return lines.join("\n");
}
