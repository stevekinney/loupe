/** The shape of one file in the corpus's results folder. It describes private screens, so it never leaves the corpus. */
export const grades = ["yes", "partly", "no"] as const;
export type Grade = (typeof grades)[number];

export type Usage = { inputTokens: number; outputTokens: number; billedCost?: number };

export type Finished = { finished: true; text: string; model: string };
export type Unfinished = { finished: false; reason: string };

/** What the judge says about one review as a whole. */
export type Sound = { verdict: string; findings: number; sound: number };

export type PageReview = {
  page: string;
  answer: Finished | Unfinished;
  sound: Sound | null;
};

export type CaseGrade = {
  case: string;
  /** Null when the review or its judge did not finish. It is never counted as a miss. */
  named: Grade | null;
  note: string;
};

export type Run = {
  pages: PageReview[];
  grades: CaseGrade[];
  accepted: PageReview[];
};

export type Result = {
  version: 1;
  setup: {
    name: string;
    model: string;
    effort: string;
    provider?: string;
    allowReviewerRetention?: boolean;
    /** The reviewer's whole brief and the message sent with the images, so a result can be repeated. */
    brief: string;
    task: string;
    /** The design rules the pages were held to as well, when there were any. */
    rules?: string;
    pageRules?: Record<string, string>;
    /** The pages asked for, when it was not all of them. */
    only?: string[];
  };
  judge: { model: string; effort: string; promptVersion: string };
  /** Set when any of its reviews or grades came through OpenRouter. `setup.model` and `judge.model` say which models answered. */
  route?: "openrouter";
  judgeRoute?: "anthropic" | "openrouter";
  set: "december" | "held-out";
  startedAt: string;
  runs: Run[];
  usage: { reviewer: Usage; judge: Usage };
  /** Dollars at list price, or null where the host doesn't say. */
  cost: number | null;
  costs?: { reviewer: number | null; judge: number | null };
};

export const countNamed = (run: Run) => ({
  yes: run.grades.filter((one) => one.named === "yes").length,
  partly: run.grades.filter((one) => one.named === "partly").length,
  no: run.grades.filter((one) => one.named === "no").length,
  unfinished: run.grades.filter((one) => one.named === null).length,
});
