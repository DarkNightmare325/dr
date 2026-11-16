import React from 'react';
import { toPersianDigits } from '../../utils/jalali';
import type { ToothNumberDisplay as ToothNumberDisplayMode } from '../../types';
import { getPalmerToothPosition } from '../../utils/toothNotation';

interface Props {
  toothNumber: number;
  notation?: ToothNumberDisplayMode;
  className?: string;
  compact?: boolean;
}

const quadrantBorders: Record<NonNullable<ReturnType<typeof getPalmerToothPosition>>['quadrant'], string> = {
  'upper-right': 'border-r-2 border-b-2 rounded-br-[2px]',
  'upper-left': 'border-l-2 border-b-2 rounded-bl-[2px]',
  'lower-left': 'border-l-2 border-t-2 rounded-tl-[2px]',
  'lower-right': 'border-r-2 border-t-2 rounded-tr-[2px]',
};

export const ToothNumberDisplay: React.FC<Props> = ({
  toothNumber, notation = 'fdi', className = '', compact = false,
}) => {
  if (notation === 'palmer') {
    const tooth = getPalmerToothPosition(toothNumber);
    if (tooth) {
      return (
        <span
          className={`inline-flex shrink-0 items-center justify-center align-middle border-current font-bold leading-none ${quadrantBorders[tooth.quadrant]} ${compact ? 'w-6 h-5 text-[10px]' : 'w-8 h-7 text-xs'} ${className}`}
          title={`Palmer ${tooth.quadrant} ${tooth.position} · FDI ${toothNumber}`}
          aria-label={`دندان ${tooth.position}، ${tooth.quadrant}`}
        >
          {toPersianDigits(tooth.position)}
        </span>
      );
    }
  }

  return <span className={`tabular-nums ${className}`} title={`FDI ${toothNumber}`}>{toPersianDigits(toothNumber)}</span>;
};
