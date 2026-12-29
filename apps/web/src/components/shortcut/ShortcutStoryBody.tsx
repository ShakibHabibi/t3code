import { T, useGT } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { useEffect, useState, type MouseEvent } from "react";

import { useOpenLink } from "~/browser/useOpenLink";
import { InlineButton } from "~/components/ui/button";

import { localEnvironmentId } from "../forkHost/hostCommand";
import { PullRequestCommentBody } from "../pullRequest/PullRequestCommentBody";
import { PullRequestMarkdown } from "../pullRequest/PullRequestMarkdown";
import type { ShortcutClient } from "./shortcutApi";
import { SHORTCUT_ENVIRONMENT_ID } from "./shortcutConvert";
import { splitStoryImages } from "./storyImages";

type Images = Pick<ShortcutClient, "fetchImage" | "imageUrl">;

/** Upstream markdown needs the engine that opens files; a story names none, so any will do. */
export const markdownEnvironmentId = () => localEnvironmentId() ?? SHORTCUT_ENVIRONMENT_ID;

function StoryImage({
  images,
  url,
  alt,
  storyUrl,
}: {
  images: Images;
  url: string;
  alt: string;
  storyUrl: string;
}) {
  const gt = useGT();
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the image over the network and frees its object URL
  useEffect(() => {
    let objectUrl: string | null = null;
    let stopped = false;
    images.fetchImage(url).then(
      (blob) => {
        if (stopped) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      },
      // An image tag still works where a cross-origin read is refused.
      () => {
        if (!stopped) setSrc(images.imageUrl(url));
      },
    );
    return () => {
      stopped = true;
      if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
    };
  }, [images, url]);

  if (failed) {
    return (
      <InlineButton
        className="self-start text-sm"
        render={<a href={storyUrl} target="_blank" rel="noopener noreferrer" />}
      >
        <T>Open image in Shortcut</T>
        <ExternalLinkIcon aria-hidden className="size-3" />
      </InlineButton>
    );
  }
  if (src === null) {
    return (
      <span
        role="status"
        aria-label={gt`Loading image`}
        className="aspect-video w-full max-w-md rounded-lg border border-border/40 bg-muted/60"
      />
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      draggable={false}
      className="max-h-[30rem] max-w-full select-none self-start rounded-lg border border-border/40 object-contain"
      onError={() => setFailed(true)}
    />
  );
}

export function ShortcutStoryBody({
  text,
  images,
  storyUrl,
  expandedKey,
}: {
  text: string;
  images: Images;
  storyUrl: string;
  /** Folds a long text, as comments do. */
  expandedKey?: string;
}) {
  const openLink = useOpenLink(null);
  const environmentId = markdownEnvironmentId();
  const openOutside = (event: MouseEvent) => {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    const href = event.target.closest("a")?.href;
    if (href === undefined || !/^https?:/.test(href)) return;
    // Upstream would open some links in a panel that this page does not have.
    event.preventDefault();
    event.stopPropagation();
    void openLink(href, { event }).catch(console.error);
  };
  return (
    <div className="flex min-w-0 flex-col gap-3" onClickCapture={openOutside}>
      {splitStoryImages(text).map((piece) =>
        piece.kind === "image" ? (
          <StoryImage
            key={piece.at}
            images={images}
            url={piece.url}
            alt={piece.alt}
            storyUrl={storyUrl}
          />
        ) : expandedKey === undefined ? (
          <PullRequestMarkdown
            key={piece.at}
            text={piece.text}
            cwd=""
            environmentId={environmentId}
          />
        ) : (
          <PullRequestCommentBody
            key={piece.at}
            expandedKey={`${expandedKey}:${piece.at}`}
            text={piece.text}
            cwd=""
            environmentId={environmentId}
          />
        ),
      )}
    </div>
  );
}
