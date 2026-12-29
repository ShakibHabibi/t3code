export type StoryBodyPiece =
  | { readonly kind: "text"; readonly at: number; readonly text: string }
  | { readonly kind: "image"; readonly at: number; readonly alt: string; readonly url: string };

const MEDIA_URL = String.raw`https:\/\/media\.app\.shortcut\.com\/[^\s)>"']+`;
const CODE = String.raw`^ {0,3}(?<fence>\`{3,}|~{3,})[^\n]*\n(?:[\s\S]*?^ {0,3}\k<fence>[^\n]*$|[\s\S]*)|(?<tick>\`+)[^\n]*?\k<tick>`;
const IMAGE = String.raw`!\[(?<alt>[^\]\n]*)\]\(\s*<?(?<url>${MEDIA_URL})>?(?:\s+"[^"\n]*")?\s*\)|<img\b[^>]*?\bsrc=["'](?<src>${MEDIA_URL})["'][^>]*>`;
const CODE_OR_IMAGE = new RegExp(`${CODE}|${IMAGE}`, "gim");

function isTableRow(markdown: string, at: number): boolean {
  return /^\s*\|/.test(markdown.slice(markdown.lastIndexOf("\n", at - 1) + 1, at));
}

/**
 * Shortcut's images need the token, and T3's markdown offers to copy an image's address or open
 * it in a browser. They are drawn apart from the text, so the token never enters it.
 */
export function splitStoryImages(markdown: string): ReadonlyArray<StoryBodyPiece> {
  const pieces: Array<StoryBodyPiece> = [];
  let text = "";
  let textAt = 0;
  let readTo = 0;
  const flush = () => {
    if (text.trim()) pieces.push({ kind: "text", at: textAt, text });
  };
  for (const match of markdown.matchAll(CODE_OR_IMAGE)) {
    const { alt, url: markdownUrl, src } = match.groups ?? {};
    const url = markdownUrl ?? src;
    if (url === undefined) continue;
    const label = alt ?? /\balt=["']([^"']*)["']/i.exec(match[0])?.[1] ?? "";
    text += markdown.slice(readTo, match.index);
    readTo = match.index + match[0].length;
    if (isTableRow(markdown, match.index)) {
      text += `[${label || "image"}](${url})`;
      continue;
    }
    flush();
    pieces.push({ kind: "image", at: match.index, alt: label, url });
    text = "";
    textAt = readTo;
  }
  text += markdown.slice(readTo);
  flush();
  return pieces;
}
