const APART_MS = 150;

export function createPressAgain() {
  let mark: { target: string; pressedAt: number } | undefined;
  let confirming: Timer | undefined;
  const hold = () => clearTimeout(confirming);
  const forget = () => {
    mark = undefined;
  };

  return {
    marked: () => mark?.target,
    hold,
    forget,
    press(target: string, confirm?: () => void) {
      const now = performance.now();
      if (mark?.target !== target) {
        mark = { target, pressedAt: now };
        return;
      }
      if (confirm && now - mark.pressedAt >= APART_MS) {
        confirming = setTimeout(() => {
          forget();
          confirm();
        }, APART_MS);
      }
      mark.pressedAt = now;
    },
    [Symbol.dispose]: hold,
  };
}
