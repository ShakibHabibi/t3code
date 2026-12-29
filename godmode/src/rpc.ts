import WebSocket from "ws";

export interface Rpc {
  call(tag: string, payload: unknown, timeoutMs?: number): Promise<unknown>;
  stream(tag: string, payload: unknown, onItem: (item: unknown) => void): () => void;
  onClose(cb: (why: string) => void): void;
  close(): void;
}

/** The engine speaks another protocol version. Reconnecting cannot help. */
export class ProtocolMismatchError extends Error {
  constructor() {
    super("The engine uses a different protocol version. Update T3 God mode.");
  }
}
export class UnauthorizedError extends Error {
  constructor() {
    super("The engine refused the access token.");
  }
}

interface Frame {
  _tag: string;
  requestId?: string | number;
  values?: unknown[];
  exit?: { _tag: string; value?: unknown; cause?: unknown };
}

const CONNECT_TIMEOUT_MS = 15_000;

export function connectRpc(
  url: string,
  token: string,
  WebSocketImpl: typeof WebSocket = WebSocket,
): Promise<Rpc> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocketImpl(url, {
      headers: { Authorization: `Bearer ${token}` },
      handshakeTimeout: CONNECT_TIMEOUT_MS,
    });
    const calls = new Map<string, { ok(value: unknown): void; fail(error: Error): void }>();
    const streams = new Map<string, (item: unknown) => void>();
    const closeListeners: ((why: string) => void)[] = [];
    let closedBecause: string | null = null;
    let lastId = 0;

    const send = (frame: object) => socket.send(JSON.stringify(frame));
    const shutDown = (why: string) => {
      if (closedBecause !== null) return;
      closedBecause = why;
      reject(new Error(why));
      for (const { fail } of calls.values()) fail(new Error(why));
      calls.clear();
      streams.clear();
      for (const listener of closeListeners) listener(why);
      socket.terminate();
    };
    const request = (tag: string, payload: unknown) => {
      const id = String(++lastId);
      return { id, start: () => send({ _tag: "Request", id, tag, payload, headers: [] }) };
    };

    const receive = (frame: Frame) => {
      const id = String(frame.requestId);
      switch (frame._tag) {
        case "Ping":
          return send({ _tag: "Pong" });
        case "Chunk": {
          const onItem = streams.get(id);
          for (const item of frame.values ?? []) onItem?.(item);
          // Without an Ack the engine stops sending the stream.
          return closedBecause === null
            ? send({ _tag: "Ack", requestId: frame.requestId })
            : undefined;
        }
        case "Exit": {
          if (streams.has(id)) return shutDown("The engine ended a stream. Connection closed.");
          const waiting = calls.get(id);
          calls.delete(id);
          if (frame.exit?._tag === "Success") waiting?.ok(frame.exit.value);
          else waiting?.fail(new Error(JSON.stringify(frame.exit?.cause ?? "unknown failure")));
          return;
        }
        case "Defect":
        case "ClientProtocolError":
          return shutDown(`The engine reported ${frame._tag}. Connection closed.`);
      }
    };

    socket.on("message", (data) => {
      try {
        const parsed = JSON.parse(String(data)) as Frame | Frame[];
        for (const frame of Array.isArray(parsed) ? parsed : [parsed]) receive(frame);
      } catch (error) {
        shutDown(`Unreadable message from the engine: ${String(error)}. Connection closed.`);
      }
    });
    socket.on("close", () => shutDown("The connection to the engine closed."));
    socket.on("error", (error) => shutDown(`Connection closed: ${error.message}`));
    socket.on("unexpected-response", (_request, response) => {
      response.resume();
      if (response.statusCode === 426) reject(new ProtocolMismatchError());
      else if (response.statusCode === 401) reject(new UnauthorizedError());
      shutDown(`The engine answered HTTP ${response.statusCode}.`);
    });
    socket.on("open", () =>
      resolve({
        call: (tag, payload, timeoutMs = 20_000) =>
          new Promise((ok, fail) => {
            if (closedBecause !== null) return fail(new Error(closedBecause));
            const { id, start } = request(tag, payload);
            const timer = setTimeout(() => {
              calls.delete(id);
              fail(new Error(`timeout after ${timeoutMs} ms: ${tag}`));
            }, timeoutMs);
            calls.set(id, {
              ok: (value) => (clearTimeout(timer), ok(value)),
              fail: (error) => (clearTimeout(timer), fail(error)),
            });
            start();
          }),
        stream: (tag, payload, onItem) => {
          if (closedBecause !== null) return () => {};
          const { id, start } = request(tag, payload);
          streams.set(id, onItem);
          start();
          return () => {
            if (streams.delete(id)) send({ _tag: "Interrupt", requestId: id });
          };
        },
        onClose: (cb) => {
          if (closedBecause === null) closeListeners.push(cb);
          else cb(closedBecause);
        },
        close: () => shutDown("Connection closed by God mode."),
      }),
    );
  });
}
