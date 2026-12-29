import { createFileRoute, type SearchSchemaInput } from "@tanstack/react-router";

import { ShortcutPage } from "../components/shortcut/ShortcutPage";
import {
  shortcutSearchFromUrl,
  type ShortcutSearch,
} from "../components/shortcut/shortcutSearch.logic";

export const Route = createFileRoute("/_chat/shortcut")({
  validateSearch: (raw: Partial<ShortcutSearch> & SearchSchemaInput) => shortcutSearchFromUrl(raw),
  component: ShortcutPage,
});
