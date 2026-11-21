import React from 'react';
import { AlertTriangle, ArrowLeftRight, ShieldCheck } from 'lucide-react';
import { formatToman, toPersianDigits } from '../../utils/jalali';

interface ReferralCapBreakdownProps {
  capAmount: number; usedBefore: number; remainingBefore: number;
  insuranceShareBeforeCap: number; insuranceShare: number; excessToPatient: number;
  patientShareBeforeCap: number; patientShare: number; discount: number; netPayable: number;
  letterNumber?: string; compact?: boolean;
}

export const ReferralCapBreakdown: React.FC<ReferralCapBreakdownProps> = ({
  capAmount, usedBefore, remainingBefore, insuranceShareBeforeCap, insuranceShare,
  excessToPatient, patientShareBeforeCap, patientShare, discount, netPayable,
  letterNumber, compact = false,
}) => {
  const amount = (value: number) => `${formatToman(Math.max(0, Number.isFinite(value) ? value : 0))} ریال`;
  const metrics = [
    { label: 'سقف تعهد معرفی‌نامه', value: capAmount },
    { label: 'مصرف قبل از این خدمت', value: usedBefore },
    { label: 'مانده سقف قبل از خدمت', value: remainingBefore },
  ];
  return (
    <section dir="rtl" role="status" aria-live="polite" className={`w-full overflow-hidden rounded-xl border border-[#3D4050] bg-[#242631] text-[#F4F3F8] ${compact ? 'mt-3' : 'shadow-sm'}`}>
      <div className={`flex flex-wrap items-center justify-between gap-3 border-b border-[#3D4050] bg-[#2B2D39] ${compact ? 'px-4 py-3' : 'px-5 py-4'}`}>
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#F5B544]/30 bg-[#F5B544]/10 text-[#F5B544]"><AlertTriangle size={18} /></span>
          <div className="min-w-0">
            <h4 className="text-sm font-bold leading-6 text-[#F4F3F8]">سقف تعهد معرفی‌نامه اعمال شده است</h4>
            <p className="mt-1 text-xs leading-7 text-[#E0E1E8]">بیمه فقط مانده سقف را پرداخت می‌کند و مازاد سهم بیمه به سهم بیمار منتقل می‌شود{letterNumber ? `؛ شماره معرفی‌نامه ${toPersianDigits(letterNumber)}` : ''}.</p>
          </div>
        </div>
        <span className="shrink-0 rounded-lg border border-[#F5B544]/30 bg-[#F5B544]/10 px-3 py-2 text-xs font-bold leading-5 text-[#FFD27A]">مازاد بر عهده بیمار: {amount(excessToPatient)}</span>
      </div>
      <div className={`grid grid-cols-1 gap-3 sm:grid-cols-3 ${compact ? 'p-3' : 'p-4'}`}>
        {metrics.map((metric) => <div key={metric.label} className="rounded-lg border border-[#3D4050] bg-[#2B2D39] px-3 py-3"><span className="block text-xs leading-7 text-[#D2D3DE]">{metric.label}</span><strong className="mt-1 block text-sm font-bold leading-6 tabular-nums text-[#FFFFFF]">{amount(metric.value)}</strong></div>)}
      </div>
      <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${compact ? 'px-3 pb-3' : 'px-4 pb-4'}`}>
        <div className="rounded-lg border border-[#59A7F5]/30 bg-[#59A7F5]/[0.07] p-3">
          <div className="flex items-center gap-2 text-xs font-bold leading-6 text-[#9CCBFA]"><ShieldCheck size={15} /> سهم بیمه</div>
          <div className="mt-2 flex items-center justify-between gap-3 text-xs leading-7"><span className="text-[#D2D3DE]">قبل از اعمال سقف</span><strong className="tabular-nums text-sm font-bold text-[#FFFFFF]">{amount(insuranceShareBeforeCap)}</strong></div>
          <div className="mt-1 flex items-center justify-between gap-3 text-xs leading-7"><span className="text-[#D2D3DE]">پرداخت نهایی بیمه</span><strong className="tabular-nums text-sm font-bold text-[#9CCBFA]">{amount(insuranceShare)}</strong></div>
        </div>
        <div className="rounded-lg border border-[#F5B544]/30 bg-[#F5B544]/[0.06] p-3">
          <div className="flex items-center gap-2 text-xs font-bold leading-6 text-[#FFD27A]"><ArrowLeftRight size={15} /> انتقال به سهم بیمار</div>
          <div className="mt-2 flex items-center justify-between gap-3 text-xs leading-7"><span className="text-[#D2D3DE]">سهم بیمار قبل از سقف</span><strong className="tabular-nums text-sm font-bold text-[#FFFFFF]">{amount(patientShareBeforeCap)}</strong></div>
          <div className="mt-1 flex items-center justify-between gap-3 text-xs leading-7"><span className="text-[#D2D3DE]">سهم بیمار بعد از سقف</span><strong className="tabular-nums text-sm font-bold text-[#FFD27A]">{amount(patientShare)}</strong></div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#3D4050] bg-[#2B2D39] px-4 py-3">
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs leading-7 text-[#D2D3DE]"><span>تخفیف: <strong className="tabular-nums text-sm font-bold text-[#FFFFFF]">{amount(discount)}</strong></span><span>مازاد منتقل‌شده: <strong className="tabular-nums text-sm font-bold text-[#FFD27A]">{amount(excessToPatient)}</strong></span></div>
        <div className="text-right"><span className="block text-xs leading-7 text-[#D2D3DE]">مبلغ افزایش بدهی پس از ثبت/تأیید</span><strong className="mt-1 block text-base font-black leading-6 tabular-nums text-[#6EE7B7]">{amount(netPayable)}</strong></div>
      </div>
    </section>
  );
};
