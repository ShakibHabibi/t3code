import { useGT } from "gt-react";
import { useState } from "react";

import { Textarea } from "~/components/ui/textarea";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";

import type { GodmodeHostError } from "./godmodeHost";

export function useGodmodeErrorText(): (reason: GodmodeHostError["reason"]) => string {
  const gt = useGT();
  return (reason) => {
    switch (reason) {
      case "unsupported":
        return gt`God mode cannot be controlled from here on a Windows machine. Run the watcher by hand.`;
      case "not-built":
        return gt`This build has no watcher in it. Run "node godmode/build.mjs" and build the frontend again.`;
      case "read-failed":
        return gt`Could not read from the machine. Check its connection and your permissions.`;
      case "write-failed":
        return gt`Could not save on the machine. The setting did not change.`;
      case "start-failed":
        return gt`The watcher did not start. See ~/.t3/godmode/watcher.out on the machine.`;
      case "stop-failed":
        return gt`Could not stop the watcher.`;
      case "bad-config":
        return gt`~/.t3/godmode/config.json is not valid. Fix or delete it on the machine.`;
    }
  };
}

export function useGodmodeFailureToast() {
  const gt = useGT();
  const errorText = useGodmodeErrorText();
  return (error: GodmodeHostError | null) => {
    if (error === null) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`God mode`,
        description: errorText(error.reason),
      }),
    );
  };
}

/** Saves when the field loses focus. A text that could not be saved stays in the field. */
export function CriteriaField({
  id,
  label,
  placeholder,
  value,
  disabled,
  onSave,
}: {
  readonly id: string;
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly onSave: (text: string) => Promise<GodmodeHostError | null>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Textarea
      id={id}
      aria-label={label}
      placeholder={placeholder}
      rows={4}
      size="sm"
      disabled={disabled}
      value={draft ?? value}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={async () => {
        if (draft === null) return;
        const failure = draft === value ? null : await onSave(draft);
        if (failure === null) setDraft((current) => (current === draft ? null : current));
      }}
    />
  );
}
