import { T, useGT } from "gt-react";
import { useId, useState, type FormEvent } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";

import {
  isShortcutToken,
  isShortcutTokenError,
  readStoredReference,
  readTokenFromOnePassword,
  setToken,
  type ShortcutTokenError,
  storeReference,
} from "./shortcutToken";

type Reason = ShortcutTokenError["reason"];

export function ShortcutSetup({
  notice,
  onReady,
}: {
  notice?: string | undefined;
  onReady: () => void;
}) {
  const gt = useGT();
  const referenceId = useId();
  const tokenId = useId();
  const errorId = useId();
  const [reference, setReference] = useState(() => readStoredReference() ?? "");
  const [pasted, setPasted] = useState("");
  const [reading, setReading] = useState(false);
  const [reason, setReason] = useState<Reason | null>(null);

  const messages: Record<Reason, string> = {
    "invalid-reference": gt`Use a reference in the form op://vault/item/field, with no spaces.`,
    "op-missing": gt`The 1Password command-line tool is not installed. Install it, or paste a token.`,
    "op-locked": gt`1Password is locked, or its command-line integration is off. Unlock it and try again.`,
    "not-found": gt`1Password found nothing at that reference. Check the vault, item and field names.`,
    timeout: gt`1Password did not answer in time. Try again and approve the prompt.`,
    "not-a-token": gt`That value is not a Shortcut API token. A token starts with sct_.`,
    failed: gt`Could not read from 1Password on this computer. Paste a token instead.`,
  };

  const read = async (event: FormEvent) => {
    event.preventDefault();
    if (reading) return;
    const ref = reference.trim();
    setReading(true);
    setReason(null);
    try {
      const token = await readTokenFromOnePassword(ref);
      storeReference(ref);
      setToken(token);
      onReady();
    } catch (error) {
      setReason(isShortcutTokenError(error) ? error.reason : "failed");
    }
    setReading(false);
  };

  const paste = (event: FormEvent) => {
    event.preventDefault();
    const token = pasted.trim();
    if (!isShortcutToken(token)) {
      setReason("not-a-token");
      return;
    }
    setPasted("");
    setToken(token);
    onReady();
  };

  return (
    <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto px-4 py-10">
      <div className="mx-auto flex w-full max-w-md flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h2 className="font-medium text-base">
            <T>Connect Shortcut</T>
          </h2>
          <p className="text-muted-foreground text-sm">
            {notice ?? (
              <T>The token stays in memory. You connect again after you reload the app.</T>
            )}
          </p>
        </div>
        <form className="flex flex-col gap-2" onSubmit={(event) => void read(event)}>
          <Label htmlFor={referenceId}>
            <T>1Password reference</T>
          </Label>
          <Input
            id={referenceId}
            value={reference}
            onChange={(event) => setReference(event.currentTarget.value)}
            placeholder="op://vault/item/field"
            autoComplete="off"
            spellCheck={false}
            aria-describedby={reason ? errorId : undefined}
          />
          <Button type="submit" className="self-start" disabled={reading || !reference.trim()}>
            {reading ? <T>Waiting for 1Password...</T> : <T>Read from 1Password</T>}
          </Button>
        </form>
        <form className="flex flex-col gap-2" onSubmit={paste}>
          <Label htmlFor={tokenId}>
            <T>Paste token for this session</T>
          </Label>
          <Input
            id={tokenId}
            type="password"
            value={pasted}
            onChange={(event) => setPasted(event.currentTarget.value)}
            autoComplete="off"
            aria-describedby={reason ? errorId : undefined}
          />
          <Button
            type="submit"
            variant="outline"
            className="self-start"
            disabled={reading || !pasted.trim()}
          >
            <T>Use token</T>
          </Button>
        </form>
        {reason ? (
          <p id={errorId} role="alert" className="text-destructive-foreground text-sm">
            {messages[reason]}
          </p>
        ) : null}
      </div>
    </div>
  );
}
