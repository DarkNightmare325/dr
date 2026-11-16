/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Minus, Square, X, Activity } from 'lucide-react';
import { useClinicOptional } from '../../context/ClinicContext';

type ClinicWindowControls = {
  minimize: () => void;
  toggleMaximize: () => void;
  close: () => void;
};

export const WindowFrame: React.FC = () => {
  const clinic = useClinicOptional();
  const clinicName = clinic?.clinicIdentity.name ?? 'مدیریت مطب دکتر سعادت';
  const clinicLogo = clinic?.clinicIdentity.logoDataUrl;
  const windowControls = (window as Window & { clinicWindow?: ClinicWindowControls }).clinicWindow;

  return (
    <div className="app-window-frame h-8 bg-[#171821] border-b border-[#30323E] flex items-center justify-between px-3 text-xs text-[#85869A] select-none z-50 [-webkit-app-region:drag]">
      {/* Right side in RTL: Window Title and App Icon */}
      <div className="flex items-center gap-2">
        <div className="w-4 h-4 rounded bg-[#8B5CF6]/20 flex items-center justify-center text-[#8B5CF6] overflow-hidden">
          {clinicLogo ? <img src={clinicLogo} alt="لوگوی مطب" className="w-full h-full object-contain" /> : <Activity size={12} />}
        </div>
        <span className="font-medium text-[#B9B8C8]">{clinicName} — نرم‌افزار مدیریت مطب دندان‌پزشکی</span>
      </div>

      {/* Left side in RTL: Window Controls */}
      <div className="flex items-center gap-1 -ml-1">
        <button
          title="کوچک‌نمایی (Minimize)"
          className="w-7 h-6 flex items-center justify-center hover:bg-[#2B2D39] text-[#B9B8C8] rounded transition-colors [-webkit-app-region:no-drag]"
          onClick={() => windowControls?.minimize()}
        >
          <Minus size={13} />
        </button>
        <button
          title="بزرگ‌نمایی (Maximize)"
          className="w-7 h-6 flex items-center justify-center hover:bg-[#2B2D39] text-[#B9B8C8] rounded transition-colors [-webkit-app-region:no-drag]"
          onClick={() => windowControls?.toggleMaximize()}
        >
          <Square size={11} />
        </button>
        <button
          title="بستن برنامه (Close)"
          className="w-7 h-6 flex items-center justify-center hover:bg-[#EF5B6B] hover:text-white text-[#B9B8C8] rounded transition-colors [-webkit-app-region:no-drag]"
          onClick={() => windowControls?.close()}
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
};
