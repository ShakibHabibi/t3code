import { createFileRoute } from "@tanstack/react-router";

import { ShortcutPage } from "../components/shortcut/ShortcutPage";

export const Route = createFileRoute("/_chat/shortcut")({
  component: ShortcutPage,
});
