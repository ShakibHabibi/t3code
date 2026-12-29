import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createEngine,
  discoverOrigin,
  findT3,
  issueToken,
  t3Home,
  type ShellThread,
} from "./engine.ts";
import type { Rpc } from "./rpc.ts";

type Obj = Record<string, unknown>;
let calls: { tag: string; payload: Obj }[];
let answer: (tag: string, payload: Obj) => unknown;
let streams: { emit: (item: unknown) => void; cancelled: boolean }[];
let engine: ReturnType<typeof createEngine>;
const payloads = () => calls.map((c) => c.payload);
const projection = (value: Obj) => {
  answer = () => ({ thread: { projectId: "p1", worktreePath: null }, runs: [], ...value });
};
const req = (id: string, status: string, extra: Obj = {}) => ({
  id,
  status,
  kind: "command",
  responseCapability: { type: "live", providerSessionId: "s" },
  ...extra,
});
const card = (requestId: string, extra: Obj) => ({ type: "approval_request", requestId, ...extra });
const shellThread = (id: string, extra: Obj = {}) => ({
  id,
  projectId: "p1",
  title: id,
  pendingRuntimeRequest: null,
  ...extra,
});

beforeEach(() => {
  calls = [];
  streams = [];
  answer = () => ({ sequence: 1 });
  const rpc: Rpc = {
    call: async (tag, payload) => {
      calls.push({ tag, payload: payload as Obj });
      return answer(tag, payload as Obj);
    },
    stream: (_tag, _payload, onItem) => {
      const stream = { emit: onItem, cancelled: false };
      streams.push(stream);
      return () => void (stream.cancelled = true);
    },
    onClose: () => {},
    close: () => {},
  };
  engine = createEngine(rpc);
});

it.each(["resolved", "expired", "cancelled"])(
  "maps a request that is already %s to already-resolved",
  async (status) => {
    answer = () => {
      throw new Error(`Runtime request r1 is ${status}.`);
    };
    await expect(engine.respond("t1", "r1", { decision: "accept" })).resolves.toBe(
      "already-resolved",
    );
  },
);
it("passes on any other failure", async () => {
  answer = () => {
    throw new Error("Runtime request r1 was not found.");
  };
  await expect(engine.respond("t1", "r1", { decision: "accept" })).rejects.toThrow(/not found/);
});
it("sends a fresh commandId on each respond", async () => {
  await engine.respond("t1", "r1", { decision: "accept" });
  await engine.respond("t1", "r2", { decision: "accept" });
  expect(payloads()[0]!.commandId).not.toBe(payloads()[1]!.commandId);
  expect(payloads()[0]).toMatchObject({
    type: "runtime-request.respond",
    threadId: "t1",
    requestId: "r1",
    decision: "accept",
  });
});
it("joins requests to their cards and keeps only pending ones", async () => {
  projection({
    runtimeRequests: [req("r1", "pending"), req("r2", "resolved")],
    turnItems: [card("r1", { prompt: "rm -rf /tmp/x", reason: "cleanup" })],
  });
  expect(await engine.pendingFor("t1")).toEqual([
    expect.objectContaining({ requestId: "r1", prompt: "rm -rf /tmp/x", reason: "cleanup" }),
  ]);
});
it("returns an empty prompt when the card has not arrived yet", async () => {
  projection({ runtimeRequests: [req("r1", "pending")], turnItems: [] });
  expect((await engine.pendingFor("t1"))[0]!.prompt).toBe("");
});
it("reports feedback support only when the engine says so", async () => {
  const capability = { type: "live", supportsFeedback: true };
  projection({
    runtimeRequests: [
      req("r1", "pending", { responseCapability: capability }),
      req("r2", "pending"),
    ],
    turnItems: [],
  });
  expect((await engine.pendingFor("t1")).map((p) => p.supportsFeedback)).toEqual([true, false]);
});
it("reads free-text support for each question", async () => {
  projection({
    runtimeRequests: [req("r1", "pending", { kind: "user_input" })],
    turnItems: [
      {
        type: "user_input_request",
        requestId: "r1",
        questions: [
          { id: "q1", question: "Which?" },
          { id: "q2", question: "Sure?", allowCustomAnswer: false },
        ],
      },
    ],
  });
  const [pending] = await engine.pendingFor("t1");
  expect(pending!.questions).toEqual([
    { id: "q1", allowsFreeText: true },
    { id: "q2", allowsFreeText: false },
  ]);
  expect(pending!.prompt).toBe("Which?\nSure?");
});
it("takes the folder from the worktree, else from the project", async () => {
  engine.watchShell(() => {});
  streams[0]!.emit({
    kind: "snapshot",
    snapshot: { threads: [], projects: [{ id: "p1", workspaceRoot: "/code/app" }] },
  });
  projection({ runtimeRequests: [req("r1", "pending")], turnItems: [] });
  expect((await engine.pendingFor("t1"))[0]!.cwd).toBe("/code/app");
  projection({
    thread: { projectId: "p1", worktreePath: "/code/wt" },
    runtimeRequests: [req("r1", "pending")],
    turnItems: [],
  });
  expect((await engine.pendingFor("t1"))[0]!.cwd).toBe("/code/wt");
});

it("follows the thread list through snapshot, update, patch and removal", () => {
  let threads: ShellThread[] = [];
  engine.watchShell((list) => void (threads = list));
  const { emit } = streams[0]!;
  emit({
    kind: "snapshot",
    snapshot: { projects: [], threads: [shellThread("a"), shellThread("b")] },
  });
  expect(threads.map((t) => t.id)).toEqual(["a", "b"]);
  const pendingRuntimeRequest = { id: "r1", kind: "command", userOnly: true };
  emit({ kind: "thread.patched", threadId: "a", patch: { pendingRuntimeRequest } });
  expect(threads[0]).toEqual({
    id: "a",
    projectId: "p1",
    title: "a",
    tags: [],
    pending: { id: "r1", kind: "command", userOnly: true },
    working: false,
  });
  emit({ kind: "thread.updated", thread: shellThread("b", { tags: ["godmode-judge"] }) });
  expect(threads[1]!.tags).toEqual(["godmode-judge"]);
  emit({ kind: "thread.removed", threadId: "a" });
  expect(threads.map((t) => t.id)).toEqual(["b"]);
});
it("keeps the threads when a snapshot only adds project details", () => {
  let threads: ShellThread[] = [];
  engine.watchShell((list) => void (threads = list));
  const { emit } = streams[0]!;
  emit({ kind: "snapshot", snapshot: { projects: [], threads: [shellThread("a")] } });
  emit({
    kind: "snapshot",
    snapshot: { projects: [{ id: "p1", workspaceRoot: "/code/app" }], threads: [] },
    resolvedRepositoryIdentityRoots: ["/code/app"],
  });
  expect(threads.map((t) => t.id)).toEqual(["a"]);
});
it.each<[boolean, string, Obj]>([
  [false, "no run", { activityRunStatus: null, status: "completed" }],
  [true, "a run", { activityRunStatus: "running", status: "running" }],
  [true, "a run on an engine that does not name the activity", { status: "waiting" }],
  [false, "a queued run that Stop holds", { activityRunStatus: null, status: "queued" }],
  [
    false,
    "a prompt that waits for the user",
    { activityRunStatus: "waiting", pendingRuntimeRequest: { id: "r", kind: "command" } },
  ],
  [
    true,
    "a question that the run works past",
    {
      activityRunStatus: "running",
      pendingRuntimeRequest: { id: "r", kind: "user_input", blocking: false },
    },
  ],
  [true, "a subagent", { status: "completed", pendingBackgroundTasks: [{ kind: "subagent" }] }],
  [
    true,
    "a command the agent waits for",
    { status: "completed", pendingBackgroundTasks: [{ kind: "command", awaited: true }] },
  ],
  [
    false,
    "a dev server the agent left on",
    { status: "completed", pendingBackgroundTasks: [{ kind: "command" }] },
  ],
  [
    true,
    "a usage limit it resumes after",
    { status: "failed", limitRecovery: { autoResume: true } },
  ],
  [false, "a usage limit it stops at", { status: "failed", limitRecovery: { autoResume: false } }],
])("says working=%s for %s", (working, _case, extra) => {
  let threads: ShellThread[] = [];
  engine.watchShell((list) => void (threads = list));
  streams[0]!.emit({
    kind: "snapshot",
    snapshot: { projects: [], threads: [shellThread("a", extra)] },
  });
  expect(threads[0]!.working).toBe(working);
});
it("subscribes again when the engine asks for a new snapshot", () => {
  engine.watchShell(() => {});
  streams[0]!.emit({ kind: "snapshot-required" });
  expect(streams).toHaveLength(2);
  expect(streams[0]!.cancelled).toBe(true);
});

it("finds the engine under T3CODE_HOME or the home folder", async () => {
  const home = mkdtempSync(join(tmpdir(), "godmode-"));
  try {
    for (const [root, origin] of [
      [join(home, ".t3"), "http://127.0.0.1:1"],
      [join(home, "custom"), "http://127.0.0.1:2"],
    ] as const) {
      mkdirSync(join(root, "userdata"), { recursive: true });
      writeFileSync(join(root, "userdata/server-runtime.json"), JSON.stringify({ origin }));
    }
    expect(await discoverOrigin(t3Home(home, {}))).toBe("http://127.0.0.1:1");
    expect(await discoverOrigin(join(home, "custom"))).toBe("http://127.0.0.1:2");
  } finally {
    rmSync(home, { recursive: true });
  }
});
it("names one data folder for both the engine file and the t3 command", () => {
  expect(t3Home("/home/me", {})).toBe("/home/me/.t3");
  expect(t3Home("/home/me", { T3CODE_HOME: "/data/t3" })).toBe("/data/t3");
});
it("asks for a token with only the two scopes it needs", async () => {
  const runs: string[] = [];
  const token = await issueToken(async (cmd, args) => {
    runs.push([cmd, ...args].join(" "));
    return JSON.stringify({ token: "secret", expiresAt: "2027-01-01T00:00:00Z", other: 1 });
  }, "/opt/t3");
  expect(runs).toEqual([
    "/opt/t3 auth session issue --scope orchestration:read --scope orchestration:operate --label godmode --json",
  ]);
  expect(token).toEqual({ token: "secret", expiresAt: "2027-01-01T00:00:00Z" });
});
it("does not repeat the command output when the token cannot be read", async () => {
  await expect(issueToken(async () => "{ secret-ish", "t3")).rejects.toThrow(/^(?!.*secret-ish)/);
});

it("starts a judge in plan mode and tags it before it can act", async () => {
  answer = (tag) => (tag === "projects.ensureScratch" ? { projectId: "scratch" } : {});
  await engine.startJudge("j1", { instanceId: "codex", model: "small" }, "message");
  expect(calls.map((c) => c.payload.type ?? c.tag)).toEqual([
    "projects.ensureScratch",
    "thread.create",
    "thread.tag.set",
    "message.dispatch",
  ]);
  expect(payloads()[1]).toMatchObject({
    threadId: "j1",
    projectId: "scratch",
    modelSelection: { instanceId: "codex", model: "small" },
    runtimeMode: "approval-required",
    interactionMode: "plan",
  });
  expect(payloads()[2]).toMatchObject({ threadId: "j1", tag: "godmode-judge", tagged: true });
  expect(payloads()[3]).toMatchObject({ threadId: "j1", text: "message" });
});
it("reads the structured output of a judge, else its last message", async () => {
  projection({
    runs: [{ status: "completed", output: { value: { verdict: "APPROVE" } } }],
    turnItems: [],
  });
  expect(await engine.judgeResult("j1")).toEqual({
    status: "completed",
    output: { verdict: "APPROVE" },
  });
  projection({
    runs: [{ status: "completed" }],
    turnItems: [
      { type: "assistant_message", text: "thinking" },
      { type: "assistant_message", text: "DECLINE: no" },
    ],
  });
  expect((await engine.judgeResult("j1")).output).toBe("DECLINE: no");
  projection({ runs: [], turnItems: [] });
  expect(await engine.judgeResult("j1")).toEqual({ status: "pending", output: null });
});

describe("the t3 command", () => {
  let home: string;
  const add = (path: string) => {
    const file = join(home, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "", { mode: 0o755 });
    return file;
  };
  const find = () => findT3(home, join(home, ".t3"), { PATH: `:${join(home, "bin")}` });
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "godmode-"));
  });
  afterEach(() => rmSync(home, { recursive: true }));

  it("is the version that the engine runs, not a newer one or the one on the PATH", async () => {
    add("bin/t3");
    add(".t3/runtime/versions/0.1.18/t3");
    const running = add(".t3/runtime/versions/0.1.16/t3");
    mkdirSync(join(home, ".t3/userdata"));
    writeFileSync(
      join(home, ".t3/userdata/server-runtime.json"),
      JSON.stringify({ origin: "http://127.0.0.1:1", serverVersion: "0.1.16" }),
    );
    expect(await find()).toBe(running);
  });
  it("is the program of the running engine, wherever that is", async () => {
    add(".t3/runtime/versions/0.1.16/t3");
    mkdirSync(join(home, ".t3/userdata"));
    writeFileSync(
      join(home, ".t3/userdata/server-runtime.json"),
      JSON.stringify({ pid: 42, serverVersion: "0.1.16" }),
    );
    mkdirSync(join(home, "proc/42"), { recursive: true });
    const link = join(home, "proc/42/exe");
    const elsewhere = add("elsewhere/t3");
    symlinkSync(elsewhere, link);
    const findNow = () => findT3(home, join(home, ".t3"), {}, join(home, "proc"));
    expect(await findNow()).toBe(elsewhere);
    rmSync(link);
    symlinkSync(add("elsewhere/node"), link);
    expect(await findNow()).toBe(join(home, ".t3/runtime/versions/0.1.16/t3"));
  });
  it("can be on the PATH or in a folder that T3 installs to", async () => {
    await expect(find()).rejects.toThrow(/t3 command/);
    const desktop = add(".t3/bin/t3");
    expect(await find()).toBe(desktop);
    const installer = add(".local/bin/t3");
    expect(await find()).toBe(installer);
    const onPath = add("bin/t3");
    expect(await find()).toBe(onPath);
  });
});
