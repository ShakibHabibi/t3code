import { EventEmitter } from "node:events";
import { beforeEach, expect, it } from "vitest";
import { connectRpc, ProtocolMismatchError, UnauthorizedError, type Rpc } from "./rpc.ts";

class FakeSocket extends EventEmitter {
  static last: FakeSocket;
  sent: unknown[] = [];
  constructor(
    readonly url: string,
    readonly options: { headers: Record<string, string> },
  ) {
    super();
    FakeSocket.last = this;
  }
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close() {
    this.emit("close", 1000, Buffer.from(""));
  }
  terminate() {
    this.close();
  }
}

let rpc: Rpc;
let sent: unknown[];
const receive = (frame: unknown) => FakeSocket.last.emit("message", JSON.stringify(frame));
const connect = () => connectRpc("ws://engine/ws", "secret", FakeSocket as never);

beforeEach(async () => {
  const connecting = connect();
  FakeSocket.last.emit("open");
  rpc = await connecting;
  sent = FakeSocket.last.sent;
});

it("sends the token as a header, never in the address", () => {
  expect(FakeSocket.last.options.headers).toEqual({ Authorization: "Bearer secret" });
  expect(FakeSocket.last.url).not.toContain("secret");
});
it("sends a request frame and resolves on a success exit", async () => {
  const p = rpc.call("orchestration.dispatchCommand", { a: 1 });
  expect(sent[0]).toEqual({
    _tag: "Request",
    id: "1",
    tag: "orchestration.dispatchCommand",
    payload: { a: 1 },
    headers: [],
  });
  receive({ _tag: "Exit", requestId: "1", exit: { _tag: "Success", value: { sequence: 43 } } });
  await expect(p).resolves.toEqual({ sequence: 43 });
});
it("rejects on a failure exit and keeps the reason", async () => {
  const p = rpc.call("x", {});
  const cause = [{ _tag: "Fail", error: { message: "Runtime request r1 is resolved." } }];
  receive({ _tag: "Exit", requestId: "1", exit: { _tag: "Failure", cause } });
  await expect(p).rejects.toThrow(/Runtime request r1 is resolved\./);
});
it("acks every chunk of a stream", () => {
  const items: unknown[] = [];
  rpc.stream("orchestration.subscribeShell", {}, (i) => items.push(i));
  receive({ _tag: "Chunk", requestId: "1", values: [{ kind: "snapshot" }, { kind: "cursor" }] });
  expect(items).toHaveLength(2);
  expect(sent.at(-1)).toEqual({ _tag: "Ack", requestId: "1" });
});
it("stops delivering a stream once it is cancelled", () => {
  const items: unknown[] = [];
  const cancel = rpc.stream("s", {}, (i) => items.push(i));
  cancel();
  expect(sent.at(-1)).toEqual({ _tag: "Interrupt", requestId: "1" });
  receive({ _tag: "Chunk", requestId: "1", values: [{}] });
  expect(items).toHaveLength(0);
});
it("closes the connection when a live stream ends, so the caller reconnects", () => {
  const closed: string[] = [];
  rpc.onClose((why) => closed.push(why));
  rpc.stream("s", {}, () => {});
  receive({ _tag: "Exit", requestId: "1", exit: { _tag: "Success" } });
  expect(closed).toEqual([expect.stringContaining("stream")]);
});
it("answers ping with pong", () => {
  receive({ _tag: "Ping" });
  expect(sent.at(-1)).toEqual({ _tag: "Pong" });
});
it("rejects pending calls when the socket closes, and calls made after it", async () => {
  const p = rpc.call("x", {});
  FakeSocket.last.close();
  await expect(p).rejects.toThrow(/closed/);
  await expect(rpc.call("x", {})).rejects.toThrow(/closed/);
});
it("closes the connection on a frame it cannot read", async () => {
  const p = rpc.call("x", {});
  FakeSocket.last.emit("message", "{ broken");
  await expect(p).rejects.toThrow();
});
it("times out a call", async () => {
  await expect(rpc.call("x", {}, 10)).rejects.toThrow(/timeout/);
});
it.each([
  [426, ProtocolMismatchError],
  [401, UnauthorizedError],
])("turns an HTTP %i answer into its own error", async (statusCode, error) => {
  const connecting = connect();
  FakeSocket.last.emit("unexpected-response", {}, { statusCode, resume() {} });
  await expect(connecting).rejects.toBeInstanceOf(error);
});
