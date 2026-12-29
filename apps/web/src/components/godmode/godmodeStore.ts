import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useEffect, useSyncExternalStore } from "react";

import { useEnvironmentConnectedWithConfig } from "~/state/environments";

import {
  setThread,
  threadConfig,
  type GodModeConfig,
  type GodModeLogLine,
  type GodModeStatus,
} from "./godmodeConfig";
import {
  GodmodeHostError,
  godmodeHost,
  isGodmodeHostError,
  type GodmodeHost,
  type HostState,
} from "./godmodeHost";

const REFRESH_MS = 30_000;
/** The key of the general criteria among the drafts. Threads use their id. */
export const GENERAL_CRITERIA = "general";

export type GodmodeAction = "install" | "start" | "stop";

export interface GodmodeSnapshot {
  /** Null until it is read, and while the file is not valid. */
  readonly config: GodModeConfig | null;
  readonly running: GodModeStatus | null;
  readonly lastError: string | null;
  /** Null until `checkMachine` has worked. */
  readonly machine: HostState | null;
  readonly machineProblem: GodmodeHostError | null;
  readonly log: readonly GodModeLogLine[] | "failed" | null;
  readonly busy: GodmodeAction | null;
  readonly problem: GodmodeHostError["reason"] | null;
  /** Criteria that were typed and are not on the machine yet. */
  readonly drafts: Readonly<Record<string, string>>;
}

export type GodmodeThreadState = "unknown" | "off" | "on" | "not-connected" | "not-running";

export function threadState(
  { config, running, problem }: GodmodeSnapshot,
  threadId: string,
): GodmodeThreadState {
  if (config === null || problem !== null) return "unknown";
  if (!threadConfig(config, threadId).enabled) return "off";
  if (!running) return "not-running";
  return running.connected ? "on" : "not-connected";
}

/** What was read before a connection was lost says nothing about now. */
export const viewOf = (snapshot: GodmodeSnapshot, connected: boolean): GodmodeSnapshot =>
  connected ? snapshot : { ...snapshot, running: null, problem: "disconnected" };

const withCriteria = (config: GodModeConfig, key: string, criteria: string) =>
  key === GENERAL_CRITERIA
    ? { ...config, generalCriteria: criteria }
    : setThread(config, key, { criteria });

const toHostError = (error: unknown) =>
  isGodmodeHostError(error)
    ? error
    : new GodmodeHostError({
        reason: "read-failed",
        ...(error instanceof Error ? { detail: error.message } : {}),
      });

export function createGodmodeStore(host: GodmodeHost) {
  const listeners = new Set<() => void>();
  let snapshot: GodmodeSnapshot = {
    config: null,
    running: null,
    lastError: null,
    machine: null,
    machineProblem: null,
    log: null,
    busy: null,
    problem: null,
    drafts: {},
  };
  let loadedAt = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setInterval> | undefined;
  let watchers = 0;
  /** The settings on the machine, as far as this page knows. */
  let saved: GodModeConfig | null = null;
  let waiting: ((config: GodModeConfig) => GodModeConfig)[] = [];
  let version = 0;

  const set = (change: Partial<GodmodeSnapshot>) => {
    snapshot = { ...snapshot, ...change };
    for (const listener of listeners) listener();
  };
  const showConfig = () =>
    set({ config: saved && waiting.reduce((config, change) => change(config), saved) });

  const readStatus = async () => {
    try {
      set(await host.readStatus());
    } catch {
      set({ running: null });
    }
  };
  const readConfig = async () => {
    const started = version;
    try {
      const config = await host.readConfig();
      if (started !== version) return;
      saved = config;
      set({ problem: null });
    } catch (error) {
      if (started !== version) return;
      const { reason } = toHostError(error);
      if (reason === "bad-config") saved = null;
      set({ problem: reason });
    }
    showConfig();
  };
  const refresh = async () => {
    loadedAt = Date.now();
    await Promise.all([readConfig(), readStatus()]);
  };
  const checkMachine = async () => {
    set({ machineProblem: null });
    try {
      const machine = await host.check();
      set({ machine, running: machine.running, lastError: machine.lastError });
    } catch (error) {
      set({ machineProblem: toHostError(error) });
    }
  };

  /** Shows the change at once. Resolves to the error when it could not be saved. */
  const change = async (change: (config: GodModeConfig) => GodModeConfig) => {
    version += 1;
    waiting = [...waiting, change];
    showConfig();
    let failure: GodmodeHostError | null = null;
    try {
      saved = await host.updateConfig(change);
    } catch (error) {
      failure = toHostError(error);
    }
    version += 1;
    waiting = waiting.filter((other) => other !== change);
    showConfig();
    return failure;
  };
  const dropDrafts = (written: Readonly<Record<string, string>>) =>
    set({
      drafts: Object.fromEntries(
        Object.entries(snapshot.drafts).filter(([key, text]) => written[key] !== text),
      ),
    });
  const changeWithDrafts = async (
    keys: readonly string[],
    also: (config: GodModeConfig) => GodModeConfig = (config) => config,
  ) => {
    const written = Object.fromEntries(
      Object.entries(snapshot.drafts).filter(([key]) => keys.includes(key)),
    );
    const failure = await change((config) =>
      also(
        Object.entries(written).reduce(
          (next, [key, criteria]) => withCriteria(next, key, criteria),
          config,
        ),
      ),
    );
    if (failure === null) dropDrafts(written);
    return failure;
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Reads the machine now and every 30 seconds, until the last caller stops. */
    watch() {
      watchers += 1;
      if (Date.now() - loadedAt >= REFRESH_MS) void refresh();
      timer ??= setInterval(() => void refresh(), REFRESH_MS);
      return () => {
        watchers -= 1;
        if (watchers > 0) return;
        clearInterval(timer);
        timer = undefined;
      };
    },
    refresh,
    checkMachine,
    async loadLog() {
      try {
        set({ log: await host.readLog() });
      } catch {
        set({ log: "failed" });
      }
    },

    change,
    setDraft: (key: string, text: string) => set({ drafts: { ...snapshot.drafts, [key]: text } }),
    async saveCriteria(key: string) {
      const draft = snapshot.drafts[key];
      if (draft === undefined) return null;
      const now =
        key === GENERAL_CRITERIA
          ? snapshot.config?.generalCriteria
          : snapshot.config && threadConfig(snapshot.config, key).criteria;
      if (draft !== now) return changeWithDrafts([key]);
      dropDrafts({ [key]: draft });
      return null;
    },
    /** Criteria on screen go with the switch in one write, so it is never on without them. */
    setEnabled: (threadId: string, enabled: boolean) => {
      const also = (config: GodModeConfig) => setThread(config, threadId, { enabled });
      return enabled ? changeWithDrafts([GENERAL_CRITERIA, threadId], also) : change(also);
    },

    async act(action: GodmodeAction) {
      set({ busy: action });
      let failure: GodmodeHostError | null = null;
      try {
        await host[action]();
      } catch (error) {
        failure = toHostError(error);
      }
      await checkMachine();
      set({ busy: null });
      return failure;
    },
  };
}

export type GodmodeStore = ReturnType<typeof createGodmodeStore>;

const stores = new Map<EnvironmentId, GodmodeStore>();

export function useGodmode(environmentId: EnvironmentId) {
  let store = stores.get(environmentId);
  if (!store) {
    store = createGodmodeStore(godmodeHost(environmentId));
    stores.set(environmentId, store);
  }
  const connected = useEnvironmentConnectedWithConfig(environmentId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the machine's files while it is connected
  useEffect(() => (connected ? store.watch() : undefined), [connected, store]);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return { ...viewOf(snapshot, connected), connected, store };
}
