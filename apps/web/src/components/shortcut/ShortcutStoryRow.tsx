import { formatCount } from "@t3tools/shared/usageFormat";
import { MessageSquareIcon } from "lucide-react";
import { memo } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";

import {
  PULL_REQUEST_PAGE_ROW_CLASS,
  PULL_REQUEST_ROW_CLASS,
  PULL_REQUEST_ROW_NUMBER_CLASS,
  PullRequestRowAuthor,
  PullRequestRowLines,
} from "../pullRequest/PullRequestListRow";
import {
  PullRequestActorAvatar,
  PullRequestLabelChip,
} from "../pullRequest/pullRequestPresentation";
import type { ShortcutStoryEntry } from "./shortcutConvert";
import { StoryStateTag } from "./StoryStateTag";

/** T3's issue row, with the workflow state by name: T3's icon knows only open and done. */
export const ShortcutStoryRow = memo(function ShortcutStoryRow({
  entry,
  selected,
  onSelect,
}: {
  readonly entry: ShortcutStoryEntry;
  readonly selected: boolean;
  readonly onSelect: (key: string) => void;
}) {
  const locale = useFormattingLocale();
  return (
    <div
      className={cn(
        "flex items-center rounded-md [content-visibility:auto] [contain-intrinsic-block-size:60px]",
        selected
          ? "bg-accent [overflow-anchor:none] forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
          : "hover:bg-accent/60",
      )}
    >
      <button
        type="button"
        aria-current={selected ? "true" : undefined}
        onClick={() => onSelect(entry.key)}
        className={cn(
          PULL_REQUEST_ROW_CLASS,
          PULL_REQUEST_PAGE_ROW_CLASS,
          "@container/issue-row-meta",
        )}
      >
        <PullRequestRowLines
          layout="page"
          number={<span className={PULL_REQUEST_ROW_NUMBER_CLASS}>{entry.displayKey}</span>}
          title={entry.title}
          status={
            <>
              {entry.assignees.length > 0 ? (
                <span className="flex items-center -space-x-1">
                  {entry.assignees.slice(0, 3).map((assignee) => (
                    <PullRequestActorAvatar
                      key={assignee.login}
                      actor={assignee}
                      className="ring-1 ring-background"
                    />
                  ))}
                </span>
              ) : null}
              {entry.commentCount > 0 ? (
                <span className="inline-flex items-center gap-0.5 tabular-nums">
                  <MessageSquareIcon aria-hidden className="size-3" />
                  {formatCount(entry.commentCount, locale)}
                </span>
              ) : null}
            </>
          }
          metaClassName="mt-1"
          meta={
            <>
              <StoryStateTag name={entry.state.name} color={entry.stateColor} />
              <PullRequestRowAuthor actor={entry.author} />
              {entry.labels.length > 0 ? (
                <span className="hidden min-w-0 items-center gap-1 @xl/issue-row-meta:flex">
                  {entry.labels.slice(0, 3).map((label, index) => (
                    <PullRequestLabelChip key={label.name} label={label}>
                      {index === 2 && entry.labels.length > 3 ? (
                        <span className="shrink-0">+{entry.labels.length - 3}</span>
                      ) : null}
                    </PullRequestLabelChip>
                  ))}
                </span>
              ) : null}
            </>
          }
          updatedAt={entry.updatedAt}
        />
      </button>
    </div>
  );
});
