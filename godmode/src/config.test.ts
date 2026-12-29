import { expect, it } from "vitest";
import { DEFAULT_CONFIG, parseConfig } from "./config.ts";

it("returns null for broken config text", () => {
  for (const bad of [
    "",
    "{",
    "[]",
    "null",
    '{"version":2}',
    '{"version":1,"onViolation":"maybe"}',
    '{"version":1,"threads":{"t1":{"enabled":"yes"}}}',
    '{"version":1,"threads":{"t1":{"enabled":true,"criteria":5}}}',
    '{"version":1,"judge":{"instanceId":"x"}}',
    '{"version":1,"generalCriteria":null}',
  ])
    expect(parseConfig(bad), bad).toBeNull();
});
it("fills defaults", () => {
  expect(parseConfig('{"version":1}')).toEqual(DEFAULT_CONFIG);
  expect(DEFAULT_CONFIG).toMatchObject({
    judge: null,
    onViolation: "wait",
    answerQuestions: false,
    generalCriteria: "",
    threads: {},
  });
});
it("rejects a misspelt key, so a typo in criteria never means approve everything", () => {
  expect(parseConfig('{"version":1,"generalCritera":"no force push"}')).toBeNull();
  expect(parseConfig('{"version":1,"threads":{"t1":{"enabled":true,"critera":"x"}}}')).toBeNull();
});
it("round-trips a full config", () => {
  const full = {
    version: 1,
    judge: { instanceId: "claudeAgent", model: "m", options: [{ id: "effort", value: "low" }] },
    onViolation: "decline",
    answerQuestions: true,
    generalCriteria: "x",
    threads: { t1: { enabled: true, criteria: "y", answerQuestions: false } },
  };
  expect(parseConfig(JSON.stringify(full))).toEqual(full);
});
