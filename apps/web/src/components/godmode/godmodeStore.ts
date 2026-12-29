import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useSyncExternalStore } from "react";

import type { GodModeConfig, GodModeLogLine, GodModeStatus } from "./godmodeConfig";
import {
  GodmodeHostError,
  godmodeHost,
  isGodmodeHostError,
  type GodmodeHost,
  type HostState,
} from "./godmodeHost";

export type GodmodeAction = "install" | "start" | "stop";

export interface GodmodeSnapshot {
  /** Null until it is read, and while the file is not valid. */
  readonly config: GodModeConfig | null;
  readonly running: GodModeStatus | null;
  readonly lastError: string | null;
  /** Null until `checkMachine` has run. */
  readonly machine: HostState | null;
  readonly log: readonly GodModeLogLine[] | "failed" | null;
  readonly busy: GodmodeAction | null;
  readonly problem: GodmodeHostError["reason"] | null;
}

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
    log: null,
    busy: null,
    problem: null,
  };
  let isLoaded = false;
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
      saved = null;
      set({ problem: toHostError(error).reason });
    }
    showConfig();
  };
  const refresh = async () => {
    isLoaded = true;
    await Promise.all([readConfig(), readStatus()]);
  };
  const checkMachine = async () => {
    try {
      const machine = await host.check();
      set({ machine, running: machine.running, lastError: machine.lastError });
    } catch (error) {
      set({ problem: toHostError(error).reason });
    }
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      if (!isLoaded) void refresh();
      return () => void listeners.delete(listener);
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

    /** Shows the change at once. Resolves to the error when it could not be saved. */
    async change(change: (config: GodModeConfig) => GodModeConfig) {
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
  return { ...useSyncExternalStore(store.subscribe, store.getSnapshot), store };
}
