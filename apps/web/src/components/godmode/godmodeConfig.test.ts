import { expect, it } from "vite-plus/test";

import {
  canEnable,
  DEFAULT_CONFIG,
  parseConfig,
  setThread,
  type GodModeConfig,
} from "./godmodeConfig";
import { parseConfig as parseInWatcher } from "../../../../../godmode/src/config";

const judge = { instanceId: "codex", model: "small" };
const withThread = (criteria: string): GodModeConfig =>
  setThread(DEFAULT_CONFIG, "t1", { criteria });

it("refuses to enable a thread with criteria and no judge model", () => {
  const refused = { ok: false, why: "no-judge-model" };
  expect(canEnable({ ...DEFAULT_CONFIG, generalCriteria: "x" }, "t1")).toEqual(refused);
  expect(canEnable(withThread("x"), "t1")).toEqual(refused);
  expect(canEnable({ ...withThread("x"), judge }, "t1")).toEqual({ ok: true });
  expect(canEnable({ ...withThread(" \n"), generalCriteria: " " }, "t1")).toEqual({ ok: true });
  expect(canEnable(DEFAULT_CONFIG, "t1")).toEqual({ ok: true });
});
it("keeps other threads, and other fields, when one is changed", () => {
  let config = setThread(DEFAULT_CONFIG, "a", { enabled: true });
  config = setThread(config, "b", { enabled: true, criteria: "z" });
  config = setThread(config, "b", { answerQuestions: true });
  expect(config.threads).toEqual({
    a: { enabled: true, criteria: "" },
    b: { enabled: true, criteria: "z", answerQuestions: true },
  });
  expect(DEFAULT_CONFIG.threads).toEqual({});
});
it("goes back to the general setting when a thread's own choice is cleared", () => {
  const config = setThread(DEFAULT_CONFIG, "a", { answerQuestions: true });
  expect(setThread(config, "a", { answerQuestions: undefined }).threads.a).toEqual({
    enabled: false,
    criteria: "",
  });
});
it.each(["", "{ broken", "[]", '{"version":2}', '{"version":1,"threads":{"a":{"enabled":true}}}'])(
  "reads %j as invalid",
  (text) => {
    expect(parseConfig(text)).toBeNull();
  },
);
it("reads back what it writes, and fills in missing settings", () => {
  const config = { ...withThread("x"), judge };
  expect(parseConfig(JSON.stringify(config))).toEqual(config);
  expect(parseConfig('{"version":1}')).toEqual(DEFAULT_CONFIG);
});

it.each([
  '{"version":1}',
  JSON.stringify({ ...withThread("x"), judge: { ...judge, options: [{ id: "a", value: true }] } }),
  '{"version":1,"judge":{"instanceId":"","model":"m"}}',
  '{"version":1,"onViolation":"accept"}',
  '{"version":1,"extra":1}',
  '{"version":1,"threads":{"a":{"enabled":true,"critera":"typo","criteria":""}}}',
  "null",
])("agrees with the watcher on %s", (text) => {
  expect(parseConfig(text)).toEqual(parseInWatcher(text));
});
