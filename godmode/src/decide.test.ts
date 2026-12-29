import { expect, it } from "vitest";
import { DEFAULT_CONFIG, type GodModeConfig } from "./config.ts";
import { afterVerdict, firstStep, type Pending } from "./decide.ts";

const on = (criteria = "", extra = {}): GodModeConfig => ({
  ...DEFAULT_CONFIG,
  threads: { t1: { enabled: true, criteria, ...extra } },
});
const prompt = (o: Partial<Pending> = {}): Pending => ({
  threadId: "t1",
  requestId: "r1",
  kind: "command",
  isJudgeThread: false,
  userOnly: false,
  ...o,
});

it("leaves threads that are off or unknown", () => {
  expect(firstStep(DEFAULT_CONFIG, prompt()).do).toBe("leave");
  expect(firstStep(on("", { enabled: false }), prompt()).do).toBe("leave");
  expect(firstStep(on(), prompt({ threadId: "toString" })).do).toBe("leave");
});
it("accepts with no criteria at all", () => {
  expect(firstStep(on(), prompt())).toEqual({ do: "accept" });
  expect(firstStep({ ...on("  "), generalCriteria: "\n" }, prompt())).toEqual({ do: "accept" });
});
it("judges with general plus session criteria", () => {
  const c = {
    ...on("no force push"),
    generalCriteria: "never delete the database",
    judge: { instanceId: "claudeAgent", model: "m" },
  };
  expect(firstStep(c, prompt())).toEqual({
    do: "judge",
    criteria: "never delete the database\nno force push",
  });
});
it("leaves when criteria exist but no judge is set", () => {
  expect(firstStep(on("commits only"), prompt()).do).toBe("leave");
});
it.each(["command", "file-read", "file-change", "permission", "mcp-elicitation"])(
  "treats %s as a permission prompt",
  (kind) => {
    expect(firstStep(on(), prompt({ kind })).do).toBe("accept");
  },
);
it.each(["auth_refresh", "dynamic_tool_call", "something-new"])("leaves kind %s", (kind) => {
  expect(firstStep(on(), prompt({ kind })).do).toBe("leave");
});
it("leaves user-only requests such as secrets", () => {
  expect(firstStep(on(), prompt({ userOnly: true })).do).toBe("leave");
});
it("declines anything a judge thread asks for", () => {
  expect(firstStep(on(), prompt({ isJudgeThread: true }))).toEqual({ do: "decline-judge-thread" });
  expect(firstStep(DEFAULT_CONFIG, prompt({ isJudgeThread: true }))).toEqual({
    do: "decline-judge-thread",
  });
});
it("answers a question only when the setting is on and free text is allowed", () => {
  const q = (allowsFreeText: boolean) =>
    prompt({ kind: "user_input", question: { allowsFreeText } });
  expect(firstStep(on(), q(true)).do).toBe("leave");
  expect(firstStep({ ...on(), answerQuestions: true }, q(true))).toEqual({
    do: "answer",
    text: "The user is away. Use your best judgement and continue.",
  });
  expect(firstStep({ ...on(), answerQuestions: true }, q(false)).do).toBe("leave");
  expect(
    firstStep({ ...on("", { answerQuestions: false }), answerQuestions: true }, q(true)).do,
  ).toBe("leave");
  expect(firstStep(on("", { answerQuestions: true }), q(true)).do).toBe("answer");
});
it("maps verdicts by the violation setting", () => {
  const decline: GodModeConfig = { ...DEFAULT_CONFIG, onViolation: "decline" };
  expect(afterVerdict(DEFAULT_CONFIG, "APPROVE")).toEqual({ do: "accept" });
  expect(afterVerdict(DEFAULT_CONFIG, "DECLINE").do).toBe("leave");
  expect(afterVerdict(DEFAULT_CONFIG, "UNSURE").do).toBe("leave");
  expect(afterVerdict(decline, "DECLINE")).toEqual({ do: "decline" });
  expect(afterVerdict(decline, "UNSURE")).toEqual({ do: "decline" });
});
