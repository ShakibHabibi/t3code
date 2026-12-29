import { expect, it } from "vitest";
import { createConnector } from "./connect.ts";
import { ProtocolMismatchError, UnauthorizedError, type Rpc } from "./rpc.ts";

const DAY = 86_400_000;
const start = Date.parse("2026-12-29T00:00:00Z");

function setup(lifetimeMs = 30 * DAY) {
  const state = { time: start, issued: 0, used: [] as string[], fail: null as Error | null };
  const connect = createConnector({
    discoverOrigin: async () => "http://127.0.0.1:3773",
    issueToken: async () => ({
      token: `token-${++state.issued}`,
      expiresAt: new Date(state.time + lifetimeMs).toISOString(),
    }),
    connectRpc: async (url, token) => {
      state.used.push(`${url} ${token}`);
      const { fail } = state;
      state.fail = null;
      if (fail) throw fail;
      return { onClose: () => {} } as unknown as Rpc;
    },
    now: () => new Date(state.time),
  });
  return { state, connect };
}

it("connects to the engine with the protocol version, and reuses the token", async () => {
  const { state, connect } = setup();
  await connect();
  await connect();
  const url = "ws://127.0.0.1:3773/ws?orchestrationProtocol=2";
  expect(state.used).toEqual([`${url} token-1`, `${url} token-1`]);
});
it("issues a new token when less than one day of life remains", async () => {
  const { state, connect } = setup();
  await connect();
  state.time += 29.5 * DAY;
  await connect();
  expect(state.used.at(-1)).toMatch(/token-2$/);
});
it("issues a new token after a 401, and fails if that one is refused too", async () => {
  const { state, connect } = setup();
  await connect();
  state.fail = new UnauthorizedError();
  await expect(connect()).rejects.toBeInstanceOf(UnauthorizedError);
  await connect();
  expect(state.used.at(-1)).toMatch(/token-2$/);
});
it("passes on a protocol mismatch", async () => {
  const { state, connect } = setup();
  state.fail = new ProtocolMismatchError();
  await expect(connect()).rejects.toBeInstanceOf(ProtocolMismatchError);
});
