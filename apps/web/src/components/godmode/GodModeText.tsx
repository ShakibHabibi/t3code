import { useGT } from "gt-react";

import { Textarea } from "~/components/ui/textarea";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";

import type { GodmodeHostError } from "./godmodeHost";

export function useGodmodeErrorText(): (reason: GodmodeHostError["reason"]) => string {
  const gt = useGT();
  return (reason) => {
    switch (reason) {
      case "unsupported":
        return gt`God mode cannot be controlled from here on a Windows machine. Run the watcher by hand.`;
      case "disconnected":
        return gt`This app is not connected to the machine.`;
      case "not-built":
        return gt`This build has no watcher in it. Run "node godmode/build.mjs" and build the frontend again.`;
      case "node-failed":
        return gt`Could not install Node.js on the machine. It needs curl or wget and access to nodejs.org. You can also install Node.js 20 or newer yourself.`;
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
  return (error: GodmodeHostError | null, machine?: string) => {
    if (error === null) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: machine === undefined ? gt`God mode` : gt`God mode on ${{ machine }}`,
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
  onChange,
  onSave,
}: {
  readonly id: string;
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly onSave: () => void;
}) {
  return (
    <Textarea
      id={id}
      aria-label={label}
      placeholder={placeholder}
      rows={4}
      size="sm"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onBlur={onSave}
    />
  );
}
