import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, readFile, readlink } from "node:fs/promises";
import { basename, delimiter, join } from "node:path";
import type { JudgeModel } from "./config.ts";
import { VERDICT_SCHEMA } from "./judgePrompt.ts";
import type { Rpc } from "./rpc.ts";

export const JUDGE_TAG = "godmode-judge";

export interface ShellThread {
  id: string;
  projectId: string;
  title: string;
  tags: string[];
  /** False while it waits for the user, because that can take for ever. */
  working: boolean;
  pending: { id: string; kind: string; userOnly: boolean } | null;
}
export interface PendingRequest {
  requestId: string;
  kind: string;
  prompt: string;
  reason: string;
  supportsFeedback: boolean;
  questions?: { id: string; allowsFreeText: boolean }[];
  cwd: string | null;
  projectPath: string | null;
  worktreePath: string | null;
  provider: string;
}
export interface Response {
  decision?: "accept" | "decline";
  feedback?: string;
  answers?: Record<string, string>;
}

interface WireThread {
  id: string;
  projectId: string;
  title: string;
  tags?: string[];
  pendingRuntimeRequest: {
    id: string;
    kind: string;
    userOnly?: boolean;
    blocking?: boolean;
  } | null;
  status?: string;
  /** Leaves out a run that Stop holds in the queue. Older engines do not send it. */
  activityRunStatus?: string | null;
  pendingBackgroundTasks?: { kind: string; awaited?: boolean; needsUserAction?: boolean }[];
  limitRecovery?: { autoResume: boolean } | null;
}
interface WireProject {
  id: string;
  workspaceRoot: string;
}
type ShellItem =
  | {
      kind: "snapshot";
      snapshot: { threads: WireThread[]; projects: WireProject[] };
      /** Present when the snapshot only adds project details. Its thread list means nothing. */
      resolvedRepositoryIdentityRoots?: string[];
    }
  | { kind: "thread.updated"; thread: WireThread }
  | { kind: "thread.patched"; threadId: string; patch: Partial<WireThread> }
  | { kind: "thread.removed"; threadId: string }
  | { kind: "project.updated"; project: WireProject }
  | { kind: "snapshot-required" };
interface WireProjection {
  thread: { projectId: string; worktreePath: string | null; providerInstanceId: string };
  runs: { status: string; output?: { value: unknown } }[];
  runtimeRequests: {
    id: string;
    kind: string;
    status: string;
    responseCapability: { supportsFeedback?: boolean };
  }[];
  turnItems: {
    type: string;
    text?: string;
    requestId?: string;
    prompt?: string;
    reason?: string;
    questions?: { id: string; question: string; allowCustomAnswer?: boolean }[];
  }[];
}

const ALREADY_ANSWERED = /Runtime request \S+ is (resolved|expired|cancelled)\./;

export const t3Home = (homeDir: string, env: NodeJS.ProcessEnv) =>
  env.T3CODE_HOME || join(homeDir, ".t3");

const runtimeFile = (home: string) => join(home, "userdata", "server-runtime.json");
const readRuntime = async (home: string) =>
  JSON.parse(await readFile(runtimeFile(home), "utf8")) as Record<string, unknown>;

export async function discoverOrigin(home: string): Promise<string> {
  const { origin } = await readRuntime(home);
  if (typeof origin !== "string") throw new Error(`No engine address in ${runtimeFile(home)}`);
  return origin;
}

/**
 * Prefers the copy that the engine itself runs: T3 installs that on a remote machine without
 * putting it on the PATH, and another version could change the engine's database.
 */
export async function findT3(
  homeDir: string,
  home: string,
  env: NodeJS.ProcessEnv,
  proc = "/proc",
): Promise<string> {
  const { pid, serverVersion }: Record<string, unknown> = await readRuntime(home).catch(() => ({}));
  const program = await readlink(join(proc, String(pid), "exe")).catch(() => "");
  const candidates = [
    ...(basename(program) === "t3" ? [program] : []),
    ...(typeof serverVersion === "string"
      ? [join(home, "runtime", "versions", serverVersion, "t3")]
      : []),
    ...(env.PATH ?? "")
      .split(delimiter)
      .filter(Boolean)
      .map((folder) => join(folder, "t3")),
    join(homeDir, ".local", "bin", "t3"),
    join(home, "bin", "t3"),
  ];
  for (const candidate of candidates) {
    const isRunnable = await access(candidate, constants.X_OK).then(
      () => true,
      () => false,
    );
    if (isRunnable) return candidate;
  }
  throw new Error("Could not find the t3 command on this machine.");
}

export async function issueToken(
  run: (cmd: string, args: string[]) => Promise<string>,
  t3: string,
): Promise<{ token: string; expiresAt: string }> {
  const output = await run(t3, [
    "auth",
    "session",
    "issue",
    "--scope",
    "orchestration:read",
    "--scope",
    "orchestration:operate",
    "--label",
    "godmode",
    "--json",
  ]);
  try {
    const { token, expiresAt } = JSON.parse(output) as Record<string, unknown>;
    if (typeof token === "string" && typeof expiresAt === "string") return { token, expiresAt };
  } catch {
    // A JSON error quotes its input, which can hold the token.
  }
  throw new Error("Could not read the answer of `t3 auth session issue`.");
}

const ACTIVE_RUN = new Set(["preparing", "starting", "running", "waiting"]);

function isWorking(thread: WireThread): boolean {
  const pending = thread.pendingRuntimeRequest;
  if (pending && pending.blocking !== false) return false;
  const run = thread.activityRunStatus === undefined ? thread.status : thread.activityRunStatus;
  return (
    ACTIVE_RUN.has(run ?? "") ||
    thread.limitRecovery?.autoResume === true ||
    // Any other task can be a dev server that the agent left on.
    (thread.pendingBackgroundTasks ?? []).some(
      (task) => (task.kind === "subagent" || task.awaited) && !task.needsUserAction,
    )
  );
}

const toShellThread = (thread: WireThread): ShellThread => ({
  id: thread.id,
  projectId: thread.projectId,
  title: thread.title,
  tags: thread.tags ?? [],
  working: isWorking(thread),
  pending: thread.pendingRuntimeRequest && {
    id: thread.pendingRuntimeRequest.id,
    kind: thread.pendingRuntimeRequest.kind,
    userOnly: thread.pendingRuntimeRequest.userOnly === true,
  },
});

export type Engine = ReturnType<typeof createEngine>;

export function createEngine(rpc: Rpc) {
  const projectRoots = new Map<string, string>();
  const dispatch = (command: Record<string, unknown>) =>
    rpc.call("orchestration.dispatchCommand", { commandId: randomUUID(), ...command });
  const getProjection = async (threadId: string) =>
    (await rpc.call("orchestration.getThreadProjection", { threadId })) as WireProjection;

  return {
    onClose: rpc.onClose,

    watchShell(onChange: (threads: ShellThread[]) => void): () => void {
      const threads = new Map<string, WireThread>();
      let cancel = () => {};
      const apply = (item: ShellItem) => {
        switch (item.kind) {
          case "snapshot":
            if (item.resolvedRepositoryIdentityRoots === undefined) {
              threads.clear();
              for (const thread of item.snapshot.threads) threads.set(thread.id, thread);
            }
            for (const project of item.snapshot.projects)
              projectRoots.set(project.id, project.workspaceRoot);
            break;
          case "thread.updated":
            threads.set(item.thread.id, item.thread);
            break;
          case "thread.patched": {
            const thread = threads.get(item.threadId);
            if (thread) threads.set(item.threadId, { ...thread, ...item.patch });
            break;
          }
          case "thread.removed":
            threads.delete(item.threadId);
            break;
          case "project.updated":
            projectRoots.set(item.project.id, item.project.workspaceRoot);
            return;
          case "snapshot-required":
            cancel();
            subscribe();
            return;
          default:
            return;
        }
        onChange([...threads.values()].map(toShellThread));
      };
      const subscribe = () => {
        cancel = rpc.stream("orchestration.subscribeShell", {}, (item) => apply(item as ShellItem));
      };
      subscribe();
      return () => cancel();
    },

    async pendingFor(threadId: string): Promise<PendingRequest[]> {
      const projection = await getProjection(threadId);
      const { projectId, worktreePath, providerInstanceId } = projection.thread;
      const projectPath = projectRoots.get(projectId) ?? null;
      return projection.runtimeRequests
        .filter((request) => request.status === "pending")
        .map((request) => {
          const card = projection.turnItems.find((item) => item.requestId === request.id);
          const questions = card?.questions;
          return {
            requestId: request.id,
            kind: request.kind,
            prompt: card?.prompt ?? questions?.map((q) => q.question).join("\n") ?? "",
            reason: card?.reason ?? "",
            supportsFeedback: request.responseCapability.supportsFeedback === true,
            ...(questions && {
              questions: questions.map((q) => ({
                id: q.id,
                allowsFreeText: q.allowCustomAnswer !== false,
              })),
            }),
            cwd: worktreePath ?? projectPath,
            projectPath,
            worktreePath,
            provider: providerInstanceId,
          };
        });
    },

    async respond(
      threadId: string,
      requestId: string,
      body: Response,
    ): Promise<"ok" | "already-resolved"> {
      try {
        await dispatch({ type: "runtime-request.respond", threadId, requestId, ...body });
        return "ok";
      } catch (error) {
        if (ALREADY_ANSWERED.test(String(error))) return "already-resolved";
        throw error;
      }
    },

    async startJudge(threadId: string, model: JudgeModel, text: string): Promise<void> {
      const origin = { createdBy: "user", creationSource: "web" };
      const { projectId } = (await rpc.call("projects.ensureScratch", {})) as { projectId: string };
      await dispatch({
        type: "thread.create",
        ...origin,
        threadId,
        projectId,
        title: "God mode judge",
        modelSelection: model,
        runtimeMode: "approval-required",
        // In default mode Claude can run a harmless-looking command without asking.
        interactionMode: "plan",
        branch: null,
        worktreePath: null,
      });
      await dispatch({ type: "thread.tag.set", threadId, tag: JUDGE_TAG, tagged: true });
      await dispatch({
        type: "message.dispatch",
        ...origin,
        threadId,
        messageId: randomUUID(),
        text,
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        outputSchema: VERDICT_SCHEMA,
      });
    },

    async judgeResult(threadId: string): Promise<{ status: string; output: unknown }> {
      const { runs, turnItems } = await getProjection(threadId);
      const run = runs.at(-1);
      const lastMessage = turnItems.findLast((item) => item.type === "assistant_message");
      return {
        status: run?.status ?? "pending",
        output: run?.output ? run.output.value : (lastMessage?.text ?? null),
      };
    },

    async deleteThread(threadId: string): Promise<void> {
      await dispatch({ type: "thread.delete", threadId });
    },
  };
}
