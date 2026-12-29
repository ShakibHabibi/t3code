import { createFileRoute } from "@tanstack/react-router";

import { ShortcutPage } from "../components/shortcut/ShortcutPage";
import { shortcutSearchFromUrl } from "../components/shortcut/shortcutSearch.logic";

export const Route = createFileRoute("/_chat/shortcut")({
  validateSearch: shortcutSearchFromUrl,
  component: ShortcutPage,
});
