import { searchOperator } from "./shortcutSearch.logic";
import type { Page, ShortcutStorySlim, StoryListQuery } from "./shortcutTypes";

type Load = (query: StoryListQuery, cursor?: string) => Promise<Page<ShortcutStorySlim>>;

interface Source {
  readonly id: number;
  readonly total: number;
  /** Undefined before the first page, null after the last. */
  readonly cursor: string | null | undefined;
  /** Rows that were read but must wait for newer rows of another state. */
  readonly held: ReadonlyArray<ShortcutStorySlim>;
}

/** The API takes one state for each request, so several states are read side by side and merged. */
export function loadStoriesByState(load: Load): Load {
  return async ({ states, ...query }, cursor) => {
    if (!states?.length) return load(query, cursor);
    const timeOf = (story: ShortcutStorySlim) =>
      Date.parse((query.orderBy === "created_at" ? story.created_at : story.updated_at) ?? "") || 0;
    const queryFor = (id: number): StoryListQuery => {
      if (!query.search) return { ...query, stateId: id };
      const name = states.find((state) => state.id === id)?.name.trim() ?? "";
      return { ...query, search: `${query.search} ${searchOperator("state", name)}` };
    };
    const read = async (source: Source): Promise<Source> => {
      let next = source;
      while (next.held.length === 0 && next.cursor !== null) {
        const page = await load(queryFor(next.id), next.cursor);
        next = {
          id: next.id,
          total: page.total,
          cursor: page.nextCursor,
          // Search knows a state by its name, which another workflow can use too.
          held: page.items.filter((story) => (story.workflow_state?.id ?? next.id) === next.id),
        };
      }
      return next;
    };

    const started: ReadonlyArray<Source> = cursor
      ? JSON.parse(cursor)
      : states.map(({ id }) => ({ id, total: 0, cursor: undefined, held: [] }));
    const sources = (await Promise.all(started.map(read))).map((source) => ({
      ...source,
      held: [...source.held],
    }));

    const items: Array<ShortcutStorySlim> = [];
    // Past the last row of an unfinished state, an unread row could still be newer.
    while (sources.every(({ held, cursor }) => held.length > 0 || cursor === null)) {
      const [newest] = sources
        .filter(({ held }) => held.length > 0)
        .toSorted((left, right) => timeOf(right.held[0]!) - timeOf(left.held[0]!));
      if (!newest) break;
      items.push(newest.held.shift()!);
    }
    const isDone = sources.every(({ held, cursor }) => held.length === 0 && cursor === null);
    return {
      items,
      total: sources.reduce((sum, source) => sum + source.total, 0),
      nextCursor: isDone ? null : JSON.stringify(sources),
    };
  };
}
