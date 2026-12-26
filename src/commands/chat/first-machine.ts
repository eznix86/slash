import type { Conversation } from "~/agent/conversation.ts";
import { isQuiet } from "~/agent/jobs/status.ts";
import type { Home } from "~/config/home.ts";
import { openMachineStore } from "~/machines/store.ts";

export async function watchFirstMachine(home: Home) {
  const { list } = openMachineStore(home);
  const hasOne = () =>
    list().then(
      (machines) => machines.length > 0,
      () => false,
    );
  let isAwaited = !(await hasOne());
  return async function isDue(conversation: Pick<Conversation, "status">) {
    if (!isAwaited || !(await hasOne())) return false;
    if (!isQuiet(await conversation.status(), "waitedFor")) return false;
    isAwaited = false;
    return true;
  };
}
