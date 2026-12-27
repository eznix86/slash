import { COMMAND_NAME } from "~/config/name.ts";
import { askHost } from "~/tasks/protocol.ts";
import type { TaskRecord } from "~/tasks/record.ts";
import type { TaskStore } from "~/tasks/store.ts";

const END_WAIT_MS = 30_000;

export async function stopTask(store: TaskStore, record: TaskRecord) {
  const silent = `Task ${record.id} does not respond. Try ${COMMAND_NAME} tasks stop ${record.id} again.`;
  try {
    await askHost(store.socketPath(record.socket), { kind: "stop" });
  } catch {
    if (store.isAlive(record.id)) throw new Error(silent);
  }
  const deadline = performance.now() + END_WAIT_MS;
  while (store.isAlive(record.id)) {
    if (performance.now() > deadline) throw new Error(silent);
    await Bun.sleep(20);
  }
}
