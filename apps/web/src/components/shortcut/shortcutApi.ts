import * as Schema from "effect/Schema";

import {
  type Page,
  ShortcutComment,
  type ShortcutIdentity,
  ShortcutLabel,
  ShortcutMember,
  ShortcutStory,
  ShortcutStorySlim,
  ShortcutTeam,
  ShortcutWhoami,
  ShortcutWorkflowState,
  type StoryListQuery,
  type StoryPatch,
} from "./shortcutTypes";

const BASE = "https://api.app.shortcut.com/api/v4";
const MEDIA_ORIGIN = "https://media.app.shortcut.com";
const STORY_PAGE_SIZE = 50;
const COMMENT_PAGE_SIZE = 50;
const LOOKUP_PAGE_SIZE = 100;
const MAX_LOOKUP_PAGES = 20;
const REQUEST_TIMEOUT_MS = 30_000;
const STORY_FIELDS =
  "id,name,story_type,completed,completed_at,workflow_state,workflow,owners,requester,labels,team,epic,estimate,comments,created_at,updated_at,app_url,archived";

export class ShortcutApiError extends Schema.TaggedError<ShortcutApiError>()("ShortcutApiError", {
  kind: Schema.Literals([
    "unauthorized",
    "forbidden",
    "rate-limited",
    "not-found",
    "invalid",
    "network",
  ]),
  retryAfterSeconds: Schema.optional(Schema.Number),
}) {
  override get message(): string {
    return `Shortcut request failed: ${this.kind}`;
  }
}
const isShortcutApiError = Schema.is(ShortcutApiError);

/** Every failure a client call can reject with, as one shape for the page. */
export const toShortcutApiError = (cause: unknown): ShortcutApiError =>
  isShortcutApiError(cause) ? cause : new ShortcutApiError({ kind: "network" });

function errorForResponse(response: Response): ShortcutApiError {
  const { status } = response;
  if (status === 401) return new ShortcutApiError({ kind: "unauthorized" });
  if (status === 403) return new ShortcutApiError({ kind: "forbidden" });
  if (status === 404) return new ShortcutApiError({ kind: "not-found" });
  if (status === 429) {
    const seconds = Number.parseInt(response.headers.get("Retry-After") ?? "", 10);
    return new ShortcutApiError({
      kind: "rate-limited",
      ...(Number.isFinite(seconds) ? { retryAfterSeconds: seconds } : {}),
    });
  }
  return new ShortcutApiError({ kind: status >= 500 ? "network" : "invalid" });
}

function cursorOf(nextPageUrl: string | null | undefined): string | null {
  if (!nextPageUrl || !URL.canParse(nextPageUrl, BASE)) return null;
  return new URL(nextPageUrl, BASE).searchParams.get("cursor");
}

type Decodable<T> = Schema.Codec<T, unknown>;

export function createShortcutClient(deps: {
  readonly getToken: () => string | null;
  readonly fetch: (input: string, init?: RequestInit) => Promise<Response>;
}) {
  let identity: Promise<ShortcutIdentity> | null = null;

  async function request<T>(
    schema: Decodable<T>,
    path: string,
    init: { readonly method?: "PATCH" | "POST"; readonly body?: unknown } = {},
  ): Promise<T> {
    const token = deps.getToken();
    if (token === null) throw new ShortcutApiError({ kind: "unauthorized" });
    let response: Response;
    let body: unknown;
    try {
      response = await deps.fetch(`${BASE}${path}`, {
        method: init.method ?? "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        credentials: "omit",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });
      if (response.ok) body = JSON.parse(await response.text());
    } catch {
      throw new ShortcutApiError({ kind: "network" });
    }
    if (!response.ok) throw errorForResponse(response);
    try {
      return Schema.decodeUnknownSync(schema)(body);
    } catch {
      throw new ShortcutApiError({ kind: "invalid" });
    }
  }

  function whoami(): Promise<ShortcutIdentity> {
    identity ??= request(Schema.Struct({ entity: ShortcutWhoami }), "/whoami").then(
      ({ entity }) => ({
        memberId: entity.member.id,
        mentionName: entity.member.mention_name,
        workspaceSlug: entity.workspace.slug,
        scopes: entity.authorization.scopes,
      }),
      (cause: unknown) => {
        identity = null;
        throw cause;
      },
    );
    return identity;
  }

  const inWorkspace = async (path: string) =>
    `/${encodeURIComponent((await whoami()).workspaceSlug)}${path}`;

  async function single<T>(
    entity: Decodable<T>,
    path: string,
    init?: { readonly method: "PATCH" | "POST"; readonly body: unknown },
  ): Promise<T> {
    return (await request(Schema.Struct({ entity }), await inWorkspace(path), init)).entity;
  }

  async function page<T>(
    entity: Decodable<T>,
    path: string,
    params: Record<string, string>,
  ): Promise<Page<T>> {
    const query = new URLSearchParams(params).toString();
    const result = await request(
      Schema.Struct({
        entities: Schema.Array(entity),
        total_items: Schema.optional(Schema.Number),
        next_page_url: Schema.optional(Schema.NullOr(Schema.String)),
      }),
      await inWorkspace(query ? `${path}?${query}` : path),
    );
    return {
      items: result.entities,
      total: result.total_items ?? result.entities.length,
      nextCursor: cursorOf(result.next_page_url),
    };
  }

  async function everyPage<T>(entity: Decodable<T>, path: string): Promise<ReadonlyArray<T>> {
    const items: Array<T> = [];
    let params: Record<string, string> = { limit: String(LOOKUP_PAGE_SIZE) };
    for (let index = 0; index < MAX_LOOKUP_PAGES; index += 1) {
      const next = await page(entity, path, params);
      items.push(...next.items);
      if (next.nextCursor === null) break;
      params = { cursor: next.nextCursor };
    }
    return items;
  }

  function imageUrl(url: string): string {
    const token = deps.getToken();
    if (token === null || !URL.canParse(url)) return url;
    const parsed = new URL(url);
    if (parsed.origin !== MEDIA_ORIGIN) return url;
    parsed.searchParams.set("token", token);
    return parsed.toString();
  }

  return {
    whoami,
    listStories(query: StoryListQuery, cursor?: string): Promise<Page<ShortcutStorySlim>> {
      const search = query.search?.trim();
      const path = search ? "/stories/search" : "/stories";
      // The API rejects every other parameter next to a cursor, which already carries them.
      if (cursor) return page(ShortcutStorySlim, path, { cursor, fields: STORY_FIELDS });
      const params: Record<string, string> = {
        limit: String(STORY_PAGE_SIZE),
        fields: STORY_FIELDS,
      };
      if (search) return page(ShortcutStorySlim, path, { ...params, query: search });
      params.order_by = query.orderBy;
      params.order_dir = "desc";
      if (query.stateTypes?.length) params.workflow_state_types = query.stateTypes.join(",");
      if (query.stateId !== undefined) params.workflow_state_id = String(query.stateId);
      if (query.ownerIds?.length) params.owner_ids = query.ownerIds.join(",");
      if (query.requesterId) params.requester_id = query.requesterId;
      if (query.teamIds?.length) params.team_ids = query.teamIds.join(",");
      if (query.labelIds?.length) params.label_ids = query.labelIds.join(",");
      return page(ShortcutStorySlim, path, params);
    },
    getStory: (id: number) => single(ShortcutStory, `/stories/${id}`),
    listComments: (id: number, cursor?: string): Promise<Page<ShortcutComment>> =>
      page(
        ShortcutComment,
        `/stories/${id}/comments`,
        cursor
          ? { cursor }
          : { limit: String(COMMENT_PAGE_SIZE), order_by: "position", order_dir: "desc" },
      ),
    createComment: (id: number, text: string) =>
      single(ShortcutComment, `/stories/${id}/comments`, { method: "POST", body: { text } }),
    updateStory: (id: number, patch: StoryPatch) =>
      single(ShortcutStory, `/stories/${id}`, { method: "PATCH", body: patch }),
    listWorkflowStates: () => everyPage(ShortcutWorkflowState, "/workflow-states"),
    listLabels: () => everyPage(ShortcutLabel, "/labels"),
    listMembers: () => everyPage(ShortcutMember, "/members"),
    listTeams: () => everyPage(ShortcutTeam, "/teams"),
    imageUrl,
    /** The image itself, so its address with the token stays out of the page. */
    async fetchImage(url: string): Promise<Blob> {
      const response = await deps
        .fetch(imageUrl(url), {
          credentials: "omit",
          // The disk cache would keep the address, and the token with it.
          cache: "no-store",
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
        .catch(() => {
          throw new ShortcutApiError({ kind: "network" });
        });
      if (!response.ok) throw errorForResponse(response);
      return response.blob();
    },
  };
}
export type ShortcutClient = ReturnType<typeof createShortcutClient>;
