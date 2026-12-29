import { createFileRoute } from "@tanstack/react-router";

import { GodModeSettings } from "../components/godmode/GodModeSettings";

export const Route = createFileRoute("/_chat/settings/god-mode")({
  component: GodModeSettings,
});
