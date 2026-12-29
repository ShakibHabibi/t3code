import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Base64 from "effect/encoding/Base64";
import * as Schema from "effect/Schema";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";
import { serverEnvironment } from "~/state/server";
import { runHostCommand, type HostCommandResult } from "../forkHost/hostCommand";
import {
  DEFAULT_CONFIG,
  parseConfig,
  parseLog,
  parseStatus,
  type GodModeConfig,
  type GodModeLogLine,
  type GodModeStatus,
} from "./godmodeConfig";

const FOLDER = ".t3/godmode";
const WATCHER = `"$HOME"/${FOLDER}/t3-godmode.mjs`;
const CHUNK_LENGTH = 48_000;
const STALE_HEARTBEAT_MS = 30_000;
const START_WAIT_MS = 10_000;
const POLL_MS = 500;

export class GodmodeHostError extends Schema.TaggedError<GodmodeHostError>()("GodmodeHostError", {
  reason: Schema.Literals([
    "unsupported",
    "not-built",
    "read-failed",
    "write-failed",
    "start-failed",
    "stop-failed",
    "bad-config",
  ]),
  detail: Schema.optional(Schema.String),
}) {
  override get message(): string {
    return `God mode: ${this.reason}${this.detail ? ` (${this.detail})` : ""}`;
  }
}
export const isGodmodeHostError = Schema.is(GodmodeHostError);

export interface HostState {
  readonly supported: boolean;
  /** Version of Node.js, such as `v22.1.0`. */
  readonly node: string | null;
  readonly t3: boolean;
  /** Version of the installed watcher. */
  readonly installed: string | null;
  readonly running: GodModeStatus | null;
  readonly lastError: string | null;
}

export interface GodmodeHostDeps {
  supported: boolean;
  run(command: string): Promise<HostCommandResult>;
  /** Reads a file by its path under the home folder. Null when it does not exist. */
  readFile(path: string): Promise<string | null>;
  loadWatcher(): Promise<string>;
  now(): number;
  sleep(ms: number): Promise<void>;
}

/** Shell commands that write a file under the home folder. A reader never sees half of it. */
export function buildWriteCommands(path: string, contents: string): string[] {
  const target = `"$HOME"/${path.replace(/^~\//, "")}`;
  const encoded = Base64.encode(contents);
  const count = Math.max(1, Math.ceil(encoded.length / CHUNK_LENGTH));
  return Array.from({ length: count }, (_, index) => {
    const chunk = encoded.slice(index * CHUNK_LENGTH, (index + 1) * CHUNK_LENGTH);
    const isFirst = index === 0;
    return [
      "umask 077",
      ...(isFirst ? [`mkdir -p "$(dirname ${target})"`] : []),
      `printf %s '${chunk}' | base64 -d ${isFirst ? ">" : ">>"} ${target}.tmp`,
      ...(index === count - 1 ? [`mv ${target}.tmp ${target}`] : []),
    ].join(" && ");
  });
}

const CHECK_COMMAND = [
  `printf 'node=%s\\n' "$(node --version 2>/dev/null)"`,
  `printf 't3=%s\\n' "$(command -v t3 2>/dev/null)"`,
  `printf 'installed=%s\\n' "$(test -f ${WATCHER} && node ${WATCHER} --version 2>/dev/null)"`,
].join("\n");

// Node starts it detached, in its own session, so closing the terminal cannot end it.
const START_COMMAND = `cd "$HOME"/${FOLDER} && umask 077 && node -e '
const { openSync } = require("node:fs");
const out = openSync("watcher.out", "a");
require("node:child_process")
  .spawn(process.execPath, [process.env.HOME + "/${FOLDER}/t3-godmode.mjs"], { detached: true, stdio: ["ignore", out, out] })
  .unref();
'`;

const stopCommand = (pid: number) =>
  `ps -o command= -p ${pid} | grep -q '[t]3-godmode' && kill -TERM ${pid}`;

export function createGodmodeHost(deps: GodmodeHostDeps) {
  let changes: Promise<unknown> = Promise.resolve();

  const run = async (command: string, reason: GodmodeHostError["reason"]) => {
    if (!deps.supported) throw new GodmodeHostError({ reason: "unsupported" });
    const result = await deps.run(command);
    if (result.exitCode !== 0) throw new GodmodeHostError({ reason, detail: result.output });
    return result.output;
  };
  const write = async (path: string, contents: string) => {
    for (const command of buildWriteCommands(path, contents)) await run(command, "write-failed");
  };
  const readStatus = async () => {
    const text = await deps.readFile(`${FOLDER}/status.json`);
    const status = text === null ? null : parseStatus(text);
    const isFresh =
      status !== null && deps.now() - Date.parse(status.heartbeatAt) < STALE_HEARTBEAT_MS;
    return { running: isFresh ? status : null, lastError: status?.lastError ?? null };
  };
  const waitFor = async (isDone: (running: GodModeStatus | null) => boolean) => {
    const until = deps.now() + START_WAIT_MS;
    for (;;) {
      if (isDone((await readStatus()).running)) return true;
      if (deps.now() >= until) return false;
      await deps.sleep(POLL_MS);
    }
  };
  const readConfig = async (): Promise<GodModeConfig> => {
    const text = await deps.readFile(`${FOLDER}/config.json`);
    if (text === null) return DEFAULT_CONFIG;
    const config = parseConfig(text);
    if (config === null) throw new GodmodeHostError({ reason: "bad-config" });
    return config;
  };

  const start = async () => {
    if ((await readStatus()).running) return;
    await run(START_COMMAND, "start-failed");
    if (await waitFor((running) => running !== null)) return;
    const { lastError } = await readStatus();
    throw new GodmodeHostError({
      reason: "start-failed",
      ...(lastError === null ? {} : { detail: lastError }),
    });
  };
  const stop = async () => {
    const { running } = await readStatus();
    if (!running) return;
    await run(stopCommand(running.pid), "stop-failed");
    if (!(await waitFor((now) => now === null)))
      throw new GodmodeHostError({ reason: "stop-failed" });
  };

  return {
    readStatus,
    readConfig,
    start,
    stop,

    async check(): Promise<HostState> {
      if (!deps.supported)
        return {
          supported: false,
          node: null,
          t3: false,
          installed: null,
          running: null,
          lastError: null,
        };
      const [output, status] = await Promise.all([run(CHECK_COMMAND, "read-failed"), readStatus()]);
      const valueOf = (name: string) => new RegExp(`^${name}=(.+)$`, "m").exec(output)?.[1] ?? null;
      return {
        supported: true,
        node: valueOf("node"),
        t3: valueOf("t3") !== null,
        installed: valueOf("installed"),
        ...status,
      };
    },

    /** Also updates: a watcher that runs already is started again with the new file. */
    async install(): Promise<void> {
      if (!deps.supported) throw new GodmodeHostError({ reason: "unsupported" });
      const watcher = await deps.loadWatcher();
      // A build without the watcher answers this address with the app's own page.
      if (watcher.trimStart().startsWith("<")) throw new GodmodeHostError({ reason: "not-built" });
      await write(`~/${FOLDER}/t3-godmode.mjs`, watcher);
      if (!(await readStatus()).running) return;
      await stop();
      await start();
    },

    /** Changes queue up, so two at once cannot lose one another. */
    updateConfig(change: (config: GodModeConfig) => GodModeConfig): Promise<GodModeConfig> {
      const next = changes.then(async () => {
        const config = change(await readConfig());
        await write(`~/${FOLDER}/config.json`, JSON.stringify(config, null, 2));
        return config;
      });
      changes = next.catch(() => undefined);
      return next;
    },

    async readLog(threadId?: string): Promise<GodModeLogLine[]> {
      const lines = parseLog((await deps.readFile(`${FOLDER}/log.jsonl`)) ?? "");
      return threadId === undefined ? lines : lines.filter((line) => line.threadId === threadId);
    },
  };
}

export type GodmodeHost = ReturnType<typeof createGodmodeHost>;

const hosts = new Map<EnvironmentId, GodmodeHost>();

/** One host per machine, so that its queue of settings changes is shared. */
export function godmodeHost(environmentId: EnvironmentId): GodmodeHost {
  const existing = hosts.get(environmentId);
  if (existing) return existing;
  const config = () => appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
  const host = createGodmodeHost({
    get supported() {
      return config()?.environment.platform.os !== "windows";
    },
    run: (command) => runHostCommand(environmentId, command),
    readFile: async (path) => {
      const home = config()?.homeDirectory;
      if (!home) throw new GodmodeHostError({ reason: "read-failed" });
      const result = await executeAtomQuery(
        appAtomRegistry,
        projectEnvironment.readFile({
          environmentId,
          input: { cwd: home, relativePath: path, allowMissing: true },
        }),
        { label: "Read God mode file", reportFailure: false, refresh: true },
      );
      if (result._tag === "Failure") throw new GodmodeHostError({ reason: "read-failed" });
      return result.value.exists === false ? null : result.value.contents;
    },
    loadWatcher: async () => {
      const response = await fetch("/godmode/t3-godmode.mjs");
      if (!response.ok) throw new GodmodeHostError({ reason: "not-built" });
      return response.text();
    },
    now: () => Date.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
  hosts.set(environmentId, host);
  return host;
}
