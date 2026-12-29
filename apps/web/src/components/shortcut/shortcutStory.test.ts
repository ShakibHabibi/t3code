import { beforeEach, describe, expect, it } from "vite-plus/test";

import { ShortcutApiError } from "./shortcutApi";
import { createStoryStore } from "./shortcutStory";
import type {
  ShortcutComment,
  ShortcutStory,
  ShortcutStorySlim,
  StoryPatch,
} from "./shortcutTypes";

const STORY: ShortcutStory = {
  id: 7,
  name: "Fix login",
  workflow_state: { id: 11, name: "In Development" },
  labels: {
    entities: [
      { id: 1, name: "bug" },
      { id: 2, name: "ios" },
    ],
  },
  owners: { entities: [{ id: "u-1", name: "Sam" }] },
};
const comment = (id: number): ShortcutComment => ({ id, text: `Comment ${id}` });

let sent: Array<StoryPatch>;
let posted: Array<string>;
let listed: Array<ShortcutStorySlim>;
let failure: ShortcutApiError | null;
let server: { story: ShortcutStory; pages: Record<string, ReadonlyArray<number>> };
let store: ReturnType<typeof createStoryStore>;

const answer = async <T>(value: T): Promise<T> => {
  if (failure) throw failure;
  return value;
};
const commentIds = () => store.getSnapshot().comments.map(({ id }) => id);

beforeEach(async () => {
  sent = [];
  posted = [];
  listed = [];
  failure = null;
  server = { story: STORY, pages: { first: [3, 2], older: [1] } };
  store = createStoryStore({
    id: 7,
    onChange: (story) => void listed.push(story),
    client: {
      getStory: () => answer(server.story),
      listComments: (_id, cursor) =>
        answer({
          items: (cursor ? server.pages.older! : server.pages.first!).map(comment),
          total: 3,
          nextCursor: cursor || server.pages.older!.length === 0 ? null : "older",
        }),
      createComment: async (_id, text) => {
        const created = await answer(comment(9));
        posted.push(text);
        server.pages.first = [9, ...server.pages.first!];
        return created;
      },
      updateStory: async (_id, patch) => {
        await answer(null);
        sent.push(patch);
        server.story = {
          ...server.story,
          ...(patch.name === undefined ? {} : { name: patch.name }),
          ...(patch.description === undefined ? {} : { description: patch.description }),
        };
        return server.story;
      },
    },
  });
  await store.refresh();
});

describe("reading", () => {
  it("loads the story with its newest comments, then the older ones", async () => {
    expect(store.getSnapshot()).toMatchObject({ isLoading: false, error: null, story: { id: 7 } });
    expect(store.getSnapshot().hasOlderComments).toBe(true);
    await store.loadOlderComments();
    expect(commentIds()).toEqual([3, 2, 1]);
    expect(store.getSnapshot().hasOlderComments).toBe(false);
  });
  it("keeps the story when a refresh fails", async () => {
    failure = new ShortcutApiError({ kind: "network" });
    await store.refresh();
    expect(store.getSnapshot()).toMatchObject({ story: { id: 7 }, error: { kind: "network" } });
  });
  it("keeps older comments that were loaded when it refreshes", async () => {
    await store.loadOlderComments();
    server.pages.first = [4, 3];
    await store.refresh();
    expect(commentIds()).toEqual([4, 3, 2, 1]);
    server.pages.first = [6, 5];
    await store.refresh();
    expect(commentIds()).toEqual([6, 5, 4, 3, 2, 1]);
    expect(store.getSnapshot().hasOlderComments).toBe(false);
  });
});
