import React from 'react';
import { toPersianDigits } from '../../utils/jalali';
import type { ToothNumberDisplay as ToothNumberDisplayMode } from '../../types';
interface Props { toothNumber: number; notation?: ToothNumberDisplayMode; className?: string; compact?: boolean; }
export const getPalmerToothPosition = (toothNumber: number): { quadrant: 'upper-right' | 'upper-left' | 'lower-left' | 'lower-right'; position: number } | null => {
  if (!Number.isInteger(toothNumber)) return null;
  const q = Math.floor(toothNumber / 10), position = toothNumber % 10;
  const map: Record<number, 'upper-right' | 'upper-left' | 'lower-left' | 'lower-right'> = {1:'upper-right',2:'upper-left',3:'lower-left',4:'lower-right',5:'upper-right',6:'upper-left',7:'lower-left',8:'lower-right'};
  const quadrant = map[q], max = q >= 5 ? 5 : 8;
  return quadrant && position >= 1 && position <= max ? { quadrant, position } : null;
};
const corners: Record<NonNullable<ReturnType<typeof getPalmerToothPosition>>['quadrant'], string> = {
 'upper-right':'border-r-2 border-b-2 rounded-br-[2px]','upper-left':'border-l-2 border-b-2 rounded-bl-[2px]',
 'lower-left':'border-l-2 border-t-2 rounded-tl-[2px]','lower-right':'border-r-2 border-t-2 rounded-tr-[2px]',
};
export const ToothNumberDisplay: React.FC<Props> = ({toothNumber,notation='fdi',className='',compact=false}) => {
 if(notation==='palmer'){const p=getPalmerToothPosition(toothNumber);if(p)return <span className={`inline-flex shrink-0 items-center justify-center align-middle border-current font-bold leading-none ${corners[p.quadrant]} ${compact?'w-6 h-5 text-[10px]':'w-8 h-7 text-xs'} ${className}`} title={`Palmer ${p.quadrant} ${p.position} · FDI ${toothNumber}`} aria-label={`دندان ${p.position}، ${p.quadrant}`}>{toPersianDigits(p.position)}</span>;}
 return <span className={`tabular-nums ${className}`} title={`FDI ${toothNumber}`}>{toPersianDigits(toothNumber)}</span>;
};