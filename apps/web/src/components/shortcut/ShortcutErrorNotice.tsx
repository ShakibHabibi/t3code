import { T, useGT } from "gt-react";

import { Button } from "~/components/ui/button";

import type { ShortcutApiError } from "./shortcutApi";
import { disconnectShortcut } from "./shortcutSession";

export function useShortcutErrorText(): (error: ShortcutApiError, writing?: boolean) => string {
  const gt = useGT();
  return (error, writing = false) => {
    switch (error.kind) {
      case "unauthorized":
        return gt`Shortcut did not accept the token. It may have expired or been revoked.`;
      case "forbidden":
        return writing
          ? gt`The token needs the write scope for this change.`
          : gt`The token needs the read scope for this workspace.`;
      case "rate-limited":
        return error.retryAfterSeconds === undefined
          ? gt`Shortcut is limiting requests. Wait a moment and try again.`
          : gt`Shortcut is limiting requests. Try again in ${{ seconds: error.retryAfterSeconds }} seconds.`;
      case "not-found":
        return gt`Shortcut could not find this. It may have been deleted.`;
      case "invalid":
        return gt`Shortcut and this page did not understand each other. Check the filters and try again.`;
      case "network":
        return gt`Could not reach Shortcut. Check the connection and try again.`;
    }
  };
}

export function ShortcutErrorNotice({
  error,
  onRetry,
}: {
  error: ShortcutApiError;
  onRetry: () => void;
}) {
  const text = useShortcutErrorText();
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-surface px-3 py-2 text-xs"
    >
      <span>{text(error)}</span>
      {error.kind === "unauthorized" ? (
        <Button size="xs" variant="outline" onClick={() => disconnectShortcut()}>
          <T>Read token again</T>
        </Button>
      ) : (
        <div className="flex gap-1.5">
          {error.kind === "forbidden" ? (
            <Button size="xs" variant="outline" onClick={() => disconnectShortcut()}>
              <T>Change token</T>
            </Button>
          ) : null}
          <Button size="xs" variant="outline" onClick={onRetry}>
            <T>Retry</T>
          </Button>
        </div>
      )}
    </div>
  );
}
