import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isThreadRunWorking } from "@t3tools/client-runtime/state/thread-inbox";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";
import { RefreshCwIcon, ZapIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { RelativeTime } from "~/components/RelativeTime";
import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "~/components/ui/popover";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Switch } from "~/components/ui/switch";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";

import { cn } from "~/lib/utils";
import { useQuietThreadShellSelector } from "~/state/entities";
import { canEnable, setThread, threadConfig, type GodModeLogLine } from "./godmodeConfig";
import { CriteriaField, useGodmodeErrorText, useGodmodeFailureToast } from "./GodModeText";
import {
  threadState,
  useGodmode,
  useGodmodeThreadState,
  type GodmodeSnapshot,
  type GodmodeThreadState,
} from "./godmodeStore";

const LOG_LINES = 20;
const REFRESH_MS = 10_000;

const ACTION_LABELS: Record<GodModeLogLine["action"], string | Msg> = {
  accepted: msg("Approved"),
  declined: msg("Declined"),
  "left-for-user": msg("Left for you"),
  answered: msg("Answered"),
  error: msg("Error"),
};
const ANSWER_LABELS = {
  general: msg("Follow the general setting"),
  on: msg("On"),
  off: msg("Off"),
} as const;
type AnswerChoice = keyof typeof ANSWER_LABELS;
const STATE_LABELS: Record<GodmodeThreadState, string | Msg> = {
  unknown: msg("Cannot tell whether God mode is on for this thread"),
  off: msg("God mode is off for this thread"),
  on: msg("God mode is on for this thread"),
  idle: msg("God mode is on for this thread. The watcher starts when the thread works."),
  "not-connected": msg("God mode is on for this thread, but the watcher is not connected"),
  "not-running": msg("God mode is on for this thread, but the watcher is not running"),
};
const STATE_ICONS: Record<GodmodeThreadState, string> = {
  unknown: "opacity-50",
  off: "",
  on: "fill-current text-warning",
  idle: "fill-current text-warning opacity-50",
  "not-connected": "text-warning",
  "not-running": "text-warning",
};

const isWorking = (thread: EnvironmentThreadShell | null) =>
  thread !== null && isThreadRunWorking(thread);

/** The mark on a thread's row in the sidebar. */
export function GodModeThreadIcon({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const m = useMessages();
  const state = useGodmodeThreadState(threadRef);
  if (state === null) return null;
  const label = m(STATE_LABELS[state]);
  return (
    <SharedTooltipTrigger
      side="top"
      label={label}
      render={<span role="img" aria-label={label} className="inline-flex shrink-0 items-center" />}
    >
      <ZapIcon aria-hidden className={cn("size-3 shrink-0", STATE_ICONS[state])} />
    </SharedTooltipTrigger>
  );
}

export function GodModeThreadControl({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const godmode = useGodmode(threadRef.environmentId);
  const { connected, store } = godmode;
  const state = threadState(godmode, threadRef.threadId);
  const isOn = state !== "unknown" && state !== "off";
  const works = useQuietThreadShellSelector(threadRef, isWorking);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a run that starts can need a watcher that stopped, before the next poll sees it
  useEffect(() => {
    if (connected && isOn && works) void store.refresh();
  }, [connected, isOn, works, store]);
  const label = m(STATE_LABELS[state]);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // Closing removes the criteria field without a blur, which is what saves its text.
        if (!next && document.activeElement instanceof HTMLElement) document.activeElement.blur();
        setOpen(next);
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={<Button size="icon-xs" variant="ghost-muted" aria-label={label} />}
            />
          }
        >
          <ZapIcon className={STATE_ICONS[state]} />
        </TooltipTrigger>
        <TooltipPopup>{label}</TooltipPopup>
      </Tooltip>
      <PopoverPopup width="lg" align="end">
        <GodModeThreadPanel key={threadRef.threadId} threadRef={threadRef} />
      </PopoverPopup>
    </Popover>
  );
}

export function GodModeThreadPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const errorText = useGodmodeErrorText();
  const showFailure = useGodmodeFailureToast();
  const { environmentId, threadId } = threadRef;
  const { config, running, idleStoppedAt, problem, log, drafts, connected, store } =
    useGodmode(environmentId);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the watcher's files while the panel is open
  useEffect(() => {
    if (!connected) return;
    const load = () => void Promise.all([store.refresh(), store.loadLog()]);
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [connected, store]);

  if (config === null) {
    return (
      <div className="grid gap-3">
        <PopoverTitle>
          <T>God mode</T>
        </PopoverTitle>
        <p className="text-muted-foreground text-xs">
          {problem ? errorText(problem) : gt`Loading…`}
        </p>
      </div>
    );
  }

  const thread = threadConfig(config, threadId);
  const allowed = canEnable(config, threadId);
  const change = async (patch: Parameters<typeof setThread>[2]) => {
    showFailure(await store.change((current) => setThread(current, threadId, patch)));
  };
  const hasCriteria = `${config.generalCriteria}${thread.criteria}`.trim() !== "";
  const answers: AnswerChoice =
    thread.answerQuestions === undefined ? "general" : thread.answerQuestions ? "on" : "off";

  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-between gap-3">
        <PopoverTitle id={`${id}-title`}>
          <T>God mode</T>
        </PopoverTitle>
        <Switch
          aria-labelledby={`${id}-title`}
          checked={thread.enabled}
          // Switching off must always work.
          disabled={!thread.enabled && ((!running && idleStoppedAt === null) || !allowed.ok)}
          onCheckedChange={async (enabled) =>
            showFailure(await store.setEnabled(threadId, enabled))
          }
        />
      </div>

      <div className="grid gap-1.5 text-xs">
        {problem ? (
          <p className="text-warning">{errorText(problem)}</p>
        ) : !running && idleStoppedAt !== null ? (
          <p className="text-muted-foreground">
            <T>
              The watcher stopped because it had nothing to do. It starts when the thread works.
            </T>
          </p>
        ) : !running ? (
          <p className="text-warning">
            <T>The watcher is not running, so nothing is approved.</T>
          </p>
        ) : !running.connected ? (
          <p className="text-warning">
            <T>The watcher is not connected to the engine, so nothing is approved.</T>
          </p>
        ) : null}
        {!allowed.ok ? (
          <p className="text-warning">
            <T>There are criteria but no judge model. Choose one in the settings.</T>
          </p>
        ) : null}
        <p className="text-muted-foreground">
          {hasCriteria
            ? gt`A judge model checks each permission prompt against the criteria.`
            : gt`There are no criteria: every permission prompt in this thread is approved.`}
        </p>
      </div>

      <div className="grid gap-1.5">
        <label htmlFor={`${id}-criteria`} className="font-medium text-xs">
          <T>Criteria for this thread</T>
        </label>
        <CriteriaField
          id={`${id}-criteria`}
          label={gt`Criteria for this thread`}
          placeholder={gt`For example: only git commit is allowed`}
          value={drafts[threadId] ?? thread.criteria}
          onChange={(text) => store.setDraft(threadId, text)}
          onSave={async () => showFailure(await store.saveCriteria(threadId))}
        />
        {config.generalCriteria.trim() ? (
          <p className="text-muted-foreground text-xs">
            <T>The general criteria apply as well.</T>
          </p>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-3">
        <span className="font-medium text-xs">
          <T>Answer agent questions</T>
        </span>
        <Select
          value={answers}
          onValueChange={(value) =>
            void change({ answerQuestions: value === "general" ? undefined : value === "on" })
          }
        >
          <div className="grid w-52 grid-cols-1">
            <SelectTrigger size="sm" aria-label={gt`Answer agent questions`}>
              <SelectValue>{m(ANSWER_LABELS[answers])}</SelectValue>
            </SelectTrigger>
          </div>
          <SelectPopup>
            {(Object.keys(ANSWER_LABELS) as AnswerChoice[]).map((choice) => (
              <SelectItem key={choice} value={choice}>
                {m(ANSWER_LABELS[choice])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>

      <GodModeLog log={log} threadId={threadId} onRefresh={() => void store.loadLog()} />

      <Link
        to="/settings/god-mode"
        search={{ machine: environmentId }}
        className="text-muted-foreground text-xs underline underline-offset-4 hover:text-foreground"
      >
        <T>God mode settings</T>
      </Link>
    </div>
  );
}

function GodModeLog({
  log,
  threadId,
  onRefresh,
}: {
  readonly log: GodmodeSnapshot["log"];
  readonly threadId: string;
  readonly onRefresh: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const lines =
    log === null || log === "failed"
      ? log
      : log
          .filter((line) => line.threadId === threadId)
          .slice(-LOG_LINES)
          .toReversed();

  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between">
        <span className="font-medium text-xs">
          <T>Decisions</T>
        </span>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`Refresh decisions`}
          onClick={onRefresh}
        >
          <RefreshCwIcon />
        </Button>
      </div>
      {lines === null || lines === "failed" || lines.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          {lines === null
            ? gt`Loading…`
            : lines === "failed"
              ? gt`Could not read the log.`
              : gt`No decisions yet.`}
        </p>
      ) : (
        <ul className="grid max-h-56 gap-2 overflow-y-auto text-xs">
          {lines.map((line) => (
            <li key={`${line.at}:${line.requestId}`} className="grid min-w-0 gap-0.5">
              <div className="flex justify-between gap-2">
                <span className="font-medium">{m(ACTION_LABELS[line.action])}</span>
                <span className="text-muted-foreground">
                  <RelativeTime timestamp={line.at} />
                </span>
              </div>
              <code className="line-clamp-3 wrap-break-word text-muted-foreground">
                {line.prompt || line.kind}
              </code>
              {line.reason ? <span className="wrap-break-word">{line.reason}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
