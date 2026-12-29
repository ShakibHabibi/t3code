// oxlint-disable-next-line effecttsgo/node-builtin-import -- the test runs the real shell command
import * as NodeChildProcess from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { HostCommandError, type HostCommandResult } from "../forkHost/hostCommand";
import {
  clearToken,
  getToken,
  isValidReference,
  readStoredReference,
  readTokenFromOnePassword,
  setToken,
  storeReference,
} from "./shortcutToken";

const memory = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => void memory.set(key, value),
  removeItem: (key: string) => void memory.delete(key),
});

const REF = "op://Work/Shortcut/token";
const reply = (output: string, exitCode: number) => async () => ({ output, exitCode });

afterEach(() => {
  clearToken();
  memory.clear();
});

it("accepts a plain reference", () => {
  expect(isValidReference(REF)).toBe(true);
});
it.each([
  "",
  "sct_rw_abc",
  "op://Work/Shortcut",
  'op://a/b/c"; rm -rf ~',
  "op://a/b/$(id)",
  "op://a/b/c d",
  "op://a/b/c'",
  "op://a/b/c\n",
  "op://a/b/c\\",
])("rejects %j", (ref) => {
  expect(isValidReference(ref)).toBe(false);
});
it("stores the reference but never the token", () => {
  storeReference(REF);
  setToken("sct_rw_x_secret");
  expect(readStoredReference()).toBe(REF);
  expect(JSON.stringify([...memory])).not.toContain("secret");
  expect(getToken()).toBe("sct_rw_x_secret");
});

describe("readTokenFromOnePassword", () => {
  it("rejects a bad reference without running anything", async () => {
    let ran = false;
    const run = async () => {
      ran = true;
      return { output: "", exitCode: 0 };
    };
    await expect(readTokenFromOnePassword("op://a/b/$(id)", run)).rejects.toMatchObject({
      reason: "invalid-reference",
    });
    expect(ran).toBe(false);
  });
  it.each([
    ["sh: op: command not found", 127, "op-missing"],
    ["[ERROR] 2026/12/29 authorization prompt dismissed, please try again", 1, "op-locked"],
    ["[ERROR] You are not currently signed in.", 1, "op-locked"],
    [`[ERROR] could not read secret '${REF}': "Shortcut" isn't an item`, 1, "not-found"],
  ])("maps %j to its reason", async (output, code, reason) => {
    await expect(readTokenFromOnePassword(REF, reply(output, code))).rejects.toMatchObject({
      reason,
    });
  });
  it("maps a timeout", async () => {
    const run = async () => {
      throw new HostCommandError({ reason: "timeout" });
    };
    await expect(readTokenFromOnePassword(REF, run)).rejects.toMatchObject({ reason: "timeout" });
  });
  const withFakeOp = (secret: string) => {
    const seen: string[] = [];
    const run = async (command: string): Promise<HostCommandResult> => {
      const result = NodeChildProcess.spawnSync(
        "/bin/sh",
        ["-c", `op() { printf %s '${secret}'; }\n${command}`],
        {
          encoding: "utf8",
        },
      );
      seen.push(command, result.stdout);
      return { output: result.stdout.trim(), exitCode: result.status ?? 1 };
    };
    return { run, seen };
  };
  it("returns the token while the terminal only ever carries ciphertext", async () => {
    const { run, seen } = withFakeOp("sct_rw_eat_s3cr3t");
    await expect(readTokenFromOnePassword(REF, run)).resolves.toBe("sct_rw_eat_s3cr3t");
    expect(seen).toHaveLength(2);
    expect(seen.join()).not.toContain("s3cr3t");
  });
  it("rejects a value that is not a Shortcut token, without quoting it", async () => {
    const { run } = withFakeOp("hunter2-password");
    const error: unknown = await readTokenFromOnePassword(REF, run).catch((e: unknown) => e);
    expect(error).toMatchObject({ reason: "not-a-token" });
    expect(String(error)).not.toContain("hunter2");
  });
});
