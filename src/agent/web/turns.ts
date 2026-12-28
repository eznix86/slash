import { SERVICE_IDS } from "~/agent/web/services/table.ts";

export type Turns = ReturnType<typeof createTurns>;

export function createTurns(random = Math.random, table: readonly string[] = SERVICE_IDS) {
  let last: string | undefined;
  const place = (id: string) => table.indexOf(id);
  function asked(id: string) {
    last = id;
  }
  return {
    asked,
    order<Item extends { id: string }>(items: readonly Item[]) {
      const after = last === undefined ? -1 : items.findIndex(({ id }) => place(id) > place(last!));
      const start = last === undefined ? Math.floor(random() * items.length) : Math.max(0, after);
      const ordered = [...items.slice(start), ...items.slice(0, start)];
      if (ordered[0]) asked(ordered[0].id);
      return ordered;
    },
  };
}

export const processTurns = createTurns();
