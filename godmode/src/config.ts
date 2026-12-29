export interface JudgeModel {
  instanceId: string;
  model: string;
  options?: { id: string; value: string | boolean }[];
}
export interface ThreadConfig {
  enabled: boolean;
  criteria: string;
  /** Absent means: follow the general setting. */
  answerQuestions?: boolean;
}
export interface GodModeConfig {
  version: 1;
  judge: JudgeModel | null;
  onViolation: "wait" | "decline";
  answerQuestions: boolean;
  generalCriteria: string;
  threads: Record<string, ThreadConfig>;
}

export const DEFAULT_CONFIG: GodModeConfig = {
  version: 1,
  judge: null,
  onViolation: "wait",
  answerQuestions: false,
  generalCriteria: "",
  threads: {},
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;

// Unknown keys are errors: a misspelt "criteria" would otherwise read as "no criteria",
// which means approve everything.
const onlyKeys = (o: Obj, keys: readonly string[]) => Object.keys(o).every((k) => keys.includes(k));

const isJudge = (v: unknown): v is JudgeModel =>
  isObj(v) &&
  onlyKeys(v, ["instanceId", "model", "options"]) &&
  isText(v.instanceId) &&
  isText(v.model) &&
  (v.options === undefined ||
    (Array.isArray(v.options) &&
      v.options.every(
        (o) =>
          isObj(o) &&
          onlyKeys(o, ["id", "value"]) &&
          isText(o.id) &&
          (typeof o.value === "string" || typeof o.value === "boolean"),
      )));

const isThread = (v: unknown): v is ThreadConfig =>
  isObj(v) &&
  onlyKeys(v, ["enabled", "criteria", "answerQuestions"]) &&
  typeof v.enabled === "boolean" &&
  typeof v.criteria === "string" &&
  (v.answerQuestions === undefined || typeof v.answerQuestions === "boolean");

/** Null for anything invalid. Callers must keep the last good config, never a default. */
export function parseConfig(text: string): GodModeConfig | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(raw) || raw.version !== 1 || !onlyKeys(raw, Object.keys(DEFAULT_CONFIG))) return null;
  const c = { ...DEFAULT_CONFIG, ...raw } as Obj;
  const valid =
    (c.judge === null || isJudge(c.judge)) &&
    (c.onViolation === "wait" || c.onViolation === "decline") &&
    typeof c.answerQuestions === "boolean" &&
    typeof c.generalCriteria === "string" &&
    isObj(c.threads) &&
    Object.values(c.threads).every(isThread);
  return valid ? (c as unknown as GodModeConfig) : null;
}
