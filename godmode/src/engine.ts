import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { JudgeModel } from "./config.ts";
import { VERDICT_SCHEMA } from "./judgePrompt.ts";
import type { Rpc } from "./rpc.ts";

export const JUDGE_TAG = "godmode-judge";

export interface ShellThread {
  id: string;
  projectId: string;
  title: string;
  tags: string[];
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
  pendingRuntimeRequest: { id: string; kind: string; userOnly?: boolean } | null;
}
interface WireProject {
  id: string;
  workspaceRoot: string;
}
type ShellItem =
  | { kind: "snapshot"; snapshot: { threads: WireThread[]; projects: WireProject[] } }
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

export async function discoverOrigin(home: string): Promise<string> {
  const file = join(home, "userdata", "server-runtime.json");
  const { origin } = JSON.parse(await readFile(file, "utf8")) as { origin?: unknown };
  if (typeof origin !== "string") throw new Error(`No engine address in ${file}`);
  return origin;
}

export async function issueToken(
  run: (cmd: string, args: string[]) => Promise<string>,
): Promise<{ token: string; expiresAt: string }> {
  const output = await run("t3", [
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

const toShellThread = (thread: WireThread): ShellThread => ({
  id: thread.id,
  projectId: thread.projectId,
  title: thread.title,
  tags: thread.tags ?? [],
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
            threads.clear();
            for (const thread of item.snapshot.threads) threads.set(thread.id, thread);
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
