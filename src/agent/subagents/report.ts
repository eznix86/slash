export const REPORT_TOKENS = 2000;
export const REPORT_CHARACTERS = REPORT_TOKENS * 4;

const CUT_MARK = `[Report cut here: it was longer than ${REPORT_TOKENS} tokens]`;

export function limitReport(report: string) {
  if (report.length <= REPORT_CHARACTERS) return report;
  return `${report.slice(0, REPORT_CHARACTERS).toWellFormed()}\n${CUT_MARK}`;
}
