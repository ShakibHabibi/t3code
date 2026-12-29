import { graphemePrefix } from "@t3tools/shared/graphemes";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type {
  ShortcutLabel,
  ShortcutMember,
  ShortcutTeam,
  ShortcutWorkflowState,
  StoryListQuery,
  StoryStateType,
} from "./shortcutTypes";

const TEXT_MAX = 200;
const LABELS_MAX = 20;
const STATES_MAX = 50;
const OPEN_STATE_TYPES: ReadonlyArray<StoryStateType> = ["backlog", "unstarted", "started"];
// No label has this id, so the API answers with no stories.
const NO_SUCH_LABEL = 0;

const Text = Schema.String.check(Schema.isMaxLength(TEXT_MAX));

export const ShortcutListPreferences = Schema.Struct({
  status: Schema.Literals(["open", "done", "all"]),
  /** Ids of workflow states. They replace `status`. */
  state: Schema.optional(Schema.Array(Schema.Number).check(Schema.isMaxLength(STATES_MAX))),
  who: Schema.Literals(["all", "owned", "requested"]),
  q: Schema.optional(Text),
  label: Schema.optional(Schema.Array(Text).check(Schema.isMaxLength(LABELS_MAX))),
  owner: Schema.optional(Text),
  team: Schema.optional(Text),
  order: Schema.optional(Schema.Literal("created")),
});
export type ShortcutListPreferences = typeof ShortcutListPreferences.Type;

export type ShortcutSearch = ShortcutListPreferences & { readonly story?: string | undefined };

const statusOf = Schema.decodeUnknownOption(ShortcutListPreferences.fields.status);
const whoOf = Schema.decodeUnknownOption(ShortcutListPreferences.fields.who);

/** The router parses `?q=42` as a number. */
function textOf(value: unknown): string | undefined {
  const text = typeof value === "number" ? String(value) : value;
  return typeof text === "string" && text ? graphemePrefix(text, TEXT_MAX) : undefined;
}

export function shortcutSearchFromUrl(raw: Record<string, unknown>): ShortcutSearch {
  const labels = [
    ...new Set(
      (Array.isArray(raw.label) ? raw.label : [raw.label]).flatMap((value: unknown) =>
        typeof value === "string" ? (textOf(value) ?? []) : [],
      ),
    ),
  ].slice(0, LABELS_MAX);
  const states = [...new Set((Array.isArray(raw.state) ? raw.state : [raw.state]).map(Number))]
    .filter((id) => Number.isSafeInteger(id) && id > 0)
    .slice(0, STATES_MAX);
  const q = textOf(raw.q);
  const owner = textOf(raw.owner);
  const team = textOf(raw.team);
  const story = textOf(raw.story);
  return {
    status: Option.getOrElse(statusOf(raw.status), () => "open" as const),
    who: Option.getOrElse(whoOf(raw.who), () => "all" as const),
    ...(states.length > 0 ? { state: states } : {}),
    ...(q ? { q } : {}),
    ...(labels.length > 0 ? { label: labels } : {}),
    ...(owner ? { owner } : {}),
    ...(team ? { team } : {}),
    ...(raw.order === "created" ? { order: "created" as const } : {}),
    ...(story && /^\d{1,15}$/.test(story) ? { story } : {}),
  };
}

/** The sort order and the open story are not filters. */
export const clearedFilters = {
  status: "open",
  who: "all",
  state: undefined,
  q: undefined,
  label: undefined,
  owner: undefined,
  team: undefined,
} as const satisfies Partial<ShortcutSearch>;

/** The filters in the menu that are in force. The search text shows in its own field. */
export const countFilters = (search: ShortcutSearch): number =>
  (search.state?.length || Number(search.status !== "open")) +
  Number(search.who !== "all") +
  Number(Boolean(search.owner)) +
  Number(Boolean(search.team)) +
  (search.label?.length ?? 0);

export interface ShortcutNames {
  readonly labels: ReadonlyArray<Pick<ShortcutLabel, "id" | "name">>;
  readonly members: ReadonlyArray<Pick<ShortcutMember, "id" | "mention_name">>;
  readonly teams: ReadonlyArray<ShortcutTeam>;
  readonly states: ReadonlyArray<Pick<ShortcutWorkflowState, "id" | "name">>;
}

export const searchOperator = (name: string, value: string) =>
  /^[\w-]+$/.test(value) ? `${name}:${value}` : `${name}:"${value.replaceAll('"', "")}"`;

export function toStoryListQuery(
  search: ShortcutSearch,
  me: { readonly memberId: string; readonly mentionName: string },
  names: ShortcutNames,
): StoryListQuery {
  const orderBy = search.order === "created" ? "created_at" : "updated_at";
  const states = search.state?.map((id) => ({
    id,
    name: names.states.find((state) => state.id === id)?.name ?? String(id),
  }));
  const chosen = states?.length ? { states } : {};
  const status = states?.length ? "all" : search.status;
  const text = search.q?.trim();
  if (text) {
    const mentionName = (id: string) =>
      names.members.find((member) => member.id === id)?.mention_name ?? id;
    const teamName = (id: string) => names.teams.find((team) => team.id === id)?.name ?? id;
    return {
      orderBy,
      ...chosen,
      search: [
        text,
        ...(status === "open" ? ["!is:done"] : []),
        ...(status === "done" ? ["is:done"] : []),
        ...(search.who === "owned" ? [searchOperator("owner", me.mentionName)] : []),
        ...(search.who === "requested" ? [searchOperator("requester", me.mentionName)] : []),
        ...(search.owner ? [searchOperator("owner", mentionName(search.owner))] : []),
        ...(search.label ?? []).map((label) => searchOperator("label", label)),
        ...(search.team ? [searchOperator("team", teamName(search.team))] : []),
      ].join(" "),
    };
  }
  const labelIds = search.label?.map(
    (name) => names.labels.find((label) => label.name === name)?.id ?? NO_SUCH_LABEL,
  );
  const owner = search.owner ?? (search.who === "owned" ? me.memberId : undefined);
  return {
    orderBy,
    ...chosen,
    ...(status === "open" ? { stateTypes: OPEN_STATE_TYPES } : {}),
    ...(status === "done" ? { stateTypes: ["done"] } : {}),
    ...(owner ? { ownerIds: [owner] } : {}),
    ...(search.who === "requested" ? { requesterId: me.memberId } : {}),
    ...(labelIds?.length ? { labelIds } : {}),
    ...(search.team ? { teamIds: [search.team] } : {}),
  };
}
