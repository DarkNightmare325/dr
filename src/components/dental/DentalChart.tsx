/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { toPersianDigits } from '../../utils/jalali';

interface DentalChartProps {
  selectedTooth: number | null;
  onSelectTooth: (toothNumber: number) => void;
  selectedSurfaces: ('O' | 'M' | 'D' | 'B' | 'L')[];
  onToggleSurface: (surface: 'O' | 'M' | 'D' | 'B' | 'L') => void;
  teethWithTreatments?: number[];
}

export const DentalChart: React.FC<DentalChartProps> = ({
  selectedTooth,
  onSelectTooth,
  selectedSurfaces,
  onToggleSurface,
  teethWithTreatments = [],
}) => {
  // Adult Permanent Teeth:
  // Upper Right (Q1): 18 down to 11
  // Upper Left  (Q2): 21 up to 28
  // Lower Left  (Q3): 31 up to 38
  // Lower Right (Q4): 48 down to 41
  const upperRightAdult = [18, 17, 16, 15, 14, 13, 12, 11];
  const upperLeftAdult = [21, 22, 23, 24, 25, 26, 27, 28];
  const lowerRightAdult = [48, 47, 46, 45, 44, 43, 42, 41];
  const lowerLeftAdult = [31, 32, 33, 34, 35, 36, 37, 38];

  // Primary (deciduous) FDI teeth: quadrants 5–8, positions 1–5.
  const upperRightPrimary = [55, 54, 53, 52, 51];
  const upperLeftPrimary = [61, 62, 63, 64, 65];
  const lowerRightPrimary = [85, 84, 83, 82, 81];
  const lowerLeftPrimary = [71, 72, 73, 74, 75];

  const renderToothButton = (num: number, primary = false) => {
    const isSelected = selectedTooth === num;
    const hasHistory = teethWithTreatments.includes(num);

    return (
      <button
        key={num}
        type="button"
        onClick={() => onSelectTooth(num)}
        className={`${primary ? 'w-8 h-10' : 'w-9 h-12'} rounded-xl flex flex-col items-center justify-between py-1.5 transition-all text-xs font-semibold relative ${
          isSelected
            ? 'bg-[#8B5CF6] text-white shadow-md shadow-[#8B5CF6]/50 ring-2 ring-[#B79AFF]'
            : hasHistory
            ? 'bg-[#352746] text-[#9B70FA] border border-[#8B5CF6]/50 hover:bg-[#352746]/80'
            : 'bg-[#2B2D39] text-[#B9B8C8] hover:bg-[#343644] hover:text-[#F4F3F8] border border-[#3D4050]'
        }`}
        title={`دندان شماره ${num} (FDI)`}
      >
        <span className="text-[10px] tabular-nums font-mono">{toPersianDigits(num)}</span>
        {/* Stylized Tooth SVG shape */}
        <svg className={primary ? 'w-3.5 h-4' : 'w-4 h-5'} viewBox="0 0 24 24" fill={isSelected ? '#FFFFFF' : hasHistory ? '#8B5CF6' : 'currentColor'} opacity={isSelected ? 1 : 0.7}>
          <path d="M12 2C8 2 5 4.5 5 8c0 3 1.5 6 2.5 9 1 3 2 5 3.5 5 1.5 0 1.5-3 2-5 .5 2 .5 5 2 5 1.5 0 2.5-2 3.5-5 1-3 2.5-6 2.5-9 0-3.5-3.5-6-7-6z" />
        </svg>
      </button>
    );
  };

  return (
    <div className="bg-[#171821] border border-[#30323E] rounded-2xl p-4 select-none space-y-4">
      {/* Chart Title & FDI Legend */}
      <div className="flex items-center justify-between text-xs pb-2 border-b border-[#30323E]">
        <div className="flex items-center gap-2">
          <span className="font-bold text-[#F4F3F8]">نمودار گرافیکی دندان‌ها (سیستم استاندارد FDI)</span>
          {selectedTooth && (
            <span className="px-2 py-0.5 rounded-md bg-[#8B5CF6] text-white font-bold text-[11px]">
              دندان انتخاب شده: {toPersianDigits(selectedTooth)}
            </span>
          )}
        </div>
        <div className="flex items-center gap-3 text-[11px] text-[#85869A]">
          <div className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-md bg-[#8B5CF6]" />
            <span>انتخاب شده</span>
          </div>
          <div className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-md bg-[#352746] border border-[#8B5CF6]/50" />
            <span>دارای سابقه درمان</span>
          </div>
        </div>
      </div>

      {/* UPPER JAW (Maxilla) */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[10px] text-[#85869A] px-2">
          <span>راست بیمار (Right)</span>
          <span className="font-semibold text-[#B9B8C8]">فک بالا (Maxilla)</span>
          <span>چپ بیمار (Left)</span>
        </div>
        <div className="flex justify-center items-center gap-1.5 flex-wrap">
          {/* Upper Right 18-11 */}
          <div className="flex gap-1">{upperRightAdult.map((num) => renderToothButton(num))}</div>
          {/* Center Midline separator */}
          <div className="w-px h-10 bg-[#8B5CF6]/40 mx-1" title="خط وسط (Midline)" />
          {/* Upper Left 21-28 */}
          <div className="flex gap-1">{upperLeftAdult.map((num) => renderToothButton(num))}</div>
        </div>
      </div>

      {/* Primary upper arch: smaller controls distinguish deciduous from adult teeth. */}
      <div className="space-y-1">
        <div className="text-center text-[10px] font-semibold text-[#85869A]">دندان‌های شیری — فک بالا</div>
        <div className="flex justify-center items-center gap-1.5 flex-wrap">
          <div className="flex gap-1">{upperRightPrimary.map((num) => renderToothButton(num, true))}</div>
          <div className="w-px h-8 bg-[#8B5CF6]/30 mx-1" title="خط وسط (Midline)" />
          <div className="flex gap-1">{upperLeftPrimary.map((num) => renderToothButton(num, true))}</div>
        </div>
      </div>

      {/* Occlusal / Arch Separator line */}
      <div className="relative flex items-center justify-center my-2">
        <div className="w-full border-t border-[#30323E]" />
        <span className="absolute bg-[#171821] px-3 text-[10px] text-[#85869A]">
          خط اکلوزال / سطح جونده دندان‌ها
        </span>
      </div>

      {/* LOWER JAW (Mandible) */}
      <div className="space-y-1">
        <div className="flex justify-center items-center gap-1.5 flex-wrap">
          {/* Lower Right 48-41 */}
          <div className="flex gap-1">{lowerRightAdult.map((num) => renderToothButton(num))}</div>
          {/* Midline separator */}
          <div className="w-px h-10 bg-[#8B5CF6]/40 mx-1" />
          {/* Lower Left 31-38 */}
          <div className="flex gap-1">{lowerLeftAdult.map((num) => renderToothButton(num))}</div>
        </div>
        <div className="flex items-center justify-between text-[10px] text-[#85869A] px-2 pt-1">
          <span>راست بیمار</span>
          <span className="font-semibold text-[#B9B8C8]">فک پایین (Mandible)</span>
          <span>چپ بیمار</span>
        </div>
      </div>

      {/* Primary lower arch */}
      <div className="space-y-1">
        <div className="flex justify-center items-center gap-1.5 flex-wrap">
          <div className="flex gap-1">{lowerRightPrimary.map((num) => renderToothButton(num, true))}</div>
          <div className="w-px h-8 bg-[#8B5CF6]/30 mx-1" />
          <div className="flex gap-1">{lowerLeftPrimary.map((num) => renderToothButton(num, true))}</div>
        </div>
        <div className="text-center text-[10px] font-semibold text-[#85869A]">دندان‌های شیری — فک پایین</div>
      </div>

      {/* TOOTH SURFACES SELECTOR (Occlusal, Mesial, Distal, Buccal, Lingual) */}
      {selectedTooth && (
        <div className="pt-3 border-t border-[#30323E] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs bg-[#242631]/60 p-3 rounded-xl">
          <span className="text-[#B9B8C8] font-medium">
            سطوح درگیر دندان <strong className="text-[#8B5CF6]">#{toPersianDigits(selectedTooth)}</strong>:
          </span>

          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: 'O', label: 'اکلوزال (O - جونده)' },
              { id: 'M', label: 'مزیال (M - قدامی)' },
              { id: 'D', label: 'دیستال (D - خلفی)' },
              { id: 'B', label: 'باکال / لبیال (B - گونه‌ای)' },
              { id: 'L', label: 'لینگوال / پالاتال (L - زبانی)' },
            ].map((surf) => {
              const isChecked = selectedSurfaces.includes(surf.id as any);
              return (
                <button
                  key={surf.id}
                  type="button"
                  onClick={() => onToggleSurface(surf.id as any)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                    isChecked
                      ? 'bg-[#8B5CF6] text-white border-[#8B5CF6]'
                      : 'bg-[#2B2D39] text-[#B9B8C8] border-[#3D4050] hover:text-[#F4F3F8]'
                  }`}
                >
                  {surf.label}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
