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
const DOWNLOAD_TIMEOUT_MS = 300_000;

export interface NodeRelease {
  readonly version: string;
  readonly url: string;
  /** SHA-256 of each `.tar.gz`, by platform. */
  readonly sums: Readonly<Record<string, string>>;
}
/** T3 needs no Node.js on a machine it installs itself on, so the watcher can bring its own. */
const NODE_RELEASE: NodeRelease = {
  version: "v24.24.0",
  url: "https://nodejs.org/dist",
  sums: {
    "linux-x64": "dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937",
    "linux-arm64": "b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8",
    "darwin-x64": "584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272",
    "darwin-arm64": "a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14",
  },
};

export class GodmodeHostError extends Schema.TaggedError<GodmodeHostError>()("GodmodeHostError", {
  reason: Schema.Literals([
    "unsupported",
    "disconnected",
    "not-built",
    "node-failed",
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
  /** Version of a Node.js that can run the watcher, such as `v22.1.0`. */
  readonly node: string | null;
  /** Version of the installed watcher. */
  readonly installed: string | null;
  readonly running: GodModeStatus | null;
  readonly lastError: string | null;
  /** When the watcher stopped by itself. Null while it runs, and after a stop by hand. */
  readonly idleStoppedAt: string | null;
}

export interface GodmodeHostDeps {
  supported: boolean;
  /** The engine's data folder. Null when it is not known. */
  t3Home(): string | null;
  nodeRelease?: NodeRelease;
  run(command: string, timeoutMs?: number): Promise<HostCommandResult>;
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

const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

const FIND_NODE = `find_node() {
  for node in "$(command -v node)" "$HOME"/${FOLDER}/node; do
    test -x "$node" && "$node" -e 'process.exit(parseInt(process.versions.node) < 20 ? 1 : 0)' 2>/dev/null && return
  done
  return 1
}`;

const CHECK_COMMAND = `${FIND_NODE}
find_node || exit 0
printf 'node=%s\\n' "$("$node" --version)"
test -f ${WATCHER} && printf 'installed=%s\\n' "$("$node" ${WATCHER} --version 2>/dev/null)"
exit 0`;

export function buildInstallNodeCommand({ version, url, sums }: NodeRelease): string {
  const cases = Object.entries(sums).map(([platform, sum]) => `${platform}) sum=${sum} ;;`);
  return `${FIND_NODE}
find_node && exit 0
set -e
umask 077
os=$(uname -s | tr '[:upper:]' '[:lower:]')
case "$(uname -m)" in x86_64 | amd64) arch=x64 ;; aarch64 | arm64) arch=arm64 ;; *) arch=$(uname -m) ;; esac
name="node-${version}-$os-$arch"
case "$os-$arch" in ${cases.join(" ")} *) exit 1 ;; esac
tmp="$HOME"/${FOLDER}/node.tmp
rm -rf "$tmp"
mkdir -p "$tmp"
trap 'rm -rf "$tmp"' EXIT
from=${quote(`${url}/${version}/`)}"$name.tar.gz"
if command -v curl >/dev/null; then curl -fsSL "$from" -o "$tmp/archive"; else wget -q "$from" -O "$tmp/archive"; fi
if command -v sha256sum >/dev/null; then got=$(sha256sum <"$tmp/archive"); else got=$(shasum -a 256 <"$tmp/archive"); fi
test "\${got%% *}" = "$sum"
tar -xzf "$tmp/archive" -C "$tmp" "$name/bin/node"
"$tmp/$name/bin/node" --version
mv "$tmp/$name/bin/node" "$HOME"/${FOLDER}/node`;
}

// Node starts it detached, in its own session, so closing the terminal cannot end it.
const startCommand = (t3Home: string | null) => `${FIND_NODE}
find_node || exit 1
${t3Home === null ? "" : `export T3CODE_HOME=${quote(t3Home)}`}
cd "$HOME"/${FOLDER} && umask 077 && "$node" -e '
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

  const run = async (command: string, reason: GodmodeHostError["reason"], timeoutMs?: number) => {
    if (!deps.supported) throw new GodmodeHostError({ reason: "unsupported" });
    const result = await deps.run(command, timeoutMs);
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
    return {
      running: isFresh ? status : null,
      lastError: status?.lastError ?? null,
      idleStoppedAt: isFresh ? null : (status?.idleStoppedAt ?? null),
    };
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
    await run(startCommand(deps.t3Home()), "start-failed");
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
          installed: null,
          running: null,
          lastError: null,
          idleStoppedAt: null,
        };
      const [output, status] = await Promise.all([run(CHECK_COMMAND, "read-failed"), readStatus()]);
      const valueOf = (name: string) => new RegExp(`^${name}=(.+)$`, "m").exec(output)?.[1] ?? null;
      return {
        supported: true,
        node: valueOf("node"),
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
      await run(
        buildInstallNodeCommand(deps.nodeRelease ?? NODE_RELEASE),
        "node-failed",
        DOWNLOAD_TIMEOUT_MS,
      );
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

/** Engines before 0.1.17 do not name the home folder, so the machine is asked, once. */
export function createHomeLookup(
  known: () => string | undefined,
  run: (command: string) => Promise<HostCommandResult>,
) {
  let asked: Promise<string> | null = null;
  const ask = async () => {
    const { output, exitCode } = await run(`printf %s "$HOME"`);
    if (exitCode !== 0 || output === "") throw new GodmodeHostError({ reason: "read-failed" });
    return output;
  };
  return async (): Promise<string> => {
    const home = known();
    if (home) return home;
    asked ??= ask().catch((error: unknown) => {
      asked = null;
      throw error;
    });
    return asked;
  };
}

export type GodmodeHost = ReturnType<typeof createGodmodeHost>;

const hosts = new Map<EnvironmentId, GodmodeHost>();

/** One host per machine, so that its queue of settings changes is shared. */
export function godmodeHost(environmentId: EnvironmentId): GodmodeHost {
  const existing = hosts.get(environmentId);
  if (existing) return existing;
  const config = () => appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
  const homeFolder = createHomeLookup(
    () => config()?.homeDirectory,
    (command) => runHostCommand(environmentId, command),
  );
  const host = createGodmodeHost({
    get supported() {
      return config()?.environment.platform.os !== "windows";
    },
    // An engine can keep its data outside ~/.t3, and its terminals do not say where.
    t3Home: () =>
      /^(.+)\/userdata\/keybindings\.json$/.exec(config()?.keybindingsConfigPath ?? "")?.[1] ??
      null,
    run: (command, timeoutMs) =>
      runHostCommand(environmentId, command, timeoutMs === undefined ? {} : { timeoutMs }),
    readFile: async (path) => {
      const home = await homeFolder();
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
