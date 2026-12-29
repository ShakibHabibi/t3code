import type { GodModeConfig, JudgeModel } from "./config.ts";
import { afterVerdict, firstStep } from "./decide.ts";
import { JUDGE_TAG, type Engine, type PendingRequest, type Response } from "./engine.ts";
import type { GodModeLogLine, Store } from "./files.ts";
import type { JudgeEngine } from "./judge.ts";
import type { JudgeInput, Judgement } from "./judgePrompt.ts";
import { ProtocolMismatchError } from "./rpc.ts";

export type WatchedEngine = JudgeEngine &
  Pick<Engine, "watchShell" | "pendingFor" | "respond" | "onClose">;

export interface WatcherDeps {
  store: Pick<Store, "config" | "onConfigChange" | "log" | "status">;
  connect(): Promise<WatchedEngine>;
  judge(engine: JudgeEngine, model: JudgeModel | null, input: JudgeInput): Promise<Judgement>;
  /** How long it stays with nothing to do. 0 means for ever. */
  idleMinutes: number;
  now(): Date;
  sleep(ms: number): Promise<void>;
}

const FIRST_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 60_000;
const RESCAN_MS = 10_000;
const IDLE_CHECK_MS = 10_000;
const CARD_TRIES = 5;
const CARD_WAIT_MS = 500;
const RETRY_WAITS_MS = [2000, 10_000, 30_000];

type Outcome = Pick<GodModeLogLine, "action" | "reason" | "verdict"> & { send?: Response };

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Everything that can change the decision for one thread. */
const settingsFor = (config: GodModeConfig, threadId: string) =>
  JSON.stringify([
    config.judge,
    config.onViolation,
    config.answerQuestions,
    config.generalCriteria,
    Object.hasOwn(config.threads, threadId) ? config.threads[threadId] : null,
  ]);

/** The agent's own reason is a claim, so it cannot stand in for the prompt. */
const isCardMissing = (request: PendingRequest) =>
  request.kind === "user_input" ? !request.questions : !request.prompt;

/** Resolves when there was nothing to do for `idleMinutes`. Then the process must end. */
export async function runWatcher(deps: WatcherDeps): Promise<void> {
  const { store } = deps;
  /** Request id to the settings it was handled under. A change of settings opens it again. */
  const handled = new Map<string, string>();
  let backoff = FIRST_BACKOFF_MS;
  let scan = () => {};
  let isWorking = () => false;
  // Counts checks and not time, because a computer that slept was not idle.
  let idleChecks = 0;
  store.onConfigChange(() => {
    idleChecks = 0;
    scan();
  });
  const idle = new Promise<void>((resolve) => {
    if (deps.idleMinutes === 0) return;
    const timer = setInterval(() => {
      idleChecks = isWorking() ? 0 : idleChecks + 1;
      if (idleChecks * IDLE_CHECK_MS < deps.idleMinutes * 60_000) return;
      clearInterval(timer);
      store.status({ idleStoppedAt: deps.now().toISOString(), lastError: undefined });
      resolve();
    }, IDLE_CHECK_MS);
  });

  const watch = (engine: WatchedEngine) =>
    new Promise<string>((resolve) => {
      let closed = false;
      let threads: Parameters<Parameters<WatchedEngine["watchShell"]>[0]>[0] = [];
      const busy = new Set<string>();
      const retries = new Map<string, number>();

      const decide = async (
        threadId: string,
        first: PendingRequest,
        canRetry: boolean,
      ): Promise<Outcome | null> => {
        const thread = threads.find((t) => t.id === threadId);
        if (!thread) return null;
        const step = firstStep(store.config(), {
          threadId,
          requestId: first.requestId,
          kind: first.kind,
          isJudgeThread: thread.tags.includes(JUDGE_TAG),
          userOnly: thread.pending?.id === first.requestId && thread.pending.userOnly,
          question: {
            allowsFreeText:
              !!first.questions?.length && first.questions.every((q) => q.allowsFreeText),
          },
        });
        switch (step.do) {
          case "accept":
            return { action: "accepted", reason: "No criteria", send: { decision: "accept" } };
          case "decline-judge-thread":
            return {
              action: "declined",
              reason: "A judge may not act",
              send: { decision: "decline" },
            };
          case "answer":
            return {
              action: "answered",
              reason: step.text,
              send: {
                answers: Object.fromEntries(first.questions!.map((q) => [q.id, step.text])),
              },
            };
          case "leave":
            return { action: "left-for-user", reason: step.why };
          case "judge": {
            const config = store.config();
            const judgement: Judgement = isCardMissing(first)
              ? { verdict: "UNSURE", reason: "The request came without a text to judge" }
              : await deps.judge(engine, config.judge, { criteria: step.criteria, ...first });
            const { verdict, reason } = judgement;
            if (judgement.failed && canRetry) throw new Error(reason);
            const next = afterVerdict(config, verdict);
            if (next.do === "leave")
              return { action: "left-for-user", verdict, reason: reason || next.why };
            if (next.do === "accept")
              return { action: "accepted", verdict, reason, send: { decision: "accept" } };
            const feedback = `God mode declined this: ${reason}`;
            return {
              action: "declined",
              verdict,
              reason,
              send: { decision: "decline", ...(first.supportsFeedback && { feedback }) },
            };
          }
        }
      };

      const withCard = async (threadId: string, request: PendingRequest) => {
        let latest: PendingRequest | undefined = request;
        for (let i = 0; i < CARD_TRIES && latest && isCardMissing(latest); i++) {
          await deps.sleep(CARD_WAIT_MS);
          latest = (await engine.pendingFor(threadId)).find(
            (r) => r.requestId === request.requestId,
          );
        }
        return latest;
      };

      const handle = async (threadId: string, found: PendingRequest) => {
        const settings = settingsFor(store.config(), threadId);
        const isStale = () => closed || settingsFor(store.config(), threadId) !== settings;
        const log = (outcome: Outcome, prompt: string) => {
          handled.set(found.requestId, settings);
          const { send: _send, ...line } = outcome;
          store.log({
            at: deps.now().toISOString(),
            threadId,
            requestId: found.requestId,
            kind: found.kind,
            prompt,
            ...line,
          });
        };
        const tried = retries.get(found.requestId) ?? 0;
        const retryWait = RETRY_WAITS_MS[tried];
        try {
          const request = await withCard(threadId, found);
          if (!request) return;
          const outcome = await decide(threadId, request, retryWait !== undefined);
          if (!outcome || isStale()) return;
          const result = outcome.send
            ? await engine.respond(threadId, found.requestId, outcome.send)
            : "ok";
          log(
            result === "ok"
              ? outcome
              : {
                  action: "left-for-user",
                  reason: "Already answered elsewhere, or by an earlier try",
                },
            request.prompt,
          );
        } catch (error) {
          if (closed) return;
          if (retryWait === undefined) {
            log({ action: "error", reason: messageOf(error) }, found.prompt);
            return;
          }
          retries.set(found.requestId, tried + 1);
          await deps.sleep(retryWait);
        }
      };

      const isEnabled = (threadId: string) => {
        const { threads: settings } = store.config();
        return Object.hasOwn(settings, threadId) && settings[threadId]!.enabled;
      };
      const needsWork = (thread: (typeof threads)[number]) =>
        thread.pending !== null && (thread.tags.includes(JUDGE_TAG) || isEnabled(thread.id));
      const isHandled = (threadId: string, requestId: string) =>
        handled.get(requestId) === settingsFor(store.config(), threadId);

      const visit = async (threadId: string) => {
        if (busy.has(threadId)) return;
        busy.add(threadId);
        try {
          for (;;) {
            const open = await engine.pendingFor(threadId);
            const thread = threads.find((t) => t.id === threadId);
            if (closed || !thread || !needsWork(thread)) return;
            const next = open.find((request) => !isHandled(threadId, request.requestId));
            if (!next) return;
            await handle(threadId, next);
          }
        } catch (error) {
          if (!closed) store.status({ lastError: messageOf(error) });
        } finally {
          busy.delete(threadId);
        }
      };

      scan = () => {
        for (const thread of threads)
          if (needsWork(thread) && !isHandled(thread.id, thread.pending!.id)) void visit(thread.id);
      };
      isWorking = () => threads.some((thread) => thread.working && isEnabled(thread.id));
      const rescan = setInterval(() => {
        // The shell shows one pending request per thread, so a second one can hide behind it.
        for (const thread of threads) if (needsWork(thread)) void visit(thread.id);
      }, RESCAN_MS);

      engine.onClose((why) => {
        closed = true;
        scan = () => {};
        isWorking = () => false;
        clearInterval(rescan);
        resolve(why);
      });
      engine.watchShell((next) => {
        backoff = FIRST_BACKOFF_MS;
        threads = next;
        scan();
      });
    });

  const keepConnected = async () => {
    for (;;) {
      let why: string;
      try {
        const engine = await deps.connect();
        store.status({
          connected: true,
          lastError: undefined,
        });
        why = await watch(engine);
      } catch (error) {
        why = messageOf(error);
        if (error instanceof ProtocolMismatchError) {
          store.status({ connected: false, lastError: why });
          throw error;
        }
      }
      store.status({ connected: false, lastError: why });
      const pause = backoff;
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
      await deps.sleep(pause);
    }
  };
  await Promise.race([keepConnected(), idle]);
}
