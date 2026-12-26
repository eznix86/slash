import { plainReport } from "~/console/plain-report.ts";
import { clean } from "~/console/rendering/clean.ts";
import { reportedSurface } from "~/console/reported-surface.ts";

export function createPlainPage() {
  let text = "";
  const write = (chunk: string) => void (text += chunk);
  let isLineOpen = false;

  function endLine() {
    if (isLineOpen) write("\n");
    isLineOpen = false;
  }

  return {
    text: () => text,
    surface: {
      ...reportedSurface(plainReport(write), endLine),
      streamsAnswers: false,
      startRun: (_startedAt: number) => {},
      idle: () => {},
      showAllText: () => {},
      thinking: (_chunk: string) => {},
      answer(chunk: string) {
        write(clean(chunk));
        isLineOpen = !chunk.endsWith("\n");
      },
      endThought: () => {},
      textHasFlowedOut: async () => {},
      endMessage: endLine,
      rest: endLine,
    },
  };
}
