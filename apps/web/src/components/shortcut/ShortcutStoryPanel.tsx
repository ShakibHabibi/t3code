import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import { formatCount } from "@t3tools/shared/usageFormat";
import { T, useGT, Var } from "gt-react";
import {
  ChevronDownIcon,
  ExternalLinkIcon,
  TagIcon,
  TicketIcon,
  UserPlusIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { useOpenLink } from "~/browser/useOpenLink";
import { RelativeTime } from "~/components/RelativeTime";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { Button, InlineButton } from "~/components/ui/button";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "~/components/ui/empty";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { isElectron } from "~/env";
import { toastManager } from "~/components/ui/toast";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { IssueDetailGhost } from "../issue/IssueDetailGhost";
import { issueStatePresentation } from "../issue/issuePresentation";
import { PullRequestDetailTitleRow } from "../pullRequest/PullRequestDetailLayout";
import { PullRequestEditButton } from "../pullRequest/PullRequestEditButton";
import { PullRequestMetaRow, PullRequestSection } from "../pullRequest/PullRequestSummaryTab";
import {
  PullRequestActorLabel,
  PullRequestLabelChip,
  PullRequestMetaLine,
} from "../pullRequest/pullRequestPresentation";
import { ShortcutCommentComposer } from "./ShortcutCommentComposer";
import { ShortcutDescriptionEditor } from "./ShortcutDescriptionEditor";
import { dropShortcutDraft, hasShortcutDraft } from "./shortcutDrafts";
import { ShortcutErrorNotice, useShortcutErrorText } from "./ShortcutErrorNotice";
import { ShortcutPicker } from "./ShortcutPicker";
import { ShortcutStoryBody } from "./ShortcutStoryBody";
import { toShortcutApiError } from "./shortcutApi";
import { workflowStatesOf } from "./shortcutConvert";
import type { ShortcutSession } from "./shortcutSession";
import { type StoryExtras, useShortcutStory } from "./useShortcutStory";

function StoryExtrasLine({ extras }: { extras: StoryExtras }) {
  const gt = useGT();
  const typeLabels: Record<string, string> = {
    feature: gt({ context: "story type" })`Feature`,
    bug: gt({ context: "story type" })`Bug`,
    chore: gt({ context: "story type" })`Chore`,
  };
  const items = [
    extras.type === null ? null : (typeLabels[extras.type] ?? extras.type),
    extras.epic === null ? null : gt`Epic: ${{ epic: extras.epic }}`,
    extras.iteration === null ? null : gt`Iteration: ${{ iteration: extras.iteration }}`,
    extras.estimate === null ? null : gt`Estimate: ${{ estimate: extras.estimate }}`,
  ].filter((item) => item !== null);
  if (items.length === 0) return null;
  return (
    <PullRequestMetaLine className="mt-1 min-h-5 flex-wrap text-xs text-muted-foreground">
      {items.map((item) => (
        <span key={item} className="min-w-0 truncate" dir="auto">
          {item}
        </span>
      ))}
    </PullRequestMetaLine>
  );
}

export function ShortcutStoryPanel({
  session,
  storyId,
  seed = null,
  onClose,
}: {
  session: ShortcutSession;
  storyId: number;
  /** The list row this story was opened from, shown until the detail arrives. */
  seed?: EnvironmentIssueEntry | null;
  onClose: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const openLink = useOpenLink(null);
  const errorText = useShortcutErrorText();
  const {
    story,
    detail,
    extras,
    error,
    isLoading,
    isLoadingOlder,
    hasOlderComments,
    pending,
    store,
  } = useShortcutStory(session, storyId);
  const draftKey = `${session.context.workspaceSlug}:${storyId}`;
  const descriptionKey = `${draftKey}:description`;
  const [editing, setEditing] = useState<"title" | "description" | null>(() =>
    session.canEdit && hasShortcutDraft(descriptionKey) ? "description" : null,
  );
  const [titleDraft, setTitleDraft] = useState("");

  const save = async (change: () => Promise<void>, failureTitle: string): Promise<boolean> => {
    try {
      await change();
      return true;
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: failureTitle,
        description: errorText(toShortcutApiError(cause), true),
      });
      return false;
    }
  };
  const saveEdit = async (change: () => Promise<void>) => {
    if (await save(change, gt`The story could not be updated`)) setEditing(null);
  };

  const header = (
    <WorkspacePageHeader
      electron={isElectron}
      reserveNativeControls
      className="relative justify-end bg-background"
    >
      <Button size="icon-xs" variant="ghost" aria-label={gt`Close story`} onClick={onClose}>
        <XIcon />
      </Button>
    </WorkspacePageHeader>
  );

  if (story === null || detail === null || extras === null) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {header}
        {error === null ? (
          <IssueDetailGhost seed={seed} />
        ) : (
          <div className="flex flex-col gap-4 p-4">
            <Empty>
              <EmptyMedia variant="icon">
                <TicketIcon />
              </EmptyMedia>
              <EmptyHeader>
                <EmptyTitle>
                  <T>Could not load this story</T>
                </EmptyTitle>
              </EmptyHeader>
            </Empty>
            <ShortcutErrorNotice error={error} onRetry={() => void store.refresh()} />
          </div>
        )}
      </div>
    );
  }

  const state = issueStatePresentation(detail.state);
  const stateIcon = (
    <state.Icon aria-hidden className={cn("size-3.5 shrink-0", state.toneClassName)} />
  );
  const { canEdit, canComment } = session;
  const otherStates = workflowStatesOf(session.context.states, story.workflow?.id).filter(
    ({ id }) => id !== story.workflow_state?.id,
  );
  const open = (url: string) => (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => {
        event.preventDefault();
        void openLink(url, { event }).catch(console.error);
      }}
    />
  );

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {header}
      <div
        className={cn(
          "min-h-0 flex-1 overflow-y-auto",
          // Room for the floating composer, so the last comment can scroll clear of it.
          canComment && "pb-36",
        )}
      >
        <div className="px-4 pb-1">
          <PullRequestDetailTitleRow className="h-7 gap-1 text-sm sm:text-xs">
            {extras.team ? (
              <span className="min-w-0 truncate font-medium text-muted-foreground" dir="auto">
                {extras.team}
              </span>
            ) : null}
            <InlineButton
              className="shrink-0"
              aria-label={gt`Open ${{ story: detail.displayKey }} in Shortcut`}
              render={open(detail.url)}
            >
              {detail.displayKey}
              <ExternalLinkIcon aria-hidden className="size-2.5" />
            </InlineButton>
            <span className="flex-1" />
            {canEdit || canComment ? null : (
              <span className="shrink-0 text-muted-foreground">
                <T>Read-only token</T>
              </span>
            )}
            {canEdit && otherStates.length > 0 ? (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      size="xs"
                      variant="outline"
                      aria-label={gt`Story state, ${{ state: detail.state.name }}`}
                      disabled={pending}
                    />
                  }
                >
                  {stateIcon}
                  {detail.state.name}
                  <ChevronDownIcon aria-hidden className="size-3" />
                </MenuTrigger>
                <MenuPopup align="end">
                  {otherStates.map(({ id, name, type }) => {
                    const other = issueStatePresentation({
                      category: type === "done" ? "closed" : "open",
                      name,
                      ...(type === "done" ? { closeReason: "completed" } : {}),
                    });
                    return (
                      <MenuItem
                        key={id}
                        onClick={() =>
                          void save(() => store.setState(id), gt`The state could not be changed`)
                        }
                      >
                        <other.Icon
                          aria-hidden
                          className={cn("size-3.5 shrink-0", other.toneClassName)}
                        />
                        {name}
                      </MenuItem>
                    );
                  })}
                </MenuPopup>
              </Menu>
            ) : (
              <span className="flex shrink-0 items-center gap-1 font-medium">
                {stateIcon}
                {detail.state.name}
              </span>
            )}
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Refresh story`}
              disabled={isLoading || pending}
              onClick={() => void store.refresh()}
            >
              <RefreshIcon size="sm" refreshing={isLoading} />
            </Button>
          </PullRequestDetailTitleRow>

          {error ? (
            <div className="mt-2">
              <ShortcutErrorNotice error={error} onRetry={() => void store.refresh()} />
            </div>
          ) : null}

          {editing === "title" ? (
            <form
              className="mt-1 flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (titleDraft.trim()) void saveEdit(() => store.rename(titleDraft));
              }}
            >
              <Input
                autoFocus
                aria-label={gt`Story title`}
                dir={textDirection(titleDraft) ?? "auto"}
                value={titleDraft}
                disabled={pending}
                onChange={(event) => setTitleDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Escape") return;
                  event.preventDefault();
                  event.stopPropagation();
                  setEditing(null);
                }}
              />
              <Button type="submit" size="sm" disabled={pending || !titleDraft.trim()}>
                <T>Save</T>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => setEditing(null)}
              >
                <T>Cancel</T>
              </Button>
            </form>
          ) : (
            <PullRequestDetailTitleRow className="group mt-1 gap-1">
              <h2
                className="min-w-0 flex-1 text-base font-semibold leading-snug"
                dir={textDirection(detail.title)}
              >
                {detail.title}
              </h2>
              {canEdit ? (
                <PullRequestEditButton
                  aria-label={gt`Edit title`}
                  onClick={() => {
                    setTitleDraft(detail.title);
                    setEditing("title");
                  }}
                />
              ) : null}
            </PullRequestDetailTitleRow>
          )}
          <PullRequestMetaLine className="mt-2 min-h-5 text-xs text-muted-foreground">
            {detail.author ? <PullRequestActorLabel actor={detail.author} /> : null}
            <span>
              <T>
                opened <Var>{<RelativeTime timestamp={detail.createdAt} />}</Var>
              </T>
            </span>
          </PullRequestMetaLine>
          <StoryExtrasLine extras={extras} />
        </div>

        <PullRequestSection
          title={gt`Description`}
          openKey={`shortcut:${storyId}:description`}
          keepMounted
          actions={
            canEdit && editing !== "description" ? (
              <PullRequestEditButton
                aria-label={gt`Edit description`}
                onClick={() => setEditing("description")}
              />
            ) : null
          }
        >
          {editing === "description" ? (
            <ShortcutDescriptionEditor
              draftKey={descriptionKey}
              value={story.description ?? ""}
              images={session.api}
              storyUrl={detail.url}
              saving={pending}
              onSave={(next) =>
                void saveEdit(async () => {
                  await store.setDescription(next);
                  dropShortcutDraft(descriptionKey);
                })
              }
              onCancel={() => setEditing(null)}
            />
          ) : detail.body.trim() ? (
            <ShortcutStoryBody text={detail.body} images={session.api} storyUrl={detail.url} />
          ) : (
            <p className="text-sm text-muted-foreground">
              <T>No description provided.</T>
            </p>
          )}
        </PullRequestSection>

        <div className="space-y-2 px-4 pb-3">
          <PullRequestMetaRow icon={<TagIcon className="size-3.5" />} label={gt`Labels`}>
            <span className="flex min-w-0 flex-wrap items-center gap-1">
              {detail.labels.length === 0 ? (
                <span className="text-muted-foreground">
                  <T context="no labels">None</T>
                </span>
              ) : (
                detail.labels.map((label) => (
                  <PullRequestLabelChip
                    key={label.name}
                    label={label}
                    size="default"
                    className="max-w-48"
                  />
                ))
              )}
              {canEdit ? (
                <ShortcutPicker
                  icon={<TagIcon className="size-3.5" />}
                  label={gt`Change labels`}
                  searchLabel={gt`Search labels`}
                  noneLabel={gt`This workspace has no labels.`}
                  disabled={pending}
                  disabledReason={gt`Saving a change`}
                  candidates={session.names.labels.map(({ id, name, color }) => ({
                    id,
                    name,
                    color: color ?? null,
                  }))}
                  held={(story.labels?.entities ?? []).map(({ id }) => id)}
                  onChange={(next) =>
                    void save(() => store.setLabels(next), gt`Could not change labels`)
                  }
                />
              ) : null}
            </span>
          </PullRequestMetaRow>
          <PullRequestMetaRow icon={<UsersIcon className="size-3.5" />} label={gt`Owners`}>
            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
              {detail.assignees.length === 0 ? (
                <span className="text-muted-foreground">
                  <T context="no owners">None</T>
                </span>
              ) : (
                detail.assignees.map((actor) => (
                  <PullRequestActorLabel key={actor.login} actor={actor} />
                ))
              )}
              {canEdit ? (
                <ShortcutPicker
                  icon={<UserPlusIcon className="size-3.5" />}
                  label={gt`Change owners`}
                  searchLabel={gt`Search people`}
                  noneLabel={gt`This workspace has no members.`}
                  disabled={pending}
                  disabledReason={gt`Saving a change`}
                  candidates={session.names.members.map((member) => ({
                    id: member.id,
                    name: member.name ?? member.mention_name ?? member.id,
                  }))}
                  held={(story.owners?.entities ?? []).map(({ id }) => id)}
                  onChange={(next) =>
                    void save(() => store.setOwners(next), gt`Could not change owners`)
                  }
                />
              ) : null}
            </span>
          </PullRequestMetaRow>
        </div>

        <PullRequestSection
          title={
            detail.commentCount > 0
              ? gt`Activity (${{ count: formatCount(detail.commentCount, locale) }})`
              : gt`Activity`
          }
          openKey={`shortcut:${storyId}:activity`}
        >
          <div className="flex flex-col gap-3">
            {hasOlderComments ? (
              <Button
                size="sm"
                variant="outline"
                className="self-start"
                disabled={isLoading || isLoadingOlder}
                onClick={() => void store.loadOlderComments()}
              >
                {isLoadingOlder ? <T>Loading…</T> : <T>Load older comments</T>}
              </Button>
            ) : null}
            {detail.comments.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                <T>No comments yet.</T>
              </p>
            ) : null}
            {detail.comments.map((comment) => (
              <article
                key={comment.id}
                className="flex flex-col gap-2 rounded-lg border border-border/60 p-3"
              >
                <h3>
                  <PullRequestMetaLine className="text-xs text-muted-foreground">
                    <PullRequestActorLabel actor={comment.author} />
                    {comment.url ? (
                      <InlineButton tone="muted" render={open(comment.url)}>
                        <RelativeTime timestamp={comment.createdAt} />
                      </InlineButton>
                    ) : (
                      <RelativeTime timestamp={comment.createdAt} />
                    )}
                  </PullRequestMetaLine>
                </h3>
                <ShortcutStoryBody
                  text={comment.body}
                  images={session.api}
                  storyUrl={comment.url ?? detail.url}
                  expandedKey={`shortcut:${storyId}:${comment.id}`}
                />
              </article>
            ))}
          </div>
        </PullRequestSection>
      </div>
      {canComment ? (
        <ShortcutCommentComposer
          draftKey={`${draftKey}:comment`}
          onSubmit={(text) => save(() => store.comment(text), gt`The comment could not be posted`)}
        />
      ) : null}
    </div>
  );
}
