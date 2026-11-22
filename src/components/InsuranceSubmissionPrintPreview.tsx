import React, { useMemo, useState } from 'react';
import { Printer } from 'lucide-react';
import { InsuranceClaim, Patient, TreatmentRecord, ClinicIdentity } from '../types';
import { formatToman, toPersianDigits } from '../utils/jalali';
import { printElement } from '../utils/printing';

type Batch = { key: string; batchNo: string; insurerName: string; date: string; submittedBy: string; claims: InsuranceClaim[] };
type Props = { batch: Batch; patients: Patient[]; treatments: TreatmentRecord[]; clinicIdentity: ClinicIdentity };

const STORAGE_KEY = 'clinic.insurance-discharge-dates.v1';

export const InsuranceSubmissionPrintPreview: React.FC<Props> = ({ batch, patients, treatments, clinicIdentity }) => {
  const [dischargeDates, setDischargeDates] = useState<Record<string, string>>(() => {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as Record<string, string>; }
    catch { return {}; }
  });
  const pages = useMemo(() => {
    const rows = batch.claims.map((claim) => {
      const patient = patients.find((item) => item.fileNumber === claim.fileNumber);
      const treatment = treatments.find((item) => item.id === claim.treatmentId);
      const referral = patient?.referralLetters?.find((item) => item.id === claim.referralLetterId);
      return {
        claim, doctorName: treatment?.doctorName || patient?.primaryDoctorName || '—',
        patientName: claim.patientName || (patient ? patient.firstName + ' ' + patient.lastName : '—'),
        admissionDate: claim.letterOfIntroDateJalali || referral?.dateJalali || '—',
        gross: treatment?.grossAmount ?? claim.claimedAmount,
        franchise: typeof treatment?.franchisePercent === 'number' ? toPersianDigits(treatment.franchisePercent) + '٪' : (typeof referral?.franchisePercent === 'number' ? toPersianDigits(referral.franchisePercent) + '٪' : '—'),
        insurerShare: treatment?.insuranceShare ?? claim.expectedInsuranceAmount ?? claim.claimedAmount,
      };
    });
    const result: Array<typeof rows> = [];
    for (let index = 0; index < rows.length; index += 10) result.push(rows.slice(index, index + 10));
    return result;
  }, [batch.claims, patients, treatments]);

  const updateDischargeDate = (claimId: string, value: string) => {
    setDischargeDates((current) => {
      const next = { ...current, [claimId]: value };
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* keep current-session value */ }
      return next;
    });
  };

  return (
    <div className="space-y-3">
      <div className="no-print flex items-center justify-between rounded-xl border border-[#3D4050] bg-[#20212B] p-3">
        <div className="text-xs text-[#B9B8C8]">پیش‌نمایش گزارش همین ارسال · تاریخ ترخیص را برای هر ردیف وارد کنید.</div>
        <button type="button" onClick={() => printElement('.insurance-submission-print')} className="inline-flex h-9 items-center gap-2 rounded-lg bg-[#59A7F5] px-4 text-xs font-bold text-white"><Printer size={14}/> چاپ گزارش</button>
      </div>
      <div className="print-surface insurance-submission-print space-y-0">
        {pages.map((rows, pageIndex) => (
          <section key={pageIndex} className="insurance-submission-paper mx-auto mb-4 w-full bg-white p-4 text-black" dir="rtl">
            <div className="mb-2 flex items-center justify-between text-[10px]">
              <span>شماره صفحه: {toPersianDigits(pageIndex + 1)}</span>
              <span>{clinicIdentity.name}</span>
            </div>
            <h2 className="mb-3 border border-black p-2 text-center text-sm font-bold">آمار صورتحساب‌های ارسال‌شده بیمه‌ها ـ مطب دکتر سعادت</h2>
            <div className="mb-2 flex justify-between text-[9px]">
              <span>بیمه: {batch.insurerName}</span><span>شماره ارسال: {batch.batchNo}</span><span>تاریخ ارسال: {toPersianDigits(batch.date)}</span>
            </div>
            <table className="w-full table-fixed border-collapse text-center text-[8px] leading-5">
              <colgroup>{['4%','8%','8%','13%','10%','9%','9%','10%','9%','10%','10%'].map((width, i) => <col key={i} style={{width}} />)}</colgroup>
              <thead><tr className="bg-gray-100">
                {['ردیف','نام پزشک','نام بیمه','نام و نام خانوادگی','شماره معرفی‌نامه','تاریخ پذیرش','تاریخ ترخیص','مبلغ کل','درصد / فرانشیز','سهم بیمه','امضا'].map((label) => <th key={label} className="border border-black px-1 py-1 font-bold">{label}</th>)}
              </tr></thead>
              <tbody>
                {rows.map((row, index) => <tr key={row.claim.id}>
                  <td className="border border-black px-1">{toPersianDigits(pageIndex * 10 + index + 1)}</td>
                  <td className="border border-black px-1">{row.doctorName}</td>
                  <td className="border border-black px-1">{row.claim.insurerName || batch.insurerName}</td>
                  <td className="border border-black px-1">{row.patientName}</td>
                  <td className="border border-black px-1">{toPersianDigits(row.claim.letterOfIntroNumber || '—')}</td>
                  <td className="border border-black px-1">{toPersianDigits(row.admissionDate)}</td>
                  <td className="border border-black px-1">
                    <label className="no-print block"><input aria-label="تاریخ ترخیص" value={dischargeDates[row.claim.id] || ''} onChange={(event) => updateDischargeDate(row.claim.id, event.target.value)} placeholder="۱۴۰۵/۰۱/۰۱" className="w-full border-0 bg-transparent text-center text-[8px] outline-none"/></label>
                    <span className="hidden print:block print-only">{toPersianDigits(dischargeDates[row.claim.id] || '—')}</span>
                  </td>
                  <td className="border border-black px-1">{toPersianDigits(formatToman(row.gross))}</td>
                  <td className="border border-black px-1">{row.franchise}</td>
                  <td className="border border-black px-1">{toPersianDigits(formatToman(row.insurerShare))}</td>
                  <td className="border border-black px-1">&nbsp;</td>
                </tr>)}
                {rows.length < 10 && Array.from({length: 10 - rows.length}, (_, index) => <tr key={'empty-' + index}>{Array.from({length: 11}, (_, cell) => <td key={cell} className="h-7 border border-black">&nbsp;</td>)}</tr>)}
              </tbody>
            </table>
            <div className="mt-2 flex justify-between text-[8px]"><span>ثبت‌کننده ارسال: {batch.submittedBy}</span><span>مهر و امضا</span></div>
          </section>
        ))}
      </div>
      <style>{`@media print { @page { size: 11in 8.5in landscape; margin: 0.43in 0.39in; } .insurance-submission-paper { break-after: page; page-break-after: always; padding: 0 !important; margin: 0 !important; } .insurance-submission-paper:last-child { break-after: auto; page-break-after: auto; } }`}</style>
    </div>
  );
};
