// oxlint-disable-next-line effecttsgo/node-builtin-import -- the tests run the real shell commands
import * as NodeChildProcess from "node:child_process";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- the tests use a real home folder
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- the tests use a real home folder
import * as NodePath from "node:path";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";

import { DEFAULT_CONFIG, type GodModeConfig } from "./godmodeConfig";
import { buildWriteCommands, createGodmodeHost, type GodmodeHostDeps } from "./godmodeHost";

const NOW = Date.parse("2026-12-29T12:00:00.000Z");
const at = (time: number) => new Date(time).toISOString();

const FAKE_WATCHER = `
import { renameSync, writeFileSync } from "node:fs";
if (process.argv.includes("--version")) { console.log("9.9.9"); process.exit(0); }
const file = process.env.HOME + "/.t3/godmode/status.json";
const write = (heartbeatAt) => {
  writeFileSync(file + ".tmp", JSON.stringify({ pid: process.pid, startedAt: heartbeatAt, heartbeatAt, version: "9.9.9", connected: true }));
  renameSync(file + ".tmp", file);
};
process.on("SIGTERM", () => { write("${at(0)}"); process.exit(0); });
write("${at(NOW)}");
setTimeout(() => process.exit(0), 20000);
`;

let home: string;
let time: number;
let ran: string[];
let host: ReturnType<typeof createGodmodeHost>;
let deps: GodmodeHostDeps;
const file = (name: string) => NodePath.join(home, ".t3/godmode", name);
const put = (name: string, text: string) => {
  NodeFS.mkdirSync(NodePath.dirname(file(name)), { recursive: true });
  NodeFS.writeFileSync(file(name), text);
};
const status = (extra: object) =>
  JSON.stringify({
    pid: 4321,
    startedAt: "2026-12-29T00:00:00.000Z",
    heartbeatAt: at(NOW),
    version: "0.1.0",
    connected: true,
    ...extra,
  });
const shell = (command: string, path = process.env.PATH) =>
  new Promise<{ output: string; exitCode: number }>((resolve) => {
    NodeChildProcess.execFile(
      "/bin/sh",
      ["-c", command],
      { env: { HOME: home, PATH: path } },
      (error, stdout) =>
        resolve({ output: stdout.trim(), exitCode: error ? Number(error.code ?? 1) : 0 }),
    );
  });

beforeEach(() => {
  home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "god mode-"));
  ran = [];
  time = NOW;
  deps = {
    supported: true,
    run: (command) => {
      ran.push(command);
      return shell(command);
    },
    readFile: async (path) => {
      const full = NodePath.join(home, path);
      return NodeFS.existsSync(full) ? NodeFS.readFileSync(full, "utf8") : null;
    },
    loadWatcher: async () => FAKE_WATCHER,
    now: () => time,
    sleep: async (ms) => {
      time += ms;
      await shell("sleep 0.05");
    },
  };
  host = createGodmodeHost(deps);
});
afterEach(async () => {
  await host.stop().catch(() => undefined);
  NodeFS.rmSync(home, { recursive: true });
});

it("splits a large file into chunks and ends with an atomic move", () => {
  const commands = buildWriteCommands("~/.t3/godmode/x", "a".repeat(200_000));
  expect(commands.length).toBeGreaterThan(3);
  expect(commands.at(-1)).toContain("mv ");
  expect(commands.slice(0, -1).join()).not.toContain("mv ");
  for (const command of commands) expect(command.length).toBeLessThan(65_536);
});
it.each([
  ["quotes, newlines and non-ASCII text", `it's "$HOME" \`x\`\n\\n é 日本 🙂\n`],
  ["an empty text", ""],
  ["text over several chunks", "日本 🙂 '".repeat(20_000)],
])("writes %s unchanged, for the user only", async (_name, text) => {
  for (const command of buildWriteCommands("~/.t3/godmode/x", text))
    expect((await shell(command)).exitCode).toBe(0);
  expect(NodeFS.readFileSync(file("x"), "utf8")).toBe(text);
  expect(NodeFS.statSync(file("x")).mode & 0o777).toBe(0o600);
  expect(NodeFS.readdirSync(file(""))).toEqual(["x"]);
});

it("reports what the machine has", async () => {
  expect(await host.check()).toMatchObject({ supported: true, installed: null, running: null });
  expect((await host.check()).node).toBe(process.version);
});
it("reports node and t3 as missing when they are not there", async () => {
  deps.run = (command) => shell(command, "/usr/bin:/bin");
  expect(await host.check()).toMatchObject({ node: null, t3: false, installed: null });
});
it("treats a heartbeat older than 30 seconds as not running, and keeps its error", async () => {
  put("status.json", status({}));
  expect((await host.check()).running).toMatchObject({ pid: 4321, connected: true });
  const heartbeatAt = at(NOW - 31_000);
  put("status.json", status({ heartbeatAt, lastError: "protocol" }));
  expect(await host.check()).toMatchObject({ running: null, lastError: "protocol" });
});
it("runs nothing on a machine it does not support", async () => {
  host = createGodmodeHost({ ...deps, supported: false });
  expect((await host.check()).supported).toBe(false);
  await expect(host.install()).rejects.toThrow(/unsupported/);
  expect(ran).toEqual([]);
});

it("installs, starts and stops the watcher", async () => {
  await host.install();
  expect(await host.check()).toMatchObject({ installed: "9.9.9", running: null });
  await host.start();
  const running = (await host.check()).running;
  expect(running).toMatchObject({ version: "9.9.9", connected: true });
  await host.stop();
  expect((await host.check()).running).toBeNull();
  expect(() => process.kill(running!.pid, 0)).toThrow();
});
it("restarts a running watcher after an update", async () => {
  await host.install();
  await host.start();
  const before = (await host.check()).running!.pid;
  await host.install();
  const after = (await host.check()).running!.pid;
  expect(after).not.toBe(before);
});
it("does not install a page that is not the watcher", async () => {
  deps.loadWatcher = async () => "<!doctype html><html></html>";
  await expect(host.install()).rejects.toThrow(/not-built/);
  expect(NodeFS.existsSync(file("t3-godmode.mjs"))).toBe(false);
});
it("says so when the watcher does not come up", async () => {
  await host.install();
  put("t3-godmode.mjs", "process.exit(1)");
  await expect(host.start()).rejects.toThrow(/start-failed/);
});
it("never signals a process that is not the watcher", async () => {
  const other = NodeChildProcess.spawn("sleep", ["20"]);
  put("status.json", status({ pid: other.pid }));
  await expect(host.stop()).rejects.toThrow(/stop-failed/);
  expect(other.signalCode).toBeNull();
  other.kill();
  NodeFS.rmSync(file("status.json"));
});

it("reads defaults when there is no config, and refuses to replace a broken one", async () => {
  expect(await host.readConfig()).toEqual(DEFAULT_CONFIG);
  put("config.json", "{ broken");
  await expect(host.readConfig()).rejects.toThrow(/bad-config/);
  await expect(host.updateConfig((config) => config)).rejects.toThrow(/bad-config/);
  expect(NodeFS.readFileSync(file("config.json"), "utf8")).toBe("{ broken");
});
it("keeps both of two changes made at the same time", async () => {
  const set = (change: Partial<GodModeConfig>) =>
    host.updateConfig((config) => ({ ...config, ...change }));
  await Promise.all([set({ generalCriteria: "é" }), set({ answerQuestions: true })]);
  expect(await host.readConfig()).toMatchObject({ generalCriteria: "é", answerQuestions: true });
});
it("filters the log by thread and skips broken lines", async () => {
  const line = (threadId: string) =>
    JSON.stringify({
      at: "2026-12-29T00:00:00.000Z",
      threadId,
      requestId: "r",
      kind: "command",
      prompt: "ls",
      action: "accepted",
      reason: "",
    });
  put("log.jsonl", `${line("t1")}\n{ broken\n${line("t2")}\n`);
  expect(await host.readLog("t1")).toHaveLength(1);
  expect(await host.readLog()).toHaveLength(2);
});
