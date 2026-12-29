import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { shortcutSearchFromUrl, type ShortcutSearch } from "./shortcutSearch.logic";

const STORAGE_KEY = "t3.shortcut.preferences";
const decodeStored = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

type PreferenceStorage = Pick<Storage, "getItem" | "setItem">;

function readStored(storage: PreferenceStorage | undefined): Record<string, unknown> {
  try {
    const text = (storage ?? window.localStorage).getItem(STORAGE_KEY);
    return Option.getOrElse(decodeStored(text), () => ({}));
  } catch {
    return {};
  }
}

/** An address without filters of its own opens with the last ones used. */
export function shortcutSearchOnOpen(
  raw: Record<string, unknown>,
  storage?: PreferenceStorage,
): ShortcutSearch {
  const { story, ...filters } = raw;
  const named = Object.values(filters).some((value) => value !== undefined);
  return shortcutSearchFromUrl(named ? raw : { ...readStored(storage), story });
}

export function rememberShortcutFilters(search: ShortcutSearch, storage?: PreferenceStorage): void {
  const { story: _story, ...filters } = shortcutSearchFromUrl({ ...search });
  try {
    (storage ?? window.localStorage).setItem(STORAGE_KEY, JSON.stringify(filters));
  } catch {}
}
