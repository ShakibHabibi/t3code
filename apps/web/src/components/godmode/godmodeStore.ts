import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isThreadRunWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as DateTime from "effect/DateTime";
import * as Equal from "effect/Equal";
import { useEffect, useState, useSyncExternalStore } from "react";

import { readThreadShell } from "~/state/entities";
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
  readonly idleStoppedAt: string | null;
  /** Null until `checkMachine` has worked. */
  readonly machine: HostState | null;
  readonly machineProblem: GodmodeHostError | null;
  readonly log: readonly GodModeLogLine[] | "failed" | null;
  readonly busy: GodmodeAction | null;
  readonly problem: GodmodeHostError["reason"] | null;
  /** Criteria that were typed and are not on the machine yet. */
  readonly drafts: Readonly<Record<string, string>>;
}

export type GodmodeThreadState =
  | "unknown"
  | "off"
  | "on"
  | "idle"
  | "not-connected"
  | "not-running";

export function threadState(
  { config, running, idleStoppedAt, problem }: GodmodeSnapshot,
  threadId: string,
): GodmodeThreadState {
  if (config === null || problem !== null) return "unknown";
  if (!threadConfig(config, threadId).enabled) return "off";
  if (!running) return idleStoppedAt === null ? "not-running" : "idle";
  return running.connected ? "on" : "not-connected";
}

/** Null when God mode is off, as far as is known. A lost connection does not hide that it was on. */
export const enabledThreadState = (snapshot: GodmodeSnapshot, threadId: string) =>
  snapshot.config !== null && threadConfig(snapshot.config, threadId).enabled
    ? threadState(snapshot, threadId)
    : null;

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

/** The thread needs the watcher that stopped at `idleStoppedAt`. */
export type NeedsWatcher = (threadId: string, idleStoppedAt: string) => boolean;

/** A prompt from before the stop was left for the user, so it does not count. */
export const threadNeedsWatcher = (
  thread: Parameters<typeof isThreadRunWorking>[0] & {
    readonly source: Pick<EnvironmentThreadShell["source"], "pendingRuntimeRequest">;
  },
  idleStoppedAt: string,
) => {
  const pending = thread.source.pendingRuntimeRequest;
  return (
    isThreadRunWorking(thread) ||
    (pending !== null && DateTime.toEpochMillis(pending.createdAt) > Date.parse(idleStoppedAt))
  );
};

export function createGodmodeStore(host: GodmodeHost, needsWatcher: NeedsWatcher) {
  const listeners = new Set<() => void>();
  let snapshot: GodmodeSnapshot = {
    config: null,
    running: null,
    lastError: null,
    idleStoppedAt: null,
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
  /** One failed start is enough. After that the user starts it. */
  let startFailed = false;

  const set = (change: Partial<GodmodeSnapshot>) => {
    snapshot = { ...snapshot, ...change };
    for (const listener of listeners) listener();
  };
  const showConfig = () =>
    set({ config: saved && waiting.reduce((config, change) => change(config), saved) });

  const showStatus = (
    status: Pick<HostState, "running" | "lastError" | "idleStoppedAt">,
    also: Partial<GodmodeSnapshot> = {},
  ) =>
    set({
      running: status.running,
      lastError: status.lastError,
      idleStoppedAt: startFailed ? null : status.idleStoppedAt,
      ...also,
    });
  const readStatus = async () => {
    try {
      showStatus(await host.readStatus());
    } catch {
      set({ running: null, idleStoppedAt: null });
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
    const { idleStoppedAt } = snapshot;
    if (idleStoppedAt !== null) startIfIdle((threadId) => needsWatcher(threadId, idleStoppedAt));
  };
  const checkMachine = async () => {
    set({ machineProblem: null });
    try {
      const machine = await host.check();
      showStatus(machine, { machine });
    } catch (error) {
      set({ machineProblem: toHostError(error) });
    }
  };

  const act = async (action: GodmodeAction) => {
    set({ busy: action });
    let failure: GodmodeHostError | null = null;
    try {
      await host[action]();
    } catch (error) {
      failure = toHostError(error);
    }
    startFailed = action === "start" && failure !== null;
    await checkMachine();
    set({ busy: null });
    return failure;
  };
  const startIfIdle = (isNeeded: (threadId: string) => boolean) => {
    const { config, idleStoppedAt, busy, problem } = snapshot;
    if (idleStoppedAt === null || config === null || busy !== null || problem !== null) return;
    if (Object.entries(config.threads).some(([id, { enabled }]) => enabled && isNeeded(id)))
      void act("start");
  };

  /** Shows the change at once. Resolves to the error when it could not be saved. */
  const save = async (change: (config: GodModeConfig) => GodModeConfig) => {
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
  /** New settings can answer a prompt that an idle watcher left for the user. */
  const change = async (change: (config: GodModeConfig) => GodModeConfig) => {
    const failure = await save(change);
    if (failure === null) startIfIdle(() => true);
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
    dropDraft(key: string) {
      const { [key]: _dropped, ...drafts } = snapshot.drafts;
      set({ drafts });
    },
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
      return enabled ? changeWithDrafts([GENERAL_CRITERIA, threadId], also) : save(also);
    },

    act,
  };
}

export type GodmodeStore = ReturnType<typeof createGodmodeStore>;

/** What several machines agree on. While they differ, `value` is only the first machine's. */
export function sharedValue<A>(values: readonly [A, ...A[]]): { mixed: boolean; value: A } {
  const [value, ...others] = values;
  return { mixed: others.some((other) => !Equal.equals(other, value)), value };
}

export const generalCriteriaOf = ({ config, drafts }: GodmodeSnapshot) =>
  drafts[GENERAL_CRITERIA] ?? config?.generalCriteria ?? "";

/** No criteria means that everything is approved, so an empty field may not stand for "Mixed". */
export function draftGeneralCriteria(stores: readonly GodmodeStore[], text: string) {
  const saved = new Set(stores.map((store) => store.getSnapshot().config?.generalCriteria));
  for (const store of stores) {
    if (saved.size > 1 && text.trim() === "") store.dropDraft(GENERAL_CRITERIA);
    else store.setDraft(GENERAL_CRITERIA, text);
  }
}

export function joinStores(stores: readonly GodmodeStore[]) {
  let joined: readonly GodmodeSnapshot[] = [];
  return {
    stores,
    subscribe(listener: () => void) {
      const stops = stores.map((store) => store.subscribe(listener));
      return () => stops.forEach((stop) => stop());
    },
    getSnapshot() {
      const next = stores.map((store) => store.getSnapshot());
      if (next.length !== joined.length || next.some((snapshot, i) => snapshot !== joined[i]))
        joined = next;
      return joined;
    },
  };
}

const stores = new Map<EnvironmentId, GodmodeStore>();

function storeFor(environmentId: EnvironmentId) {
  let store = stores.get(environmentId);
  if (!store) {
    store = createGodmodeStore(godmodeHost(environmentId), (threadId, idleStoppedAt) => {
      const thread = readThreadShell({ environmentId, threadId: ThreadId.make(threadId) });
      return thread !== null && threadNeedsWatcher(thread, idleStoppedAt);
    });
    stores.set(environmentId, store);
  }
  return store;
}

function useWatchedStore(environmentId: EnvironmentId) {
  const store = storeFor(environmentId);
  const connected = useEnvironmentConnectedWithConfig(environmentId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the machine's files while it is connected
  useEffect(() => (connected ? store.watch() : undefined), [connected, store]);
  return { connected, store };
}

export function useGodmode(environmentId: EnvironmentId) {
  const { connected, store } = useWatchedStore(environmentId);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return { ...viewOf(snapshot, connected), connected, store };
}

/** For connected machines. The list may not change while the component is mounted. */
export function useGodmodes(environmentIds: readonly EnvironmentId[]) {
  const [joined] = useState(() => joinStores(environmentIds.map(storeFor)));
  const snapshots = useSyncExternalStore(joined.subscribe, joined.getSnapshot);
  return { stores: joined.stores, snapshots };
}

/** For lists: renders again only when this thread's state changes. */
export function useGodmodeThreadState({ environmentId, threadId }: ScopedThreadRef) {
  const { connected, store } = useWatchedStore(environmentId);
  return useSyncExternalStore(store.subscribe, () =>
    enabledThreadState(viewOf(store.getSnapshot(), connected), threadId),
  );
}
