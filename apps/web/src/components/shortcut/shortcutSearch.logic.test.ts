import { expect, it } from "vite-plus/test";

import { shortcutSearchFromUrl, toStoryListQuery } from "./shortcutSearch.logic";

const me = { memberId: "m-1", mentionName: "sam" };
const names = {
  labels: [
    { id: 4, name: "bug" },
    { id: 5, name: "needs design" },
  ],
  members: [{ id: "m-2", mention_name: "ana" }],
  teams: [{ id: "t-1", name: "Core Apps" }],
  states: [{ id: 9, name: "In QA" }],
};

it("uses defaults for an empty URL", () => {
  expect(shortcutSearchFromUrl({})).toEqual({ status: "open", who: "all" });
});
it("drops unknown values", () => {
  expect(
    shortcutSearchFromUrl({ status: "nope", who: 3, order: "x", story: "abc", label: [1, ""] }),
  ).toEqual({ status: "open", who: "all" });
});
it("keeps valid values", () => {
  const search = {
    status: "done",
    who: "owned",
    q: "login",
    owner: "m-2",
    team: "t-1",
    order: "created",
    story: "25909",
  };
  expect(shortcutSearchFromUrl(search)).toEqual(search);
});
it("reads a number, which is how the router parses a numeric value", () => {
  expect(shortcutSearchFromUrl({ story: 25909, q: 42 })).toMatchObject({ story: "25909", q: "42" });
});
it("accepts one label or many", () => {
  expect(shortcutSearchFromUrl({ label: "bug" }).label).toEqual(["bug"]);
  expect(shortcutSearchFromUrl({ label: ["bug", "ios", "bug"] }).label).toEqual(["bug", "ios"]);
});

it("reads chosen workflow states, once each, and drops what is not an id", () => {
  expect(shortcutSearchFromUrl({ state: 9 }).state).toEqual([9]);
  expect(shortcutSearchFromUrl({ state: [9, "8", 9, "x", -1, 1.5] }).state).toEqual([9, 8]);
});
it("lets chosen workflow states replace open and done", () => {
  const query = toStoryListQuery({ status: "open", who: "all", state: [9] }, me, names);
  expect(query).toEqual({ orderBy: "updated_at", states: [{ id: 9, name: "In QA" }] });
  expect(
    toStoryListQuery({ status: "open", who: "all", state: [9], q: "login" }, me, names),
  ).toEqual({ orderBy: "updated_at", search: "login", states: [{ id: 9, name: "In QA" }] });
});

it("maps open to the three open state types", () => {
  expect(toStoryListQuery({ status: "open", who: "all" }, me, names)).toEqual({
    orderBy: "updated_at",
    stateTypes: ["backlog", "unstarted", "started"],
  });
  expect(toStoryListQuery({ status: "done", who: "all" }, me, names).stateTypes).toEqual(["done"]);
  expect(toStoryListQuery({ status: "all", who: "all" }, me, names)).not.toHaveProperty(
    "stateTypes",
  );
});
it("maps owned and requested to my member id", () => {
  expect(toStoryListQuery({ status: "all", who: "owned" }, me, names).ownerIds).toEqual(["m-1"]);
  expect(toStoryListQuery({ status: "all", who: "requested" }, me, names).requesterId).toBe("m-1");
});
it("maps labels by name, owner, team and order", () => {
  expect(
    toStoryListQuery(
      {
        status: "all",
        who: "all",
        label: ["bug", "needs design"],
        owner: "m-2",
        team: "t-1",
        order: "created",
      },
      me,
      names,
    ),
  ).toEqual({ orderBy: "created_at", labelIds: [4, 5], ownerIds: ["m-2"], teamIds: ["t-1"] });
});
it("matches nothing, rather than everything, for a label that no longer exists", () => {
  expect(
    toStoryListQuery({ status: "all", who: "all", label: ["gone"] }, me, names).labelIds,
  ).toEqual([0]);
});
it("turns filters into search operators, because search takes only a query", () => {
  const query = toStoryListQuery(
    {
      status: "open",
      who: "requested",
      q: " login bug ",
      label: ["needs design"],
      owner: "m-2",
      team: "t-1",
    },
    me,
    names,
  );
  expect(query.search).toBe(
    'login bug !is:done requester:sam owner:ana label:"needs design" team:"Core Apps"',
  );
});
it("treats blank search text as no search", () => {
  expect(toStoryListQuery({ status: "all", who: "all", q: "  " }, me, names)).not.toHaveProperty(
    "search",
  );
});
