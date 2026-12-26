export function screenChanges() {
  let repaint = () => {};
  let last = Promise.resolve();
  let waiting = 0;
  return {
    add(change: () => Promise<unknown>, failed: (error: unknown) => void) {
      waiting++;
      last = last
        .then(change)
        .then(() => {}, failed)
        .then(() => {
          waiting--;
          repaint();
        });
    },
    isIdle: () => waiting === 0,
    repaint: () => repaint(),
    paintWith(paint: () => void) {
      repaint = paint;
    },
    close() {
      repaint = () => {};
      return last;
    },
  };
}
