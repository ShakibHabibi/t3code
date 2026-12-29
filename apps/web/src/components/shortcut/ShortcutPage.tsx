import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { SidebarInset } from "~/components/ui/sidebar";
import { isElectron } from "~/env";

import { PullRequestListGhost } from "../pullRequest/PullRequestGhosts";
import { ShortcutErrorNotice } from "./ShortcutErrorNotice";
import { ShortcutSetup } from "./ShortcutSetup";
import { ShortcutStoryListView } from "./ShortcutStoryListView";
import type { ShortcutSearch } from "./shortcutSearch.logic";
import { connectShortcut, useShortcutConnection } from "./shortcutSession";

export function ShortcutPage() {
  const gt = useGT();
  const connection = useShortcutConnection();
  const navigate = useNavigate({ from: "/shortcut" });
  const search = useSearch({ from: "/_chat/shortcut" });
  const updateSearch = (
    patch: Partial<ShortcutSearch>,
    options: { readonly replace?: boolean } = {},
  ) => void navigate({ search: { ...search, ...patch }, ...options });

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="relative flex min-h-0 flex-1">
        <div className="@container/story-list flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
          <WorkspacePageHeader
            electron={isElectron}
            reserveNativeControls
            className="relative bg-background"
          >
            <WorkspaceBreadcrumb ariaLabel={gt`Shortcut breadcrumb`}>
              <WorkspaceBreadcrumbItem current>
                <h1 className="truncate">
                  <T context="product name, Shortcut issue tracker">Shortcut</T>
                </h1>
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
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
      </div>
    </SidebarInset>
  );
}
