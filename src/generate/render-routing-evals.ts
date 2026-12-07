/**
 * Routing cases for `claude plugin eval`: each skill must load for the work it covers and stay out of everything
 * else. Each case becomes `plugins/loupe/evals/<name>/case.yaml`.
 */
export type RoutingSkill = "ui-rules" | "ui-verify";

export type RoutingCase = {
  name: string;
  skill: RoutingSkill;
  shouldLoad: boolean;
  prompt: string;
};

const uiRulesCases: Omit<RoutingCase, "skill">[] = [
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
    name: "loads-design-new-screen",
    shouldLoad: true,
    prompt:
      "Design and build a team members page for our admin app: a list of people with their roles, and a way to invite someone new.",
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

const uiVerifyCases: Omit<RoutingCase, "skill">[] = [
  {
    name: "verify-loads-settings-done",
    shouldLoad: true,
    prompt:
      "I've finished building the new account settings page; it's running at http://localhost:3000/settings. Check it over and report back whether it's ready for review.",
  },
  {
    name: "verify-loads-looks-wrong",
    shouldLoad: true,
    prompt:
      "The Save button on the checkout page sits about 4px too low on my phone, even though it looked fine when you said you'd fixed it. What's going on?",
  },
  {
    name: "verify-loads-before-publishing",
    shouldLoad: true,
    prompt:
      "Before we publish the pricing page prototype to the team, make sure it actually renders properly at phone and desktop widths and tell me what you checked.",
  },
  {
    name: "verify-loads-fix-confirmed",
    shouldLoad: true,
    prompt:
      "You changed the sidebar CSS to stop the nav labels overflowing. Confirm the fix actually works on the dashboard at http://localhost:5173 before I merge it.",
  },
  {
    name: "verify-loads-ready-for-review",
    shouldLoad: true,
    prompt:
      "The redesigned onboarding flow is done on this branch. Is it ready to hand to the design reviewer? Show me the evidence.",
  },
  {
    name: "verify-loads-review-existing-page",
    shouldLoad: true,
    prompt:
      "I didn't change anything, but the team page at http://localhost:3000/team has always looked off to me. Review it and tell me what's wrong with it.",
  },
  {
    name: "verify-loads-probe-page",
    shouldLoad: true,
    prompt:
      "Probe http://localhost:3000/settings against the forms and focus rules and give me the pass and fail list. I don't need screenshots.",
  },
  {
    name: "verify-skips-write-css",
    shouldLoad: false,
    prompt:
      "Write the CSS for a two-column product card grid that collapses to one column below 600px.",
  },
  {
    name: "verify-skips-api-tests",
    shouldLoad: false,
    prompt:
      "I've finished the new /orders API endpoint. Write integration tests for its 200, 400 and 404 responses.",
  },
  {
    name: "verify-skips-sql-migration",
    shouldLoad: false,
    prompt:
      "Write a PostgreSQL migration that adds a nullable archived_at timestamp column to the orders table and an index on it.",
  },
  {
    name: "verify-skips-css-question",
    shouldLoad: false,
    prompt: "What's the difference between CSS grid's auto-fit and auto-fill?",
  },
  {
    name: "verify-skips-error-copy",
    shouldLoad: false,
    prompt:
      "Write the error message copy for a failed card payment in a checkout form.",
  },
];

export const routingCases: RoutingCase[] = [
  ...uiRulesCases.map((routingCase) => ({
    ...routingCase,
    skill: "ui-rules" as const,
  })),
  ...uiVerifyCases.map((routingCase) => ({
    ...routingCase,
    skill: "ui-verify" as const,
  })),
];

const quote = (text: string) => JSON.stringify(text);

export function renderRoutingCase(routingCase: RoutingCase): string {
  const { skill, shouldLoad } = routingCase;
  const bounds = shouldLoad ? "    min: 1" : "    min: 0\n    max: 0";
  return `schema_version: "1.1"
name: ${routingCase.name}
description: ${quote(shouldLoad ? `In scope: ${skill} must load.` : `Out of scope: ${skill} must not load.`)}
tags: [routing, ${skill}]
runs: 1
execution:
  max_turns: 6
  allowed_tools: [Read, Glob, Grep, Skill]
  prompt: ${quote(routingCase.prompt)}
graders:
  - name: ${skill}-${shouldLoad ? "loaded" : "not-loaded"}
    type: tool_used
    tool: Skill
    input_match: '"skill"\\s*:\\s*"(?:[\\w-]+:)?${skill}"'
${bounds}
`;
}
