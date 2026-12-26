const SHOWN_MS = 1500;

export function createNotice(repaint: () => void) {
  let text: string | undefined;
  let expiry: Timer | undefined;

  function clear() {
    clearTimeout(expiry);
    text = undefined;
  }

  return {
    current: () => text,
    clear,
    show(next: string) {
      clear();
      text = next;
      expiry = setTimeout(() => {
        clear();
        repaint();
      }, SHOWN_MS);
      repaint();
    },
  };
}
