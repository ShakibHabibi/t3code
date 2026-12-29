import { beforeEach, expect, it } from "vite-plus/test";

import { createShortcutClient } from "./shortcutApi";

interface Call {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
  readonly cache: RequestCache | undefined;
}

const WHOAMI = {
  entity: {
    member: { id: "m-1", mention_name: "sam", name: "Sam" },
    workspace: { slug: "eat" },
    authorization: { scopes: ["read", "write"] },
  },
};
const EMPTY = { entities: [], total_items: 0 };

let calls: Array<Call>;
let whoamiCalls: number;
let replies: Array<() => Response>;
let token: string | null;

const respond = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  void replies.push(() => new Response(JSON.stringify(body), { status, headers }));

const makeClient = () =>
  createShortcutClient({
    getToken: () => token,
    fetch: async (input, init) => {
      const url = String(input);
      if (url.endsWith("/whoami")) {
        whoamiCalls += 1;
        return new Response(JSON.stringify(WHOAMI));
      }
      calls.push({
        url,
        method: init?.method ?? "GET",
        headers: { ...(init?.headers as Record<string, string>) },
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        cache: init?.cache,
      });
      const reply = replies.shift();
      return reply ? reply() : new Response(JSON.stringify(EMPTY));
    },
  });
let client: ReturnType<typeof createShortcutClient>;

const params = (index = 0) => Object.fromEntries(new URL(calls[index]!.url).searchParams);

beforeEach(() => {
  calls = [];
  replies = [];
  whoamiCalls = 0;
  token = "sct_rw_test";
  client = makeClient();
});

it("sends the bearer token, the workspace slug and the page size", async () => {
  await client.listStories({ orderBy: "updated_at" });
  expect(calls[0]!.headers.Authorization).toBe("Bearer sct_rw_test");
  expect(calls[0]!.url).toContain("https://api.app.shortcut.com/api/v4/eat/stories?");
  expect(params()).toMatchObject({ limit: "50", order_by: "updated_at", order_dir: "desc" });
});
it("sends filters as comma-separated lists", async () => {
  await client.listStories({
    orderBy: "created_at",
    stateTypes: ["backlog", "started"],
    ownerIds: ["m-1"],
    requesterId: "m-2",
    teamIds: ["t-1"],
    labelIds: [4, 5],
  });
  expect(params()).toMatchObject({
    workflow_state_types: "backlog,started",
    owner_ids: "m-1",
    requester_id: "m-2",
    team_ids: "t-1",
    label_ids: "4,5",
  });
});
it("sends one workflow state", async () => {
  await client.listStories({ orderBy: "updated_at", stateId: 9 });
  expect(params().workflow_state_id).toBe("9");
});
it("uses the search endpoint when there is search text", async () => {
  await client.listStories({ search: "login bug", orderBy: "updated_at" });
  expect(calls[0]!.url).toContain("/stories/search?");
  expect(params().query).toBe("login bug");
  expect(params()).not.toHaveProperty("order_by");
});
it("sends only fields next to a cursor, which is all the API allows", async () => {
  await client.listStories({ orderBy: "updated_at", stateTypes: ["done"] }, "abc");
  expect(Object.keys(params()).toSorted()).toEqual(["cursor", "fields"]);
});
it("reads the cursor from next_page_url", async () => {
  respond({ entities: [], total_items: 0, next_page_url: "https://x/stories?cursor=abc" });
  expect((await client.listStories({ orderBy: "updated_at" })).nextCursor).toBe("abc");
  expect((await client.listStories({ orderBy: "updated_at" })).nextCursor).toBeNull();
});
it("reads every page of a lookup list", async () => {
  respond({
    entities: [{ id: 1, name: "bug", color: "#f00" }],
    total_items: 2,
    next_page_url: "https://x/labels?cursor=p2",
  });
  respond({ entities: [{ id: 2, name: "ios", color: null }], total_items: 2 });
  expect((await client.listLabels()).map((label) => label.name)).toEqual(["bug", "ios"]);
});
it.each([
  [401, "unauthorized"],
  [403, "forbidden"],
  [404, "not-found"],
  [422, "invalid"],
  [500, "network"],
])("maps %i to %s", async (status, kind) => {
  respond({}, status);
  await expect(client.getStory(1)).rejects.toMatchObject({ kind });
});
it("reports Retry-After on 429 and does not retry by itself", async () => {
  respond({}, 429, { "Retry-After": "7" });
  await expect(client.getStory(1)).rejects.toMatchObject({
    kind: "rate-limited",
    retryAfterSeconds: 7,
  });
  expect(calls).toHaveLength(1);
});
it("maps a failed connection to network without the token in the message", async () => {
  replies.push(() => {
    throw new TypeError("Failed to fetch");
  });
  const error: unknown = await client.getStory(1).catch((cause: unknown) => cause);
  expect(error).toMatchObject({ kind: "network" });
  expect(String(error)).not.toContain("sct_");
});
it("rejects a body that is not a story", async () => {
  respond({ entity: { id: "nope" } });
  await expect(client.getStory(1)).rejects.toMatchObject({ kind: "invalid" });
});
it("sends only the changed fields in an update", async () => {
  respond({ entity: { id: 1, name: "New" } });
  await client.updateStory(1, { label_ids_add: [4] });
  expect(calls[0]).toMatchObject({ method: "PATCH", body: { label_ids_add: [4] } });
  expect(calls[0]!.url).toContain("/eat/stories/1");
});
it("posts a comment", async () => {
  respond({ entity: { id: 9, text: "Hi" } }, 201);
  expect(await client.createComment(1, "Hi")).toMatchObject({ id: 9, text: "Hi" });
  expect(calls[0]).toMatchObject({ method: "POST", body: { text: "Hi" } });
});
it("adds the token to https media image addresses only", () => {
  expect(client.imageUrl("https://media.app.shortcut.com/api/attachments/a.png")).toBe(
    "https://media.app.shortcut.com/api/attachments/a.png?token=sct_rw_test",
  );
  for (const other of [
    "https://example.com/a.png",
    "http://media.app.shortcut.com/a.png",
    "https://media.app.shortcut.com.evil.test/a.png",
    "https://evil.test/?u=https://media.app.shortcut.com/a.png",
    "not an address",
  ])
    expect(client.imageUrl(other)).toBe(other);
});
it("reads an image with the token in its address and no Authorization header", async () => {
  replies.push(() => new Response("png", { headers: { "Content-Type": "image/png" } }));
  const blob = await client.fetchImage("https://media.app.shortcut.com/a.png");
  expect(blob.type).toBe("image/png");
  expect(calls[0]!.url).toBe("https://media.app.shortcut.com/a.png?token=sct_rw_test");
  expect(calls[0]!.headers).toEqual({});
  // The browser's disk cache would keep the address, and the token with it.
  expect(calls[0]!.cache).toBe("no-store");
});
it("fails as unauthorized when there is no token, without a request", async () => {
  token = null;
  await expect(client.whoami()).rejects.toMatchObject({ kind: "unauthorized" });
  expect(calls).toHaveLength(0);
  expect(whoamiCalls).toBe(0);
});
it("asks who I am once, and again after a failure", async () => {
  token = null;
  await client.whoami().catch(() => undefined);
  token = "sct_rw_test";
  await Promise.all([client.whoami(), client.listLabels(), client.listTeams()]);
  expect(whoamiCalls).toBe(1);
});
