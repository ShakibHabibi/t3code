import { expect, it } from "vite-plus/test";

import type { ShortcutStorySlim, StoryListQuery } from "./shortcutTypes";
import { loadStoriesByState } from "./storiesByState";

const story = (id: number, state: number, minute: number): ShortcutStorySlim => ({
  id,
  name: `Story ${id}`,
  workflow_state: { id: state, name: `State ${state}` },
  updated_at: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(),
});
const DEV = { id: 8, name: "In Development" };
const QA = { id: 9, name: "In QA" };

/** Two rows a page, with the offset as the cursor. */
function server(rows: Record<string, ReadonlyArray<ShortcutStorySlim>>) {
  const calls: Array<StoryListQuery> = [];
  const load = loadStoriesByState(async (query, cursor) => {
    calls.push(query);
    const all = rows[query.search ?? String(query.stateId)] ?? [];
    const from = Number(cursor ?? 0);
    return {
      items: all.slice(from, from + 2),
      total: all.length,
      nextCursor: from + 2 < all.length ? String(from + 2) : null,
    };
  });
  return { load, calls };
}
async function readAll(load: ReturnType<typeof server>["load"], query: StoryListQuery) {
  const pages: Array<Array<number>> = [];
  let cursor: string | undefined;
  do {
    const page = await load(query, cursor);
    pages.push(page.items.map(({ id }) => id));
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined && pages.length < 20);
  return pages;
}

it("merges several states newest first, and shows nothing before its turn", async () => {
  const { load } = server({
    8: [story(1, 8, 50), story(2, 8, 40), story(3, 8, 30), story(4, 8, 10)],
    9: [story(5, 9, 45), story(6, 9, 5)],
  });
  const pages = await readAll(load, { orderBy: "updated_at", states: [DEV, QA] });
  expect(pages[0]).toEqual([1, 5, 2]);
  expect(pages.flat()).toEqual([1, 5, 2, 3, 4, 6]);
});
it("counts every state in the total", async () => {
  const { load } = server({ 8: [story(1, 8, 1)], 9: [story(2, 9, 2)] });
  expect((await load({ orderBy: "updated_at", states: [DEV, QA] })).total).toBe(2);
});
it("searches by state name, and drops a state of the same name in another workflow", async () => {
  const { load, calls } = server({
    'login state:"In QA"': [story(1, 9, 2), story(2, 77, 1)],
  });
  const pages = await readAll(load, { orderBy: "updated_at", search: "login", states: [QA] });
  expect(pages.flat()).toEqual([1]);
  expect(calls[0]).not.toHaveProperty("states");
});
it("passes a query without states straight through", async () => {
  const { load, calls } = server({ undefined: [story(1, 8, 1)] });
  expect(await readAll(load, { orderBy: "updated_at" })).toEqual([[1]]);
  expect(calls).toEqual([{ orderBy: "updated_at" }]);
});
