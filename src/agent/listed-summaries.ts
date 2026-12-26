import { applyImmutable } from "@earendil-works/chord/delta";
import { CompactionEntry, LiveDoc } from "@earendil-works/pi-durable";
import type { Conversation, EntryId } from "~/agent/conversation.ts";
import { readDoc } from "~/agent/view-docs.ts";

export async function watchListedSummaries(conversation: Conversation) {
  const watch = await conversation.watch();
  let view = watch.value;
  const live = () => readDoc(view, LiveDoc);
  const listed = live()?.compactions?.map((status) => status.taskId);

  return {
    isListed: listed !== undefined,
    ended() {
      const ended = Promise.withResolvers<void>();
      watch.start(async (ops) => {
        view = applyImmutable(view, ops);
        if (!live()?.compactions) ended.resolve();
      });
      return ended.promise;
    },
    placedAfter(since: EntryId) {
      return view.entries.flatMap((entry, index) => {
        const before = view.entries[index - 1];
        return entry.id > since && before && CompactionEntry.is(entry) ? [{ from: before.id, to: entry.id }] : [];
      });
    },
    failure() {
      const failure = live()?.compactionFailure;
      return failure && listed?.includes(failure.taskId) ? failure.error : undefined;
    },
    stop: () => watch.stop(),
  };
}
