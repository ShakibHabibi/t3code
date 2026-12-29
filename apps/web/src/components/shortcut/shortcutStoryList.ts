import { type ShortcutApiError, toShortcutApiError } from "./shortcutApi";
import type { Page, ShortcutStorySlim, StoryListQuery } from "./shortcutTypes";

const STALE_AFTER_MS = 5 * 60_000;

export interface StoryListSnapshot {
  readonly stories: ReadonlyArray<ShortcutStorySlim>;
  readonly total: number;
  readonly isLoading: boolean;
  readonly isLoadingMore: boolean;
  readonly error: ShortcutApiError | null;
  readonly hasMore: boolean;
}

interface Loaded {
  readonly stories: ReadonlyArray<ShortcutStorySlim>;
  readonly total: number;
  readonly cursor: string | null;
  readonly pages: number;
}
const NOTHING: Loaded = { stories: [], total: 0, cursor: null, pages: 0 };

function append(held: Loaded, page: Page<ShortcutStorySlim>): Loaded {
  // Stories move between pages when someone edits one while the list is read.
  const seen = new Set(held.stories.map((story) => story.id));
  return {
    stories: [...held.stories, ...page.items.filter((story) => !seen.has(story.id))],
    total: page.total,
    cursor: page.nextCursor,
    pages: held.pages + 1,
  };
}

/** The rows for one set of filters. It never retries: the page shows the error and a button. */
export function createStoryList(deps: {
  readonly load: (query: StoryListQuery, cursor?: string) => Promise<Page<ShortcutStorySlim>>;
  readonly now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  const listeners = new Set<() => void>();
  let query: StoryListQuery | null = null;
  let loaded = NOTHING;
  let loadedAt = 0;
  let request = 0;
  let snapshot: StoryListSnapshot = {
    stories: [],
    total: 0,
    isLoading: true,
    isLoadingMore: false,
    error: null,
    hasMore: false,
  };

  const publish = (change: Partial<StoryListSnapshot>) => {
    snapshot = {
      ...snapshot,
      stories: loaded.stories,
      total: loaded.total,
      hasMore: loaded.cursor !== null,
      ...change,
    };
    for (const listener of listeners) listener();
  };

  async function reload(pages: number, onFailure: () => void) {
    if (query === null) return;
    const current = query;
    const id = ++request;
    publish({ isLoading: true, isLoadingMore: false, error: null });
    try {
      let next = append(NOTHING, await deps.load(current));
      while (id === request && next.pages < pages && next.cursor !== null)
        next = append(next, await deps.load(current, next.cursor));
      if (id !== request) return;
      loaded = next;
      loadedAt = now();
      publish({ isLoading: false });
    } catch (cause) {
      if (id !== request) return;
      onFailure();
      // A failed read also counts, so focus changes do not repeat it.
      loadedAt = now();
      publish({ isLoading: false, error: toShortcutApiError(cause) });
    }
  }

  const refresh = () => void reload(Math.max(1, loaded.pages), () => undefined);

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    show(next: StoryListQuery) {
      if (query !== null && JSON.stringify(query) === JSON.stringify(next)) return;
      query = next;
      void reload(1, () => {
        loaded = NOTHING;
      });
    },
    refresh,
    /** False when the rows are recent enough to leave alone. */
    refreshIfStale(): boolean {
      if (query === null || snapshot.isLoading || now() - loadedAt < STALE_AFTER_MS) return false;
      refresh();
      return true;
    },
    loadMore() {
      if (query === null || loaded.cursor === null) return;
      if (snapshot.isLoading || snapshot.isLoadingMore) return;
      const id = ++request;
      publish({ isLoadingMore: true, error: null });
      deps.load(query, loaded.cursor).then(
        (page) => {
          if (id !== request) return;
          loaded = append(loaded, page);
          publish({ isLoadingMore: false });
        },
        (cause: unknown) => {
          if (id === request) publish({ isLoadingMore: false, error: toShortcutApiError(cause) });
        },
      );
    },
    /** Shows an edit made in the detail pane without reading the list again. */
    replace(story: ShortcutStorySlim) {
      loaded = {
        ...loaded,
        stories: loaded.stories.map((held) => (held.id === story.id ? story : held)),
      };
      publish({});
    },
  };
}
export type StoryList = ReturnType<typeof createStoryList>;
