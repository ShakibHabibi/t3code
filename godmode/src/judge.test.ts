import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { judge, type JudgeEngine } from "./judge.ts";

const model = { instanceId: "codex", model: "small" };
const input = {
  criteria: "Only git commit is allowed",
  kind: "command",
  prompt: "git commit",
  reason: "",
  projectPath: null,
  worktreePath: null,
  cwd: null,
  provider: "codex",
};
const never = () => new Promise<never>(() => {});
let created: string[];
let deleted: string[];
const engine = (extra: Partial<JudgeEngine> = {}): JudgeEngine => ({
  startJudge: async (threadId) => void created.push(threadId),
  judgeResult: async () => ({ status: "completed", output: { verdict: "APPROVE", reason: "ok" } }),
  deleteThread: async (threadId) => void deleted.push(threadId),
  ...extra,
});

beforeEach(() => {
  vi.useFakeTimers();
  created = [];
  deleted = [];
});
afterEach(() => void vi.useRealTimers());

it("returns the verdict of the judge thread", async () => {
  expect(await judge(engine(), model, input)).toEqual({ verdict: "APPROVE", reason: "ok" });
});
it("waits while the judge is still working", async () => {
  let reads = 0;
  const slow = engine({
    judgeResult: async () =>
      ++reads < 5
        ? { status: "running", output: { verdict: "APPROVE", reason: "too early" } }
        : { status: "completed", output: "DECLINE: no" },
  });
  const verdict = judge(slow, model, input);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await verdict).toEqual({ verdict: "DECLINE", reason: "no" });
});
it.each(["failed", "cancelled", "interrupted", "rolled_back"])(
  "is UNSURE when the run is %s, whatever it wrote",
  async (status) => {
    const e = engine({ judgeResult: async () => ({ status, output: "APPROVE" }) });
    expect(await judge(e, model, input)).toMatchObject({ verdict: "UNSURE", failed: true });
  },
);
it("is UNSURE when there is no model, and starts nothing", async () => {
  expect((await judge(engine(), null, input)).verdict).toBe("UNSURE");
  expect(created).toEqual([]);
});
it.each([
  ["cannot start", { startJudge: () => Promise.reject(new Error("signed out")) }],
  ["cannot be read", { judgeResult: () => Promise.reject(new Error("closed")) }],
])("is UNSURE and cleans up when the judge %s", async (_name, broken) => {
  expect(await judge(engine(broken), model, input)).toMatchObject({
    verdict: "UNSURE",
    failed: true,
  });
  expect(deleted).toHaveLength(1);
});
it.each([
  ["start", { startJudge: never }],
  ["read", { judgeResult: never }],
  ["finish", { judgeResult: async () => ({ status: "running", output: null }) }],
])("is UNSURE after 90 seconds when the judge does not %s", async (_name, hanging) => {
  const verdict = judge(engine(hanging), model, input);
  await vi.advanceTimersByTimeAsync(90_000);
  expect(await verdict).toEqual({
    verdict: "UNSURE",
    reason: expect.stringMatching(/90 seconds/),
    failed: true,
  });
  expect(deleted).toHaveLength(1);
});
it("deletes the thread it created, and a failed deletion does not change the verdict", async () => {
  await judge(engine(), model, input);
  expect(deleted).toEqual(created);
  const e = engine({ deleteThread: () => Promise.reject(new Error("x")) });
  expect((await judge(e, model, input)).verdict).toBe("APPROVE");
});
