export type PalmerQuadrant = 'upper-right' | 'upper-left' | 'lower-left' | 'lower-right';

export interface PalmerToothPosition {
  quadrant: PalmerQuadrant;
  position: number;
}

/** Convert a canonical FDI tooth number into its Palmer quadrant and position. */
export const getPalmerToothPosition = (toothNumber: number): PalmerToothPosition | null => {
  if (!Number.isInteger(toothNumber)) return null;

  const quadrantNumber = Math.floor(toothNumber / 10);
  const position = toothNumber % 10;
  const quadrants: Record<number, PalmerQuadrant> = {
    1: 'upper-right',
    2: 'upper-left',
    3: 'lower-left',
    4: 'lower-right',
    5: 'upper-right',
    6: 'upper-left',
    7: 'lower-left',
    8: 'lower-right',
  };
  const quadrant = quadrants[quadrantNumber];
  const maxPosition = quadrantNumber >= 5 && quadrantNumber <= 8 ? 5 : 8;

  return quadrant && position >= 1 && position <= maxPosition
    ? { quadrant, position }
    : null;
};
