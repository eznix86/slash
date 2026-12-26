const SHARE_PER_FRAME = 0.2;
const BURST_CHARACTERS = 200;
const LONGEST_BURST_MS = 1200;
const graphemes = new Intl.Segmenter();

export function createPacer({ frameMs, maxLagMs }: { frameMs: number; maxLagMs: number }) {
  let shown = 0;
  let arrivals: { end: number; deadline: number }[] = [];

  return {
    receive(end: number, now: number) {
      const burstMs = Math.min(end - shown, LONGEST_BURST_MS);
      arrivals.push({ end, deadline: now + Math.max(maxLagMs, burstMs) });
    },
    release(text: string, now: number) {
      const overdue = arrivals.findLast(({ deadline }) => deadline <= now + frameMs)?.end ?? 0;
      const waiting = text.length - shown;
      const framesLeft = Math.max(1, Math.floor(((arrivals.at(-1)?.deadline ?? now) - now) / frameMs));
      const share = waiting > BURST_CHARACTERS ? waiting / framesLeft : waiting * SHARE_PER_FRAME;
      shown = endOfCharacter(text, Math.max(shown + Math.ceil(share), overdue));
      arrivals = arrivals.filter(({ end }) => end > shown);
      return shown;
    },
    skipTo(end: number) {
      shown = end;
      arrivals = [];
    },
    isWaiting: (text: string) => shown < text.length,
  };
}

function endOfCharacter(text: string, position: number) {
  if (position >= text.length) return text.length;
  const character = graphemes.segment(text).containing(position)!;
  return character.index === position ? position : character.index + character.segment.length;
}
