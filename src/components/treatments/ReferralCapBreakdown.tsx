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
    { label: 'سقف تعهد معرفی‌نامه', value: capAmount, tone: 'text-[#E8E4FF]' },
    { label: 'مصرف قبل از این خدمت', value: usedBefore, tone: 'text-[#D5D3E0]' },
    { label: 'مانده سقف قبل از خدمت', value: remainingBefore, tone: 'text-sky-200' },
  ];
  return (
    <section dir="rtl" role="status" aria-live="polite" className={`overflow-hidden rounded-2xl border border-amber-300/25 bg-[#20222D] ${compact ? 'mt-2 w-full max-w-[560px]' : 'shadow-lg shadow-black/15'}`}>
      <div className={`flex flex-wrap items-start justify-between gap-3 border-b border-amber-200/15 bg-amber-300/[0.06] ${compact ? 'px-3 py-2.5' : 'px-4 py-4'}`}>
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-200/25 bg-amber-200/10 text-amber-200"><AlertTriangle size={18} /></span>
          <div className="min-w-0">
            <h4 className={`font-bold text-amber-100 ${compact ? 'text-[11px]' : 'text-sm'}`}>سقف تعهد معرفی‌نامه اعمال شده است</h4>
            <p className="mt-1 text-[10px] leading-5 text-[#D7D6E0]">بیمه فقط مانده سقف را پرداخت می‌کند؛ مازاد سهم بیمه به سهم بیمار منتقل می‌شود{letterNumber ? ` · معرفی‌نامه ${toPersianDigits(letterNumber)}` : ''}.</p>
          </div>
        </div>
        <span className="rounded-full border border-amber-200/25 bg-amber-200/10 px-3 py-1 text-[10px] font-bold text-amber-100">{amount(excessToPatient)} مازاد بیمار</span>
      </div>
      <div className={`grid grid-cols-1 gap-2 sm:grid-cols-3 ${compact ? 'p-2.5' : 'p-4'}`}>
        {metrics.map((metric) => <div key={metric.label} className="rounded-xl border border-[#3D4050] bg-[#292B37] px-3 py-2.5"><span className="block text-[10px] leading-5 text-[#A6A5B5]">{metric.label}</span><strong className={`mt-1 block text-xs font-bold tabular-nums ${metric.tone}`}>{amount(metric.value)}</strong></div>)}
      </div>
      <div className={`grid grid-cols-1 gap-2 sm:grid-cols-2 ${compact ? 'px-2.5 pb-2.5' : 'px-4 pb-4'}`}>
        <div className="rounded-xl border border-sky-300/20 bg-sky-300/[0.05] p-3">
          <div className="flex items-center gap-2 text-[10px] font-semibold text-sky-100"><ShieldCheck size={14} /> سهم بیمه</div>
          <div className="mt-2 flex items-center justify-between gap-2 text-[10px] leading-5"><span className="text-[#A6A5B5]">قبل از سقف</span><strong className="tabular-nums text-[#E5EDFF]">{amount(insuranceShareBeforeCap)}</strong></div>
          <div className="mt-1 flex items-center justify-between gap-2 text-[10px] leading-5"><span className="text-[#A6A5B5]">پرداخت نهایی بیمه</span><strong className="tabular-nums text-sky-200">{amount(insuranceShare)}</strong></div>
        </div>
        <div className="rounded-xl border border-amber-300/20 bg-amber-300/[0.04] p-3">
          <div className="flex items-center gap-2 text-[10px] font-semibold text-amber-100"><ArrowLeftRight size={14} /> انتقال به سهم بیمار</div>
          <div className="mt-2 flex items-center justify-between gap-2 text-[10px] leading-5"><span className="text-[#A6A5B5]">سهم بیمار قبل از سقف</span><strong className="tabular-nums text-[#E5E4EC]">{amount(patientShareBeforeCap)}</strong></div>
          <div className="mt-1 flex items-center justify-between gap-2 text-[10px] leading-5"><span className="text-[#A6A5B5]">سهم بیمار بعد از سقف</span><strong className="tabular-nums text-amber-100">{amount(patientShare)}</strong></div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#3D4050] bg-[#171922]/70 px-4 py-3">
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-[#A6A5B5]"><span>تخفیف: <strong className="text-[#E7E6EE] tabular-nums">{amount(discount)}</strong></span><span>مازاد منتقل‌شده: <strong className="text-amber-100 tabular-nums">{amount(excessToPatient)}</strong></span></div>
        <div className="text-left"><span className="block text-[10px] text-[#A6A5B5]">افزایش بدهی پس از ثبت/تأیید</span><strong className="mt-0.5 block text-sm font-black tabular-nums text-emerald-200">{amount(netPayable)}</strong></div>
      </div>
    </section>
  );
};
