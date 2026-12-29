import { msg, T, useGT, useMessages } from "gt-react";
import { ArrowDownUpIcon, CalendarArrowDownIcon, ClockIcon, TicketIcon, XIcon } from "lucide-react";
import { Fragment } from "react";

import { SavedViewsMenu } from "~/components/SavedViewsMenu";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { Button } from "~/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "~/components/ui/empty";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { Separator } from "~/components/ui/separator";
import type { Unresolved } from "~/i18n/messages";
import { useDebouncedValue } from "~/state/queries";

import { IssueRow } from "../issue/IssueRow";
import { PullRequestCompactFilterMenu } from "../pullRequest/PullRequestCompactFilterMenu";
import { PullRequestListGhost } from "../pullRequest/PullRequestGhosts";
import {
  type PullRequestFilterOption,
  PullRequestSearchInput,
} from "../pullRequest/PullRequestListFilters";
import { resolveFilterOptions } from "../pullRequest/pullRequestListOptions";
import { ShortcutErrorNotice } from "./ShortcutErrorNotice";
import { ShortcutFiltersMenu } from "./ShortcutFiltersMenu";
import { SHORTCUT_SAVED_VIEWS } from "./shortcutSavedViews";
import { clearedFilters, countFilters, type ShortcutSearch } from "./shortcutSearch.logic";
import type { ShortcutSession } from "./shortcutSession";
import { useShortcutStories } from "./useShortcutStories";

const SEARCH_DEBOUNCE_MS = 300;

const SORT_OPTIONS = [
  { value: "updated", label: msg("Recently updated"), Icon: ClockIcon },
  {
    value: "created",
    label: msg({ context: "sort order" })`Newest`,
    Icon: CalendarArrowDownIcon,
  },
] as const satisfies ReadonlyArray<Unresolved<PullRequestFilterOption<"updated" | "created">>>;

export function ShortcutStoryListView({
  session,
  search,
  onSearch,
}: {
  session: ShortcutSession;
  search: ShortcutSearch;
  onSearch: (patch: Partial<ShortcutSearch>, options?: { readonly replace?: boolean }) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const typed = search.q ?? "";
  const q = useDebouncedValue(typed, SEARCH_DEBOUNCE_MS);
  const stories = useShortcutStories(session, { ...search, q: q || undefined });
  const updateQuery = (next: string) => onSearch({ q: next || undefined }, { replace: true });
  const searching = q.trim().length > 0;

  return (
    <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
      <WorkspacePageContainer width="expanded" className="min-h-full gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 basis-full @lg/story-list:min-w-48 @lg/story-list:basis-0 @lg/story-list:flex-1">
            <PullRequestSearchInput
              value={typed}
              label={gt`Search stories`}
              placeholder={gt`Search stories`}
              busy={typed !== q || (searching && stories.isLoading)}
              onChange={updateQuery}
              onSubmit={updateQuery}
            />
          </div>
          {searching ? null : (
            <PullRequestCompactFilterMenu
              label={gt`Sort stories`}
              triggerIcon={<ArrowDownUpIcon aria-hidden className="size-4" />}
              triggerLabel={gt({ context: "verb, button that sorts a list" })`Sort`}
              outlined
              value={search.order ?? "updated"}
              options={resolveFilterOptions(SORT_OPTIONS, resolve)}
              onChange={(order) => onSearch({ order: order === "created" ? "created" : undefined })}
            />
          )}
          <ShortcutFiltersMenu search={search} names={session.names} onChange={onSearch} />
          {typed || countFilters(search) > 0 ? (
            <Button variant="ghost" onClick={() => onSearch(clearedFilters)}>
              <XIcon aria-hidden className="size-4" />
              <T>Clear filters</T>
            </Button>
          ) : null}
          <SavedViewsMenu
            kind={SHORTCUT_SAVED_VIEWS}
            preferences={search}
            onApply={(view) =>
              // Explicit clears replace the old filters; the selected story stays open.
              onSearch({
                status: view.status,
                state: view.state,
                who: view.who,
                q: view.q,
                label: view.label,
                owner: view.owner,
                team: view.team,
                order: view.order,
              })
            }
          />
          <Button
            size="icon"
            variant="outline"
            aria-label={gt`Refresh stories`}
            onClick={stories.refresh}
            disabled={stories.isLoading}
          >
            <RefreshIcon size="md" refreshing={stories.isLoading} />
          </Button>
        </div>
        {stories.error ? (
          <ShortcutErrorNotice
            error={stories.error}
            onRetry={
              stories.entries.length > 0 && stories.hasMore ? stories.loadMore : stories.refresh
            }
          />
        ) : null}
        {stories.entries.length > 0 ? (
          <section aria-label={gt`Stories`} className="flex flex-col gap-1">
            {stories.entries.map((entry, index) => (
              <Fragment key={entry.key}>
                {index > 0 ? <Separator /> : null}
                <IssueRow
                  entry={entry}
                  selected={entry.key === search.story}
                  showScope={false}
                  showTracker={false}
                  onSelect={(target) => onSearch({ story: target.key })}
                />
              </Fragment>
            ))}
            {stories.hasMore ? (
              <Button
                size="sm"
                variant="ghost-muted"
                className="self-start"
                disabled={stories.isLoading || stories.isLoadingMore}
                onClick={stories.loadMore}
              >
                {stories.isLoadingMore ? <T>Loading…</T> : <T>Load more</T>}
              </Button>
            ) : null}
          </section>
        ) : stories.isLoading ? (
          <PullRequestListGhost ariaLabel={gt`Loading stories`} />
        ) : stories.error ? null : (
          <Empty>
            <EmptyMedia variant="icon">
              <TicketIcon />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle>
                <T>No stories found</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>Change the search text or the filters.</T>
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </WorkspacePageContainer>
    </div>
  );
}
