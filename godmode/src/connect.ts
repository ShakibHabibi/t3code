import { createEngine, type Engine } from "./engine.ts";
import { UnauthorizedError, type Rpc } from "./rpc.ts";

const DAY_MS = 86_400_000;

/** Returns a function that opens a new engine connection. The token stays in this closure. */
export function createConnector(deps: {
  discoverOrigin(): Promise<string>;
  issueToken(): Promise<{ token: string; expiresAt: string }>;
  connectRpc(url: string, token: string): Promise<Rpc>;
  now(): Date;
}): () => Promise<Engine> {
  let access: { token: string; expiresAt: string } | null = null;
  return async () => {
    const origin = await deps.discoverOrigin();
    if (access === null || !(Date.parse(access.expiresAt) - deps.now().getTime() >= DAY_MS))
      access = await deps.issueToken();
    try {
      const url = `${origin.replace(/^http/, "ws")}/ws?orchestrationProtocol=2`;
      return createEngine(await deps.connectRpc(url, access.token));
    } catch (error) {
      if (error instanceof UnauthorizedError) access = null;
      throw error;
    }
  };
}
