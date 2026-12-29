import { T, useGT } from "gt-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";

import { PullRequestMarkdownTextarea } from "../pullRequest/PullRequestMarkdownTextarea";
import type { ShortcutClient } from "./shortcutApi";
import { dropShortcutDraft, useShortcutDraft } from "./shortcutDrafts";
import { ShortcutStoryBody } from "./ShortcutStoryBody";

/** Upstream's markdown editor saves only with source control access, which a story does not need. */
export function ShortcutDescriptionEditor({
  draftKey,
  value,
  images,
  storyUrl,
  saving,
  onSave,
  onCancel: close,
}: {
  draftKey: string;
  value: string;
  images: Pick<ShortcutClient, "fetchImage">;
  storyUrl: string;
  saving: boolean;
  onSave: (next: string) => void;
  onCancel: () => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useShortcutDraft(draftKey, value);
  const onCancel = () => {
    dropShortcutDraft(draftKey);
    close();
  };
  const [preview, setPreview] = useState(false);
  return (
    <div
      className="space-y-2"
      onKeyDown={(event) => {
        if (saving || event.nativeEvent.isComposing || event.keyCode === 229) return;
        const save = event.key === "Enter" && (event.metaKey || event.ctrlKey);
        if (!save && event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        if (!save) onCancel();
        else if (!event.repeat) onSave(draft);
      }}
    >
      <ToggleGroup
        aria-label={gt`Markdown editor mode`}
        variant="segmented"
        value={[preview ? "preview" : "write"]}
        disabled={saving}
        onValueChange={([mode]) => {
          if (mode !== undefined) setPreview(mode === "preview");
        }}
      >
        <Toggle value="write">
          <T context="verb, markdown editor mode">Write</T>
        </Toggle>
        <Toggle value="preview">
          <T context="markdown editor mode">Preview</T>
        </Toggle>
      </ToggleGroup>
      {preview ? (
        <div className="rounded-lg border border-border/60 px-3 py-2">
          {draft.trim() ? (
            <ShortcutStoryBody text={draft} images={images} storyUrl={storyUrl} />
          ) : (
            <p className="text-xs text-muted-foreground">
              <T>Nothing to preview.</T>
            </p>
          )}
        </div>
      ) : (
        <PullRequestMarkdownTextarea
          autoFocus
          disabled={saving}
          completionScope={null}
          value={draft}
          rows={6}
          aria-label={gt`Description`}
          onValueChange={setDraft}
        />
      )}
      <div className="flex justify-end gap-2">
        <Button size="xs" variant="ghost" disabled={saving} onClick={onCancel}>
          <T>Cancel</T>
        </Button>
        <Button size="xs" variant="outline" disabled={saving} onClick={() => onSave(draft)}>
          <T>Save</T>
        </Button>
      </div>
    </div>
  );
}
