/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import packageJson from '../../../package.json';
import { getCurrentJalaliDate } from '../../utils/jalali';
import { isWorkDayOpenForDate } from '../../utils/workDay';
import { useClinic } from '../../context/ClinicContext';

interface BottomBarProps {
  onOpenWorkDayModal: () => void;
}

export const BottomBar: React.FC<BottomBarProps> = ({ onOpenWorkDayModal }) => {
  const { workDay, clinicIdentity } = useClinic();
  const currentWorkDayOpen = isWorkDayOpenForDate(workDay, getCurrentJalaliDate());

  return (
    <footer className="app-footer h-10 bg-[#20212B] border-t border-[#30323E] px-6 flex items-center justify-between text-xs text-[#85869A] select-none shrink-0 z-30">
      {/* Right side in RTL: Working Year & WorkDay Status */}
      <div className="flex items-center gap-4">
        <span className="font-medium text-[#B9B8C8]">
          سال کاری: {clinicIdentity.workingYear}
        </span>

        <button
          onClick={onOpenWorkDayModal}
          className={`px-3 py-1 rounded-full text-xs font-semibold flex items-center gap-2 border transition-colors ${
            currentWorkDayOpen
              ? 'bg-[#2EC4A6]/10 text-[#2EC4A6] border-[#2EC4A6]/30 hover:bg-[#2EC4A6]/20'
              : 'bg-[#EF5B6B]/10 text-[#EF5B6B] border-[#EF5B6B]/30 hover:bg-[#EF5B6B]/20'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              currentWorkDayOpen ? 'bg-[#2EC4A6] animate-pulse' : 'bg-[#EF5B6B]'
            }`}
          />
          <span>{currentWorkDayOpen ? 'روز کاری باز است' : 'روز کاری بسته شد'}</span>
        </button>
      </div>

      {/* Left side in RTL: Copyright & Version */}
      <div className="flex items-center gap-2 text-[#85869A]">
        <span>طراحی و توسعه توسط علی نقی پور، تماس: 09175707092</span>
        <span>|</span>
        <span className="tabular-nums font-mono text-[11px]">نسخه {packageJson.version}</span>
      </div>
    </footer>
  );
};
