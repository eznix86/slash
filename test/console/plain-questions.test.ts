import { expect, test } from "bun:test";
import { createPlainQuestions } from "~/console/plain-questions.ts";
import type { LineReader } from "~/console/prompts/line-reader.ts";

test("a question answered by the end of input is not opened again when the answer is refused", async () => {
  let opened = 0;
  const questions = createPlainQuestions({
    write: () => {},
    readLines(reader: LineReader) {
      if (++opened < 5) queueMicrotask(() => reader.line(undefined));
      return { [Symbol.dispose]: () => {} };
    },
  });

  questions.show([{ kind: "cost", spent: 1, limit: 1, next: 2, id: 1 }], () => Promise.reject(new Error("refused")));
  await Bun.sleep(20);

  expect(opened).toBe(1);
});
