import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ShortcutApiError } from "./shortcutApi";
import { ShortcutCommentComposer } from "./ShortcutCommentComposer";
import { ShortcutDescriptionEditor } from "./ShortcutDescriptionEditor";
import { ShortcutErrorNotice } from "./ShortcutErrorNotice";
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
