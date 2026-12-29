import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ShortcutApiError } from "./shortcutApi";
import { ShortcutCommentComposer } from "./ShortcutCommentComposer";
import { ShortcutDescriptionEditor } from "./ShortcutDescriptionEditor";
import { ShortcutErrorNotice } from "./ShortcutErrorNotice";
import { ShortcutFiltersMenu } from "./ShortcutFiltersMenu";
import { ShortcutStoryRow } from "./ShortcutStoryRow";
import { toIssueEntry } from "./shortcutConvert";
import { getToken, setToken } from "./shortcutToken";

it("keeps an unsent comment when the story closes, and drops it once it is posted", async () => {
  const field = page.getByRole("textbox", { name: "Add a comment" });
  const composer = (draftKey: string) => (
    <ShortcutCommentComposer draftKey={draftKey} onSubmit={async () => true} />
  );
  {
    await using _story = await render(composer("eat:1:comment"));
    await userEvent.fill(field, "half a thought");
  }
  {
    await using _other = await render(composer("eat:2:comment"));
    await expect.element(field).toHaveValue("");
  }
  {
    await using _again = await render(composer("eat:1:comment"));
    await expect.element(field).toHaveValue("half a thought");
    await page.getByRole("button", { name: "Comment", exact: true }).click();
    await expect.element(field).toHaveValue("");
  }
  await using _posted = await render(composer("eat:1:comment"));
  await expect.element(field).toHaveValue("");
});

it("keeps an unsaved description until it is cancelled", async () => {
  const field = page.getByRole("textbox", { name: "Description" });
  const editor = (
    <ShortcutDescriptionEditor
      draftKey="eat:1:description"
      value="old"
      images={{ fetchImage: vi.fn() }}
      storyUrl="https://app.shortcut.com/eat/story/1"
      saving={false}
      onSave={() => {}}
      onCancel={() => {}}
    />
  );
  {
    await using _first = await render(editor);
    await userEvent.fill(field, "new text");
  }
  {
    await using _second = await render(editor);
    await expect.element(field).toHaveValue("new text");
    await page.getByRole("button", { name: "Cancel" }).click();
  }
  await using _third = await render(editor);
  await expect.element(field).toHaveValue("old");
});

it("offers another token when this one lacks a scope", async () => {
  setToken("sct_rw_test");
  await using _screen = await render(
    <ShortcutErrorNotice error={new ShortcutApiError({ kind: "forbidden" })} onRetry={() => {}} />,
  );
  await page.getByRole("button", { name: "Change token" }).click();
  expect(getToken()).toBeNull();
});

it("filters by the workspace's own states, in board order", async () => {
  const changes = vi.fn();
  const workflow = { id: 5, name: "Default" };
  await using _screen = await render(
    <ShortcutFiltersMenu
      search={{ status: "open", who: "all", state: [8] }}
      names={{
        labels: [],
        members: [],
        teams: [],
        states: [
          { id: 9, name: "In QA", position: 2, workflow },
          { id: 8, name: "In Development", position: 1, workflow },
        ],
      }}
      onChange={changes}
    />,
  );
  await page.getByRole("button", { name: /Filters/ }).click();
  await page.getByRole("menuitem", { name: /State/ }).click();
  const items = page.getByRole("menuitemcheckbox");
  await expect.element(items.nth(4)).toBeVisible();
  expect(items.elements().map((item) => [item.textContent, item.ariaChecked])).toEqual([
    ["Open", "false"],
    ["Done", "false"],
    ["All", "false"],
    ["In Development", "true"],
    ["In QA", "false"],
  ]);
  await items.nth(4).click();
  expect(changes).toHaveBeenLastCalledWith({ state: [8, 9] });
  await items.nth(1).click();
  expect(changes).toHaveBeenLastCalledWith({ status: "done", state: undefined });
});

it("names the state of each story in its row", async () => {
  const select = vi.fn();
  const context = {
    workspaceSlug: "eat",
    members: new Map(),
    labels: new Map(),
    states: [{ id: 8, name: "In QA", color: "#ff8800" }],
  };
  const entry = toIssueEntry(
    { id: 1, name: "Fix login", workflow_state: { id: 8, name: "In QA" } },
    context,
  );
  await using _screen = await render(
    <ShortcutStoryRow entry={entry} selected={false} onSelect={select} />,
  );
  await page.getByRole("button", { name: /Fix login.*In QA/ }).click();
  expect(select).toHaveBeenCalledWith("1");
});
