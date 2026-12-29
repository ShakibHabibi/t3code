import * as DateTime from "effect/DateTime";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { DEFAULT_CONFIG, setThread, type GodModeConfig, type GodModeStatus } from "./godmodeConfig";
import { GodmodeHostError, type GodmodeHost, type HostState } from "./godmodeHost";
import {
  createGodmodeStore,
  draftGeneralCriteria,
  enabledThreadState,
  GENERAL_CRITERIA,
  joinStores,
  sharedValue,
  threadNeedsWatcher,
  threadState,
  viewOf,
} from "./godmodeStore";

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
  installed: "0.1.0",
  running,
  lastError: null,
  idleStoppedAt: null,
};
const failure = (reason: GodmodeHostError["reason"]) => () =>
  Promise.reject(new GodmodeHostError({ reason }));

let needing: Set<string>;
let saved: GodModeConfig;
let host: GodmodeHost;
let store: ReturnType<typeof createGodmodeStore>;
const on = (id: string) => (config: GodModeConfig) => setThread(config, id, { enabled: true });
const isOn = (id: string) => store.getSnapshot().config?.threads[id]?.enabled === true;

beforeEach(() => {
  saved = DEFAULT_CONFIG;
  host = {
    check: async () => machine,
    readStatus: async () => ({ running, lastError: null, idleStoppedAt: null }),
    readConfig: async () => saved,
    updateConfig: async (change) => (saved = change(saved)),
    readLog: async () => [],
    install: async () => {},
    start: async () => {},
    stop: async () => {},
  };
  needing = new Set();
  store = createGodmodeStore(host, (threadId) => needing.has(threadId));
});

it("loads once when the first component looks at it", async () => {
  let reads = 0;
  host.readConfig = async () => (reads++, saved);
  const stop = store.watch();
  store.watch();
  await settle();
  expect(store.getSnapshot()).toMatchObject({ config: DEFAULT_CONFIG, running, problem: null });
  stop();
  store.watch();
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

it("switches on with criteria whose own save failed", async () => {
  await store.refresh();
  const { updateConfig } = host;
  host.updateConfig = failure("write-failed");
  store.setDraft("t1", "only git commit");
  store.setDraft(GENERAL_CRITERIA, "never push");
  const criteria = store.saveCriteria("t1");
  host.updateConfig = updateConfig;
  const enabled = store.setEnabled("t1", true);
  expect(await criteria).toMatchObject({ reason: "write-failed" });
  expect(await enabled).toBeNull();
  expect(saved).toMatchObject({
    generalCriteria: "never push",
    threads: { t1: { enabled: true, criteria: "only git commit" } },
  });
  expect(store.getSnapshot().drafts).toEqual({});
});
it("keeps criteria that could not be saved, and text typed during a save", async () => {
  await store.refresh();
  const { updateConfig } = host;
  host.updateConfig = failure("write-failed");
  store.setDraft("t1", "a");
  await store.saveCriteria("t1");
  expect(store.getSnapshot().drafts).toEqual({ t1: "a" });
  host.updateConfig = updateConfig;
  const save = store.saveCriteria("t1");
  store.setDraft("t1", "ab");
  await save;
  expect(saved.threads.t1?.criteria).toBe("a");
  expect(store.getSnapshot().drafts).toEqual({ t1: "ab" });
});
it("keeps the last settings on screen when a later read fails", async () => {
  saved = on("t1")(saved);
  await store.refresh();
  host.readConfig = failure("read-failed");
  await store.refresh();
  expect(isOn("t1")).toBe(true);
  expect(store.getSnapshot().problem).toBe("read-failed");
});
it("reads again while a component looks at it, and stops after that", async () => {
  vi.useFakeTimers();
  try {
    let reads = 0;
    host.readConfig = async () => (reads++, saved);
    const stop = store.watch();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads).toBe(3);
    stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(reads).toBe(3);
  } finally {
    vi.useRealTimers();
  }
});
it("says how a thread stands, and never guesses", async () => {
  const state = () => threadState(store.getSnapshot(), "t1");
  host.readConfig = failure("read-failed");
  await store.refresh();
  expect(state()).toBe("unknown");
  host.readConfig = async () => saved;
  await store.refresh();
  expect(state()).toBe("off");
  await store.change(on("t1"));
  expect(state()).toBe("on");
  host.readStatus = async () => ({
    running: { ...running, connected: false },
    lastError: null,
    idleStoppedAt: null,
  });
  await store.refresh();
  expect(state()).toBe("not-connected");
  host.readStatus = async () => ({ running: null, lastError: null, idleStoppedAt: null });
  await store.refresh();
  expect(state()).toBe("not-running");
});

it("keeps the reason when the machine cannot be checked, until a check works", async () => {
  host.check = failure("read-failed");
  await store.checkMachine();
  await store.refresh();
  expect(store.getSnapshot()).toMatchObject({
    machine: null,
    machineProblem: { reason: "read-failed" },
  });
  host.check = async () => machine;
  await store.checkMachine();
  expect(store.getSnapshot()).toMatchObject({ machine, machineProblem: null });
});

it("reads nothing before the machine is connected, and trusts nothing after it is lost", async () => {
  let reads = 0;
  host.readConfig = async () => (reads++, setThread(saved, "t1", { enabled: true }));
  store.subscribe(() => {});
  await settle();
  expect(reads).toBe(0);
  const stop = store.watch();
  await settle();
  expect(threadState(viewOf(store.getSnapshot(), true), "t1")).toBe("on");
  stop();
  expect(viewOf(store.getSnapshot(), false).problem).toBe("disconnected");
  expect(threadState(viewOf(store.getSnapshot(), false), "t1")).toBe("unknown");
});

const goIdle = () => {
  let starts = 0;
  let current: Pick<HostState, "running" | "lastError" | "idleStoppedAt"> = {
    running: null,
    lastError: null,
    idleStoppedAt: "2026-12-29T00:00:00.000Z",
  };
  host.readStatus = async () => current;
  host.check = async () => ({ ...machine, ...current });
  host.start = async () => {
    starts += 1;
    current = { running, lastError: null, idleStoppedAt: null };
  };
  return () => starts;
};
it("starts an idle watcher again when a God mode thread needs it, and not before", async () => {
  saved = on("t1")(saved);
  const starts = goIdle();
  needing.add("t2");
  await store.refresh();
  expect(starts()).toBe(0);
  expect(threadState(store.getSnapshot(), "t1")).toBe("idle");
  needing.add("t1");
  await store.refresh();
  await settle();
  expect(starts()).toBe(1);
  expect(threadState(store.getSnapshot(), "t1")).toBe("on");
});
it("starts an idle watcher again when God mode is switched on, and not when it is switched off", async () => {
  const starts = goIdle();
  saved = on("t1")(saved);
  await store.refresh();
  await store.setEnabled("t1", false);
  await settle();
  expect(starts()).toBe(0);
  await store.setEnabled("t1", true);
  await settle();
  expect(starts()).toBe(1);
});
it("does not start a watcher that was stopped by hand", async () => {
  saved = on("t1")(saved);
  const starts = goIdle();
  host.readStatus = async () => ({ running: null, lastError: null, idleStoppedAt: null });
  needing.add("t1");
  await store.refresh();
  await settle();
  expect(starts()).toBe(0);
});
it("tries to start an idle watcher once, then leaves it to the user", async () => {
  saved = on("t1")(saved);
  goIdle();
  let tries = 0;
  host.start = () => (tries++, failure("start-failed")());
  needing.add("t1");
  for (let i = 0; i < 3; i++) {
    await store.refresh();
    await settle();
  }
  expect(tries).toBe(1);
  expect(threadState(store.getSnapshot(), "t1")).toBe("not-running");
});

it.each([
  [true, "came after the stop", "2026-12-29T00:00:01Z"],
  [false, "was left for the user before it", "2026-12-28T23:00:00Z"],
])("says needed=%s for a prompt that %s", (needed, _case, createdAt) => {
  const pendingRuntimeRequest = {
    id: "r1",
    kind: "command",
    createdAt: DateTime.makeUnsafe(createdAt),
  } as const;
  const thread = {
    hasPendingApprovals: true,
    source: { pendingRuntimeRequest },
  } as unknown as Parameters<typeof threadNeedsWatcher>[0];
  expect(threadNeedsWatcher(thread, "2026-12-29T00:00:00.000Z")).toBe(needed);
});

it("marks only a thread that is on in the list, and keeps the mark while the machine is away", async () => {
  saved = on("t1")(saved);
  const mark = (id: string, connected = true) =>
    enabledThreadState(viewOf(store.getSnapshot(), connected), id);
  expect(mark("t1")).toBeNull();
  await store.refresh();
  expect([mark("t1"), mark("t2")]).toEqual(["on", null]);
  expect([mark("t1", false), mark("t2", false)]).toEqual(["unknown", null]);
});

const twoStores = () => {
  const saves: [GodModeConfig, GodModeConfig] = [DEFAULT_CONFIG, DEFAULT_CONFIG];
  const stores = saves.map((_, i) =>
    createGodmodeStore(
      {
        ...host,
        readConfig: async () => saves[i]!,
        updateConfig: async (change) => (saves[i] = change(saves[i]!)),
      },
      () => false,
    ),
  );
  return { saves, stores, joined: joinStores(stores) };
};
it("joins machines into one snapshot that changes only when one of them does", async () => {
  const { stores, joined } = twoStores();
  let calls = 0;
  const stop = joined.subscribe(() => calls++);
  const first = joined.getSnapshot();
  expect(joined.getSnapshot()).toBe(first);
  await stores[1]!.refresh();
  expect(calls).toBeGreaterThan(0);
  expect(joined.getSnapshot()).not.toBe(first);
  expect(joined.getSnapshot()[1]!.config).toEqual(DEFAULT_CONFIG);
  stop();
  calls = 0;
  await stores[0]!.refresh();
  expect(calls).toBe(0);
});
it("shows a value only when all machines have it", () => {
  expect(sharedValue([1, 1])).toEqual({ mixed: false, value: 1 });
  expect(sharedValue([1, 2]).mixed).toBe(true);
  expect(
    sharedValue([
      { instanceId: "codex", model: "a" },
      { instanceId: "codex", model: "a" },
    ]).mixed,
  ).toBe(false);
});
it("saves general criteria on every machine, and a cleared field never removes criteria that differ", async () => {
  const { saves, stores } = twoStores();
  saves[0] = { ...DEFAULT_CONFIG, generalCriteria: "never push" };
  await Promise.all(stores.map((each) => each.refresh()));
  const save = () => Promise.all(stores.map((each) => each.saveCriteria(GENERAL_CRITERIA)));
  const criteria = () => saves.map((config) => config.generalCriteria);
  draftGeneralCriteria(stores, "x");
  draftGeneralCriteria(stores, " ");
  await save();
  expect(criteria()).toEqual(["never push", ""]);
  draftGeneralCriteria(stores, "only git commit");
  await save();
  expect(criteria()).toEqual(["only git commit", "only git commit"]);
  draftGeneralCriteria(stores, "");
  await save();
  expect(criteria()).toEqual(["", ""]);
});
