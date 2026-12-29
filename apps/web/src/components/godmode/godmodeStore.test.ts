import { beforeEach, expect, it } from "vite-plus/test";

import { DEFAULT_CONFIG, setThread, type GodModeConfig, type GodModeStatus } from "./godmodeConfig";
import { GodmodeHostError, type GodmodeHost, type HostState } from "./godmodeHost";
import { createGodmodeStore } from "./godmodeStore";

const settle = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
const running: GodModeStatus = {
  pid: 42,
  startedAt: "",
  heartbeatAt: "",
  version: "0.1.0",
  connected: true,
};
const machine: HostState = {
  supported: true,
  node: "v22.0.0",
  t3: true,
  installed: "0.1.0",
  running,
  lastError: null,
};
const failure = (reason: GodmodeHostError["reason"]) => () =>
  Promise.reject(new GodmodeHostError({ reason }));

let saved: GodModeConfig;
let host: GodmodeHost;
let store: ReturnType<typeof createGodmodeStore>;
const on = (id: string) => (config: GodModeConfig) => setThread(config, id, { enabled: true });
const isOn = (id: string) => store.getSnapshot().config?.threads[id]?.enabled === true;

beforeEach(() => {
  saved = DEFAULT_CONFIG;
  host = {
    check: async () => machine,
    readStatus: async () => ({ running, lastError: null }),
    readConfig: async () => saved,
    updateConfig: async (change) => (saved = change(saved)),
    readLog: async () => [],
    install: async () => {},
    start: async () => {},
    stop: async () => {},
  };
  store = createGodmodeStore(host);
});

it("loads once when the first component looks at it", async () => {
  let reads = 0;
  host.readConfig = async () => (reads++, saved);
  const stop = store.subscribe(() => {});
  store.subscribe(() => {});
  await settle();
  expect(store.getSnapshot()).toMatchObject({ config: DEFAULT_CONFIG, running, problem: null });
  stop();
  store.subscribe(() => {});
  await settle();
  expect(reads).toBe(1);
});
it("shows a change at once and keeps it when it is saved", async () => {
  await store.refresh();
  const change = store.change(on("t1"));
  expect(isOn("t1")).toBe(true);
  expect(await change).toBeNull();
  expect(isOn("t1")).toBe(true);
});
it("takes a failed change back, and says why", async () => {
  await store.refresh();
  host.updateConfig = failure("write-failed");
  expect(await store.change(on("t1"))).toMatchObject({ reason: "write-failed" });
  expect(isOn("t1")).toBe(false);
});
it("keeps a later change when an earlier one fails", async () => {
  await store.refresh();
  const { updateConfig } = host;
  host.updateConfig = failure("write-failed");
  const first = store.change(on("t1"));
  host.updateConfig = updateConfig;
  const second = store.change(on("t2"));
  await Promise.all([first, second]);
  expect([isOn("t1"), isOn("t2")]).toEqual([false, true]);
});
it("does not let a slow read put an old setting back", async () => {
  await store.refresh();
  let finish!: (config: GodModeConfig) => void;
  host.readConfig = () => new Promise((resolve) => (finish = resolve));
  const refresh = store.refresh();
  await store.change(on("t1"));
  finish(DEFAULT_CONFIG);
  await refresh;
  expect(isOn("t1")).toBe(true);
});
it("reports a broken settings file but still shows the watcher", async () => {
  host.readConfig = failure("bad-config");
  await store.refresh();
  expect(store.getSnapshot()).toMatchObject({ config: null, running, problem: "bad-config" });
  host.readConfig = async () => saved;
  await store.refresh();
  expect(store.getSnapshot()).toMatchObject({ config: DEFAULT_CONFIG, problem: null });
});
it("marks the machine as busy during an action, then checks it again", async () => {
  let finish!: () => void;
  host.start = () => new Promise((resolve) => (finish = resolve));
  const action = store.act("start");
  expect(store.getSnapshot().busy).toBe("start");
  finish();
  expect(await action).toBeNull();
  expect(store.getSnapshot()).toMatchObject({ busy: null, machine });
});
it("is not busy any more after an action failed", async () => {
  host.install = failure("not-built");
  expect(await store.act("install")).toMatchObject({ reason: "not-built" });
  expect(store.getSnapshot().busy).toBeNull();
});
it("reads the log on demand, and says when it cannot", async () => {
  expect(store.getSnapshot().log).toBeNull();
  await store.loadLog();
  expect(store.getSnapshot().log).toEqual([]);
  host.readLog = failure("read-failed");
  await store.loadLog();
  expect(store.getSnapshot().log).toBe("failed");
});
