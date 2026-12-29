import { pullRequestLabelColor } from "../pullRequest/pullRequestList.logic";
import type { ShortcutWorkflowState } from "./shortcutTypes";

/** Workflow states of one workflow, in board order. */
export const workflowStatesOf = (
  states: ReadonlyArray<ShortcutWorkflowState>,
  workflowId: number | undefined,
): ReadonlyArray<ShortcutWorkflowState> =>
  states
    .filter((state) => state.workflow?.id === workflowId)
    .toSorted((left, right) => (left.position ?? 0) - (right.position ?? 0));

/** In board order. Neighbours differ strongly, because they are the states people mix up. */
const FALLBACK_COLORS = [
  "#64748b",
  "#a855f7",
  "#92400e",
  "#0ea5e9",
  "#f59e0b",
  "#ec4899",
  "#2563eb",
  "#84cc16",
  "#ef4444",
  "#14b8a6",
  "#4338ca",
  "#f97316",
  "#166534",
  "#e879f9",
  "#155e75",
  "#eab308",
  "#9f1239",
  "#60a5fa",
  "#a89060",
  "#6b21a8",
  "#22c55e",
  "#fb7185",
  "#3f6212",
  "#737373",
] as const;

/** The color set in Shortcut, else one by the state's place in its workflow. */
export function storyStateColor(
  states: ReadonlyArray<ShortcutWorkflowState>,
  id: number | undefined,
): string | null {
  const state = states.find((candidate) => candidate.id === id);
  if (state === undefined) return null;
  const own = pullRequestLabelColor(state.color ?? null);
  if (own !== null) return own;
  const place = workflowStatesOf(states, state.workflow?.id).indexOf(state);
  return FALLBACK_COLORS[place % FALLBACK_COLORS.length] ?? null;
}
