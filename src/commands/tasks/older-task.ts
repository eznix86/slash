import type { App } from "~/app.ts";
import { COMMAND_NAME } from "~/config/name.ts";
import { isOfThisVersion } from "~/tasks/protocol.ts";
import type { TaskRecord } from "~/tasks/record.ts";
import { jobsIn, taskOf } from "~/tasks/state.ts";
import { stopTask } from "~/tasks/stop.ts";
import { openTaskStore } from "~/tasks/store.ts";

export async function endOlderHost({ home, terminal }: App, record: TaskRecord) {
  const { id } = record;
  const store = openTaskStore(home);
  if (await isOfThisVersion(store.socketPath(record.socket)).catch(() => true)) return false;
  const { state } = await taskOf(store, record);
  if (state.kind !== "waiting" || jobsIn(state).length > 0) {
    throw new Error(
      `Task ${id} still works in an older version of ${COMMAND_NAME}. It opens here when that is done. ` +
        `To see it: ${COMMAND_NAME} tasks read ${id}. To stop it: ${COMMAND_NAME} tasks stop ${id}`,
    );
  }
  await stopTask(store, record);
  terminal.note(`Task ${id} ran in an older version of ${COMMAND_NAME} and goes on in this one`);
  return true;
}
