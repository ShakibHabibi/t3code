import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs, promisify } from "node:util";
import { createConnector } from "./connect.ts";
import { discoverOrigin, findT3, issueToken, t3Home } from "./engine.ts";
import { openStore } from "./files.ts";
import { judge } from "./judge.ts";
import { connectRpc } from "./rpc.ts";
import { runWatcher } from "./watcher.ts";

declare const GODMODE_VERSION: string;

const { values } = parseArgs({
  options: {
    dir: { type: "string" },
    "idle-minutes": { type: "string", default: "30" },
    version: { type: "boolean" },
  },
});
if (values.version) {
  console.log(GODMODE_VERSION);
  process.exit(0);
}

const idleMinutes = Number(values["idle-minutes"]);
if (!(idleMinutes >= 0)) {
  console.error("--idle-minutes must be a number, and 0 means that the watcher never stops.");
  process.exit(1);
}

const store = openStore(resolve(values.dir ?? join(homedir(), ".t3", "godmode")));
if (!store.lock()) {
  console.error("Another God mode watcher is running on this machine.");
  process.exit(1);
}
const stop = (code: number) => {
  store.close();
  process.exit(code);
};
process.on("SIGTERM", () => stop(0));
process.on("SIGINT", () => stop(0));

const home = t3Home(homedir(), process.env);
// The desktop app's `t3` falls back to its own folder, which can belong to another engine.
const env = { ...process.env, T3CODE_HOME: home };
const run = async (command: string, args: string[]) =>
  (await promisify(execFile)(command, args, { timeout: 30_000, env })).stdout;

store.status({ version: GODMODE_VERSION, connected: false });
runWatcher({
  store,
  connect: createConnector({
    discoverOrigin: () => discoverOrigin(home),
    issueToken: async () => issueToken(run, await findT3(homedir(), home, process.env)),
    connectRpc,
    now: () => new Date(),
  }),
  judge,
  idleMinutes,
  now: () => new Date(),
  sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
}).then(
  () => stop(0),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    stop(1);
  },
);
