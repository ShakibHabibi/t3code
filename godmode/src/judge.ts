import { randomUUID } from "node:crypto";
import type { JudgeModel } from "./config.ts";
import type { Engine } from "./engine.ts";
import { buildJudgeMessage, parseVerdict, type JudgeInput, type Judgement } from "./judgePrompt.ts";

export type JudgeEngine = Pick<Engine, "startJudge" | "judgeResult" | "deleteThread">;

const TIMEOUT_MS = 90_000;
const POLL_MS = 500;
const ENDED = new Set(["completed", "failed", "cancelled", "interrupted", "rolled_back"]);

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Never rejects. Anything other than a clear verdict is UNSURE. */
export async function judge(
  engine: JudgeEngine,
  model: JudgeModel | null,
  input: JudgeInput,
): Promise<Judgement> {
  if (model === null) return { verdict: "UNSURE", reason: "No judge model is set" };
  const threadId = randomUUID();
  let expired = false;

  const ask = async (): Promise<Judgement> => {
    await engine.startJudge(threadId, model, buildJudgeMessage(input));
    while (!expired) {
      const { status, output } = await engine.judgeResult(threadId);
      if (status === "completed") return parseVerdict(output);
      if (ENDED.has(status))
        return { verdict: "UNSURE", reason: `The judge run ${status}`, failed: true };
      await wait(POLL_MS);
    }
    return { verdict: "UNSURE", reason: "The judge took too long", failed: true };
  };

  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<Judgement>((resolve) => {
    timer = setTimeout(() => {
      expired = true;
      resolve({
        verdict: "UNSURE",
        reason: "The judge did not answer within 90 seconds",
        failed: true,
      });
    }, TIMEOUT_MS);
  });
  try {
    return await Promise.race([ask(), deadline]);
  } catch (error) {
    return {
      verdict: "UNSURE",
      reason: `The judge failed: ${String(error).slice(0, 300)}`,
      failed: true,
    };
  } finally {
    expired = true;
    clearTimeout(timer);
    engine.deleteThread(threadId).catch(() => {});
  }
}
