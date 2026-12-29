import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { Button } from "~/components/ui/button";
import { SidebarInset } from "~/components/ui/sidebar";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";

import { PullRequestListGhost } from "../pullRequest/PullRequestGhosts";
import { ShortcutErrorNotice } from "./ShortcutErrorNotice";
import { ShortcutSetup } from "./ShortcutSetup";
import { ShortcutStoryListView } from "./ShortcutStoryListView";
import { ShortcutStoryPanel } from "./ShortcutStoryPanel";
import { toIssueEntry } from "./shortcutConvert";
import { rememberShortcutFilters } from "./shortcutListPreferences";
import type { ShortcutSearch } from "./shortcutSearch.logic";
import { connectShortcut, disconnectShortcut, useShortcutConnection } from "./shortcutSession";

export function ShortcutPage() {
  const gt = useGT();
  const connection = useShortcutConnection();
  const navigate = useNavigate({ from: "/shortcut" });
  const search = useSearch({ from: "/_chat/shortcut" });
  const updateSearch = (
    patch: Partial<ShortcutSearch>,
    options: { readonly replace?: boolean } = {},
  ) => {
    const next = { ...search, ...patch };
    rememberShortcutFilters(next);
    void navigate({ search: next, ...options });
  };

  const session = connection.status === "ready" ? connection.session : null;
  const openStory = session && search.story ? { session, id: Number(search.story) } : null;
  const seed = openStory?.session.list
    .getSnapshot()
    .stories.find((story) => story.id === openStory.id);

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="relative flex min-h-0 flex-1">
        <div
          className={cn(
            "@container/story-list flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background",
            openStory && "max-lg:hidden",
          )}
        >
          <WorkspacePageHeader
            electron={isElectron}
            reserveNativeControls={openStory === null}
            className="relative bg-background"
          >
            <WorkspaceBreadcrumb ariaLabel={gt`Shortcut breadcrumb`}>
              <WorkspaceBreadcrumbItem current>
                <h1 className="truncate">
                  <T context="product name, Shortcut issue tracker">Shortcut</T>
                </h1>
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
            {session ? (
              <Button
                size="xs"
                variant="ghost"
                className="ms-auto shrink-0"
                onClick={() => disconnectShortcut()}
              >
                <T>Change token</T>
              </Button>
            ) : null}
          </WorkspacePageHeader>
          {connection.status === "disconnected" ? (
            <ShortcutSetup
              notice={
                connection.expired
                  ? gt`Shortcut did not accept the token. Read it again or paste a new one.`
                  : undefined
              }
              onReady={() => void connectShortcut()}
            />
          ) : connection.status === "ready" ? (
            <ShortcutStoryListView
              session={connection.session}
              search={search}
              onSearch={updateSearch}
            />
          ) : (
            <WorkspacePageContainer width="expanded" className="gap-4">
              {connection.status === "failed" ? (
                <ShortcutErrorNotice
                  error={connection.error}
                  onRetry={() => void connectShortcut()}
                />
              ) : (
                <PullRequestListGhost ariaLabel={gt`Connecting to Shortcut`} />
              )}
            </WorkspacePageContainer>
          )}
        </div>
        {openStory ? (
          <aside
            aria-label={gt`Story`}
            className="min-h-0 w-full shrink-0 border-border bg-background lg:w-1/2 lg:max-w-3xl lg:border-l"
          >
            <ShortcutStoryPanel
              key={openStory.id}
              session={openStory.session}
              storyId={openStory.id}
              seed={seed ? toIssueEntry(seed, openStory.session.context) : null}
              onClose={() => updateSearch({ story: undefined })}
            />
          </aside>
        ) : null}
      </div>
    </SidebarInset>
  );
}
