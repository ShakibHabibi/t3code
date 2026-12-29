import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { terminalOutputText } from "@t3tools/client-runtime/state/terminal";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { randomUUID } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readPrimaryEnvironmentId } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { terminalEnvironment } from "~/state/terminal";

const THREAD_ID = "fork-host";
const ENV_VALUE_LENGTH = 8_000;
// Room for the marker lines and variable names around the command.
const SCRIPT_OVERHEAD = 2_000;
const CONTROL_CODES =
  /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b\[[0-?]*[ -/]*[@-~]|\u001b[ -/]*[0-~]|\r/g;

export class HostCommandError extends Schema.TaggedError<HostCommandError>()("HostCommandError", {
  reason: Schema.Literals(["timeout", "terminal-failed", "not-permitted"]),
}) {
  override get message(): string {
    return `Host command failed: ${this.reason}`;
  }
}

export const isHostCommandError = Schema.is(HostCommandError);

export interface HostCommandResult {
  readonly output: string;
  readonly exitCode: number;
}

/** Null until the end marker, with its exit code and a full line, has arrived. */
export function parseMarkedOutput(raw: string, marker: string): HostCommandResult | null {
  const text = raw.replace(CONTROL_CODES, "");
  const end = new RegExp(`${marker}:(\\d+)\\n`).exec(text);
  if (end === null) return null;
  const begin = `${marker}:begin\n`;
  const beginAt = text.indexOf(begin);
  const from = beginAt >= 0 && beginAt < end.index ? beginAt + begin.length : 0;
  return { output: text.slice(from, end.index).trim(), exitCode: Number(end[1]) };
}

/**
 * The command travels in environment variables and only a short launcher is typed: a terminal
 * cuts typed lines at 1024 characters on macOS, and quoting differs between login shells.
 */
export function hostCommandLaunch(command: string, marker: string) {
  const count = Math.ceil((command.length + SCRIPT_OVERHEAD) / ENV_VALUE_LENGTH);
  const names = Array.from({ length: count }, (_, index) => `T3_FORK_${index}`);
  const script = [
    `unset ${names.join(" ")}`,
    `printf '\\n%s:begin\\n' '${marker}'`,
    `(\n${command}\n)`,
    `printf '\\n%s:%s\\n' '${marker}' "$?"`,
  ].join("\n");
  const env = Object.fromEntries(
    names.map((name, index) => [
      name,
      script.slice(index * ENV_VALUE_LENGTH, (index + 1) * ENV_VALUE_LENGTH),
    ]),
  );
  return { env, line: ` /bin/sh -c "${names.map((name) => `$${name}`).join("")}"` };
}

/** The desktop app's own engine. */
export const localEnvironmentId = (): EnvironmentId | null => readPrimaryEnvironmentId();

/** Runs one shell command on the engine's machine through a short-lived terminal. */
export async function runHostCommand(
  environmentId: EnvironmentId,
  command: string,
  { cwd, timeoutMs = 20_000 }: { cwd?: string; timeoutMs?: number } = {},
): Promise<HostCommandResult> {
  const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
  if (config === null || config.environment.platform.os === "windows")
    throw new HostCommandError({ reason: "terminal-failed" });
  if (!appAtomRegistry.get(terminalEnvironment.open.permissionAtom(environmentId)))
    throw new HostCommandError({ reason: "not-permitted" });

  const marker = `T3FORK${randomUUID().replaceAll("-", "")}`;
  const session = { threadId: THREAD_ID, terminalId: `fork-${randomUUID()}` };
  const { env, line } = hostCommandLaunch(command, marker);
  const quiet = { reportFailure: false } as const;
  let stopWatching = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const opened = await runAtomCommand(
      appAtomRegistry,
      terminalEnvironment.open,
      { environmentId, input: { ...session, cwd: cwd ?? config.homeDirectory ?? config.cwd, env } },
      quiet,
    );
    if (opened._tag === "Failure") throw new HostCommandError({ reason: "terminal-failed" });

    const finished = new Promise<HostCommandResult>((resolve, reject) => {
      timer = setTimeout(() => reject(new HostCommandError({ reason: "timeout" })), timeoutMs);
      stopWatching = appAtomRegistry.subscribe(
        terminalEnvironment.attach({ environmentId, input: session }),
        (state) => {
          if (AsyncResult.isFailure(state))
            return reject(new HostCommandError({ reason: "terminal-failed" }));
          if (!AsyncResult.isSuccess(state)) return;
          const result = parseMarkedOutput(terminalOutputText(state.value.output), marker);
          if (result !== null) resolve(result);
          else if (state.value.status === "exited" || state.value.status === "error")
            reject(new HostCommandError({ reason: "terminal-failed" }));
        },
        { immediate: true },
      );
    });
    // A rejection can land while the write below is still awaited.
    finished.catch(() => undefined);
    const written = await runAtomCommand(
      appAtomRegistry,
      terminalEnvironment.write,
      { environmentId, input: { ...session, data: `${line}\r` } },
      quiet,
    );
    if (written._tag === "Failure") throw new HostCommandError({ reason: "terminal-failed" });
    return await finished;
  } finally {
    clearTimeout(timer);
    stopWatching();
    await runAtomCommand(
      appAtomRegistry,
      terminalEnvironment.close,
      { environmentId, input: { ...session, deleteHistory: true } },
      quiet,
    );
  }
}
