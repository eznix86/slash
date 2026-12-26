const QUIET_AFTER_THE_END_MS = 200;
const LONGEST_AFTER_THE_END_MS = 1000;

export const endOfOutput = (mark: string) => `${mark}:end`;

function startOfMarkAtEnd(bytes: Buffer, mark: Buffer) {
  let length = Math.min(bytes.length, mark.length - 1);
  while (length > 0 && !bytes.subarray(bytes.length - length).equals(mark.subarray(0, length))) length--;
  return length;
}

type Parts = { before: (bytes: Uint8Array) => void; found: () => void; after: (bytes: Uint8Array) => void };

function splitAt(mark: string, { before, found, after }: Parts) {
  const wanted = Buffer.from(mark);
  let held = Buffer.alloc(0);
  let isFound = false;
  const pass = (to: Parts["before"], bytes: Uint8Array) => void (bytes.length > 0 && to(bytes));
  return {
    take(bytes: Uint8Array) {
      if (isFound) return pass(after, bytes);
      held = Buffer.concat([held, bytes]);
      const at = held.indexOf(wanted);
      const cut = at < 0 ? held.length - startOfMarkAtEnd(held, wanted) : at;
      pass(before, held.subarray(0, cut));
      if (at < 0) return void (held = held.subarray(cut));
      isFound = true;
      found();
      pass(after, held.subarray(at + wanted.length));
    },
    flush() {
      if (!isFound) pass(before, held);
    },
  };
}

type Child = Bun.Subprocess<"pipe", "pipe", "pipe">;

export function openChannel(child: Child, mark: string, onBytes: (bytes: Uint8Array) => void) {
  const output = child.stdout.getReader();
  const errors = child.stderr.getReader();
  const ready = Promise.withResolvers<boolean>();
  const marked = Promise.withResolvers<void>();
  const reported = Promise.withResolvers<string | undefined>();
  const report = new RegExp(`\\n${mark} ([\\w ]+)\\n`, "g");
  let lastOutput = 0;
  let isWhole = false;
  let isOpen = true;
  let stderr = "";

  const finished = splitAt(endOfOutput(mark), {
    before: onBytes,
    found() {
      isWhole = true;
      marked.resolve();
    },
    after: onBytes,
  });
  const answered = splitAt(mark, { before() {}, found: () => ready.resolve(true), after: finished.take });
  const reports = () => [...stderr.matchAll(report)].map((found) => found[1]!);

  const outputEnded = (async () => {
    for (let part = await output.read(); !part.done; part = await output.read()) {
      lastOutput = performance.now();
      answered.take(part.value);
    }
    finished.flush();
  })().finally(() => {
    isOpen = false;
    ready.resolve(false);
  });

  const errorsEnded = (async () => {
    const decoder = new TextDecoder();
    for (let part = await errors.read(); !part.done; part = await errors.read()) {
      stderr += decoder.decode(part.value, { stream: true });
      const [first] = reports();
      if (first !== undefined) reported.resolve(first);
    }
  })().finally(() => reported.resolve(undefined));

  return {
    ready: ready.promise,
    report: reported.promise,
    reports,
    stderr: () => stderr,
    async wholeOutput() {
      await Promise.race([marked.promise, outputEnded]);
      const since = performance.now();
      const isStillArriving = () =>
        performance.now() - Math.max(lastOutput, since) < QUIET_AFTER_THE_END_MS &&
        performance.now() - since < LONGEST_AFTER_THE_END_MS;
      while (isOpen && isStillArriving()) {
        await Promise.race([outputEnded, Bun.sleep(20)]);
      }
      return isWhole;
    },
    async closed() {
      await Promise.all([outputEnded.catch(() => {}), errorsEnded.catch(() => {}), child.exited]);
    },
    cancel() {
      child.kill("SIGKILL");
      void output.cancel().catch(() => {});
      void errors.cancel().catch(() => {});
    },
  };
}
