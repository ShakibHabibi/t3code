import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG, type GodModeConfig } from "./config.ts";
import type { PendingRequest, Response, ShellThread } from "./engine.ts";
import type { GodModeLogLine, GodModeStatus } from "./files.ts";
import type { Judgement } from "./judgePrompt.ts";
import { ProtocolMismatchError } from "./rpc.ts";
import { runWatcher, type WatchedEngine } from "./watcher.ts";

type FakeThread = ShellThread & { requests: PendingRequest[] };

let current: GodModeConfig;
let configListeners: (() => void)[];
let threads: FakeThread[];
let showThreads: ((threads: ShellThread[]) => void) | null;
let closeListener: ((why: string) => void) | null;
let connectAnswers: (() => Promise<WatchedEngine>)[];
let responses: [string, string, Response][];
let respondResult: () => Promise<"ok" | "already-resolved">;
let logged: GodModeLogLine[];
let lastStatus: Partial<GodModeStatus>;
let sleeps: number[];
let judgeCalls: { criteria: string; prompt: string }[];
let judgement: () => Promise<Judgement>;
let running: Promise<void> | null;

const settle = async () => {
  for (let i = 0; i < 100; i++) await Promise.resolve();
};
const engine: WatchedEngine = {
  watchShell: (onChange) => {
    showThreads = onChange;
    onChange(threads);
    return () => {};
  },
  onClose: (cb) => void (closeListener = cb),
  pendingFor: async (id) => threads.find((t) => t.id === id)?.requests ?? [],
  respond: async (threadId, requestId, body) => {
    if (showThreads === null) throw new Error("closed");
    responses.push([threadId, requestId, body]);
    return respondResult();
  },
  startJudge: async () => {},
  judgeResult: async () => ({ status: "completed", output: null }),
  deleteThread: async () => {},
};
const run = (idleMinutes = 30) => {
  running = runWatcher({
    store: {
      config: () => current,
      onConfigChange: (cb) => void configListeners.push(cb),
      log: (line) => void logged.push(line),
      status: (change) => void (lastStatus = { ...lastStatus, ...change }),
    },
    connect: () => (connectAnswers.shift() ?? (async () => engine))(),
    judge: (_engine, _model, input) => {
      judgeCalls.push(input);
      return judgement();
    },
    idleMinutes,
    now: () => new Date("2026-12-29T00:00:00Z"),
    sleep: (ms) => {
      sleeps.push(ms);
      return sleeps.length > 8 ? new Promise(() => {}) : Promise.resolve();
    },
  });
  return running;
};
const config = async (next: GodModeConfig) => {
  current = next;
  for (const listener of configListeners) listener();
  await settle();
};
const shell = async (next: FakeThread[]) => {
  threads = next;
  if (!running) void run();
  else showThreads?.(threads);
  await settle();
};
const drop = () => {
  showThreads = null;
  closeListener?.("The connection to the engine closed.");
};
const pending = (
  requestId: string,
  kind: string,
  extra: Partial<PendingRequest> = {},
): PendingRequest => ({
  requestId,
  kind,
  prompt: "ls",
  reason: "",
  supportsFeedback: false,
  cwd: null,
  projectPath: null,
  worktreePath: null,
  provider: "codex",
  ...extra,
});
const thread = (id: string, requests: PendingRequest[], extra: Partial<ShellThread> = {}) => ({
  id,
  projectId: "p",
  title: id,
  tags: [],
  working: false,
  pending: requests[0]
    ? { id: requests[0].requestId, kind: requests[0].kind, userOnly: false }
    : null,
  requests,
  ...extra,
});
const on = (criteria = ""): GodModeConfig => ({
  ...DEFAULT_CONFIG,
  threads: { t1: { enabled: true, criteria } },
});
const judged = (extra: Partial<GodModeConfig> = {}): GodModeConfig => ({
  ...on("commits only"),
  judge: { instanceId: "codex", model: "small" },
  ...extra,
});
const verdict = (v: Judgement["verdict"], reason: string) => {
  judgement = async () => ({ verdict: v, reason });
};
const command = (extra: Partial<PendingRequest> = {}) =>
  thread("t1", [pending("r1", "command", extra)]);

afterEach(() => void vi.useRealTimers());
beforeEach(() => {
  current = DEFAULT_CONFIG;
  configListeners = [];
  threads = [];
  showThreads = closeListener = running = null;
  connectAnswers = [];
  responses = [];
  respondResult = async () => "ok";
  logged = [];
  lastStatus = {};
  sleeps = [];
  judgeCalls = [];
  verdict("APPROVE", "ok");
});

it("accepts a pending prompt on a thread that is on with no criteria", async () => {
  current = on();
  await shell([command()]);
  expect(responses).toEqual([["t1", "r1", { decision: "accept" }]]);
  expect(logged).toEqual([
    expect.objectContaining({ action: "accepted", threadId: "t1", requestId: "r1", prompt: "ls" }),
  ]);
  expect(lastStatus.connected).toBe(true);
});
it("does nothing, and logs nothing, on a thread that is off", async () => {
  await shell([command()]);
  expect([responses, logged]).toEqual([[], []]);
});
it("handles each request once", async () => {
  current = on();
  await shell([command()]);
  await shell([command()]);
  expect(responses).toHaveLength(1);
});
it("handles every open request of a thread, one after the other", async () => {
  current = on();
  await shell([thread("t1", [pending("r1", "command"), pending("r2", "file-change")])]);
  expect(responses.map((r) => r[1])).toEqual(["r1", "r2"]);
});
it("sends the criteria and the prompt to the judge, and accepts on APPROVE", async () => {
  current = judged({ generalCriteria: "never push" });
  await shell([command({ prompt: "git commit" })]);
  expect(judgeCalls).toEqual([
    expect.objectContaining({ criteria: "never push\ncommits only", prompt: "git commit" }),
  ]);
  expect(responses[0]![2]).toEqual({ decision: "accept" });
  expect(logged[0]).toMatchObject({ action: "accepted", verdict: "APPROVE", reason: "ok" });
});
it.each(["DECLINE", "UNSURE"] as const)(
  "leaves and logs once when the verdict is %s and the setting is wait",
  async (v) => {
    current = judged();
    verdict(v, "not a commit");
    await shell([command()]);
    await shell([command()]);
    expect(responses).toHaveLength(0);
    expect(judgeCalls).toHaveLength(1);
    expect(logged).toEqual([
      expect.objectContaining({ action: "left-for-user", verdict: v, reason: "not a commit" }),
    ]);
  },
);
it.each([
  [true, { decision: "decline", feedback: "God mode declined this: not a commit" }],
  [false, { decision: "decline" }],
])("declines when that is the setting; feedback supported: %s", async (supportsFeedback, body) => {
  current = judged({ onViolation: "decline" });
  verdict("DECLINE", "not a commit");
  await shell([command({ supportsFeedback })]);
  expect(responses).toEqual([["t1", "r1", body]]);
  expect(logged[0]).toMatchObject({ action: "declined", verdict: "DECLINE" });
});
it("does not approve when criteria exist but no judge model does", async () => {
  current = on("commits only");
  await shell([command()]);
  expect(responses).toHaveLength(0);
  expect(logged[0]).toMatchObject({ action: "left-for-user" });
});
it("waits for the card before judging, up to 5 tries, then treats it as UNSURE", async () => {
  current = judged();
  await shell([command({ prompt: "" })]);
  expect(judgeCalls).toHaveLength(0);
  expect(sleeps).toHaveLength(5);
  expect(logged[0]).toMatchObject({ action: "left-for-user", verdict: "UNSURE" });
});
it("never answers on threads tagged godmode-judge except to decline", async () => {
  current = { ...on(), threads: { j1: { enabled: true, criteria: "" } } };
  await shell([thread("j1", [pending("r9", "command")], { tags: ["godmode-judge"] })]);
  expect(responses).toEqual([["j1", "r9", { decision: "decline" }]]);
});
it("treats already-resolved as normal", async () => {
  current = on();
  respondResult = async () => "already-resolved";
  await shell([command()]);
  await shell([command()]);
  expect(responses).toHaveLength(1);
  expect(logged).toEqual([
    expect.objectContaining({ action: "left-for-user", reason: expect.stringMatching(/already/i) }),
  ]);
});
it("never judges a request by the agent's reason alone", async () => {
  current = judged();
  await shell([
    thread("t1", [pending("r1", "file-change", { prompt: "", reason: "I only edit docs" })]),
  ]);
  expect([judgeCalls, responses]).toEqual([[], []]);
  expect(logged[0]).toMatchObject({ action: "left-for-user", verdict: "UNSURE" });
});
it("tries again when an answer fails once", async () => {
  current = on();
  let calls = 0;
  respondResult = async () => {
    if (++calls === 1) throw new Error("timeout");
    return "ok";
  };
  await shell([command()]);
  expect(responses).toHaveLength(2);
  expect(logged).toEqual([expect.objectContaining({ action: "accepted" })]);
});
it("asks the judge again when the judge itself fails, and declines nothing meanwhile", async () => {
  current = judged({ onViolation: "decline" });
  judgement = async () =>
    judgeCalls.length === 1
      ? { verdict: "UNSURE", reason: "The judge run failed", failed: true }
      : { verdict: "APPROVE", reason: "ok" };
  await shell([command()]);
  expect(judgeCalls).toHaveLength(2);
  expect(responses.map((r) => r[2])).toEqual([{ decision: "accept" }]);
});
it("follows the setting when the judge keeps failing", async () => {
  current = judged();
  judgement = async () => ({ verdict: "UNSURE", reason: "The judge run failed", failed: true });
  await shell([command()]);
  await shell([command()]);
  expect(judgeCalls).toHaveLength(4);
  expect(logged).toEqual([
    expect.objectContaining({ action: "left-for-user", reason: "The judge run failed" }),
  ]);
});
it("logs an answer that keeps failing once, and stops trying", async () => {
  current = on();
  respondResult = async () => Promise.reject(new Error("not resumable"));
  await shell([command()]);
  await shell([command()]);
  expect(responses).toHaveLength(4);
  expect(sleeps).toEqual([2000, 10_000, 30_000]);
  expect(logged).toEqual([
    expect.objectContaining({ action: "error", reason: expect.stringContaining("not resumable") }),
  ]);
});

const question = (allowsFreeText: boolean) =>
  thread("t1", [pending("r1", "user_input", { questions: [{ id: "q1", allowsFreeText }] })]);
it("answers a question with the fixed text when that is on", async () => {
  current = { ...on(), answerQuestions: true };
  await shell([question(true)]);
  expect(responses[0]![2]).toEqual({
    answers: { q1: "The user is away. Use your best judgement and continue." },
  });
  expect(logged[0]).toMatchObject({ action: "answered" });
});
it("leaves a question that takes no free text, or when answering is off", async () => {
  current = { ...on(), answerQuestions: true };
  await shell([question(false)]);
  await config(on());
  expect(responses).toHaveLength(0);
  expect(logged.every((line) => line.action === "left-for-user")).toBe(true);
});
it("leaves a request that only the user can answer", async () => {
  current = on();
  const userOnly = { id: "r1", kind: "command", userOnly: true };
  await shell([{ ...command(), pending: userOnly }]);
  expect(responses).toHaveLength(0);
});

it("handles a prompt when God mode is switched on after it appeared", async () => {
  await shell([command()]);
  expect(responses).toHaveLength(0);
  await config(on());
  expect(responses).toHaveLength(1);
});
it("judges a waiting prompt again only when its own settings change", async () => {
  current = judged();
  verdict("DECLINE", "no");
  await shell([command()]);
  await config({
    ...judged(),
    threads: { ...judged().threads, other: { enabled: true, criteria: "" } },
  });
  expect(judgeCalls).toHaveLength(1);
  verdict("APPROVE", "yes");
  await config({ ...judged(), threads: { t1: { enabled: true, criteria: "all fine" } } });
  expect(responses).toHaveLength(1);
});
it("drops an approval when God mode is switched off while the judge is thinking", async () => {
  current = judged();
  let finish!: (j: Judgement) => void;
  judgement = () => new Promise((resolve) => (finish = resolve));
  await shell([command()]);
  await config(DEFAULT_CONFIG);
  finish({ verdict: "APPROVE", reason: "ok" });
  await settle();
  expect([responses, logged]).toEqual([[], []]);
});

it("approves nothing while disconnected and reconnects with backoff", async () => {
  current = on();
  threads = [command()];
  connectAnswers = Array.from({ length: 9 }, () => () => Promise.reject(new Error("down")));
  void run();
  await settle();
  expect(responses).toHaveLength(0);
  expect(sleeps).toEqual([1000, 2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000, 60_000]);
  expect(lastStatus).toMatchObject({ connected: false, lastError: "down" });
});
it("picks up a prompt that appeared while the connection was down", async () => {
  current = on();
  await shell([]);
  threads = [command()];
  drop();
  await settle();
  expect(responses).toHaveLength(1);
  expect(lastStatus).toMatchObject({ connected: true, lastError: undefined });
});
it("judges again after a drop, and never declines because of one", async () => {
  current = judged({ onViolation: "decline" });
  let finish!: (j: Judgement) => void;
  judgement = () => new Promise((resolve) => (finish = resolve));
  await shell([command()]);
  drop();
  finish({ verdict: "UNSURE", reason: "The judge failed: closed" });
  await settle();
  expect(responses).toHaveLength(0);
  expect(judgeCalls).toHaveLength(2);
  finish({ verdict: "APPROVE", reason: "ok" });
  await settle();
  expect(responses.map((r) => r[2])).toEqual([{ decision: "accept" }]);
});
it("stops with a clear error on a protocol mismatch", async () => {
  connectAnswers = [() => Promise.reject(new ProtocolMismatchError())];
  await expect(run()).rejects.toThrow(/protocol/i);
  expect(lastStatus.lastError).toMatch(/protocol/i);
});

const MINUTE = 60_000;
const runIdle = async (idleMinutes = 30) => {
  vi.useFakeTimers();
  let stopped = false;
  void run(idleMinutes).then(() => (stopped = true));
  await settle();
  return async (minutes: number) => {
    await vi.advanceTimersByTimeAsync(minutes * MINUTE);
    return stopped;
  };
};
it("stops after 30 minutes in which no God mode thread worked, and says so", async () => {
  current = on();
  threads = [thread("t1", []), thread("t2", [], { working: true })];
  const after = await runIdle();
  expect(await after(29)).toBe(false);
  expect(await after(1)).toBe(true);
  expect(lastStatus).toMatchObject({
    idleStoppedAt: "2026-12-29T00:00:00.000Z",
    lastError: undefined,
  });
});
it("runs as long as a God mode thread works, and 30 minutes more", async () => {
  current = on();
  threads = [thread("t1", [], { working: true })];
  const after = await runIdle();
  expect(await after(600)).toBe(false);
  await shell([thread("t1", [])]);
  expect(await after(29)).toBe(false);
  expect(await after(1)).toBe(true);
});
it("starts the 30 minutes again when the settings change", async () => {
  const after = await runIdle();
  await after(29);
  await config(on());
  expect(await after(29)).toBe(false);
  expect(await after(1)).toBe(true);
});
it("stops when the engine is gone for 30 minutes, whatever its threads did before", async () => {
  current = on();
  threads = [thread("t1", [], { working: true })];
  const after = await runIdle();
  connectAnswers = Array.from({ length: 9 }, () => () => Promise.reject(new Error("down")));
  drop();
  expect(await after(29)).toBe(false);
  expect(await after(1)).toBe(true);
});
it("never stops by itself with 0 idle minutes", async () => {
  const after = await runIdle(0);
  expect(await after(600)).toBe(false);
});
