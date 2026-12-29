import * as Schema from "effect/Schema";

const optionalNull = <S extends Schema.Top>(schema: S) => Schema.optional(Schema.NullOr(schema));
const nested = <S extends Schema.Top>(entity: S) =>
  optionalNull(
    Schema.Struct({ entities: Schema.Array(entity), total_items: Schema.optional(Schema.Number) }),
  );

const NamedId = Schema.Struct({ id: Schema.Number, name: Schema.String });
const NamedUuid = Schema.Struct({ id: Schema.String, name: Schema.String });

export const ShortcutStorySlim = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  story_type: Schema.optional(Schema.String),
  completed: Schema.optional(Schema.Boolean),
  archived: Schema.optional(Schema.Boolean),
  workflow_state: optionalNull(NamedId),
  workflow: optionalNull(NamedId),
  owners: nested(NamedUuid),
  requester: optionalNull(NamedUuid),
  labels: nested(NamedId),
  team: optionalNull(NamedUuid),
  epic: optionalNull(NamedId),
  estimate: optionalNull(Schema.Number),
  comments: nested(Schema.Struct({ deleted: Schema.optional(Schema.Boolean) })),
  created_at: Schema.optional(Schema.String),
  updated_at: Schema.optional(Schema.String),
  completed_at: optionalNull(Schema.String),
  app_url: Schema.optional(Schema.String),
});
export type ShortcutStorySlim = typeof ShortcutStorySlim.Type;

export const ShortcutStory = Schema.Struct({
  ...ShortcutStorySlim.fields,
  description: optionalNull(Schema.String),
  iterations: nested(NamedId),
});
export type ShortcutStory = typeof ShortcutStory.Type;

export const ShortcutComment = Schema.Struct({
  id: optionalNull(Schema.Number),
  text: optionalNull(Schema.String),
  author: optionalNull(NamedUuid),
  deleted: Schema.optional(Schema.Boolean),
  created_at: Schema.optional(Schema.String),
  updated_at: Schema.optional(Schema.String),
  app_url: optionalNull(Schema.String),
});
export type ShortcutComment = typeof ShortcutComment.Type;

export const ShortcutWorkflowState = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  type: Schema.optional(Schema.String),
  position: Schema.optional(Schema.Number),
  color: optionalNull(Schema.String),
  workflow: optionalNull(NamedId),
});
export type ShortcutWorkflowState = typeof ShortcutWorkflowState.Type;

export const ShortcutLabel = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  color: optionalNull(Schema.String),
});
export type ShortcutLabel = typeof ShortcutLabel.Type;

export const ShortcutMember = Schema.Struct({
  id: Schema.String,
  name: Schema.optional(Schema.String),
  mention_name: Schema.optional(Schema.String),
  disabled: Schema.optional(Schema.Boolean),
});
export type ShortcutMember = typeof ShortcutMember.Type;

export const ShortcutTeam = NamedUuid;
export type ShortcutTeam = typeof ShortcutTeam.Type;

export const ShortcutWhoami = Schema.Struct({
  member: Schema.Struct({ id: Schema.String, mention_name: Schema.String }),
  workspace: Schema.Struct({ slug: Schema.String }),
  authorization: Schema.Struct({ scopes: Schema.Array(Schema.String) }),
});

export interface StoryPatch {
  readonly name?: string;
  readonly description?: string;
  readonly workflow_state_id?: number;
  readonly label_ids_add?: ReadonlyArray<number>;
  readonly label_ids_remove?: ReadonlyArray<number>;
  readonly owner_ids_add?: ReadonlyArray<string>;
  readonly owner_ids_remove?: ReadonlyArray<string>;
}

export type StoryStateType = "backlog" | "unstarted" | "started" | "done";

export interface StoryListQuery {
  /** Goes to the search endpoint, which takes no other filter. */
  readonly search?: string;
  readonly stateTypes?: ReadonlyArray<StoryStateType>;
  /** Chosen workflow states. `loadStoriesByState` reads them one by one. */
  readonly states?: ReadonlyArray<{ readonly id: number; readonly name: string }>;
  readonly stateId?: number;
  readonly ownerIds?: ReadonlyArray<string>;
  readonly requesterId?: string;
  readonly teamIds?: ReadonlyArray<string>;
  readonly labelIds?: ReadonlyArray<number>;
  readonly orderBy: "updated_at" | "created_at";
}

export interface Page<T> {
  readonly items: ReadonlyArray<T>;
  readonly total: number;
  readonly nextCursor: string | null;
}

export interface ShortcutIdentity {
  readonly memberId: string;
  readonly mentionName: string;
  readonly workspaceSlug: string;
  readonly scopes: ReadonlyArray<string>;
}
