import { beforeEach, expect, it } from "vite-plus/test";

import { rememberShortcutFilters, shortcutSearchOnOpen } from "./shortcutListPreferences";
import { clearedFilters, countFilters, type ShortcutSearch } from "./shortcutSearch.logic";

let memory: Map<string, string>;
const storage = {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => void memory.set(key, value),
};
const FILTERS: ShortcutSearch = { status: "open", who: "owned", state: [9], label: ["bug"] };

beforeEach(() => void (memory = new Map()));

it("opens with the last filters, but not the last story", () => {
  rememberShortcutFilters({ ...FILTERS, story: "7" }, storage);
  expect(shortcutSearchOnOpen({}, storage)).toEqual(FILTERS);
  expect(shortcutSearchOnOpen({ story: "8" }, storage)).toEqual({ ...FILTERS, story: "8" });
});
it("follows an address that names its own filters", () => {
  rememberShortcutFilters(FILTERS, storage);
  expect(shortcutSearchOnOpen({ status: "done" }, storage)).toEqual({ status: "done", who: "all" });
});
it("uses the defaults when nothing usable is stored", () => {
  expect(shortcutSearchOnOpen({}, storage)).toEqual({ status: "open", who: "all" });
  for (const broken of ["{", "null", "[]", '{"who":3}']) {
    storage.setItem("t3.shortcut.preferences", broken);
    expect(shortcutSearchOnOpen({}, storage)).toEqual({ status: "open", who: "all" });
  }
});
it("clears every filter and the search text, and keeps the sort order and the open story", () => {
  const search: ShortcutSearch = {
    ...FILTERS,
    q: "login",
    owner: "m-1",
    team: "t-1",
    order: "created",
    story: "7",
  };
  expect(countFilters(search)).toBe(5);
  const cleared = { ...search, ...clearedFilters };
  expect(countFilters(cleared)).toBe(0);
  rememberShortcutFilters(cleared, storage);
  expect(shortcutSearchOnOpen({}, storage)).toEqual({
    status: "open",
    who: "all",
    order: "created",
  });
  expect(cleared).toMatchObject({ q: undefined, story: "7" });
});
