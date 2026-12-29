import { useSyncExternalStore } from "react";

import {
  createShortcutClient,
  type ShortcutApiError,
  type ShortcutClient,
  toShortcutApiError,
} from "./shortcutApi";
import type { ShortcutContext } from "./shortcutConvert";
import { createStoryList, type StoryList } from "./shortcutStoryList";
import { clearToken, getToken } from "./shortcutToken";
import type {
  ShortcutIdentity,
  ShortcutLabel,
  ShortcutMember,
  ShortcutTeam,
} from "./shortcutTypes";

export interface ShortcutSession {
  readonly client: ShortcutClient;
  readonly me: ShortcutIdentity;
  readonly canEdit: boolean;
  readonly canComment: boolean;
  readonly context: ShortcutContext;
  readonly names: {
    readonly labels: ReadonlyArray<ShortcutLabel>;
    readonly members: ReadonlyArray<ShortcutMember>;
    readonly teams: ReadonlyArray<ShortcutTeam>;
  };
  readonly list: StoryList;
}

export type ShortcutConnection =
  | { readonly status: "disconnected"; readonly expired: boolean }
  | { readonly status: "connecting" }
  | { readonly status: "failed"; readonly error: ShortcutApiError }
  | { readonly status: "ready"; readonly session: ShortcutSession };

const EDIT_SCOPES = new Set(["write", "admin", "story-write"]);
const COMMENT_SCOPES = new Set(["write", "admin", "comment-write"]);

interface Named {
  readonly name?: string | undefined;
}
const byName = (left: Named, right: Named) => (left.name ?? "").localeCompare(right.name ?? "");

async function openSession(): Promise<ShortcutSession> {
  const client = createShortcutClient({
    getToken,
    fetch: (input, init) => globalThis.fetch(input, init),
  });
  const me = await client.whoami();
  const [members, labels, states, teams] = await Promise.all([
    client.listMembers(),
    client.listLabels(),
    client.listWorkflowStates(),
    client.listTeams(),
  ]);
  return {
    client,
    me,
    canEdit: me.scopes.some((scope) => EDIT_SCOPES.has(scope)),
    canComment: me.scopes.some((scope) => COMMENT_SCOPES.has(scope)),
    context: {
      workspaceSlug: me.workspaceSlug,
      members: new Map(members.map((member) => [member.id, member])),
      labels: new Map(labels.map((label) => [label.id, label])),
      states,
    },
    names: {
      labels: labels.toSorted(byName),
      members: members.filter((member) => !member.disabled).toSorted(byName),
      teams: teams.toSorted(byName),
    },
    list: createStoryList({ load: client.listStories }),
  };
}

// Module state, like the token: both outlive the page and neither outlives the app window.
let connection: ShortcutConnection = { status: "disconnected", expired: false };
let attempt = 0;
const listeners = new Set<() => void>();

function publish(next: ShortcutConnection) {
  connection = next;
  for (const listener of listeners) listener();
}

/** Drops the token and everything read with it. */
export function disconnectShortcut({ expired = false }: { readonly expired?: boolean } = {}) {
  attempt += 1;
  clearToken();
  publish({ status: "disconnected", expired });
}

export async function connectShortcut(): Promise<void> {
  const id = ++attempt;
  publish({ status: "connecting" });
  try {
    const session = await openSession();
    if (id === attempt) publish({ status: "ready", session });
  } catch (cause) {
    if (id !== attempt) return;
    const error = toShortcutApiError(cause);
    if (error.kind === "unauthorized") disconnectShortcut({ expired: true });
    else publish({ status: "failed", error });
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useShortcutConnection = () => useSyncExternalStore(subscribe, () => connection);
