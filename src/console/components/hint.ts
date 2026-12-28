import { packed } from "~/console/rendering/key-rows.ts";

export function createHint(repaint: () => void) {
  let parts: readonly string[] | undefined;

  return {
    rows: (columns: number) => (parts ? packed(parts, columns) : []),
    show(next: readonly string[] | undefined) {
      if (next === parts) return;
      parts = next;
      repaint();
    },
  };
}
