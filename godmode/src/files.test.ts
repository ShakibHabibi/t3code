import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "./config.ts";
import { openStore, type GodModeLogLine } from "./files.ts";

let dir: string;
let store: ReturnType<typeof openStore>;
const write = (name: string, text: string) => writeFileSync(join(dir, name), text);
const read = (name: string) => readFileSync(join(dir, name), "utf8");
const mode = (name: string) => statSync(join(dir, name)).mode & 0o777;
const tick = () => vi.advanceTimersByTime(2000);
const line = (extra: Partial<GodModeLogLine> = {}): GodModeLogLine => ({
  at: "2026-12-29T00:00:00.000Z",
  threadId: "t1",
  requestId: "r1",
  kind: "command",
  prompt: "ls",
  action: "accepted",
  reason: "",
  ...extra,
});
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  dir = join(mkdtempSync(join(tmpdir(), "godmode-")), "godmode");
  store = openStore(dir);
});
afterEach(() => {
  store.close();
  vi.useRealTimers();
  rmSync(join(dir, ".."), { recursive: true });
});

it("starts with defaults when there is no config file", () => {
  expect(store.config()).toEqual(DEFAULT_CONFIG);
});
it("reports a changed config", () => {
  let changes = 0;
  store.onConfigChange(() => changes++);
  tick();
  expect(changes).toBe(0);
  write("config.json", JSON.stringify({ ...DEFAULT_CONFIG, generalCriteria: "x" }));
  tick();
  tick();
  expect(changes).toBe(1);
  expect(store.config().generalCriteria).toBe("x");
});
it.each(["{ broken", ""])("keeps the last good config when the file becomes %j", (bad) => {
  write("config.json", JSON.stringify({ ...DEFAULT_CONFIG, generalCriteria: "x" }));
  tick();
  write("config.json", bad);
  tick();
  tick();
  expect(store.config().generalCriteria).toBe("x");
  expect(JSON.parse(read("status.json")).lastError).toMatch(/config\.json/);
  const warnings = read("log.jsonl").trim().split("\n");
  expect(warnings).toHaveLength(1);
  expect(JSON.parse(warnings[0]!)).toMatchObject({ action: "error" });
});
it("clears its warning once the config is valid again", () => {
  write("config.json", "{ broken");
  tick();
  write("config.json", JSON.stringify(DEFAULT_CONFIG));
  tick();
  expect(JSON.parse(read("status.json")).lastError).toBeUndefined();
});
it("goes back to defaults when the file is deleted, so nothing stays switched on", () => {
  write("config.json", JSON.stringify({ ...DEFAULT_CONFIG, generalCriteria: "x" }));
  tick();
  rmSync(join(dir, "config.json"));
  tick();
  expect(store.config()).toEqual(DEFAULT_CONFIG);
});
it("appends one JSON object per line", () => {
  store.log(line());
  store.log(line({ prompt: "a\nb" }));
  expect(read("log.jsonl").trim().split("\n")).toHaveLength(2);
});
it("rotates the log at 512 KiB and keeps one old file", () => {
  for (let i = 0; i < 700; i++) store.log(line({ prompt: "x".repeat(2000) }));
  expect(statSync(join(dir, "log.jsonl")).size).toBeLessThan(512 * 1024 + 4096);
  expect(
    readdirSync(dir)
      .filter((name) => name.startsWith("log"))
      .sort(),
  ).toEqual(["log.1.jsonl", "log.jsonl"]);
});
it("cuts the prompt to 2000 characters", () => {
  store.log(line({ prompt: "y".repeat(5000) }));
  expect(JSON.parse(read("log.jsonl")).prompt).toHaveLength(2000);
});
it("merges status updates and leaves no temporary file", () => {
  store.status({ connected: true });
  store.status({ lastError: "x" });
  expect(JSON.parse(read("status.json"))).toMatchObject({
    pid: process.pid,
    connected: true,
    lastError: "x",
  });
  expect(readdirSync(dir)).toEqual(["status.json"]);
});
it("keeps the folder and files private to the user", () => {
  store.log(line());
  store.status({ connected: true });
  expect([statSync(dir).mode & 0o777, mode("log.jsonl"), mode("status.json")]).toEqual([
    0o700, 0o600, 0o600,
  ]);
});
it("refuses the lock while a live process holds it", () => {
  write("status.json", JSON.stringify({ pid: process.pid, heartbeatAt: ago(0) }));
  expect(store.lock()).toBe(false);
});
it("takes the lock when the heartbeat is older than 30 seconds", () => {
  write("status.json", JSON.stringify({ pid: process.pid, heartbeatAt: ago(60_000) }));
  expect(store.lock()).toBe(true);
});
it("takes the lock when the process that held it is gone", () => {
  write("status.json", JSON.stringify({ pid: 999999, heartbeatAt: ago(0) }));
  expect(store.lock()).toBe(true);
});
it("holds the lock until it closes", () => {
  const other = openStore(dir);
  expect([store.lock(), other.lock()]).toEqual([true, false]);
  store.close();
  expect(other.lock()).toBe(true);
  other.close();
});
it("keeps the heartbeat fresh for as long as it holds the lock, connected or not", () => {
  store.lock();
  store.status({ heartbeatAt: ago(60_000) });
  vi.advanceTimersByTime(10_000);
  const { heartbeatAt } = JSON.parse(read("status.json"));
  expect(Date.now() - Date.parse(heartbeatAt)).toBeLessThan(5000);
});
