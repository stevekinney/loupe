/**
 * Routing cases for `claude plugin eval`: the ui-rules skill must load for interface work and stay out of
 * everything else. Each case becomes `plugins/loupe/evals/<name>/case.yaml`.
 */
export type RoutingCase = { name: string; shouldLoad: boolean; prompt: string };

export const routingCases: RoutingCase[] = [
  {
    name: "loads-settings-card",
    shouldLoad: true,
    prompt:
      "Add a settings card component with a Save button and a Cancel link. Write it as a single HTML file with its CSS.",
  },
  {
    name: "loads-dialog-focus",
    shouldLoad: true,
    prompt:
      "Write a modal dialog in plain HTML, CSS and JavaScript that opens from a button, closes on Escape, and puts focus back where it was.",
  },
  {
    name: "loads-responsive-table",
    shouldLoad: true,
    prompt:
      "Write the CSS for a pricing comparison table that has to work on a 375px-wide phone screen.",
  },
  {
    name: "loads-empty-state-copy",
    shouldLoad: true,
    prompt:
      "Write the empty state, the loading message and the error message copy for an invoices list in a billing app.",
  },
  {
    name: "loads-card-motion",
    shouldLoad: true,
    prompt:
      "Add a hover effect and a fade-in entrance animation to the product cards on a shop's grid page. Write the CSS.",
  },
  {
    name: "skips-sql-migration",
    shouldLoad: false,
    prompt:
      "Write a PostgreSQL migration that adds a nullable archived_at timestamp column to the orders table and an index on it.",
  },
  {
    name: "skips-log-rotation",
    shouldLoad: false,
    prompt:
      "Write a bash script that compresses log files older than seven days in /var/log/myapp and deletes ones older than thirty.",
  },
  {
    name: "skips-retry-logic",
    shouldLoad: false,
    prompt:
      "Write a TypeScript function that wraps fetch with exponential backoff retries for 502, 503 and 504 responses.",
  },
  {
    name: "skips-git-question",
    shouldLoad: false,
    prompt:
      "What is the difference between git rebase and git merge, and when should I use each?",
  },
  {
    name: "skips-readme-typo",
    shouldLoad: false,
    prompt:
      "Fix the spelling in this sentence for a README: 'This libary recieves events and seperates them by type.'",
  },
];

const quote = (text: string) => JSON.stringify(text);

export function renderRoutingCase(routingCase: RoutingCase): string {
  const bounds = routingCase.shouldLoad
    ? "    min: 1"
    : "    min: 0\n    max: 0";
  return `schema_version: "1.1"
name: ${routingCase.name}
description: ${quote(routingCase.shouldLoad ? "Interface work: ui-rules must load." : "Not interface work: ui-rules must not load.")}
tags: [routing]
runs: 1
execution:
  max_turns: 6
  allowed_tools: [Read, Glob, Grep, Skill]
  prompt: ${quote(routingCase.prompt)}
graders:
  - name: ui-rules-${routingCase.shouldLoad ? "loaded" : "not-loaded"}
    type: tool_used
    tool: Skill
    input_match: '"skill"\\s*:\\s*"(?:[\\w-]+:)?ui-rules"'
${bounds}
`;
}
