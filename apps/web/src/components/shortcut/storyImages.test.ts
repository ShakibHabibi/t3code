import { expect, it } from "vite-plus/test";

import { splitStoryImages } from "./storyImages";

const A = "https://media.app.shortcut.com/api/attachments/a.png";
const B = "https://media.app.shortcut.com/api/attachments/b.png";

it("splits images from the text around them", () => {
  expect(
    splitStoryImages(`Before\n\n![one](${A})\n\nAfter <img alt="two" src="${B}" width="9">`),
  ).toEqual([
    { kind: "text", at: 0, text: "Before\n\n" },
    { kind: "image", at: 8, alt: "one", url: A },
    { kind: "text", at: 8 + `![one](${A})`.length, text: "\n\nAfter " },
    { kind: "image", at: 16 + `![one](${A})`.length, alt: "two", url: B },
  ]);
});
it("keeps images from other hosts and plain links in the text", () => {
  const text = `![x](https://example.com/x.png) [file](${A})`;
  expect(splitStoryImages(text)).toEqual([{ kind: "text", at: 0, text }]);
});
it("leaves code alone", () => {
  for (const text of [
    "```\n![a](" + A + ")\n```",
    "~~~md\n![a](" + A + ")\n~~~",
    "`![a](" + A + ")`",
  ])
    expect(splitStoryImages(text)).toEqual([{ kind: "text", at: 0, text }]);
});
it("turns an image in a table into a link, so the table stays whole", () => {
  expect(splitStoryImages(`| a |\n|---|\n| ![shot](${A}) |`)).toEqual([
    { kind: "text", at: 0, text: `| a |\n|---|\n| [shot](${A}) |` },
  ]);
});
it("reads a title and angle brackets", () => {
  expect(splitStoryImages(`![a](<${A}> "Title")`)).toEqual([
    { kind: "image", at: 0, alt: "a", url: A },
  ]);
});
it("returns nothing for blank text", () => {
  expect(splitStoryImages(" \n")).toEqual([]);
});
