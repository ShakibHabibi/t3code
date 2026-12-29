// oxlint-disable-next-line effecttsgo/node-builtin-import -- the test runs the real shell command
import * as NodeChildProcess from "node:child_process";
import { describe, expect, it } from "vite-plus/test";

import { hostCommandLaunch, parseMarkedOutput } from "./hostCommand";

describe("parseMarkedOutput", () => {
  it("returns the text between the markers and the exit code", () => {
    expect(parseMarkedOutput("$ x\r\nM1:begin\r\nhello\r\n\r\nM1:0\r\n$ ", "M1")).toEqual({
      output: "hello",
      exitCode: 0,
    });
  });
  it("returns the text before the marker when the begin line was cut off", () => {
    expect(parseMarkedOutput("hello\nM1:3\n", "M1")).toEqual({ output: "hello", exitCode: 3 });
  });
  it("returns null while the end marker is absent or unfinished", () => {
    expect(parseMarkedOutput("M1:begin\nhello", "M1")).toBeNull();
    expect(parseMarkedOutput("M1:begin\nhello\nM1:12", "M1")).toBeNull();
  });
  it("ignores an echoed command line that contains the marker without a number", () => {
    expect(parseMarkedOutput("$ x; printf '\\nM1:%s\\n' $?\nhel", "M1")).toBeNull();
  });
  it("strips ANSI control codes", () => {
    const raw = "\u001b]0;title\u0007M1:begin\r\n\u001b[1;32mhello\u001b[0m\r\nM1:0\r\n";
    expect(parseMarkedOutput(raw, "M1")).toEqual({ output: "hello", exitCode: 0 });
  });
});

describe("hostCommandLaunch", () => {
  const run = (shell: string, command: string) => {
    const launch = hostCommandLaunch(command, "M1");
    for (const value of Object.values(launch.env)) expect(value.length).toBeLessThanOrEqual(8192);
    const result = NodeChildProcess.spawnSync(shell, ["-c", launch.line], {
      env: { PATH: process.env.PATH, ...launch.env },
      encoding: "utf8",
    });
    return parseMarkedOutput(result.stdout, "M1");
  };
  it.each(["/bin/sh", "/bin/bash"])("survives quotes, dollars and newlines in %s", (shell) => {
    expect(run(shell, `printf '%s' "it's \\"é\\" \\$HOME"\nexit 4`)).toEqual({
      output: `it's "é" $HOME`,
      exitCode: 4,
    });
  });
  it("carries a command longer than one variable", () => {
    expect(run("/bin/sh", `printf %s '${"a".repeat(20_000)}' | wc -c | tr -d ' '`)).toEqual({
      output: "20000",
      exitCode: 0,
    });
  });
  it("does not leak the command into the child's environment", () => {
    expect(run("/bin/sh", "env | grep -c '^T3_FORK_' || true")?.output).toBe("0");
  });
});
