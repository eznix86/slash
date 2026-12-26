import { restoreOnExit } from "~/support/restore-on-exit.ts";

type Write = { stream: NodeJS.WriteStream; text: string };

export function createWriters(stderr: NodeJS.WriteStream, stdout: NodeJS.WriteStream) {
  let kept: Write[] | undefined;

  const writerTo = (stream: NodeJS.WriteStream) => (text: string) => {
    if (kept) kept.push({ stream, text });
    else void stream.write(text);
  };

  function printKept() {
    const writes = kept ?? [];
    kept = undefined;
    for (const { stream, text } of writes) stream.write(text);
  }

  return {
    toStderr: writerTo(stderr),
    toStdout: writerTo(stdout),
    keepBack(): Disposable {
      kept = [];
      return restoreOnExit(printKept);
    },
  };
}
