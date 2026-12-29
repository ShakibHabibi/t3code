import { beforeEach, expect, it } from "vite-plus/test";

import { ShortcutApiError } from "./shortcutApi";
import { createStoryList } from "./shortcutStoryList";
import type { Page, ShortcutStorySlim, StoryListQuery } from "./shortcutTypes";

type Answer = Page<ShortcutStorySlim>;
const OPEN: StoryListQuery = { orderBy: "updated_at", stateTypes: ["started"] };
const DONE: StoryListQuery = { orderBy: "updated_at", stateTypes: ["done"] };

let pending: Array<{
  query: StoryListQuery;
  cursor: string | undefined;
  resolve: (answer: Answer) => void;
  reject: (error: unknown) => void;
}>;
let now: number;
let list: ReturnType<typeof createStoryList>;

const page = (ids: ReadonlyArray<number>, nextCursor: string | null = null): Answer => ({
  items: ids.map((id) => ({ id, name: `Story ${id}` })),
  total: 9,
  nextCursor,
});
const ids = () => list.getSnapshot().stories.map(({ id }) => id);
const settle = async (action: () => void) => {
  action();
  // Enough microtasks for the store to take the answer and publish it.
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
};

beforeEach(() => {
  pending = [];
  now = 0;
  list = createStoryList({
    load: (query, cursor) =>
      new Promise((resolve, reject) => void pending.push({ query, cursor, resolve, reject })),
    now: () => now,
  });
});

it("loads the first page, then appends the next without repeats", async () => {
  list.show(OPEN);
  expect(list.getSnapshot()).toMatchObject({ isLoading: true, stories: [] });
  await settle(() => pending[0]!.resolve(page([1, 2], "c2")));
  expect(list.getSnapshot()).toMatchObject({ isLoading: false, hasMore: true, total: 9 });
  list.loadMore();
  list.loadMore();
  expect(pending).toHaveLength(2);
  expect(pending[1]!.cursor).toBe("c2");
  await settle(() => pending[1]!.resolve(page([2, 3])));
  expect(ids()).toEqual([1, 2, 3]);
  expect(list.getSnapshot().hasMore).toBe(false);
});
it("keeps its rows when a refresh or load more fails, and does not retry", async () => {
  list.show(OPEN);
  await settle(() => pending[0]!.resolve(page([1], "c2")));
  const limited = new ShortcutApiError({ kind: "rate-limited", retryAfterSeconds: 7 });
  list.refresh();
  await settle(() => pending[1]!.reject(limited));
  expect(ids()).toEqual([1]);
  expect(list.getSnapshot().error).toMatchObject({ kind: "rate-limited" });
  list.loadMore();
  await settle(() => pending[2]!.reject(limited));
  expect(ids()).toEqual([1]);
  expect(list.getSnapshot().hasMore).toBe(true);
  expect(pending).toHaveLength(3);
});
it("ignores an answer to filters that are no longer selected", async () => {
  list.show(OPEN);
  list.show(DONE);
  await settle(() => pending[1]!.resolve(page([5])));
  await settle(() => pending[0]!.resolve(page([1])));
  expect(ids()).toEqual([5]);
});
it("does not leave another filter's rows on screen when the new filter fails", async () => {
  list.show(OPEN);
  await settle(() => pending[0]!.resolve(page([1])));
  list.show(DONE);
  await settle(() => pending[1]!.reject(new ShortcutApiError({ kind: "network" })));
  expect(ids()).toEqual([]);
});
it("does nothing when the same filters are shown again", async () => {
  list.show(OPEN);
  list.show({ ...OPEN });
  expect(pending).toHaveLength(1);
});
it("reloads as many pages as were on screen", async () => {
  list.show(OPEN);
  await settle(() => pending[0]!.resolve(page([1], "c2")));
  list.loadMore();
  await settle(() => pending[1]!.resolve(page([2])));
  list.refresh();
  await settle(() => pending[2]!.resolve(page([1], "c2b")));
  expect(ids()).toEqual([1, 2]);
  await settle(() => pending[3]!.resolve(page([3])));
  expect(ids()).toEqual([1, 3]);
});
it("refreshes by itself only when its rows are five minutes old", async () => {
  list.show(OPEN);
  await settle(() => pending[0]!.resolve(page([1])));
  now = 299_000;
  expect(list.refreshIfStale()).toBe(false);
  now = 300_000;
  expect(list.refreshIfStale()).toBe(true);
  expect(pending).toHaveLength(2);
});
it("replaces one row after an edit", async () => {
  list.show(OPEN);
  await settle(() => pending[0]!.resolve(page([1, 2])));
  list.replace({ id: 2, name: "Renamed" });
  expect(list.getSnapshot().stories.map(({ name }) => name)).toEqual(["Story 1", "Renamed"]);
});
