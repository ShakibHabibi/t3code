import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  CircleCheckIcon,
  CircleDotIcon,
  LayersIcon,
  ListFilterIcon,
  PenLineIcon,
  TagIcon,
  UserCheckIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuSearchInput,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "~/components/ui/menu";
import type { Unresolved } from "~/i18n/messages";
import { textDirection } from "~/textDirection";

import {
  PullRequestFilterRadioSubmenu,
  type PullRequestFilterOption,
} from "../pullRequest/PullRequestListFilters";
import { resolveFilterOptions } from "../pullRequest/pullRequestListOptions";
import {
  countFilters,
  type ShortcutListPreferences,
  type ShortcutSearch,
} from "./shortcutSearch.logic";
import type { ShortcutSession } from "./shortcutSession";
import { storyStateColor } from "./storyStateColor";
import { StoryStateDot } from "./StoryStateTag";

const STATUS_OPTIONS = [
  { value: "open", label: msg({ context: "story state" })`Open`, Icon: CircleDotIcon },
  { value: "done", label: msg({ context: "story state" })`Done`, Icon: CircleCheckIcon },
  { value: "all", label: msg({ context: "story filter" })`All`, Icon: LayersIcon },
] as const satisfies ReadonlyArray<
  Unresolved<PullRequestFilterOption<ShortcutListPreferences["status"]>>
>;
const WHO_OPTIONS = [
  { value: "all", label: msg({ context: "story filter" })`Everyone`, Icon: UsersIcon },
  { value: "owned", label: msg("Owned by me"), Icon: UserCheckIcon },
  { value: "requested", label: msg("Requested by me"), Icon: PenLineIcon },
] as const satisfies ReadonlyArray<
  Unresolved<PullRequestFilterOption<ShortcutListPreferences["who"]>>
>;

const VISIBLE_CHOICES = 100;

interface Choice {
  readonly value: string;
  readonly label: string;
  readonly detail?: string | undefined;
  readonly color?: string | null;
}

function ChoiceSubmenu({
  icon,
  label,
  searchLabel,
  summary,
  presets,
  choices,
  selected,
  onToggle,
}: {
  icon: ReactNode;
  label: string;
  searchLabel: string;
  summary: string;
  /** Broad choices above the list, each one instead of it. */
  presets?: ReactNode;
  choices: ReadonlyArray<Choice>;
  selected: ReadonlyArray<string>;
  onToggle: (value: string, checked: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const matching = choices.filter((choice) => choice.label.toLowerCase().includes(needle));
  return (
    <MenuPrimitive.FilterProvider filter={null}>
      <MenuSub>
        <MenuSubTrigger>
          {icon}
          <span className="flex-1">{label}</span>
          <span className="min-w-0 max-w-32 truncate text-xs text-muted-foreground">{summary}</span>
        </MenuSubTrigger>
        <MenuSubPopup>
          <MenuSearchInput
            autoFocus
            render={<MenuPrimitive.Input />}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder={searchLabel}
            aria-label={searchLabel}
          />
          <MenuPrimitive.List>
            {needle ? null : presets}
            {matching.length === 0 ? (
              <MenuItem disabled>
                <T>Nothing matches that.</T>
              </MenuItem>
            ) : null}
            {matching.slice(0, VISIBLE_CHOICES).map((choice) => (
              <MenuCheckboxItem
                key={choice.value}
                checked={selected.includes(choice.value)}
                onCheckedChange={(checked) => onToggle(choice.value, checked)}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {choice.color === undefined ? null : <StoryStateDot color={choice.color} />}
                  <span className="min-w-0 flex-1 truncate" dir={textDirection(choice.label)}>
                    {choice.label}
                  </span>
                  {choice.detail ? (
                    <span className="max-w-32 truncate text-xs text-muted-foreground">
                      {choice.detail}
                    </span>
                  ) : null}
                </span>
              </MenuCheckboxItem>
            ))}
            {matching.length > VISIBLE_CHOICES ? (
              <MenuItem disabled>
                <T>Search to see more.</T>
              </MenuItem>
            ) : null}
          </MenuPrimitive.List>
        </MenuSubPopup>
      </MenuSub>
    </MenuPrimitive.FilterProvider>
  );
}

export function ShortcutFiltersMenu({
  search,
  names,
  onChange,
}: {
  search: ShortcutSearch;
  names: ShortcutSession["names"];
  onChange: (patch: Partial<ShortcutSearch>) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const labels = search.label ?? [];
  const chosenStates = search.state ?? [];
  const statuses = resolveFilterOptions(STATUS_OPTIONS, resolve);
  const manyWorkflows = new Set(names.states.map((state) => state.workflow?.id)).size > 1;
  const states = names.states
    .toSorted(
      (left, right) =>
        (left.workflow?.id ?? 0) - (right.workflow?.id ?? 0) ||
        (left.position ?? 0) - (right.position ?? 0),
    )
    .map((state) => ({
      value: String(state.id),
      label: state.name.trim(),
      color: storyStateColor(names.states, state.id),
      detail: manyWorkflows ? state.workflow?.name : undefined,
    }));
  const count = countFilters(search);
  const any = gt({ context: "no filter" })`Any`;
  const members = names.members.map((member) => ({
    value: member.id,
    label: member.name ?? member.mention_name ?? member.id,
  }));
  const teams = names.teams.map((team) => ({ value: team.id, label: team.name }));
  const labelOf = (choices: ReadonlyArray<Choice>, value: string | undefined) =>
    value === undefined ? any : (choices.find((choice) => choice.value === value)?.label ?? value);
  return (
    <Menu>
      <MenuTrigger render={<Button variant="outline" />}>
        <ListFilterIcon className="size-4" />
        <span>
          <T>Filters</T>
        </span>
        {count > 0 ? (
          <span className="rounded-full bg-muted px-1.5 text-xs text-muted-foreground tabular-nums">
            {count}
          </span>
        ) : null}
      </MenuTrigger>
      <MenuPopup align="end" side="bottom">
        <ChoiceSubmenu
          icon={<CircleDotIcon aria-hidden className="size-3.5" />}
          label={gt({ context: "story state filter" })`State`}
          searchLabel={gt`Search states`}
          summary={
            chosenStates.length > 0
              ? chosenStates.map((id) => labelOf(states, String(id))).join(", ")
              : (statuses.find(({ value }) => value === search.status)?.label ?? "")
          }
          presets={
            <>
              {statuses.map(({ value, label }) => (
                <MenuCheckboxItem
                  key={value}
                  checked={chosenStates.length === 0 && search.status === value}
                  onCheckedChange={() => onChange({ status: value, state: undefined })}
                >
                  {label}
                </MenuCheckboxItem>
              ))}
              <MenuSeparator />
            </>
          }
          choices={states}
          selected={chosenStates.map(String)}
          onToggle={(value, checked) => {
            const id = Number(value);
            const next = checked
              ? [...chosenStates, id]
              : chosenStates.filter((held) => held !== id);
            onChange({ state: next.length > 0 ? next : undefined });
          }}
        />
        <PullRequestFilterRadioSubmenu
          label={gt`Involvement`}
          value={search.who}
          options={resolveFilterOptions(WHO_OPTIONS, resolve)}
          onChange={(who) => onChange({ who })}
        />
        <MenuSeparator />
        <ChoiceSubmenu
          icon={<TagIcon aria-hidden className="size-3.5" />}
          label={gt`Labels`}
          searchLabel={gt`Search labels`}
          summary={labels.length === 0 ? any : labels.join(", ")}
          choices={names.labels.map(({ name }) => ({ value: name, label: name }))}
          selected={labels}
          onToggle={(name, checked) =>
            onChange({
              label: checked ? [...labels, name] : labels.filter((held) => held !== name),
            })
          }
        />
        <ChoiceSubmenu
          icon={<UserIcon aria-hidden className="size-3.5" />}
          label={gt`Owner`}
          searchLabel={gt`Search people`}
          summary={labelOf(members, search.owner)}
          choices={members}
          selected={search.owner ? [search.owner] : []}
          onToggle={(owner, checked) => onChange({ owner: checked ? owner : undefined })}
        />
        <ChoiceSubmenu
          icon={<UsersIcon aria-hidden className="size-3.5" />}
          label={gt`Team`}
          searchLabel={gt`Search teams`}
          summary={labelOf(teams, search.team)}
          choices={teams}
          selected={search.team ? [search.team] : []}
          onToggle={(team, checked) => onChange({ team: checked ? team : undefined })}
        />
      </MenuPopup>
    </Menu>
  );
}
