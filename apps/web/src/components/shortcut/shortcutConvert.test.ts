import { IssueDetail, IssueListEntry } from "@t3tools/contracts/issue";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { type ShortcutContext, toIssueDetail, toIssueEntry } from "./shortcutConvert";
import type { ShortcutComment, ShortcutStory } from "./shortcutTypes";

const decodeDetail = Schema.decodeSync(IssueDetail);
const decodeEntry = Schema.decodeSync(IssueListEntry);

const MEDIA = "https://media.app.shortcut.com/api/attachments/a.png";

const ctx: ShortcutContext = {
  workspaceSlug: "eat",
  members: new Map([["u-1", { id: "u-1", name: "Sam Lee", mention_name: "sam" }]]),
  labels: new Map([[4, { id: 4, name: "bug", color: "#ff0000" }]]),
  states: [
    { id: 13, name: "Done", type: "done", position: 3, workflow: { id: 1, name: "Dev" } },
    { id: 11, name: "To do", type: "unstarted", position: 1, workflow: { id: 1, name: "Dev" } },
    { id: 21, name: "Idea", type: "backlog", position: 1, workflow: { id: 2, name: "Design" } },
  ],
  imageUrl: (url) => `${url}?token=T`,
};
const story = (overrides: Partial<ShortcutStory> = {}): ShortcutStory => ({
  id: 25909,
  name: "Fix login",
  completed: false,
  workflow: { id: 1, name: "Dev" },
  workflow_state: { id: 11, name: "To do" },
  owners: { entities: [{ id: "u-1", name: "Sam Lee" }] },
  requester: { id: "u-1", name: "Sam Lee" },
  labels: { entities: [{ id: 4, name: "bug" }] },
  comments: { entities: [{ deleted: false }, { deleted: true }], total_items: 2 },
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-02T00:00:00Z",
  app_url: "https://app.shortcut.com/eat/story/25909",
  description: "",
  ...overrides,
});
const comment = (overrides: Partial<ShortcutComment> = {}): ShortcutComment => ({
  id: 1,
  text: "Hello",
  author: { id: "u-1", name: "Sam Lee" },
  deleted: false,
  created_at: "2026-01-03T00:00:00Z",
  ...overrides,
});

it("maps the identity fields", () => {
  expect(toIssueEntry(story(), ctx)).toMatchObject({
    tracker: "shortcut",
    host: "app.shortcut.com",
    scope: "eat",
    key: "25909",
    displayKey: "sc-25909",
    url: "https://app.shortcut.com/eat/story/25909",
    commentCount: 1,
  });
});
it("maps a completed story to closed and everything else to open", () => {
  const done = story({ completed: true, workflow_state: { id: 13, name: "Done" } });
  expect(toIssueEntry(done, ctx).state).toEqual({
    category: "closed",
    name: "Done",
    closeReason: "completed",
  });
  expect(toIssueEntry(story(), ctx).state).toEqual({ category: "open", name: "To do" });
});
it("accepts a story with nothing but an id and a name", () => {
  const bare = { id: 1, name: " " };
  const entry = toIssueEntry(bare, ctx);
  expect(entry).toMatchObject({ assignees: [], labels: [], author: null, title: "sc-1" });
  expect(() => decodeEntry(entry)).not.toThrow();
});
it("names members by mention name, or by id when unknown", () => {
  const entry = toIssueEntry(
    story({
      owners: {
        entities: [
          { id: "u-1", name: "Sam Lee" },
          { id: "u-9", name: "Gone" },
        ],
      },
    }),
    ctx,
  );
  expect(entry.assignees.map(({ login, name }) => [login, name])).toEqual([
    ["sam", "Sam Lee"],
    ["u-9", "Gone"],
  ]);
});
it("puts the token on images but not on links, which open in a browser", () => {
  const body = toIssueDetail(
    story({ description: `![a](${MEDIA}) <img src="${MEDIA}"> [file](${MEDIA}) ${MEDIA}` }),
    [],
    ctx,
  ).body;
  expect(body).toBe(
    `![a](${MEDIA}?token=T) <img src="${MEDIA}?token=T"> [file](${MEDIA}) ${MEDIA}`,
  );
});
it("skips deleted comments and shows the rest oldest first", () => {
  const { comments } = toIssueDetail(
    story(),
    [
      comment({ id: 3, created_at: "2026-01-05T00:00:00Z", text: `![x](${MEDIA})` }),
      comment({ id: 2, deleted: true }),
      comment({ id: 1 }),
    ],
    ctx,
  );
  expect(comments.map(({ id }) => id)).toEqual(["1", "3"]);
  expect(comments[1]!.body).toContain("token=T");
});
it("lists the states of the story's own workflow in order", () => {
  expect(toIssueDetail(story(), [], ctx).states.map(({ name }) => name)).toEqual(["To do", "Done"]);
});
it("produces a value the T3 schema accepts", () => {
  const detail = toIssueDetail(story(), [comment()], ctx);
  expect(() => decodeDetail(detail)).not.toThrow();
});
