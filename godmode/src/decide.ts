import type { GodModeConfig } from "./config.ts";

export const FIXED_ANSWER = "The user is away. Use your best judgement and continue.";

const PERMISSION_KINDS: ReadonlySet<string> = new Set([
  "command",
  "file-read",
  "file-change",
  "permission",
  "mcp-elicitation",
]);

export type Verdict = "APPROVE" | "DECLINE" | "UNSURE";
export interface Pending {
  threadId: string;
  requestId: string;
  kind: string;
  isJudgeThread: boolean;
  userOnly: boolean;
  question?: { allowsFreeText: boolean };
}
export type Step =
  | { do: "accept" }
  | { do: "judge"; criteria: string }
  | { do: "answer"; text: string }
  | { do: "decline-judge-thread" }
  | { do: "leave"; why: string };

export function firstStep(config: GodModeConfig, p: Pending): Step {
  if (p.isJudgeThread) return { do: "decline-judge-thread" };
  const thread = Object.hasOwn(config.threads, p.threadId) ? config.threads[p.threadId] : undefined;
  if (!thread?.enabled) return { do: "leave", why: "God mode is off for this session" };
  if (p.userOnly) return { do: "leave", why: "Only the user can answer this request" };

  if (p.kind === "user_input") {
    if (!(thread.answerQuestions ?? config.answerQuestions))
      return { do: "leave", why: "Answering agent questions is off" };
    if (!p.question?.allowsFreeText)
      return { do: "leave", why: "The question does not accept free text" };
    return { do: "answer", text: FIXED_ANSWER };
  }
  if (!PERMISSION_KINDS.has(p.kind))
    return { do: "leave", why: `God mode does not answer "${p.kind}" requests` };

  const criteria = [config.generalCriteria, thread.criteria]
    .map((text) => text.trim())
    .filter(Boolean)
    .join("\n");
  if (!criteria) return { do: "accept" };
  if (config.judge === null) return { do: "leave", why: "Criteria are set but no judge model is" };
  return { do: "judge", criteria };
}

export function afterVerdict(
  config: GodModeConfig,
  verdict: Verdict,
): { do: "accept" } | { do: "decline" } | { do: "leave"; why: string } {
  if (verdict === "APPROVE") return { do: "accept" };
  if (config.onViolation === "decline") return { do: "decline" };
  return {
    do: "leave",
    why: verdict === "DECLINE" ? "Breaks the criteria" : "The judge is unsure",
  };
}
