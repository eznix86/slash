import { createQuestionPanel, type StopKey } from "~/console/question-panel.ts";
import { createAnnouncements } from "~/console/announcements.ts";
import { createAnswerOutput } from "~/console/answer-output.ts";
import type { ActivityStatus } from "~/console/components/activity.ts";
import { createStreamedAnswer } from "~/console/components/streamed-answer.ts";
import { createToolGroup, ranCall } from "~/console/components/tool-group.ts";
import { decoratedReport } from "~/console/decorated-report.ts";
import { createLiveStatus } from "~/console/live-status.ts";
import { plainReport } from "~/console/plain-report.ts";
import { createPlainQuestions } from "~/console/plain-questions.ts";
import { createQuestions } from "~/console/questions.ts";
import { barLine } from "~/console/work/bar.ts";
import { detailsPage } from "~/console/work/details-page.ts";
import { createJournal, journalled, journalledAnswers, recordingSurface } from "~/console/work/journal.ts";
import type { WorkCounts } from "~/console/work/kinds.ts";
import { createOverlay } from "~/console/work/overlay.ts";
import type { Page } from "~/console/work/page.ts";
import { createPages } from "~/console/work/pages.ts";
import { createKeyboard, type TypeAhead } from "~/console/prompts/keyboard.ts";
import { clean } from "~/console/rendering/clean.ts";
import { HIDE_CURSOR, SHOW_CURSOR } from "~/console/rendering/escapes.ts";
import { oneLine } from "~/console/rendering/one-line.ts";
import { drawLogo } from "~/console/logo.ts";
import { createPalette, isDumb } from "~/console/rendering/palette.ts";
import { rememberBackground } from "~/console/rendering/theme.ts";
import { isForeground } from "~/support/foreground.ts";
import { createScreen } from "~/console/rendering/screen.ts";
import { createSteeringControls } from "~/console/steering-controls.ts";
import { createSteering } from "~/console/steering.ts";
import { createThinkingSwitch } from "~/console/thinking-switch.ts";
import { createWriters } from "~/console/writers.ts";
import { reportedSurface } from "~/console/reported-surface.ts";
import { createRunView } from "~/console/work/run-view.ts";
import { restoreOnExit } from "~/support/restore-on-exit.ts";
import type { Ran } from "~/support/user-command.ts";
import type { Notice } from "~/updates/updates.ts";

const STOP_HINT = "esc stops it";

export type WorkSource = { counts: () => WorkCounts; open: () => void };

export function createTerminal() {
  const output = process.stderr;
  const isPlain = isDumb(process.env);
  const decorated = output.isTTY === true && !isPlain;
  const rendered = process.stdout.isTTY === true && !isPlain;
  let isStill = isPlain;
  const palette = createPalette(process.env);
  const { toStderr, toStdout, keepBack } = createWriters(output, process.stdout);
  const drawnOn = decorated ? output : process.stdout;
  const size = () => ({
    columns: drawnOn.columns || process.stdout.columns || 80,
    rows: drawnOn.rows || process.stdout.rows || 24,
  });
  let isViewing = false;
  const isLive = () => !isViewing && !keyboard.isLent() && isForeground(output.isTTY ? 2 : 1) !== false;
  let work: WorkSource | undefined;
  let update: Notice | undefined;
  const bar = (columns: number) => work && barLine(work.counts(), columns, update);
  const journal = createJournal();
  const screen = createScreen({
    write: output.isTTY ? toStderr : toStdout,
    size,
    status: (columns, quiet) => (isPlain ? undefined : live.lines(columns, quiet)),
    keepsStatus: () => !isPlain && (steering.isShown() || questionPanel.isShown() || bar(size().columns) !== undefined),
    isLive,
  });
  const steering = createSteering({
    palette,
    repaint: () => screen.paint(),
    isTypingAhead: () => keyboard.isTypingAhead(),
  });
  const questionPanel = isPlain
    ? createPlainQuestions({ write: toStderr, readLines: (reader) => keyboard.readLines(reader) })
    : createQuestionPanel({
        palette,
        repaint() {
          screen.paint();
          overlay.paint();
        },
        isTyping: () => steering.draft() !== "" || keyboard.hasTypedAhead(),
        windowRows: () => size().rows,
      });
  const live = createLiveStatus({
    palette,
    steering,
    questionPanel,
    repaint: () => screen.paint(),
    rows: () => size().rows,
    detailsHint: () => (showsLists && journal.hides(size().columns) ? "ctrl+o" : undefined),
    thinkingAside: () => thinking.chosen(),
    stopHint: () => (stopPress && !steering.isDrafting() && !questionPanel.isShown() ? STOP_HINT : undefined),
    bar: (columns) => bar(columns),
    isStill: () => isStill,
  });

  let isAnswering = false;
  let afterwards: string[] = [];
  function answered() {
    isAnswering = false;
    for (const line of afterwards.splice(0)) announcements.intro(line);
  }

  function openWork() {
    if (!work || barLine(work.counts(), size().columns) === undefined) return false;
    work.open();
    return true;
  }
  const { activity, notice, hint } = live;
  const thinking = createThinkingSwitch({
    show: (text) => notice.show(text),
    warn: (message) => report.warn(oneLine(clean(message))),
  });
  const tools = createToolGroup(palette, { height: () => size().rows - live.inputHeight(size().columns) });
  const streamed = createStreamedAnswer({
    screen,
    activity,
    afterFrame: decorated ? activity.later : () => {},
    palette,
    write: rendered ? toStdout : toStderr,
    isStill: () => isStill,
  });
  const printed = decorated
    ? decoratedReport({ screen, activity, palette, tools, beforeTool: streamed.finish })
    : plainReport(toStderr);
  const report = journalled(printed, journal);
  const cursor = decorated ? toStderr : rendered ? toStdout : undefined;
  const drawn = createAnswerOutput({ screen, activity, streamed, decorated, rendered });
  const answers = journalledAnswers(drawn, journal);
  let sendAway: ((draft: string) => void) | undefined;
  let stopWaiting: (() => void) | undefined;
  let stopPress: ((key: StopKey) => void) | undefined;
  let isSpent: (() => boolean) | undefined;
  const writeMode = (escape: string) => void (isPlain || output.write(escape));
  const keyboard = createKeyboard(writeMode, {
    sendAway: () => sendAway?.(steering.draft()),
    pressed: () => hint.show(undefined),
    typedAhead: () => screen.paint(),
    stopPress(key) {
      stopPress?.(key);
      return stopPress !== undefined;
    },
    isSpent: () => isSpent?.() === true,
    steer(key, isTypingAhead) {
      if (key.name === "cancel") return false;
      if (key.name === "escape" && stopPress && !stopWaiting && !steering.isDrafting()) {
        stopPress(key.name);
        return true;
      }
      const isIdle = !questionPanel.isShown() && !steering.isDrafting() && !isTypingAhead;
      if (key.name === "down" && isIdle && openWork()) return true;
      const isForThePanel = questionPanel.isShown() && !steering.isDrafting();
      const isSendingNow = key.name === "enter" || key.name === "sendNow";
      if (key.name !== "escape" || !stopWaiting) {
        return questionPanel.press(key) || (!(isForThePanel && isSendingNow) && steering.press(key, isTypingAhead));
      }
      stopWaiting();
      return true;
    },
    toggleDetails: () => toggleDetails(),
    cycleThinking: thinking.press,
    suspend() {
      screen.suspend();
      toStderr(SHOW_CURSOR);
    },
    resume() {
      if (!isLive()) return;
      toStderr(HIDE_CURSOR);
      screen.paint();
    },
  });
  const isInteractive = process.stdin.isTTY === true && output.isTTY === true;
  const showsLists = isInteractive && !isPlain;
  const opensScreens = showsLists && process.stdout.isTTY === true;

  let standing: ActivityStatus | undefined;
  let isWorking = false;

  function rest() {
    notice.clear();
    activity.hide();
    streamed.finish();
    screen.commit();
  }

  const announcements = createAnnouncements({
    report,
    rest,
    showAllText: streamed.showAllText,
    cardStyle: () =>
      decorated
        ? { palette, columns: size().columns }
        : { palette: createPalette({ NO_COLOR: "1" }), columns: Infinity },
  });
  const questions = createQuestions({
    sent: (text) => journal.say("sent", text),
    screen,
    keyboard,
    palette,
    drawnOn,
    write: toStderr,
    rows: () => size().rows,
    around: () => screen.rowsAbove() + (bar(size().columns) === undefined ? 0 : 2),
    before: rest,
    down: openWork,
  });
  const controls = createSteeringControls({
    steering,
    screen,
    streamed,
    keyboard,
    report,
    drawnOn,
    isInteractive: showsLists,
    beforeSend: () => void thinking.flush(),
  });

  const ranShown = new Set<string>();

  let ended: string | undefined;

  function news() {
    const questions = questionPanel.pending();
    if (questions === 0) return ended;
    return `${questions} ${questions === 1 ? "question" : "questions"} for you`;
  }

  function over(how: string) {
    ended = how;
    overlay.paint();
  }

  function recolor(background: string) {
    if (!rememberBackground(background)) return;
    screen.paint();
    overlay.repaintAll();
  }

  function leaveMain(): Disposable {
    screen.suspend();
    isViewing = true;
    const kept = keepBack();
    return {
      [Symbol.dispose]() {
        isViewing = false;
        kept[Symbol.dispose]();
        screen.paint();
      },
    };
  }

  const overlay = createOverlay({
    keyboard,
    palette,
    write: (frame) => void output.write(frame),
    size,
    resizes: drawnOn,
    leaveMain,
    news,
    left: questionPanel.pauseAgain,
  });
  const pages = createPages({ palette, size, isStill: () => isStill });

  function look(page: Page) {
    if (!overlay.isOpen()) ended = undefined;
    overlay.open(page);
  }

  function toggleDetails() {
    if (questionPanel.expand()) {
      const tall = questionPanel.tooTall();
      if (tall) printed.verbatim(tall);
      return;
    }
    if (overlay.isOpen()) return overlay.close();
    if (isPlain) return;
    const still = () => isStill;
    look(detailsPage({ palette, journal, activity: activity.line, isWorking: () => isWorking, isStill: still }));
  }

  function showRan(ran: Ran, detail: "line" | "with output") {
    ranShown.add(ran.id);
    journal.tool(ranCall(ran));
    printed.tool(ranCall(ran, detail));
  }

  return {
    streamsAnswers: rendered,
    isInteractive,
    showsLists,
    opensScreens,
    isPlain,
    setMotion(isOn: boolean) {
      isStill = isPlain || !isOn;
    },
    async askBackground() {
      const isAtATerminal = opensScreens && !process.env.NO_COLOR && isForeground() === true;
      if (isAtATerminal) await keyboard.ask(recolor);
    },
    awaitLateAnswer: () => keyboard.awaitAnswer(),
    insteadOfList(how: string) {
      if (isPlain && isInteractive) report.note(`TERM=dumb shows no list to move in. ${how}`);
    },
    holdKeyboard: (): Disposable => (isInteractive ? keyboard.hold() : { [Symbol.dispose]() {} }),
    watchKeys(typeAhead: TypeAhead, isDrafting?: boolean): Disposable {
      if (!isInteractive) return { [Symbol.dispose]() {} };
      const watched = keyboard.watch(typeAhead, isDrafting);
      isWorking = true;
      return {
        [Symbol.dispose]() {
          isWorking = false;
          watched[Symbol.dispose]();
        },
      };
    },
    notice: notice.show,
    showHint: hint.show,
    isAsking: () => questionPanel.isShown(),
    restoreDraft: steering.restore,
    unsent: (): string => steering.draft() || questions.typing(),
    onSendAway(action: (draft: string) => void): Disposable {
      sendAway = action;
      return { [Symbol.dispose]: () => void (sendAway = undefined) };
    },
    onStop(action: () => void): Disposable {
      stopWaiting = action;
      return { [Symbol.dispose]: () => void (stopWaiting = undefined) };
    },
    onStopPress(press: (key: StopKey) => void): Disposable {
      stopPress = press;
      isSpent = undefined;
      return { [Symbol.dispose]: () => void (stopPress = undefined) };
    },
    ignoreStops(spent: () => boolean) {
      isSpent = spent;
    },
    closeQuestion: questionPanel.close,
    isStandingBy: () => standing !== undefined && !activity.isStoppable(),
    isWriting: questionPanel.isWriting,
    showAllText: streamed.showAllText,
    ...reportedSurface(report, streamed.finish),
    ...questions,
    ...controls,
    ...announcements,
    fail(text: string) {
      announcements.fail(text);
      over("the run failed");
      answered();
    },
    measurements(...figures: Parameters<typeof announcements.measurements>) {
      announcements.measurements(...figures);
      over("the answer is ready");
      answered();
    },
    startMeter() {
      isAnswering = true;
      return announcements.startMeter();
    },
    afterAnswer(line: string) {
      if (isAnswering) afterwards.push(line);
      else announcements.intro(line);
    },
    rest,
    pages,
    heard: (text: string) => journal.say("sent", clean(text)),
    arriving: journal.arrive,
    belongsTo: journal.belongsTo,
    recorded: () => recordingSurface(journal),
    dim: palette.dim,
    columns: () => (decorated ? size().columns : Infinity),
    wholePage: () =>
      createRunView({ palette, details: { shown: false }, size, repaint() {}, kept: Infinity, isStill: () => isStill }),
    showLogo: () => screen.print("past", drawLogo(process.env).trimEnd()),
    printPast(text: string) {
      rest();
      screen.print("past", text);
      screen.hasSentMessage();
    },
    isViewing: () => isViewing,
    showWork(source: WorkSource): Disposable {
      if (!showsLists) return { [Symbol.dispose]() {} };
      work = source;
      screen.paint();
      return restoreOnExit(() => {
        if (work !== source) return;
        work = undefined;
        screen.paint();
      });
    },
    showUpdate(notice: Notice) {
      update = notice;
      if (work) screen.paint();
    },
    repaintWork(source: WorkSource) {
      if (work === source) screen.paint();
    },
    look,
    viewsClosed: overlay.closed,
    closeViews: overlay.close,
    hideCursor(): Disposable {
      if (!cursor) return { [Symbol.dispose]() {} };
      if (isLive()) cursor(HIDE_CURSOR);
      return restoreOnExit(() => {
        steering.showQueued([]);
        steering.stop();
        rest();
        cursor(SHOW_CURSOR);
      });
    },
    showRan,
    replayRan(ran: Ran) {
      if (!ranShown.delete(ran.id)) showRan(ran, "with output");
      ranShown.delete(ran.id);
    },
    lend: keyboard.lend,
    showQuestions: questionPanel.show,
    useThinking: thinking.use,
    applyThinking: thinking.flush,
    chooseThinking: thinking.choose,
    startRun(startedAt: number) {
      ended = undefined;
      journal.mark();
      activity.startRun(startedAt);
    },
    ...answers,
    standBy(status: ActivityStatus | undefined) {
      standing = status;
      if (status) report.working(status);
    },
    idle() {
      if (standing) return report.working(standing);
      activity.hide();
      screen.paint();
    },
  };
}

export type Terminal = ReturnType<typeof createTerminal>;
