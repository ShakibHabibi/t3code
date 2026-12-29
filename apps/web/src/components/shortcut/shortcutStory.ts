import { type ShortcutApiError, type ShortcutClient, toShortcutApiError } from "./shortcutApi";
import type { ShortcutComment, ShortcutStory, ShortcutStorySlim } from "./shortcutTypes";

export interface StorySnapshot {
  readonly story: ShortcutStory | null;
  readonly comments: ReadonlyArray<ShortcutComment>;
  readonly isLoading: boolean;
  readonly isLoadingOlder: boolean;
  readonly error: ShortcutApiError | null;
  readonly hasOlderComments: boolean;
}

function withoutRepeats(comments: ReadonlyArray<ShortcutComment>) {
  const seen = new Set<unknown>();
  return comments.filter(({ id }) => !seen.has(id) && seen.add(id));
}

/** One story and its comments, newest first. */
export function createStoryStore({
  id,
  client,
  onChange,
}: {
  readonly id: number;
  readonly client: Pick<
    ShortcutClient,
    "getStory" | "listComments" | "createComment" | "updateStory"
  >;
  /** Told of every read, so the list row shows the same story. */
  readonly onChange: (story: ShortcutStorySlim) => void;
}) {
  const listeners = new Set<() => void>();
  let request = 0;
  let olderCursor: string | null = null;
  let older: ReadonlyArray<ShortcutComment> = [];
  let newest: ReadonlyArray<ShortcutComment> = [];
  let snapshot: StorySnapshot = {
    story: null,
    comments: [],
    isLoading: true,
    isLoadingOlder: false,
    error: null,
    hasOlderComments: false,
  };

  const publish = (change: Partial<StorySnapshot>) => {
    snapshot = {
      ...snapshot,
      comments: withoutRepeats([...newest, ...older]),
      hasOlderComments: olderCursor !== null,
      ...change,
    };
    for (const listener of listeners) listener();
  };

  async function refresh(): Promise<void> {
    const current = ++request;
    publish({ isLoading: true, isLoadingOlder: false, error: null });
    try {
      const [story, page] = await Promise.all([client.getStory(id), client.listComments(id)]);
      if (current !== request) return;
      if (older.length === 0) olderCursor = page.nextCursor;
      else older = withoutRepeats([...newest, ...older]);
      newest = page.items;
      publish({ isLoading: false, story });
      onChange(story);
    } catch (cause) {
      if (current === request) publish({ isLoading: false, error: toShortcutApiError(cause) });
    }
  }

  async function loadOlderComments(): Promise<void> {
    if (olderCursor === null || snapshot.isLoading || snapshot.isLoadingOlder) return;
    const current = ++request;
    publish({ isLoadingOlder: true, error: null });
    try {
      const page = await client.listComments(id, olderCursor);
      if (current !== request) return;
      older = [...older, ...page.items];
      olderCursor = page.nextCursor;
      publish({ isLoadingOlder: false });
    } catch (cause) {
      if (current === request) publish({ isLoadingOlder: false, error: toShortcutApiError(cause) });
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    refresh,
    loadOlderComments,
  };
}
export type StoryStore = ReturnType<typeof createStoryStore>;
