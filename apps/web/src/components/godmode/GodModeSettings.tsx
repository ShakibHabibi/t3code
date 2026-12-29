import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { LayersIcon } from "lucide-react";
import { useEffect } from "react";

import { EnvironmentMachineIcon } from "~/components/EnvironmentMachineIcon";
import { ProviderModelPicker } from "~/components/chat/ProviderModelPicker";
import { RelativeTime } from "~/components/RelativeTime";
import {
  isConnectedWithConfig,
  resolveScopedSettingsTargets,
} from "~/components/settings/scopedSettings";
import {
  ALL_ENVIRONMENTS_VALUE,
  environmentAxisValue,
  selectEnvironmentAxis,
  settingsScopeEnvironmentLabel,
} from "~/components/settings/settingsScopeAxis";
import { useSettingsScope } from "~/components/settings/SettingsScopeContext";
import { targetsLackingModel } from "~/components/settings/useScopedModelAvailability";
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
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { toastManager } from "~/components/ui/toast";
import { WorkspacePageContainer } from "~/components/WorkspacePageContainer";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useEnvironments, type EnvironmentPresentation } from "~/state/environments";
import { providersIgnoringCheckedAtAtom } from "~/state/server";

import { DEFAULT_CONFIG, type GodModeConfig } from "./godmodeConfig";
import type { GodmodeHostError } from "./godmodeHost";
import { CriteriaField, useGodmodeErrorText, useGodmodeFailureToast } from "./GodModeText";
import {
  draftGeneralCriteria,
  GENERAL_CRITERIA,
  generalCriteriaOf,
  sharedValue,
  useGodmodes,
  type GodmodeAction,
  type GodmodeSnapshot,
  type GodmodeStore,
} from "./godmodeStore";

const REFRESH_MS = 10_000;
const VIOLATION_LABELS = {
  wait: msg("Stop and wait for me"),
  decline: msg("Decline and let the agent carry on"),
} as const;
type OnViolation = keyof typeof VIOLATION_LABELS;

interface Machine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly store: GodmodeStore;
  readonly snapshot: GodmodeSnapshot;
}

export function GodModeSettings() {
  const { search } = useSettingsScope();
  const { environments } = useEnvironments();
  const { machine } = search;
  const chosen = environments.filter(
    ({ environmentId }) => machine === undefined || environmentId === machine,
  );
  const connected = chosen.filter(isConnectedWithConfig);
  const offline = chosen.filter((environment) => !isConnectedWithConfig(environment));
  const names = offline.map((each) => settingsScopeEnvironmentLabel(each, environments)).join(", ");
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
          <EnvironmentPicker environments={environments} />
        </div>
        {offline.length > 0 ? (
          <p role="status" className="px-3 text-muted-foreground text-sm sm:px-4">
            <T>
              Not connected, so nothing changes there: <Var>{names}</Var>
            </T>
          </p>
        ) : null}
        {connected.length > 0 ? (
          <MachineSettings
            key={connected.map((each) => each.environmentId).join()}
            environments={connected.map((each) => ({
              environmentId: each.environmentId,
              label: settingsScopeEnvironmentLabel(each, environments),
            }))}
          />
        ) : environments.length === 0 ? (
          <p className="px-3 text-muted-foreground text-sm sm:px-4">
            <T>Connect an environment to set up God mode.</T>
          </p>
        ) : null}
        <Limits />
      </WorkspacePageContainer>
    </div>
  );
}

function EnvironmentPicker({
  environments,
}: {
  readonly environments: readonly EnvironmentPresentation[];
}) {
  const gt = useGT();
  const { search, selectScope } = useSettingsScope();
  const chosen = environments.find((each) => each.environmentId === search.machine);
  return (
    <Select
      value={environmentAxisValue(search)}
      // God mode has no project settings, and a kept project can hide a machine.
      onValueChange={(value) => value !== null && selectScope(selectEnvironmentAxis({}, value))}
    >
      <div className="grid w-52 grid-cols-1">
        <SelectTrigger size="sm" aria-label={gt`Environment scope`}>
          <SelectValue>
            {chosen ? settingsScopeEnvironmentLabel(chosen, environments) : gt`All environments`}
          </SelectValue>
        </SelectTrigger>
      </div>
      <SelectPopup>
        <SelectItem value={ALL_ENVIRONMENTS_VALUE}>
          <span className="flex min-w-0 items-center gap-2">
            <LayersIcon aria-hidden className="size-3.5 shrink-0" />
            <T>All environments</T>
          </span>
        </SelectItem>
        <SelectSeparator />
        {environments.map((option) => (
          <SelectItem key={option.environmentId} value={option.environmentId}>
            <span className="flex min-w-0 items-center gap-2">
              <EnvironmentMachineIcon
                aria-hidden
                kind={resolveEnvironmentMachineKind(option.serverConfig)}
                className="size-3.5 shrink-0"
              />
              {settingsScopeEnvironmentLabel(option, environments)}
            </span>
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function MachineSettings({
  environments,
}: {
  readonly environments: readonly Pick<Machine, "environmentId" | "label">[];
}) {
  const gt = useGT();
  const errorText = useGodmodeErrorText();
  const { stores, snapshots } = useGodmodes(environments.map((each) => each.environmentId));
  const machines = environments.map((environment, i) => ({
    ...environment,
    store: stores[i]!,
    snapshot: snapshots[i]!,
  }));
  const several = machines.length > 1;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- checks the machines, then polls the watchers' files while the page is open
  useEffect(() => {
    for (const store of stores) void store.checkMachine();
    const refresh = () => stores.forEach((store) => void store.refresh());
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [stores]);

  const isLoading = ({ snapshot }: Machine) =>
    snapshot.config === null && snapshot.problem === null;
  const [first, ...others] = machines.filter(
    ({ snapshot }) =>
      snapshot.config !== null && !(several && snapshot.machine?.supported === false),
  );
  return (
    <>
      <WatcherSection machines={machines} />
      {machines.map(({ environmentId, label, snapshot: { problem } }) =>
        problem ? (
          <p key={environmentId} role="status" className="px-3 text-sm text-warning sm:px-4">
            {several ? `${label}: ${errorText(problem)}` : errorText(problem)}
          </p>
        ) : null,
      )}
      {machines.some(isLoading) ? (
        <p className="px-3 text-muted-foreground text-sm sm:px-4">{gt`Loading…`}</p>
      ) : first ? (
        <DecisionsSection machines={[first, ...others]} />
      ) : null}
    </>
  );
}

function DecisionsSection({ machines }: { readonly machines: readonly [Machine, ...Machine[]] }) {
  const gt = useGT();
  const m = useMessages();
  const showFailure = useGodmodeFailureToast();
  const several = machines.length > 1;
  const shared = <A,>(read: (snapshot: GodmodeSnapshot) => A) => {
    const [first, ...others] = machines;
    return sharedValue([read(first.snapshot), ...others.map((each) => read(each.snapshot))]);
  };
  const onEach = async (
    run: (store: GodmodeStore) => Promise<GodmodeHostError | null>,
    targets: readonly Machine[] = machines,
  ) => {
    await Promise.all(
      targets.map(async ({ store, label }) =>
        showFailure(await run(store), several ? label : undefined),
      ),
    );
  };
  const change = (patch: Partial<GodModeConfig>, targets?: readonly Machine[]) =>
    onEach((store) => store.change((current) => ({ ...current, ...patch })), targets);

  const violation = shared(({ config }) => config?.onViolation ?? DEFAULT_CONFIG.onViolation);
  const answers = shared(({ config }) => config?.answerQuestions === true);
  const criteria = shared(generalCriteriaOf);
  const mixedText = gt({ context: "values differ across targets" })`Mixed`;
  return (
    <SettingsSection title={gt`Decisions`}>
      <SettingsRow
        title={gt`Judge model`}
        description={
          several
            ? gt`Checks each prompt against your criteria. It is used only when there are criteria. A model is saved only on the environments that have it.`
            : gt`Checks each prompt against your criteria. It is used only when there are criteria.`
        }
        control={
          <JudgePicker
            machines={machines}
            judge={shared(({ config }) => config?.judge ?? null)}
            mixedText={mixedText}
            onChange={(judge, targets) => void change({ judge }, targets)}
          />
        }
      />
      <SettingsRow
        title={gt`When a prompt breaks the criteria or the judge is unsure`}
        control={
          <Select
            value={violation.mixed ? null : violation.value}
            onValueChange={(value) => {
              if (value !== null) void change({ onViolation: value });
            }}
          >
            <div className="grid w-64 grid-cols-1">
              <SelectTrigger
                size="sm"
                aria-label={gt`When a prompt breaks the criteria or the judge is unsure`}
              >
                <SelectValue>
                  {violation.mixed ? mixedText : m(VIOLATION_LABELS[violation.value])}
                </SelectValue>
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
          <span className="flex items-center gap-2">
            {answers.mixed ? (
              <span className="text-muted-foreground text-sm">{mixedText}</span>
            ) : null}
            <Switch
              aria-label={gt`Answer agent questions`}
              mixed={answers.mixed}
              checked={!answers.mixed && answers.value}
              onCheckedChange={(answerQuestions) => void change({ answerQuestions })}
            />
          </span>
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
            placeholder={
              criteria.mixed
                ? gt`Mixed. Enter criteria to apply to all selected environments.`
                : gt`For example: never push, never delete files outside the project`
            }
            value={criteria.mixed ? "" : criteria.value}
            onChange={(text) =>
              draftGeneralCriteria(
                machines.map((each) => each.store),
                text,
              )
            }
            onSave={() => void onEach((store) => store.saveCriteria(GENERAL_CRITERIA))}
          />
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}

const canAct = ({ snapshot }: Machine) =>
  snapshot.machine?.supported === true && snapshot.busy === null;
const canStart = (machine: Machine) =>
  canAct(machine) && !machine.snapshot.running && machine.snapshot.machine?.installed != null;
const canStop = ({ snapshot }: Machine) => snapshot.running !== null && snapshot.busy === null;

function WatcherSection({ machines }: { readonly machines: readonly Machine[] }) {
  const gt = useGT();
  const showFailure = useGodmodeFailureToast();
  const several = machines.length > 1;
  const description = gt`A small program beside the engine. It works on when this app is closed, as long as the engine runs. It stops after 30 minutes in which no God mode thread works, and this app starts it again when one does. After a restart of the machine you must start it yourself.`;
  const actAll = (action: GodmodeAction, targets: readonly Machine[]) => () =>
    void Promise.all(
      targets.map(async ({ store, label }) => showFailure(await store.act(action), label)),
    );
  const installable = machines.filter(canAct);
  const startable = machines.filter(canStart);
  const stoppable = machines.filter(canStop);
  return (
    <SettingsSection title={gt`Watcher`}>
      {several ? (
        <SettingsRow
          title={gt`All environments`}
          description={description}
          control={
            <div className="flex flex-wrap justify-end gap-1.5">
              <Button
                size="sm"
                variant="outline"
                disabled={installable.length === 0}
                onClick={actAll("install", installable)}
              >
                <T>Install on all</T>
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={stoppable.length === 0}
                onClick={actAll("stop", stoppable)}
              >
                <T>Stop all</T>
              </Button>
              <Button
                size="sm"
                disabled={startable.length === 0}
                onClick={actAll("start", startable)}
              >
                <T>Start all</T>
              </Button>
            </div>
          }
        />
      ) : null}
      {machines.map((machine) => (
        <WatcherRow
          key={machine.environmentId}
          machine={machine}
          title={several ? machine.label : gt`Watcher on this machine`}
          description={several ? undefined : description}
        />
      ))}
    </SettingsSection>
  );
}

function WatcherRow({
  machine,
  title,
  description,
}: {
  readonly machine: Machine;
  readonly title: string;
  readonly description: string | undefined;
}) {
  const gt = useGT();
  const errorText = useGodmodeErrorText();
  const showFailure = useGodmodeFailureToast();
  const { store, snapshot } = machine;
  const { machine: host, machineProblem, running, lastError, idleStoppedAt, busy } = snapshot;
  const act = async (action: GodmodeAction) => showFailure(await store.act(action));

  const note = machineProblem
    ? [errorText(machineProblem.reason), machineProblem.detail].filter(Boolean).join(" ")
    : host?.supported === false
      ? gt`Windows machines are not supported here. Run the watcher by hand.`
      : host?.node === null
        ? gt`Install also downloads Node.js from nodejs.org for the watcher, because the machine has no Node.js 20 or newer.`
        : null;
  const status = running ? (
    running.connected ? (
      <T>
        Running since <Var>{<RelativeTime timestamp={running.startedAt} />}</Var>
      </T>
    ) : (
      <T>Running, but not connected to the engine</T>
    )
  ) : machineProblem ? (
    <T>Could not check the machine</T>
  ) : host === null ? (
    <T>Checking the machine…</T>
  ) : host.installed === null ? (
    <T>Not installed</T>
  ) : idleStoppedAt !== null ? (
    <T>Stopped, because it had nothing to do. It starts when a God mode thread works.</T>
  ) : (
    <T>Stopped. Nothing is approved.</T>
  );

  return (
    <SettingsRow
      title={title}
      description={description}
      status={
        <span role="status" className="grid gap-1">
          <span>{status}</span>
          {note ? <span className="text-warning">{note}</span> : null}
          {lastError ? <span className="text-warning">{lastError}</span> : null}
        </span>
      }
      control={
        <div className="flex flex-wrap justify-end gap-1.5">
          {machineProblem ? (
            <Button size="sm" variant="outline" onClick={() => void store.checkMachine()}>
              <T>Check again</T>
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            disabled={!canAct(machine)}
            onClick={() => void act("install")}
          >
            {busy === "install"
              ? gt`Installing…`
              : host?.installed
                ? gt`Install again`
                : gt`Install`}
          </Button>
          {running ? (
            <Button
              size="sm"
              variant="outline"
              disabled={!canStop(machine)}
              onClick={() => void act("stop")}
            >
              {busy === "stop" ? gt`Stopping…` : gt`Stop`}
            </Button>
          ) : (
            <Button size="sm" disabled={!canStart(machine)} onClick={() => void act("start")}>
              {busy === "start" ? gt`Starting…` : gt`Start`}
            </Button>
          )}
        </div>
      }
    />
  );
}

/** Offers the models of the first machine, and saves one only where it exists, as T3's settings do. */
function JudgePicker({
  machines,
  judge: { mixed, value },
  mixedText,
  onChange,
}: {
  readonly machines: readonly [Machine, ...Machine[]];
  readonly judge: { readonly mixed: boolean; readonly value: GodModeConfig["judge"] };
  readonly mixedText: string;
  readonly onChange: (judge: GodModeConfig["judge"], targets: readonly Machine[]) => void;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const [{ environmentId }] = machines;
  const judge = mixed ? null : value;
  const choose = (next: { instanceId: ProviderInstanceId; model: string }) => {
    const ids = new Set(machines.map((each) => each.environmentId));
    const scoped = resolveScopedSettingsTargets(
      { kind: "all", label: "", members: [], environmentIds: [...ids] },
      environments.filter((each) => ids.has(each.environmentId)),
    );
    const source = scoped.find((target) => target.environmentId === environmentId);
    const lacking =
      machines.length === 1 || source === undefined
        ? []
        : targetsLackingModel(scoped, source, { defaultModelSelection: next });
    const without = machines.filter((each) =>
      lacking.some((target) => target.environmentId === each.environmentId),
    );
    if (without.length > 0)
      toastManager.add({
        type: "warning",
        title: gt`Judge model not saved on all environments`,
        description: gt`These do not have the model, so they keep their own: ${{ environments: without.map((each) => each.label).join(", ") }}.`,
      });
    onChange(
      next,
      machines.filter((each) => !without.includes(each)),
    );
  };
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
        {...(judge ? {} : { triggerLabel: mixed ? mixedText : gt`Choose a model` })}
        onInstanceModelChange={(instanceId, model) => choose({ instanceId, model })}
      />
      {judge || mixed ? (
        <Button size="sm" variant="ghost-muted" onClick={() => onChange(null, machines)}>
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
