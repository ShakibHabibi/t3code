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
        if (failure) throw failure;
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

describe("writing", () => {
  it("sends only the difference for labels and owners", async () => {
    await store.setLabels([2, 3]);
    await store.setOwners(["u-2"]);
    expect(sent).toEqual([
      { label_ids_add: [3], label_ids_remove: [1] },
      { owner_ids_add: ["u-2"], owner_ids_remove: ["u-1"] },
    ]);
  });
  it("sends nothing when nothing changed", async () => {
    await store.setLabels([2, 1]);
    await store.setOwners(["u-1"]);
    await store.rename("  Fix login ");
    await store.setState(11);
    await store.setDescription("");
    expect(sent).toEqual([]);
  });
  it("shows the server's story after a change, in the pane and in the list", async () => {
    listed = [];
    await store.rename("Fix sign-in");
    expect(sent).toEqual([{ name: "Fix sign-in" }]);
    expect(store.getSnapshot()).toMatchObject({ pending: false, story: { name: "Fix sign-in" } });
    expect(listed.at(-1)).toMatchObject({ name: "Fix sign-in" });
  });
  it("keeps the real state when a state change fails", async () => {
    failure = new ShortcutApiError({ kind: "forbidden" });
    await expect(store.setState(99)).rejects.toMatchObject({ kind: "forbidden" });
    expect(store.getSnapshot()).toMatchObject({
      pending: false,
      story: { workflow_state: { name: "In Development" } },
    });
  });
  it("counts a change as saved even when the read after it fails", async () => {
    const saving = store.setDescription("New text");
    failure = new ShortcutApiError({ kind: "network" });
    // The update was already sent; only the read that follows it sees the failure.
    await saving;
    expect(sent).toEqual([{ description: "New text" }]);
    expect(store.getSnapshot()).toMatchObject({
      story: { description: "New text" },
      error: { kind: "network" },
    });
  });
  it("posts a trimmed comment and shows it", async () => {
    await store.comment("  Looks good ");
    expect(posted).toEqual(["Looks good"]);
    expect(commentIds()).toEqual([9, 3, 2]);
  });
  it("rejects an empty comment without a request", async () => {
    await expect(store.comment("   ")).rejects.toMatchObject({ kind: "invalid" });
    expect(posted).toEqual([]);
  });
  it("refuses an empty title", async () => {
    await expect(store.rename("  ")).rejects.toMatchObject({ kind: "invalid" });
    expect(sent).toEqual([]);
  });
});
