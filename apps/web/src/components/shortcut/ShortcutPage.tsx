import { T, useGT } from "gt-react";
import { useState } from "react";

import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "~/components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "~/components/WorkspacePageHeader";
import { SidebarInset } from "~/components/ui/sidebar";
import { isElectron } from "~/env";

import { ShortcutSetup } from "./ShortcutSetup";
import { getToken } from "./shortcutToken";

export function ShortcutPage() {
  const gt = useGT();
  const [connected, setConnected] = useState(() => getToken() !== null);
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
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
      {connected ? null : <ShortcutSetup onReady={() => setConnected(true)} />}
    </SidebarInset>
  );
}
