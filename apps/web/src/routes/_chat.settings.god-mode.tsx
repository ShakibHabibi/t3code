import { createFileRoute } from "@tanstack/react-router";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { GodModeSettings } from "../components/godmode/GodModeSettings";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);

function SettingsGodModeRoute() {
  const { environmentId } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <GodModeSettings
      environmentId={environmentId ?? null}
      onEnvironmentChange={(next) =>
        void navigate({ search: { environmentId: next }, replace: true })
      }
    />
  );
}

export const Route = createFileRoute("/_chat/settings/god-mode")({
  validateSearch: (raw: Record<string, unknown>): { environmentId?: EnvironmentId } => {
    const environmentId = Option.getOrUndefined(decodeEnvironmentId(raw.environmentId));
    return environmentId ? { environmentId } : {};
  },
  component: SettingsGodModeRoute,
});
