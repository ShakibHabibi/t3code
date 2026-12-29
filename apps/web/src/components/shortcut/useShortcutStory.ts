import type { IssueDetail } from "@t3tools/contracts/issue";
import { useEffect, useState, useSyncExternalStore } from "react";

import { toIssueDetail } from "./shortcutConvert";
import type { ShortcutSession } from "./shortcutSession";
import { createStoryStore } from "./shortcutStory";
import type { ShortcutStory } from "./shortcutTypes";

export interface StoryExtras {
  readonly type: string | null;
  readonly epic: string | null;
  readonly iteration: string | null;
  readonly estimate: number | null;
  readonly team: string | null;
}

const extrasOf = (story: ShortcutStory): StoryExtras => ({
  type: story.story_type ?? null,
  epic: story.epic?.name ?? null,
  iteration: story.iterations?.entities.at(-1)?.name ?? null,
  estimate: story.estimate ?? null,
  team: story.team?.name ?? null,
});

/** Mount with the story id as the key: one store serves one story. */
export function useShortcutStory({ api, list, context }: ShortcutSession, id: number) {
  const [store] = useState(() => createStoryStore({ id, client: api, onChange: list.replace }));
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the story over the network when its pane opens
  useEffect(() => void store.refresh(), [store]);
  const { story } = snapshot;
  const detail: IssueDetail | null = story
    ? toIssueDetail(story, snapshot.comments, context)
    : null;
  return { ...snapshot, detail, extras: story ? extrasOf(story) : null, store };
}
