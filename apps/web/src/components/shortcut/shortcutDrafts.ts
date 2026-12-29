import { useState } from "react";

// In memory, like the token: unsent text outlives its panel and not the app window.
const drafts = new Map<string, string>();

export const hasShortcutDraft = (key: string) => drafts.has(key);
export const dropShortcutDraft = (key: string) => void drafts.delete(key);

export function useShortcutDraft(key: string, initial: string) {
  const [text, setText] = useState(() => drafts.get(key) ?? initial);
  const change = (next: string) => {
    if (next === initial) drafts.delete(key);
    else drafts.set(key, next);
    setText(next);
  };
  return [text, change] as const;
}
