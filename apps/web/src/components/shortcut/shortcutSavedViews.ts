import { SavedViewIdentity } from "@t3tools/client-runtime/saved-views";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";

import type { SavedView, SavedViewsKind } from "../SavedViewsMenu";
import { ShortcutListPreferences, shortcutSearchFromUrl } from "./shortcutSearch.logic";

function normalize(stored: ShortcutListPreferences): ShortcutListPreferences {
  const { story: _story, ...preferences } = shortcutSearchFromUrl({ ...stored });
  return preferences;
}

const key = (preferences: ShortcutListPreferences) => {
  const normalized = normalize(preferences);
  return JSON.stringify({
    ...normalized,
    label: normalized.label?.toSorted(),
    state: normalized.state?.toSorted(),
  });
};

export const SHORTCUT_SAVED_VIEWS = {
  storageKey: "t3.shortcut.savedViews",
  schema: Schema.Array(
    Schema.Struct({ ...SavedViewIdentity.fields, preferences: ShortcutListPreferences }),
  ),
  empty: [],
  list: "issue",
  placeholder: msg("My Open Stories"),
  suggestedName: (preferences) => (preferences.who === "owned" ? msg("My Open Stories") : ""),
  normalize,
  matches: (view: SavedView<ShortcutListPreferences>, preferences) =>
    key(view.preferences) === key(preferences),
} as const satisfies SavedViewsKind<ShortcutListPreferences, ShortcutListPreferences, unknown>;
