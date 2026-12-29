import { ShortcutApiError, type ShortcutClient, toShortcutApiError } from "./shortcutApi";
import type {
  ShortcutComment,
  ShortcutStory,
  ShortcutStorySlim,
  StoryPatch,
} from "./shortcutTypes";

export interface StorySnapshot {
  readonly story: ShortcutStory | null;
  readonly comments: ReadonlyArray<ShortcutComment>;
  readonly isLoading: boolean;
  readonly isLoadingOlder: boolean;
  readonly error: ShortcutApiError | null;
  readonly hasOlderComments: boolean;
  /** A change is on its way to Shortcut. */
  readonly pending: boolean;
}

function withoutRepeats(comments: ReadonlyArray<ShortcutComment>) {
  const seen = new Set<unknown>();
  return comments.filter(({ id }) => !seen.has(id) && seen.add(id));
}

function difference<Id>(held: ReadonlyArray<Id>, next: ReadonlyArray<Id>) {
  return {
    add: next.filter((id) => !held.includes(id)),
    remove: held.filter((id) => !next.includes(id)),
  };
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
    pending: false,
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

  /** Rejects with a `ShortcutApiError` when Shortcut refuses; the shown story stays as it was. */
  async function write(send: () => Promise<ShortcutStory | null>): Promise<void> {
    publish({ pending: true });
    try {
      const story = await send();
      if (story !== null) {
        publish({ story });
        onChange(story);
      }
    } catch (cause) {
      throw toShortcutApiError(cause);
    } finally {
      publish({ pending: false });
    }
    await refresh();
  }
  const update = (patch: StoryPatch) => write(() => client.updateStory(id, patch));

  async function comment(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) throw new ShortcutApiError({ kind: "invalid" });
    await write(async () => {
      await client.createComment(id, trimmed);
      return null;
    });
  }

  async function rename(name: string): Promise<void> {
    const trimmed = name.trim();
    if (!trimmed) throw new ShortcutApiError({ kind: "invalid" });
    if (trimmed !== snapshot.story?.name) await update({ name: trimmed });
  }

  async function setDescription(description: string): Promise<void> {
    if (description !== (snapshot.story?.description ?? "")) await update({ description });
  }

  async function setState(workflowStateId: number): Promise<void> {
    if (workflowStateId !== snapshot.story?.workflow_state?.id)
      await update({ workflow_state_id: workflowStateId });
  }

  async function setLabels(next: ReadonlyArray<number>): Promise<void> {
    const held = (snapshot.story?.labels?.entities ?? []).map((label) => label.id);
    const { add, remove } = difference(held, next);
    if (add.length + remove.length === 0) return;
    await update({
      ...(add.length > 0 ? { label_ids_add: add } : {}),
      ...(remove.length > 0 ? { label_ids_remove: remove } : {}),
    });
  }

  async function setOwners(next: ReadonlyArray<string>): Promise<void> {
    const held = (snapshot.story?.owners?.entities ?? []).map((owner) => owner.id);
    const { add, remove } = difference(held, next);
    if (add.length + remove.length === 0) return;
    await update({
      ...(add.length > 0 ? { owner_ids_add: add } : {}),
      ...(remove.length > 0 ? { owner_ids_remove: remove } : {}),
    });
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    refresh,
    loadOlderComments,
    comment,
    rename,
    setDescription,
    setState,
    setLabels,
    setOwners,
  };
}
export type StoryStore = ReturnType<typeof createStoryStore>;
