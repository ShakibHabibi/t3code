import { expect, it } from "vite-plus/test";

import type { ShortcutWorkflowState } from "./shortcutTypes";
import { storyStateColor } from "./storyStateColor";

const workflow = { id: 1, name: "Dev" };
const states: ShortcutWorkflowState[] = Array.from({ length: 21 }, (_, index) => ({
  id: 100 - index,
  name: `State ${index}`,
  position: index,
  workflow,
}));

it("uses the color that Shortcut has for the state", () => {
  const own = [{ ...states[0]!, color: "#123abc" }, ...states.slice(1)];
  expect(storyStateColor(own, 100)).toBe("#123abc");
});
it("gives each state of a workflow its own color when Shortcut has none", () => {
  const colors = states.map((state) => storyStateColor(states, state.id));
  expect(new Set(colors).size).toBe(21);
  expect(colors).not.toContain(null);
  const shuffled = states.toReversed();
  expect(states.map((state) => storyStateColor(shuffled, state.id))).toEqual(colors);
});
it("ignores a color that is not a color, and has none for an unknown state", () => {
  expect(storyStateColor([{ ...states[0]!, color: "red;" }], 100)).toBe(
    storyStateColor(states, 100),
  );
  expect(storyStateColor(states, 7)).toBeNull();
  expect(storyStateColor(states, undefined)).toBeNull();
});
