const ROOMY_ROWS = 16;

export const gap = (rows: number): string[] => (rows < ROOMY_ROWS ? [] : [""]);

export const nothingAround = () => 0;
