import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  type IssueActor,
  type IssueComment,
  type IssueDetail,
  type IssueState,
  type IssueSummary,
  IssueTrackerKind,
} from "@t3tools/contracts/issue";

import type {
  ShortcutComment,
  ShortcutLabel,
  ShortcutMember,
  ShortcutStory,
  ShortcutStorySlim,
  ShortcutWorkflowState,
} from "./shortcutTypes";

export interface ShortcutContext {
  readonly workspaceSlug: string;
  readonly members: ReadonlyMap<string, ShortcutMember>;
  readonly labels: ReadonlyMap<number, ShortcutLabel>;
  readonly states: ReadonlyArray<ShortcutWorkflowState>;
  readonly imageUrl: (url: string) => string;
}

const TRACKER = IssueTrackerKind.make("shortcut");
// T3's issue shapes need a project; a story belongs to none.
const PROJECT_ID = ProjectId.make("shortcut");
export const SHORTCUT_ENVIRONMENT_ID = EnvironmentId.make("shortcut");
const UNKNOWN_DATE = new Date(0).toISOString();

const MEDIA_IMAGE =
  /(!\[[^\]]*\]\(\s*<?|<img\b[^>]*?\bsrc=["'])(https:\/\/media\.app\.shortcut\.com\/[^\s)>"']+)/gi;

/** Links stay as they are: they open in a browser, whose history would keep the token. */
export const withImageAccess = (markdown: string, imageUrl: (url: string) => string): string =>
  markdown.replace(MEDIA_IMAGE, (_match, before: string, url: string) => before + imageUrl(url));

export function toIssueActor(
  person: { readonly id: string; readonly name?: string | undefined },
  members: ShortcutContext["members"],
): IssueActor {
  const member = members.get(person.id);
  return {
    login: member?.mention_name?.trim() || person.id,
    name: member?.name ?? person.name ?? null,
    avatarUrl: null,
  };
}

/** Workflow states of one workflow, in board order. */
export const workflowStatesOf = (
  states: ReadonlyArray<ShortcutWorkflowState>,
  workflowId: number | undefined,
): ReadonlyArray<ShortcutWorkflowState> =>
  states
    .filter((state) => state.workflow?.id === workflowId)
    .toSorted((left, right) => (left.position ?? 0) - (right.position ?? 0));

const issueState = (name: string | undefined, closed: boolean): IssueState => {
  const label = name?.trim() || (closed ? "Done" : "Open");
  return closed
    ? { category: "closed", name: label, closeReason: "completed" }
    : { category: "open", name: label };
};

function toIssueSummary(story: ShortcutStorySlim, ctx: ShortcutContext): IssueSummary {
  const displayKey = `sc-${story.id}`;
  const comments = story.comments?.entities ?? [];
  const deletedComments = comments.filter((comment) => comment.deleted).length;
  const createdAt = story.created_at ?? UNKNOWN_DATE;
  return {
    tracker: TRACKER,
    host: "app.shortcut.com",
    scope: ctx.workspaceSlug,
    key: String(story.id),
    displayKey,
    title: story.name.trim() || displayKey,
    url: story.app_url ?? `https://app.shortcut.com/${ctx.workspaceSlug}/story/${story.id}`,
    author: story.requester ? toIssueActor(story.requester, ctx.members) : null,
    state: issueState(story.workflow_state?.name, story.completed === true),
    createdAt,
    updatedAt: story.updated_at ?? createdAt,
    closedAt: story.completed_at ?? null,
    assignees: (story.owners?.entities ?? []).map((owner) => toIssueActor(owner, ctx.members)),
    labels: (story.labels?.entities ?? [])
      .filter((label) => label.name.trim())
      .map((label) => ({ name: label.name, color: ctx.labels.get(label.id)?.color ?? null })),
    commentCount: Math.max(0, (story.comments?.total_items ?? comments.length) - deletedComments),
  };
}

export const toIssueEntry = (
  story: ShortcutStorySlim,
  ctx: ShortcutContext,
): EnvironmentIssueEntry => ({
  ...toIssueSummary(story, ctx),
  projectId: PROJECT_ID,
  projectTitle: story.team?.name.trim() || ctx.workspaceSlug,
  environmentId: SHORTCUT_ENVIRONMENT_ID,
});

export const toIssueComment = (comment: ShortcutComment, ctx: ShortcutContext): IssueComment => ({
  id: String(comment.id ?? `${comment.created_at}`),
  author: comment.author ? toIssueActor(comment.author, ctx.members) : null,
  body: withImageAccess(comment.text ?? "", ctx.imageUrl),
  createdAt: comment.created_at ?? UNKNOWN_DATE,
  url: comment.app_url ?? null,
});

export function toIssueDetail(
  story: ShortcutStory,
  comments: ReadonlyArray<ShortcutComment>,
  ctx: ShortcutContext,
): IssueDetail {
  return {
    ...toIssueSummary(story, ctx),
    projectId: PROJECT_ID,
    projectTitle: story.team?.name.trim() || ctx.workspaceSlug,
    writable: true,
    capabilities: {
      create: false,
      edit: true,
      comment: true,
      labels: true,
      assignees: true,
      reactions: false,
      templates: false,
      linkedPullRequests: false,
      events: false,
      search: true,
    },
    viewerPermissions: { setState: true, comment: true, edit: true, labels: true, assignees: true },
    states: workflowStatesOf(ctx.states, story.workflow?.id).map((state) =>
      issueState(state.name, state.type === "done"),
    ),
    viewer: null,
    body: withImageAccess(story.description ?? "", ctx.imageUrl),
    comments: comments
      .filter((comment) => !comment.deleted)
      .map((comment) => toIssueComment(comment, ctx))
      .toSorted((left, right) => left.createdAt.localeCompare(right.createdAt)),
    commentsCursor: null,
    events: [],
    linkedPullRequests: [],
  };
}
