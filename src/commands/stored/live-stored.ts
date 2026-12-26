import { screenChanges } from "~/commands/screen-changes.ts";
import { messageOf } from "~/support/message-of.ts";

const REFRESH_MS = 500;

type Store<State, Change> = { load: () => Promise<State>; change: (change: Change) => Promise<State> };

export type Live<State, Change> = {
  state: () => State;
  problem: () => string | undefined;
  change: (change: Change) => void;
};

type Show<State, Change> = (live: Live<State, Change>, watch: (paint: () => void) => void) => Promise<unknown>;

export async function liveStored<State, Change>(store: Store<State, Change>, show: Show<State, Change>) {
  let state = await store.load();
  let unreadable: string | undefined;
  let refused: string | undefined;
  const changes = screenChanges();

  async function reload() {
    try {
      const next = await store.load();
      const isSame = unreadable === undefined && Bun.deepEquals(next, state);
      state = next;
      unreadable = undefined;
      if (!isSame) changes.repaint();
    } catch (error) {
      const problem = messageOf(error);
      if (problem === unreadable) return;
      unreadable = problem;
      changes.repaint();
    }
  }

  function change(wanted: Change) {
    changes.add(
      async () => {
        state = await store.change(wanted);
        refused = undefined;
      },
      (error) => (refused = messageOf(error)),
    );
  }

  let refreshing: Timer | undefined;
  try {
    await show({ state: () => state, problem: () => unreadable ?? refused, change }, (paint) => {
      changes.paintWith(paint);
      refreshing = setInterval(reload, REFRESH_MS);
    });
  } finally {
    clearInterval(refreshing);
    await changes.close();
  }
}
