import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DEFAULT_CONFIG, parseConfig, type GodModeConfig } from "./config.ts";
import type { Verdict } from "./decide.ts";

export interface GodModeLogLine {
  at: string;
  threadId: string;
  requestId: string;
  kind: string;
  prompt: string;
  action: "accepted" | "declined" | "left-for-user" | "answered" | "error";
  verdict?: Verdict;
  reason: string;
}
export interface GodModeStatus {
  pid: number;
  startedAt: string;
  heartbeatAt: string;
  version: string;
  connected: boolean;
  lastError?: string | undefined;
  /** Set when the watcher stopped because it had nothing to do. */
  idleStoppedAt?: string;
}

const CONFIG_POLL_MS = 2000;
const LOG_LIMIT_BYTES = 512 * 1024;
const PROMPT_LIMIT = 2000;
const HEARTBEAT_MS = 10_000;
const STALE_HEARTBEAT_MS = 30_000;
const BAD_CONFIG = "config.json is not valid. The last good settings stay in use.";

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException).code;

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) === "EPERM";
  }
}

export type Store = ReturnType<typeof openStore>;

export function openStore(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const configFile = join(dir, "config.json");
  const logFile = join(dir, "log.jsonl");
  const statusFile = join(dir, "status.json");
  const listeners: (() => void)[] = [];
  let config = DEFAULT_CONFIG;
  let configStamp = "missing";
  let heartbeat: NodeJS.Timeout | null = null;
  let status: Partial<GodModeStatus> = { pid: process.pid };

  const writeStatus = (change: Partial<GodModeStatus>) => {
    status = { ...status, ...change };
    writeFileSync(`${statusFile}.tmp`, JSON.stringify(status), { mode: 0o600 });
    renameSync(`${statusFile}.tmp`, statusFile);
  };

  const log = (line: GodModeLogLine) => {
    const size = statSync(logFile, { throwIfNoEntry: false })?.size ?? 0;
    if (size >= LOG_LIMIT_BYTES) renameSync(logFile, join(dir, "log.1.jsonl"));
    const text = JSON.stringify({ ...line, prompt: line.prompt.slice(0, PROMPT_LIMIT) });
    appendFileSync(logFile, `${text}\n`, { mode: 0o600 });
  };

  const readConfigIfChanged = () => {
    const stat = statSync(configFile, { throwIfNoEntry: false });
    const stamp = stat ? `${stat.mtimeMs}:${stat.size}:${stat.ino}` : "missing";
    if (stamp === configStamp) return;
    let next: GodModeConfig | null = DEFAULT_CONFIG;
    if (stat) {
      try {
        next = parseConfig(readFileSync(configFile, "utf8"));
      } catch {
        next = null;
      }
    }
    configStamp = stamp;
    if (next === null) {
      writeStatus({ lastError: BAD_CONFIG });
      log({
        at: new Date().toISOString(),
        threadId: "",
        requestId: "",
        kind: "config",
        prompt: "",
        action: "error",
        reason: BAD_CONFIG,
      });
      return;
    }
    if (status.lastError === BAD_CONFIG) writeStatus({ lastError: undefined });
    config = next;
    for (const listener of listeners) listener();
  };

  readConfigIfChanged();
  const poll = setInterval(readConfigIfChanged, CONFIG_POLL_MS);

  return {
    config: () => config,
    onConfigChange: (cb: () => void) => void listeners.push(cb),
    log,
    status: writeStatus,
    lock(): boolean {
      try {
        const held = JSON.parse(readFileSync(statusFile, "utf8")) as Partial<GodModeStatus>;
        const age = Date.now() - Date.parse(held.heartbeatAt ?? "");
        if (typeof held.pid === "number" && age < STALE_HEARTBEAT_MS && isAlive(held.pid))
          return false;
      } catch {
        // No readable status file means that no watcher holds the lock.
      }
      const beat = () => writeStatus({ heartbeatAt: new Date().toISOString() });
      heartbeat = setInterval(beat, HEARTBEAT_MS);
      writeStatus({ startedAt: new Date().toISOString() });
      beat();
      return true;
    },
    close(): void {
      clearInterval(poll);
      if (heartbeat === null) return;
      clearInterval(heartbeat);
      heartbeat = null;
      writeStatus({ connected: false, heartbeatAt: new Date(0).toISOString() });
    },
  };
}
