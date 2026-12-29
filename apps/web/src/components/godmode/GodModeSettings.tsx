import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { useEffect } from "react";

import { ProviderModelPicker } from "~/components/chat/ProviderModelPicker";
import { RelativeTime } from "~/components/RelativeTime";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingsRow,
  SettingsSection,
} from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useEnvironments } from "~/state/environments";
import { providersIgnoringCheckedAtAtom } from "~/state/server";

import type { GodModeConfig } from "./godmodeConfig";
import { CriteriaField, useGodmodeErrorText, useGodmodeFailureToast } from "./GodModeText";
import { GENERAL_CRITERIA, useGodmode, type GodmodeAction } from "./godmodeStore";

const REFRESH_MS = 10_000;
const VIOLATION_LABELS = {
  wait: msg("Stop and wait for me"),
  decline: msg("Decline and let the agent carry on"),
} as const;
type OnViolation = keyof typeof VIOLATION_LABELS;

export function GodModeSettings({
  environmentId,
  onEnvironmentChange,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly onEnvironmentChange: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const chosen =
    environments.find((environment) => environment.environmentId === environmentId) ??
    environments[0];
  return (
    <div className="topbar-scroll-fade scrollbar-gutter-both flex-1 overflow-y-auto">
      <WorkspacePageContainer className="gap-8">
        <div className="flex flex-wrap items-end justify-between gap-3 px-3 sm:px-4">
          <div className="grid max-w-prose gap-1">
            <h1 className="font-semibold text-xl">
              <T>God mode</T>
            </h1>
            <p className="text-muted-foreground text-sm">
              <T>
                Answers permission prompts for you while you are away. You switch it on for each
                thread, from the button in the thread header.
              </T>
            </p>
          </div>
          {chosen ? (
            <Select
              value={chosen.environmentId}
              onValueChange={(value) => {
                const next = environments.find((option) => option.environmentId === value);
                if (next) onEnvironmentChange(next.environmentId);
              }}
            >
              <div className="grid w-52 grid-cols-1">
                <SelectTrigger size="sm" aria-label={gt`Machine`}>
                  <SelectValue>{chosen.label}</SelectValue>
                </SelectTrigger>
              </div>
              <SelectPopup>
                {environments.map((option) => (
                  <SelectItem key={option.environmentId} value={option.environmentId}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
        </div>
        {chosen ? (
          <MachineSettings key={chosen.environmentId} environmentId={chosen.environmentId} />
        ) : (
          <p className="px-3 text-muted-foreground text-sm sm:px-4">
            <T>Connect an environment to set up God mode.</T>
          </p>
        )}
        <Limits />
      </WorkspacePageContainer>
    </div>
  );
}

function MachineSettings({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const errorText = useGodmodeErrorText();
  const showFailure = useGodmodeFailureToast();
  const { config, problem, drafts, connected, store } = useGodmode(environmentId);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- checks the machine, then polls the watcher's files while the page is open
  useEffect(() => {
    if (!connected) return;
    void store.checkMachine();
    void store.refresh();
    const timer = setInterval(() => void store.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [connected, store]);

  const change = async (patch: Partial<GodModeConfig>) => {
    const failure = await store.change((current) => ({ ...current, ...patch }));
    showFailure(failure);
  };

  return (
    <>
      <WatcherSection environmentId={environmentId} />
      {config !== null && problem ? (
        <p role="status" className="px-3 text-sm text-warning sm:px-4">
          {errorText(problem)}
        </p>
      ) : null}
      {config === null ? (
        <p className="px-3 text-muted-foreground text-sm sm:px-4">
          {problem ? errorText(problem) : gt`Loading…`}
        </p>
      ) : (
        <SettingsSection title={gt`Decisions`}>
          <SettingsRow
            title={gt`Judge model`}
            description={gt`Checks each prompt against your criteria. It is used only when there are criteria.`}
            control={
              <JudgePicker
                environmentId={environmentId}
                judge={config.judge}
                onChange={(judge) => void change({ judge })}
              />
            }
          />
          <SettingsRow
            title={gt`When a prompt breaks the criteria or the judge is unsure`}
            control={
              <Select
                value={config.onViolation}
                onValueChange={(value) => void change({ onViolation: value as OnViolation })}
              >
                <div className="grid w-64 grid-cols-1">
                  <SelectTrigger
                    size="sm"
                    aria-label={gt`When a prompt breaks the criteria or the judge is unsure`}
                  >
                    <SelectValue>{m(VIOLATION_LABELS[config.onViolation])}</SelectValue>
                  </SelectTrigger>
                </div>
                <SelectPopup>
                  {(Object.keys(VIOLATION_LABELS) as OnViolation[]).map((choice) => (
                    <SelectItem key={choice} value={choice}>
                      {m(VIOLATION_LABELS[choice])}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            title={gt`Answer agent questions`}
            description={gt`Sends: "The user is away. Use your best judgement and continue." A thread can have its own choice.`}
            control={
              <Switch
                aria-label={gt`Answer agent questions`}
                checked={config.answerQuestions}
                onCheckedChange={(answerQuestions) => void change({ answerQuestions })}
              />
            }
          />
          <SettingsRow
            title={gt`General criteria`}
            description={gt`Plain words. They apply to every thread with God mode on, together with the thread's own criteria. With no criteria at all, every prompt is approved.`}
          >
            <div className="pt-3">
              <CriteriaField
                id="god-mode-general-criteria"
                label={gt`General criteria`}
                placeholder={gt`For example: never push, never delete files outside the project`}
                value={drafts[GENERAL_CRITERIA] ?? config.generalCriteria}
                onChange={(text) => store.setDraft(GENERAL_CRITERIA, text)}
                onSave={async () => showFailure(await store.saveCriteria(GENERAL_CRITERIA))}
              />
            </div>
          </SettingsRow>
        </SettingsSection>
      )}
    </>
  );
}

function WatcherSection({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const errorText = useGodmodeErrorText();
  const showFailure = useGodmodeFailureToast();
  const { machine, machineProblem, running, lastError, idleStoppedAt, busy, connected, store } =
    useGodmode(environmentId);
  const act = async (action: GodmodeAction) => showFailure(await store.act(action));

  const note = !connected
    ? errorText("disconnected")
    : machineProblem
      ? [errorText(machineProblem.reason), machineProblem.detail].filter(Boolean).join(" ")
      : machine?.supported === false
        ? gt`Windows machines are not supported here. Run the watcher by hand.`
        : machine?.node === null
          ? gt`Install also downloads Node.js from nodejs.org for the watcher, because the machine has no Node.js 20 or newer.`
          : null;
  const canAct = connected && machine?.supported === true && busy === null;
  const status = running ? (
    running.connected ? (
      <T>
        Running since <Var>{<RelativeTime timestamp={running.startedAt} />}</Var>
      </T>
    ) : (
      <T>Running, but not connected to the engine</T>
    )
  ) : !connected || machineProblem ? (
    <T>Could not check the machine</T>
  ) : machine === null ? (
    <T>Checking the machine…</T>
  ) : machine.installed === null ? (
    <T>Not installed</T>
  ) : idleStoppedAt !== null ? (
    <T>Stopped, because it had nothing to do. It starts when a God mode thread works.</T>
  ) : (
    <T>Stopped. Nothing is approved.</T>
  );

  return (
    <SettingsSection title={gt`Watcher`}>
      <SettingsRow
        title={gt`Watcher on this machine`}
        description={gt`A small program beside the engine. It works on when this app is closed, as long as the engine runs. It stops after 30 minutes in which no God mode thread works, and this app starts it again when one does. After a restart of the machine you must start it yourself.`}
        status={
          <span role="status" className="grid gap-1">
            <span>{status}</span>
            {note ? <span className="text-warning">{note}</span> : null}
            {lastError ? <span className="text-warning">{lastError}</span> : null}
          </span>
        }
        control={
          <div className="flex flex-wrap justify-end gap-1.5">
            {connected && machineProblem ? (
              <Button size="sm" variant="outline" onClick={() => void store.checkMachine()}>
                <T>Check again</T>
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              disabled={!canAct}
              onClick={() => void act("install")}
            >
              {busy === "install"
                ? gt`Installing…`
                : machine?.installed
                  ? gt`Install again`
                  : gt`Install`}
            </Button>
            {running ? (
              <Button
                size="sm"
                variant="outline"
                disabled={busy !== null}
                onClick={() => void act("stop")}
              >
                {busy === "stop" ? gt`Stopping…` : gt`Stop`}
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={!canAct || machine.installed === null}
                onClick={() => void act("start")}
              >
                {busy === "start" ? gt`Starting…` : gt`Start`}
              </Button>
            )}
          </div>
        }
      />
    </SettingsSection>
  );
}

function JudgePicker({
  environmentId,
  judge,
  onChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly judge: GodModeConfig["judge"];
  readonly onChange: (judge: GodModeConfig["judge"]) => void;
}) {
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const activeId = judge ? ProviderInstanceId.make(judge.instanceId) : entries[0]?.instanceId;
  if (activeId === undefined) {
    return (
      <span className="text-muted-foreground text-sm">
        <T>No providers on this machine.</T>
      </span>
    );
  }
  return (
    <div className="flex items-center gap-1.5">
      <ProviderModelPicker
        environmentId={environmentId}
        activeInstanceId={activeId}
        model={judge?.model ?? ""}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={getCustomModelOptionsByInstance(
          settings,
          providers,
          judge ? activeId : null,
          judge?.model ?? null,
          { keepHiddenSelection: true },
        )}
        isComposerOwned={false}
        triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
        {...(judge ? {} : { triggerLabel: gt`Choose a model` })}
        onInstanceModelChange={(instanceId, model) => onChange({ instanceId, model })}
      />
      {judge ? (
        <Button size="sm" variant="ghost-muted" onClick={() => onChange(null)}>
          <T>Clear</T>
        </Button>
      ) : null}
    </div>
  );
}

function Limits() {
  const gt = useGT();
  const limits = [
    gt`It cannot override an agent's own deny rules or hooks. Those block without a prompt.`,
    gt`Criteria in plain words are a judgement, not a guarantee. A script can do things its command does not show. Put hard bans in real deny rules too.`,
    gt`The judge sees the text of the prompt only. It cannot fully enforce a rule such as "only inside this folder".`,
    gt`Proposed plans, secret requests and sign-in prompts are never answered. A night run can still stop on one of them.`,
    gt`Anyone who can edit ~/.t3/godmode/config.json on the machine can change what is approved. That includes an agent with access to the file.`,
  ];
  return (
    <SettingsSection title={gt`Limits you must know`}>
      <ul className="grid list-disc gap-2 py-3 ps-8 pe-4 text-muted-foreground text-sm">
        {limits.map((limit) => (
          <li key={limit}>{limit}</li>
        ))}
      </ul>
    </SettingsSection>
  );
}
