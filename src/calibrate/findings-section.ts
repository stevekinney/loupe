/**
 * The reviewer's Findings section, cut out of its report. The agent is told to write `4. **Findings**`, and Sonnet
 * answers with `## Findings`, `## 4. Findings` or `**4. Findings**`, so a heading is any line made of markers,
 * an optional number and the word alone. The section ends at the Show the person heading, or the end of the report.
 */
const heading = (title: string) =>
  new RegExp(`^[#*\\s\\d.]*${title}[*:\\s]*$`, "m");

export function findingsSection(report: string): string {
  const start = heading("Findings").exec(report);
  if (!start) return "";
  const rest = report.slice(start.index + start[0].length);
  const end = heading("Show the person").exec(rest);
  return end ? rest.slice(0, end.index) : rest;
}
