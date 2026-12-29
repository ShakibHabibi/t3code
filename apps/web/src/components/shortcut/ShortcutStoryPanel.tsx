import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import { formatCount } from "@t3tools/shared/usageFormat";
import { T, useGT, Var } from "gt-react";
import { ExternalLinkIcon, TagIcon, TicketIcon, UsersIcon, XIcon } from "lucide-react";

import { useOpenLink } from "~/browser/useOpenLink";
import { RelativeTime } from "~/components/RelativeTime";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { Button, InlineButton } from "~/components/ui/button";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from "~/components/ui/empty";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { isElectron } from "~/env";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { IssueDetailGhost } from "../issue/IssueDetailGhost";
import { issueStatePresentation } from "../issue/issuePresentation";
import { PullRequestDetailTitleRow } from "../pullRequest/PullRequestDetailLayout";
import { PullRequestMetaRow, PullRequestSection } from "../pullRequest/PullRequestSummaryTab";
import {
  PullRequestActorLabel,
  PullRequestLabelChip,
  PullRequestMetaLine,
} from "../pullRequest/pullRequestPresentation";
import { ShortcutErrorNotice } from "./ShortcutErrorNotice";
import { ShortcutStoryBody } from "./ShortcutStoryBody";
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
  const { detail, extras, error, isLoading, isLoadingOlder, hasOlderComments, store } =
    useShortcutStory(session, storyId);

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

  if (detail === null || extras === null) {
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
      <div className="min-h-0 flex-1 overflow-y-auto">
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
            <span className="flex shrink-0 items-center gap-1 font-medium">
              <state.Icon aria-hidden className={cn("size-3.5 shrink-0", state.toneClassName)} />
              {detail.state.name}
            </span>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Refresh story`}
              disabled={isLoading}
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

          <h2
            className="mt-1 text-base font-semibold leading-snug"
            dir={textDirection(detail.title)}
          >
            {detail.title}
          </h2>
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

        <PullRequestSection title={gt`Description`} openKey={`shortcut:${storyId}:description`}>
          {detail.body.trim() ? (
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
    </div>
  );
}
