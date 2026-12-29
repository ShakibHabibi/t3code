import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// The watcher reads and writes the same files: keep these in step with godmode/src.
const JudgeModel = Schema.Struct({
  instanceId: Schema.NonEmptyString,
  model: Schema.NonEmptyString,
  options: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.NonEmptyString,
        value: Schema.Union([Schema.String, Schema.Boolean]),
      }),
    ),
  ),
});
const ThreadConfig = Schema.Struct({
  enabled: Schema.Boolean,
  criteria: Schema.String,
  answerQuestions: Schema.optionalKey(Schema.Boolean),
});
const GodModeConfig = Schema.Struct({
  version: Schema.Literal(1),
  judge: Schema.NullOr(JudgeModel),
  onViolation: Schema.Literals(["wait", "decline"]),
  answerQuestions: Schema.Boolean,
  generalCriteria: Schema.String,
  threads: Schema.Record(Schema.String, ThreadConfig),
});
export type GodModeConfig = typeof GodModeConfig.Type;
export type ThreadConfig = typeof ThreadConfig.Type;

const GodModeLogLine = Schema.Struct({
  at: Schema.String,
  threadId: Schema.String,
  requestId: Schema.String,
  kind: Schema.String,
  prompt: Schema.String,
  action: Schema.Literals(["accepted", "declined", "left-for-user", "answered", "error"]),
  verdict: Schema.optionalKey(Schema.Literals(["APPROVE", "DECLINE", "UNSURE"])),
  reason: Schema.String,
});
export type GodModeLogLine = typeof GodModeLogLine.Type;

const GodModeStatus = Schema.Struct({
  pid: Schema.Int.check(Schema.isGreaterThan(1)),
  startedAt: Schema.String,
  heartbeatAt: Schema.String,
  version: Schema.String,
  connected: Schema.Boolean,
  lastError: Schema.optionalKey(Schema.String),
  idleStoppedAt: Schema.optionalKey(Schema.String),
});
export type GodModeStatus = typeof GodModeStatus.Type;

export const DEFAULT_CONFIG: GodModeConfig = {
  version: 1,
  judge: null,
  onViolation: "wait",
  answerQuestions: false,
  generalCriteria: "",
  threads: {},
};
const NEW_THREAD: ThreadConfig = { enabled: false, criteria: "" };

const decodeObject = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeConfig = Schema.decodeUnknownOption(GodModeConfig, { onExcessProperty: "error" });

/** Null for anything the watcher would not accept either. */
export function parseConfig(text: string): GodModeConfig | null {
  return decodeObject(text).pipe(
    Option.filter((value) => value.version === 1),
    Option.flatMap((value) => decodeConfig({ ...DEFAULT_CONFIG, ...value })),
    Option.getOrNull,
  );
}

const decodeStatus = Schema.decodeUnknownOption(Schema.fromJsonString(GodModeStatus));
export const parseStatus = (text: string) => Option.getOrNull(decodeStatus(text));

const decodeLogLine = Schema.decodeUnknownOption(Schema.fromJsonString(GodModeLogLine));
export const parseLog = (text: string): GodModeLogLine[] =>
  text.split("\n").flatMap((line) => Option.toArray(decodeLogLine(line)));

export const threadConfig = (config: GodModeConfig, threadId: string): ThreadConfig =>
  Object.hasOwn(config.threads, threadId) ? config.threads[threadId]! : NEW_THREAD;

export function setThread(
  config: GodModeConfig,
  threadId: string,
  patch: { [Key in keyof ThreadConfig]?: ThreadConfig[Key] | undefined },
): GodModeConfig {
  const { answerQuestions, ...rest } = { ...threadConfig(config, threadId), ...patch };
  const thread = {
    enabled: rest.enabled ?? false,
    criteria: rest.criteria ?? "",
    ...(answerQuestions === undefined ? {} : { answerQuestions }),
  };
  return { ...config, threads: { ...config.threads, [threadId]: thread } };
}

export function canEnable(
  config: GodModeConfig,
  threadId: string,
): { ok: true } | { ok: false; why: "no-judge-model" } {
  const hasCriteria = `${config.generalCriteria}${threadConfig(config, threadId).criteria}`.trim();
  return hasCriteria && config.judge === null ? { ok: false, why: "no-judge-model" } : { ok: true };
}
