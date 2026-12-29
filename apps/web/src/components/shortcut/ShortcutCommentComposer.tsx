import { useGT } from "gt-react";
import { ArrowUpIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Spinner } from "~/components/ui/spinner";
import { markdownProseDirection } from "~/textDirection";

import { ComposerSurface } from "../chat/ComposerSurface";
import { useShortcutDraft } from "./shortcutDrafts";

/** The thread composer's card, floating over the story's comments. */
export function ShortcutCommentComposer({
  draftKey,
  onSubmit,
}: {
  draftKey: string;
  /** False when the comment was not posted, which keeps the text. */
  onSubmit: (text: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const [text, setText] = useShortcutDraft(draftKey, "");
  const [posting, setPosting] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const empty = text.trim().length === 0;

  const submit = async () => {
    if (empty || posting) return;
    setPosting(true);
    const posted = await onSubmit(text);
    if (posted) setText("");
    setPosting(false);
    if (document.activeElement === document.body)
      requestAnimationFrame(() => textareaRef.current?.focus({ preventScroll: true }));
  };

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 px-3 pb-4">
      <ComposerSurface.Shell className="pointer-events-auto">
        <ComposerSurface.Host>
          <form
            className="relative z-10 flex flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <textarea
              ref={textareaRef}
              dir={markdownProseDirection(text)}
              rows={2}
              className="field-sizing-content max-h-64 min-h-[2lh] w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-base text-foreground outline-none wrap-anywhere placeholder:text-muted-foreground/70 disabled:opacity-64 sm:text-sm"
              aria-label={gt`Add a comment`}
              placeholder={gt`Leave a comment`}
              value={text}
              disabled={posting}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
                event.preventDefault();
                if (!event.repeat) void submit();
              }}
            />
            <div className="flex justify-end px-2.5 pb-2.5">
              <button
                type="submit"
                className="flex size-8 items-center justify-center rounded-full bg-message-action text-message-action-foreground shadow-xs enabled:cursor-pointer hover:bg-message-action-hover disabled:pointer-events-none disabled:bg-foreground/12 disabled:text-muted-foreground disabled:shadow-none"
                disabled={empty || posting}
                aria-label={
                  posting
                    ? gt`Posting comment`
                    : gt({ context: "verb, posts the comment" })`Comment`
                }
              >
                {posting ? (
                  <Spinner size="sm" aria-hidden />
                ) : (
                  <ArrowUpIcon aria-hidden className="size-4" />
                )}
              </button>
            </div>
          </form>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
    </div>
  );
}
