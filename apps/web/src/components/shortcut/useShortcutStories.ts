import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import { useEffect, useSyncExternalStore } from "react";

import { useLiveRefresh } from "~/hooks/useLiveRefresh";

import type { ShortcutApiError } from "./shortcutApi";
import { toIssueEntry } from "./shortcutConvert";
import { type ShortcutSearch, toStoryListQuery } from "./shortcutSearch.logic";
import type { ShortcutSession } from "./shortcutSession";

export interface ShortcutStories {
  readonly entries: ReadonlyArray<EnvironmentIssueEntry>;
  readonly total: number;
  readonly isLoading: boolean;
  readonly isLoadingMore: boolean;
  readonly error: ShortcutApiError | null;
  readonly hasMore: boolean;
  readonly loadMore: () => void;
  readonly refresh: () => void;
}

export function useShortcutStories(
  { list, me, names, context }: ShortcutSession,
  search: ShortcutSearch,
): ShortcutStories {
  const snapshot = useSyncExternalStore(list.subscribe, list.getSnapshot);
  const query = toStoryListQuery(search, me, names);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the list store reads from the network for the filters in the URL, and ignores a repeat
  useEffect(() => list.show(query), [list, query]);
  useLiveRefresh(list.refreshIfStale, { key: "shortcut-stories" });
  return {
    entries: snapshot.stories.map((story) => toIssueEntry(story, context)),
    total: snapshot.total,
    isLoading: snapshot.isLoading,
    isLoadingMore: snapshot.isLoadingMore,
    error: snapshot.error,
    hasMore: snapshot.hasMore,
    loadMore: list.loadMore,
    refresh: list.refresh,
  };
}
