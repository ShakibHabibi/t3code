import {
  emptySelection,
  isSelected,
  type SelectionDraft,
  toggleSelection,
} from "@t3tools/client-runtime/pull-request-selection";
import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { textDirection } from "~/textDirection";

import { PullRequestCandidatePicker } from "../pullRequest/PullRequestCandidatePicker";
import { pullRequestLabelColor } from "../pullRequest/pullRequestList.logic";

const VISIBLE_CANDIDATES = 100;

export interface PickerCandidate {
  readonly id: string | number;
  readonly name: string;
  /** Shown as a dot; absent for people. */
  readonly color?: string | null | undefined;
}

/** Collects picks and reports them once, when it closes. */
export function ShortcutPicker<Id extends string | number>({
  icon,
  label,
  searchLabel,
  noneLabel,
  disabled,
  disabledReason,
  candidates,
  held,
  onChange,
}: {
  icon: ReactNode;
  label: string;
  searchLabel: string;
  noneLabel: string;
  disabled: boolean;
  disabledReason: string;
  candidates: ReadonlyArray<PickerCandidate & { readonly id: Id }>;
  held: ReadonlyArray<Id>;
  onChange: (next: ReadonlyArray<Id>) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<SelectionDraft<Id>>(emptySelection);
  const needle = query.trim().toLowerCase();
  const matching = candidates.filter(({ name }) => name.toLowerCase().includes(needle));
  const selected = (id: Id) => isSelected(draft, String(id), held.includes(id));
  return (
    <PullRequestCandidatePicker
      icon={icon}
      label={label}
      allowed={!disabled}
      disabledReason={disabledReason}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setDraft(emptySelection);
        setQuery("");
        if (next || draft.size === 0) return;
        const picked = [...draft.values()].filter((pick) => pick.selected).map(({ item }) => item);
        onChange([...held.filter(selected), ...picked.filter((id) => !held.includes(id))]);
      }}
      query={query}
      onQueryChange={setQuery}
      searchLabel={searchLabel}
      isPending={false}
      error={null}
      candidates={matching.slice(0, VISIBLE_CANDIDATES)}
      emptyLabel={noneLabel}
      noMatchLabel={gt`Nothing matches that.`}
      errorLabel=""
      truncated={matching.length > VISIBLE_CANDIDATES}
      truncatedLabel={gt`Search to see more.`}
      candidateKey={({ id }) => String(id)}
      onSelect={({ id }) => setDraft(toggleSelection(draft, String(id), id, held.includes(id)))}
    >
      {(candidate) => {
        const dot = pullRequestLabelColor(candidate.color ?? null);
        return (
          <>
            {candidate.color === undefined ? null : (
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full bg-muted-foreground"
                {...(dot ? { style: { backgroundColor: dot } } : {})}
              />
            )}
            <span className="min-w-0 flex-1 truncate" dir={textDirection(candidate.name)}>
              {candidate.name}
            </span>
            {selected(candidate.id) ? (
              <CheckIcon
                aria-label={gt({ context: "option is picked" })`Selected`}
                className="size-3.5 shrink-0"
              />
            ) : null}
          </>
        );
      }}
    </PullRequestCandidatePicker>
  );
}
