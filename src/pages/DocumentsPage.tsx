/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { printElement } from '../utils/printing';
import {
  Printer,
  FileText,
  FileCheck,
  Calendar,
  Search,
  Check,
  RotateCcw,
} from 'lucide-react';
import { useClinic } from '../context/ClinicContext';
import { ToothNumberDisplay } from '../components/dental/ToothNumberDisplay';
import { toPersianDigits, toEnglishDigits, formatToman, getCurrentJalaliDate, maskIranianNationalId } from '../utils/jalali';
import { canPrintDocumentTemplate, canViewDocumentTemplate, hasPermission } from '../utils/authorization';

export const DocumentsPage: React.FC = () => {
  const { activePatient, setActivePatient, activeReferralLetterId, searchPatient, patients, treatments, clinicIdentity, claims, appointments, insurers, currentUser } = useClinic();
  const canPrintTreatment = canPrintDocumentTemplate(currentUser, 'treatment_sheet');
  const canPrintInsuranceReport = canPrintDocumentTemplate(currentUser, 'insurance_list');
  const canPrintOfficialInsurance = canPrintDocumentTemplate(currentUser, 'insurance_report_form');
  const canPrintAppointment = canPrintDocumentTemplate(currentUser, 'appointment_card');
  const canViewTreatmentSheet = canViewDocumentTemplate(currentUser, 'treatment_sheet');
  const canViewInsuranceReport = canViewDocumentTemplate(currentUser, 'insurance_list');
  const canViewOfficialInsurance = canViewDocumentTemplate(currentUser, 'insurance_report_form');
  const canViewAppointment = canViewDocumentTemplate(currentUser, 'appointment_card');
  const canViewAnyPatientDocument = canViewTreatmentSheet || canViewOfficialInsurance || canViewAppointment;
  const canViewAnyDocument = canViewAnyPatientDocument || canViewInsuranceReport;
  const canViewFullNationalId = hasPermission(currentUser, 'view_national_id');
  const [selectedTemplate, setSelectedTemplate] = useState<'treatment_sheet' | 'insurance_service_sheet' | 'insurance_report_form' | 'insurance_list' | 'appointment_card'>(() =>
    canViewInsuranceReport ? 'insurance_list' : canViewOfficialInsurance ? 'insurance_report_form' : canViewAppointment ? 'appointment_card' : canViewTreatmentSheet ? 'treatment_sheet' : 'insurance_report_form'
  );
  const [selectedInsurerId, setSelectedInsurerId] = useState('');
  const latestReferralLetter = activePatient?.referralLetters?.[(activePatient.referralLetters?.length ?? 0) - 1];
  const selectedReferralLetter = activePatient?.referralLetters?.find((letter) => letter.id === activeReferralLetterId) || latestReferralLetter;
  useEffect(() => {
    if (selectedReferralLetter?.insurerId && canViewOfficialInsurance) {
      setSelectedInsurerId(selectedReferralLetter.insurerId);
      setSelectedTemplate('insurance_report_form');
    }
  }, [activePatient?.id, selectedReferralLetter?.id]);
  const selectedInsurer = selectedInsurerId === 'free' || selectedInsurerId === 'all' ? undefined : insurers.find((insurer) => insurer.id === selectedInsurerId) || insurers.find((insurer) => insurer.isActive) || insurers[0];
  const [searchQuery, setSearchQuery] = useState('');
  const [searchError, setSearchError] = useState('');
  const canPrintSelectedTemplate = selectedTemplate === 'insurance_report_form'
    ? canPrintOfficialInsurance && Boolean(activePatient)
    : selectedTemplate === 'insurance_service_sheet'
      ? canPrintOfficialInsurance && Boolean(activePatient)
      : selectedTemplate === 'insurance_list'
        ? canPrintInsuranceReport
        : selectedTemplate === 'appointment_card'
          ? canPrintAppointment && Boolean(activePatient)
          : canPrintTreatment && Boolean(activePatient);

  const handleSearch = () => {
    setSearchError('');
    if (!searchQuery.trim()) {
      setActivePatient(null);
      setSearchError('لطفاً شماره پرونده یا کد ملی را وارد کنید.');
      return;
    }
    const res = searchPatient(searchQuery);
    if (res.found && res.patient) {
      setActivePatient(res.patient);
    } else {
      setActivePatient(null);
      setSearchError(res.error || 'پرونده بیمار یافت نشد.');
    }
  };

  const patientTreatments = activePatient
    ? treatments.filter((t) => t.fileNumber === activePatient.fileNumber)
    : [];
  const patientPerformedTreatments = patientTreatments.filter((treatment) => treatment.serviceRole !== 'insurance_claim');
  const patientInsuranceTreatments = patientTreatments.filter((treatment) => treatment.serviceRole === 'insurance_claim' || (treatment.serviceRole !== 'performed' && (Boolean(treatment.insurerId) || treatment.insuranceShare > 0)));
  // Insurer form: only the latest referral. "All" mode: every performed service except insurance-only entries.
  const insuranceReportTreatments = patientTreatments.filter((treatment) =>
    treatment.serviceRole !== 'insurance_claim' &&
    (selectedInsurerId === 'all'
      ? !treatment.isInsuranceOnly
      : selectedInsurerId === 'free'
        ? !treatment.insurerId
        : Boolean(selectedInsurer && selectedReferralLetter &&
            selectedReferralLetter.insurerId === selectedInsurer.id &&
            treatment.insurerId === selectedInsurer.id &&
            treatment.referralLetterId === selectedReferralLetter.id))
  );
  const insuranceReportServiceName = (treatment: (typeof patientTreatments)[number]) =>
    treatment.insuranceClaimServiceName ||
    patientTreatments.find((row) => row.serviceRole === 'insurance_claim' && row.parentTreatmentId === treatment.id)?.serviceName ||
    treatment.serviceName;
  const insuranceReportTotals = insuranceReportTreatments.reduce((a, t) => ({ gross: a.gross + (t.grossAmount || 0), patient: a.patient + (t.patientShare || 0), insurance: a.insurance + (t.insuranceShare || 0) }), { gross: 0, patient: 0, insurance: 0 });
  const insuranceFranchisePercentages = [...new Set(insuranceReportTreatments
    .map((treatment) => treatment.franchisePercent)
    .filter((value): value is number => typeof value === 'number'))];
  const insuranceFranchiseLabel = selectedInsurer
    ? selectedReferralLetter?.insurerId === selectedInsurer.id && typeof selectedReferralLetter.franchisePercent === 'number'
      ? `${toPersianDigits(selectedReferralLetter.franchisePercent)}٪`
      : '—'
    : insuranceFranchisePercentages.length === 1
      ? `${toPersianDigits(insuranceFranchisePercentages[0])}٪`
      : insuranceFranchisePercentages.length > 1 ? 'متغیر' : '—';
  const effectiveReportInsurerId = selectedInsurerId && selectedInsurerId !== 'all' && selectedInsurerId !== 'free'
    ? selectedInsurerId
    : selectedInsurer?.id;
  const submittedInsurerClaims = claims.filter((claim) =>
    claim.submissionStatus === 'submitted' &&
    (selectedInsurerId === 'all' || (selectedInsurerId !== 'free' && claim.insurerId === effectiveReportInsurerId))
  );
  const groupedSubmittedClaims = new Map<string, typeof submittedInsurerClaims>();
  submittedInsurerClaims.forEach((claim) => {
    const key = `${claim.fileNumber}:${claim.referralLetterId || claim.letterOfIntroNumber || 'no-referral'}:${claim.insurerId}`;
    const group = groupedSubmittedClaims.get(key) || [];
    group.push(claim);
    groupedSubmittedClaims.set(key, group);
  });
  const submittedInsuranceReportGroups = [...groupedSubmittedClaims.entries()].map(([key, groupClaims]) => {
    const first = groupClaims[0];
    const patient = patients.find((item) => item.fileNumber === first.fileNumber);
    const insurer = insurers.find((item) => item.id === first.insurerId);
    const referralLetters = patient?.referralLetters || [];
    const referral = referralLetters.find((item) => item.id === first.referralLetterId) ||
      referralLetters[referralLetters.length - 1];
    const rows = groupClaims.map((claim) => {
      const treatment = treatments.find((item) => item.id === claim.treatmentId);
      const grossAmount = Number.isFinite(treatment?.grossAmount) ? Math.max(0, treatment!.grossAmount) : Math.max(0, claim.claimedAmount || 0);
      const insuranceAmount = Number.isFinite(treatment?.insuranceShare)
        ? Math.max(0, treatment!.insuranceShare)
        : Math.max(0, claim.expectedInsuranceAmount ?? claim.claimedAmount ?? 0);
      const patientAmount = Number.isFinite(treatment?.patientShare)
        ? Math.max(0, treatment!.patientShare)
        : Math.max(0, grossAmount - insuranceAmount);
      return { claim, treatment, grossAmount, insuranceAmount, patientAmount };
    });
    const franchiseValues = [...new Set(rows
      .map((row) => row.treatment?.franchisePercent)
      .filter((value): value is number => typeof value === 'number' && Number.isFinite(value)))];
    const franchisePercent = typeof referral?.franchisePercent === 'number'
      ? referral.franchisePercent
      : franchiseValues.length === 1 ? franchiseValues[0] : null;
    const totals = rows.reduce((sum, row) => ({
      gross: sum.gross + row.grossAmount,
      patient: sum.patient + row.patientAmount,
      insurance: sum.insurance + row.insuranceAmount,
    }), { gross: 0, patient: 0, insurance: 0 });
    return {
      key, first, patient, insurer, referral, rows, totals,
      franchiseLabel: franchisePercent == null ? '—' : `${toPersianDigits(franchisePercent)}٪`,
      patientName: first.patientName || (patient ? `${patient.firstName} ${patient.lastName}` : '—'),
      nationalId: first.patientNationalId || patient?.nationalId || '—',
      phone: first.patientPhone || patient?.mobile || patient?.phone || '—',
      primaryInsuredName: patient?.organizationName || '—',
      insurerName: first.insurerName || insurer?.name || '—',
      coverageCap: insurer?.capAmount,
      referralNumber: first.letterOfIntroNumber || referral?.number || '—',
    };
  }).sort((left, right) => left.first.fileNumber - right.first.fileNumber ||
    String(left.referralNumber).localeCompare(String(right.referralNumber), 'fa'));

  const patientAppointments = activePatient
    ? appointments.filter((a) => a.fileNumber === activePatient.fileNumber)
    : [];
  const todayKey = toEnglishDigits(getCurrentJalaliDate());
  const nextPatientAppointment = [...patientAppointments]
    .filter((appointment) =>
      appointment.status !== 'cancelled' &&
      appointment.status !== 'done' &&
      toEnglishDigits(appointment.dateJalali) >= todayKey
    )
    .sort((left, right) =>
      `${toEnglishDigits(left.dateJalali)} ${toEnglishDigits(left.time)}`.localeCompare(
        `${toEnglishDigits(right.dateJalali)} ${toEnglishDigits(right.time)}`
      )
    )[0];

  return (
    <div className="space-y-4">
      {/* Top Header */}
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-[#F4F3F8]">اسناد رسمی و قالب‌های چاپی کلینیک</h2>
          <p className="text-xs text-[#B9B8C8]">
            گزارش ارسال‌شده به بیمه، فرم رسمی بیمه و کارت یادآور نوبت
          </p>
        </div>

        {canPrintSelectedTemplate && <button
          onClick={() => printElement('.print-surface')}
          disabled={selectedTemplate === 'insurance_list' && submittedInsuranceReportGroups.length === 0}
          className="h-10 px-5 rounded-xl bg-[#8B5CF6] hover:bg-[#9B70FA] disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center gap-2 shadow-md shadow-[#8B5CF6]/20 transition-all cursor-pointer"
        >
          <Printer size={16} />
          <span>چاپ سند فعلی (A4)</span>
        </button>}
      </div>

      {!canViewAnyDocument && (
        <div className="rounded-2xl border border-dashed border-[#55586A] bg-[#242631] p-8 text-center text-xs text-[#B9B8C8]">
          برای پیش‌نمایش سند، علاوه بر دسترسی مشاهده اسناد، مجوز مشاهده اطلاعات مرتبط با همان سند نیز لازم است.
        </div>
      )}

      {/* Template Selector & Patient Search Bar */}
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2">
          <span className="text-[#85869A]">قالب سند:</span>
          <div className="flex gap-1.5">
            {canViewTreatmentSheet && (
              <button
                onClick={() => setSelectedTemplate('treatment_sheet')}
                className={`px-3 py-1.5 rounded-xl font-medium transition-colors ${
                  selectedTemplate === 'treatment_sheet'
                    ? 'bg-[#352746] text-[#8B5CF6] font-bold border border-[#8B5CF6]/40'
                    : 'bg-[#343644] text-[#B9B8C8]'
                }`}
              >
                برگه سوابق درمان
              </button>
            )}
            {canViewOfficialInsurance && (
              <button
                onClick={() => setSelectedTemplate('insurance_report_form')}
                className={`px-3 py-1.5 rounded-xl font-medium transition-colors ${
                  selectedTemplate === 'insurance_report_form'
                    ? 'bg-[#352746] text-[#8B5CF6] font-bold border border-[#8B5CF6]/40'
                    : 'bg-[#343644] text-[#B9B8C8]'
                }`}
              >
                فرم رسمی بیمه (معرفی‌نامه)
              </button>
            )}
            {canViewInsuranceReport && (
              <button
                onClick={() => setSelectedTemplate('insurance_list')}
                className={`px-3 py-1.5 rounded-xl font-medium transition-colors ${
                  selectedTemplate === 'insurance_list'
                    ? 'bg-[#352746] text-[#8B5CF6] font-bold border border-[#8B5CF6]/40'
                    : 'bg-[#343644] text-[#B9B8C8]'
                }`}
              >
                گزارش ارسال‌های بیمه
              </button>
            )}
            {canViewAppointment && (
              <button
                onClick={() => setSelectedTemplate('appointment_card')}
                className={`px-3 py-1.5 rounded-xl font-medium transition-colors ${
                  selectedTemplate === 'appointment_card'
                    ? 'bg-[#352746] text-[#8B5CF6] font-bold border border-[#8B5CF6]/40'
                    : 'bg-[#343644] text-[#B9B8C8]'
                }`}
              >
                کارت یادآوری نوبت بیمار
              </button>
            )}
          </div>
        </div>

        {((selectedTemplate === 'insurance_list' && canViewInsuranceReport) || (selectedTemplate === 'insurance_report_form' && canViewOfficialInsurance)) && (
          <label className="flex items-center gap-2 text-[#B9B8C8]">
            شرکت بیمه برای چاپ
            <select value={selectedInsurerId || selectedInsurer?.id || ''} onChange={(event) => setSelectedInsurerId(event.target.value)} className="h-9 min-w-[180px] rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-xs text-[#F4F3F8]">
              {insurers.map((insurer) => <option key={insurer.id} value={insurer.id}>{insurer.name}{!insurer.isActive ? ' (غیرفعال / سوابق)' : ''}</option>)}
              <option value="free">تعرفه آزاد</option>
              <option value="all">تمام خدمات (به‌جز خدمات بیمه‌ای خاص)</option>
            </select>
          </label>
        )}
        {selectedTemplate !== 'insurance_list' && canViewAnyPatientDocument && (
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setActivePatient(null); setSearchError(''); }}
              onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
              placeholder="شماره پرونده یا کد ملی..."
              className="w-48 h-9 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
            />
            <button
              onClick={handleSearch}
              className="h-9 px-3.5 bg-[#8B5CF6] hover:bg-[#9B70FA] text-white text-xs font-semibold rounded-xl shrink-0"
            >
              بارگذاری
            </button>
          </div>
        )}
      </div>

      {searchError && (
        <div className="p-3 rounded-xl bg-[#EF5B6B]/15 text-[#EF5B6B] text-xs">
          {searchError}
        </div>
      )}

      {/* ===================== DOCUMENT PREVIEW (Styled as authentic Iranian medical paper) ===================== */}
      <div className="bg-[#171821] p-6 rounded-2xl flex justify-center">
        {canViewAnyPatientDocument && selectedTemplate !== 'insurance_list' && !activePatient ? (
          <div className="w-full max-w-3xl rounded-2xl border border-dashed border-[#55586A] bg-[#242631] p-10 text-center space-y-3">
            <FileText size={32} className="mx-auto text-[#8B5CF6]" />
            <h3 className="text-sm font-bold text-[#F4F3F8]">ابتدا پرونده بیمار را انتخاب کنید</h3>
            <p className="text-xs text-[#B9B8C8]">برای جلوگیری از نمایش اطلاعات نمونه یا بیمار اشتباه، پیش‌نمایش اسناد درمان و کارت نوبت فقط پس از انتخاب پرونده نمایش داده می‌شود.</p>
          </div>
        ) : null}
        {/* TEMPLATE 1: TREATMENT SHEET */}
        {selectedTemplate === 'treatment_sheet' && canViewTreatmentSheet && activePatient && (
          <div className="print-surface w-full max-w-3xl bg-white text-slate-900 rounded-2xl p-8 shadow-2xl space-y-6 font-sans">
            {/* Letterhead Header */}
            <div className="flex items-center justify-between pb-4 border-b-2 border-slate-900">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-xl bg-purple-100 border border-purple-300 flex items-center justify-center text-purple-700 font-bold text-xl">
                  DS
                </div>
                <div>
                  <h3 className="font-extrabold text-lg text-slate-900">{clinicIdentity.name}</h3>
                  <p className="text-xs text-slate-600">{clinicIdentity.subtitle}</p>
                  <p className="text-[11px] text-slate-500">نظام پزشکی: {clinicIdentity.licenseNumber || '—'}</p>
                </div>
              </div>
              <div className="text-left text-xs text-slate-600 space-y-1">
                <div>تاریخ صدور: <span className="font-bold tabular-nums">{getCurrentJalaliDate()}</span></div>
                <div>شماره سند: <span className="font-bold tabular-nums">پس از ثبت در سامانه صادر می‌شود</span></div>
                <div>پیوست: <span className="font-bold">ندارد</span></div>
              </div>
            </div>

            {/* Document Title */}
            <div className="text-center">
              <h2 className="text-base font-bold underline underline-offset-8">
                برگه شرح خدمات و ریز درمان‌های دندان‌پزشکی (گواهی پزشک معالج)
              </h2>
            </div>

            {/* Patient Header Box */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
              <div>
                <span className="text-slate-500">نام و نام خانوادگی:</span>
                <div className="font-bold text-slate-900 mt-0.5">
                  {`${activePatient.firstName} ${activePatient.lastName}`}
                </div>
              </div>
              <div>
                <span className="text-slate-500">شماره پرونده:</span>
                <div className="font-bold tabular-nums text-purple-800 mt-0.5">
                  {toPersianDigits(activePatient.fileNumber)}
                </div>
              </div>
              <div>
                <span className="text-slate-500">کد ملی بیمار:</span>
                <div className="font-bold tabular-nums text-slate-900 mt-0.5">
                  {canViewFullNationalId ? toPersianDigits(activePatient.nationalId) : toPersianDigits(maskIranianNationalId(activePatient.nationalId))}
                </div>
              </div>
            </div>

            {/* Treatments Table */}
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-slate-100 border border-slate-300 text-slate-700">
                    <th className="p-2 border border-slate-300">ردیف</th>
                    <th className="p-2 border border-slate-300">تاریخ درمان</th>
                    <th className="p-2 border border-slate-300">شماره دندان</th>
                    <th className="p-2 border border-slate-300">شرح کامل درمان دندان‌پزشکی</th>
                    <th className="p-2 border border-slate-300">تعرفه مصوب</th>
                    <th className="p-2 border border-slate-300">سهم بیمه</th>
                    <th className="p-2 border border-slate-300">سهم بیمار</th>
                  </tr>
                </thead>
                <tbody>
                  {patientPerformedTreatments.length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-6 border border-slate-300 text-center text-slate-500">
                        برای این بیمار هنوز درمانی ثبت نشده است.
                      </td>
                    </tr>
                  )}
                  {patientPerformedTreatments.map((t, index) => (
                    <tr key={t.id} className="border border-slate-300">
                      <td className="p-2 border border-slate-300 tabular-nums text-center">{toPersianDigits(index + 1)}</td>
                      <td className="p-2 border border-slate-300 tabular-nums">{toPersianDigits(t.dateJalali)}</td>
                      <td className="p-2 border border-slate-300 tabular-nums font-bold text-center"><ToothNumberDisplay toothNumber={t.toothNumber} notation={currentUser?.toothNumberDisplay || 'fdi'} /></td>
                      <td className="p-2 border border-slate-300 font-semibold">{t.serviceName}</td>
                      <td className="p-2 border border-slate-300 tabular-nums">{formatToman(t.grossAmount)} ریال</td>
                      <td className="p-2 border border-slate-300 tabular-nums text-blue-700">{formatToman(t.insuranceShare)} ریال</td>
                      <td className="p-2 border border-slate-300 tabular-nums font-bold text-slate-900">{formatToman(t.netPayable)} ریال</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Doctor Confirmation & Stamp */}
            <div className="pt-8 flex justify-between items-end text-xs text-slate-800">
              <div className="text-slate-500 text-[11px]">
                نشانی: {clinicIdentity.address} | تلفن: {clinicIdentity.phone}
              </div>

              <div className="text-center space-y-12">
                <p className="font-bold">مهر و امضای دندان‌پزشک معالج</p>
                <div className="w-32 border-b border-dashed border-slate-400 mx-auto" />
              </div>
            </div>
          </div>
        )}

        {selectedTemplate === 'insurance_report_form' && canViewOfficialInsurance && activePatient && (
          <section className="print-surface insurance-report-paper w-full max-w-[210mm] min-h-[297mm] mx-auto bg-white text-black shadow-2xl p-[8mm] text-[9px] font-sans" dir="rtl">
            <header className="grid grid-cols-[1fr_2fr_1fr] items-center border-b border-black pb-2 mb-2">
              <div className="w-28 h-14 justify-self-start">
                {clinicIdentity.logoDataUrl ? <img src={clinicIdentity.logoDataUrl} alt="لوگوی مطب سعادت" className="max-w-full max-h-full object-contain" /> : <strong>{clinicIdentity.name}</strong>}
              </div>
              <h2 className="text-center text-base font-bold">فرم گزارش خدمات دندانپزشکی</h2>
              <span aria-hidden="true" />
            </header>

            <div className="grid grid-cols-4 border-t border-r border-black text-[8px]">
              {[
                ["نام و نام خانوادگی", `${activePatient.firstName} ${activePatient.lastName}`],
                ["نام بیمه‌شده اصلی", activePatient.organizationName || '—'],
                ["کد ملی بیمار", canViewFullNationalId ? activePatient.nationalId : maskIranianNationalId(activePatient.nationalId)],
                ["نام بیمه‌گذار", selectedInsurerId === 'all' || selectedInsurerId === 'free' ? '—' : selectedInsurer?.name || '—'],
                ["سقف پوشش", selectedInsurerId !== 'free' && selectedInsurer?.capAmount != null ? `${formatToman(selectedInsurer.capAmount)} ریال` : '—'],
                ["نوع تعرفه", selectedInsurerId === 'all' ? 'تمام خدمات' : selectedInsurerId === 'free' ? 'تعرفه آزاد' : 'تعرفه قرارداد'],
                ["شماره تماس بیمار", activePatient.mobile || activePatient.phone || '—'],
                ["فرانشیز", insuranceFranchiseLabel],
                ["شماره سریال معرفی‌نامه", selectedInsurerId === 'all' || selectedInsurerId === 'free'
                  ? '—'
                  : selectedReferralLetter?.insurerId === selectedInsurer?.id ? selectedReferralLetter?.number ?? '—' : '—'],
                ["نام مرکز", clinicIdentity.name],
              ].map(([label, value]) => (
                <div key={label} className="min-h-9 border-l border-b border-black p-2">
                  <span>{label}:</span>
                  <strong className="mt-1 block">{toPersianDigits(value || '—')}</strong>
                </div>
              ))}
            </div>

            <div className="my-2 space-y-1.5 text-[8px] leading-4">
              <p>مقتضی است پس از تطبیق مشخصات نامبرده با مدارک شناسایی معتبر نسبت به پذیرش بیمار اقدام فرمایید.</p>
              <p>لطفاً خدمات ارائه‌شده برای بیمار در جدول زیر درج و مدارک همراه اسناد ارسال شود.</p>
              <p className="font-bold">اسناد بدون امضای بیمار و مهر و امضای پزشک مورد تأیید نمی‌باشد.</p>
            </div>

            <table className="w-full table-fixed border-collapse text-[7px] leading-4">
              <colgroup>
                {[5, 10, 23, 9, 13, 13, 13, 14].map((width, index) => <col key={index} style={{ width: `${width}%` }} />)}
              </colgroup>
              <thead>
                <tr className="bg-gray-200">
                  {['ردیف', 'تاریخ انجام خدمات', 'شرح خدمات ارائه‌شده', 'شماره دندان', 'جمع تعرفه آزاد', 'سهم بیمار (فرانشیز)', 'سهم بیمه‌گر', 'امضای بیمار'].map((label) => (
                    <th key={label} className="border border-black px-1 py-2 text-center font-bold">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {insuranceReportTreatments.map((treatment, index) => (
                  <tr key={treatment.id} className="h-[11mm]">
                    <td className="border border-black p-1 text-center">{toPersianDigits(index + 1)}</td>
                    <td className="border border-black p-1 text-center">{toPersianDigits(treatment.dateJalali)}</td>
                    <td className="border border-black p-1">{insuranceReportServiceName(treatment)}</td>
                    <td className="border border-black p-1 text-center"><ToothNumberDisplay toothNumber={treatment.toothNumber} notation={currentUser?.toothNumberDisplay || 'fdi'} /></td>
                    <td className="border border-black p-1 text-center">{formatToman(treatment.grossAmount)} ریال</td>
                    <td className="border border-black p-1 text-center">{formatToman(treatment.patientShare)} ریال</td>
                    <td className="border border-black p-1 text-center">{formatToman(treatment.insuranceShare)} ریال</td>
                    <td className="border border-black p-1" />
                  </tr>
                ))}
                {insuranceReportTreatments.length < 9 && (
                  <tr>
                    <td colSpan={8} className="border border-black p-1 align-top" style={{
                      height: `${Math.max(18, 105 - insuranceReportTreatments.length * 11)}mm`,
                    }} />
                  </tr>
                )}
                <tr className="h-9 font-bold">
                  <td colSpan={4} className="border border-black p-2">جمع کل:</td>
                  <td className="border border-black p-2 text-center">{formatToman(insuranceReportTotals.gross)} ریال</td>
                  <td className="border border-black p-2 text-center">{formatToman(insuranceReportTotals.patient)} ریال</td>
                  <td className="border border-black p-2 text-center">{formatToman(insuranceReportTotals.insurance)} ریال</td>
                  <td className="border border-black p-2" />
                </tr>
              </tbody>
            </table>

            <div className="relative mt-3 min-h-[43mm] border border-black p-3">
              <strong>توضیحات:</strong>
              <div className="absolute bottom-4 left-4 text-center font-bold leading-6">
                <div>مبلغ مورد تأیید کارشناس بیمه‌گر: ............................</div>
                <div>مهر و امضای کارشناس</div>
              </div>
            </div>
          </section>
        )}
        {/* TEMPLATE 2A: INSURANCE-ONLY TREATMENT DETAILS */}
        {selectedTemplate === 'insurance_service_sheet' && canPrintOfficialInsurance && activePatient && (
          <div className="print-surface w-full max-w-3xl bg-white text-slate-900 rounded-2xl p-8 shadow-2xl space-y-5 font-sans">
            <div className="flex items-center justify-between border-b-2 border-slate-900 pb-4">
              <div>
                <h3 className="font-extrabold text-base">{clinicIdentity.name}</h3>
                <p className="text-xs text-slate-600">ریز خدمات بیمه‌ای بیمار — ویژه مسئول بیمه</p>
              </div>
              <div className="text-left text-xs text-slate-600">تاریخ چاپ: {toPersianDigits(getCurrentJalaliDate())}</div>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
              <div><span className="text-slate-500">بیمار</span><strong className="mt-1 block">{activePatient.firstName} {activePatient.lastName}</strong></div>
              <div><span className="text-slate-500">شماره پرونده</span><strong className="mt-1 block tabular-nums">{toPersianDigits(activePatient.fileNumber)}</strong></div>
            </div>
            <div className="overflow-x-auto text-xs">
              <table className="w-full border-collapse text-right">
                <thead><tr className="bg-slate-100 text-slate-700">
                  <th className="border border-slate-300 p-2">ردیف</th>
                  <th className="border border-slate-300 p-2">تاریخ خدمت</th>
                  <th className="border border-slate-300 p-2">شرکت بیمه</th>
                  <th className="border border-slate-300 p-2">شماره معرفی‌نامه</th>
                  <th className="border border-slate-300 p-2">تاریخ معرفی‌نامه</th>
                  <th className="border border-slate-300 p-2">شماره بیمه‌نامه</th>
                  <th className="border border-slate-300 p-2">شرح خدمت بیمه‌ای</th>
                  <th className="border border-slate-300 p-2">مبنای درج‌شده در سند بیمه (ریال)</th>
                </tr></thead>
                <tbody>
                  {patientInsuranceTreatments.map((treatment, index) => (
                    <tr key={treatment.id}>
                      <td className="border border-slate-300 p-2 text-center tabular-nums">{toPersianDigits(index + 1)}</td>
                      <td className="border border-slate-300 p-2 tabular-nums">{toPersianDigits(treatment.dateJalali)}</td>
                      <td className="border border-slate-300 p-2">{treatment.insuranceName || '—'}</td>
                      <td className="border border-slate-300 p-2 tabular-nums">{treatment.letterOfIntroNumber || '—'}</td>
                      <td className="border border-slate-300 p-2 tabular-nums">{toPersianDigits(treatment.letterOfIntroDateJalali || '—')}</td>
                      <td className="border border-slate-300 p-2 tabular-nums">{treatment.insurancePolicyNumber || '—'}</td>
                      <td className="border border-slate-300 p-2 font-semibold">{treatment.serviceName}</td>
                      <td className="border border-slate-300 p-2 tabular-nums font-bold">{formatToman(treatment.insuranceClaimBaseAmount ?? treatment.insuranceShare)} ریال</td>
                    </tr>
                  ))}
                  {patientInsuranceTreatments.length === 0 && <tr><td colSpan={8} className="border border-slate-300 p-6 text-center text-slate-500">برای این بیمار خدمت بیمه‌ای ثبت نشده است.</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="flex justify-between border-t border-slate-300 pt-4 text-xs"><span>مسئول تهیه فهرست: {currentUser?.fullName || '—'}</span><span>مهر و امضای مسئول بیمه</span></div>
          </div>
        )}

        {/* TEMPLATE 2: INSURANCE LIST */}
        {selectedTemplate === 'insurance_list' && canViewInsuranceReport && (
          <div className="print-surface insurance-report-batch w-full">
            {submittedInsuranceReportGroups.length === 0 ? (
              <div className="w-full max-w-3xl mx-auto bg-white text-slate-700 p-8 text-center rounded-xl">
                برای شرکت بیمه انتخاب‌شده گزارش ارسال‌شده‌ای وجود ندارد.
              </div>
            ) : submittedInsuranceReportGroups.map((group) => (
              <section key={group.key} className="insurance-report-paper w-full max-w-[210mm] min-h-[297mm] mx-auto bg-white text-black p-[8mm] text-[9px] font-sans" dir="rtl">
                <header className="grid grid-cols-[1fr_2fr_1fr] items-center border-b border-black pb-2 mb-2">
                  <div className="w-28 h-14 justify-self-start">
                    {clinicIdentity.logoDataUrl ? <img src={clinicIdentity.logoDataUrl} alt="لوگوی مطب سعادت" className="max-w-full max-h-full object-contain" /> : <strong>{clinicIdentity.name}</strong>}
                  </div>
                  <h2 className="text-center text-base font-bold">فرم گزارش خدمات دندانپزشکی</h2>
                  <span aria-hidden="true" />
                </header>

                <div className="grid grid-cols-4 border-t border-r border-black text-[8px]">
                  {[
                    ["نام و نام خانوادگی", group.patientName],
                    ["نام بیمه‌شده اصلی", group.primaryInsuredName],
                    ["کد ملی بیمار", canViewFullNationalId ? group.nationalId : maskIranianNationalId(group.nationalId)],
                    ["نام بیمه‌گذار", group.insurerName],
                    ["سقف پوشش", group.coverageCap != null ? `${formatToman(group.coverageCap)} ریال` : '—'],
                    ["نوع تعرفه", "تعرفه قرارداد"],
                    ["شماره تماس بیمار", group.phone],
                    ["فرانشیز", group.franchiseLabel],
                    ["شماره سریال معرفی‌نامه", group.referralNumber],
                    ["نام مرکز", clinicIdentity.name],
                  ].map(([label, value]) => (
                    <div key={label} className="min-h-9 border-l border-b border-black p-2">
                      <span>{label}:</span>
                      <strong className="mt-1 block">{toPersianDigits(value || '—')}</strong>
                    </div>
                  ))}
                </div>

                <div className="my-2 space-y-1.5 text-[8px] leading-4">
                  <p>مقتضی است پس از تطبیق مشخصات نامبرده با مدارک شناسایی معتبر نسبت به پذیرش بیمار اقدام فرمایید.</p>
                  <p>لطفاً خدمات ارائه‌شده برای بیمار در جدول زیر درج و مدارک همراه اسناد ارسال شود.</p>
                  <p className="font-bold">اسناد بدون امضای بیمار و مهر و امضای پزشک مورد تأیید نمی‌باشد.</p>
                </div>

                <table className="w-full table-fixed border-collapse text-[7px] leading-4">
                  <colgroup>
                    {[5, 10, 23, 9, 13, 13, 13, 14].map((width, index) => <col key={index} style={{ width: `${width}%` }} />)}
                  </colgroup>
                  <thead>
                    <tr className="bg-gray-200">
                      {['ردیف', 'تاریخ انجام خدمات', 'شرح خدمات ارائه‌شده', 'شماره دندان', 'جمع تعرفه آزاد', 'سهم بیمار (فرانشیز)', 'سهم بیمه‌گر', 'امضای بیمار'].map((label) => (
                        <th key={label} className="border border-black px-1 py-2 text-center font-bold">{label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {group.rows.map((row, index) => (
                      <tr key={row.claim.id} className="h-[11mm]">
                        <td className="border border-black p-1 text-center">{toPersianDigits(index + 1)}</td>
                        <td className="border border-black p-1 text-center">{toPersianDigits(row.treatment?.dateJalali || row.claim.submissionDateJalali || '—')}</td>
                        <td className="border border-black p-1">{row.claim.serviceName}</td>
                        <td className="border border-black p-1 text-center">{row.treatment?.toothNumber != null ? <ToothNumberDisplay toothNumber={row.treatment.toothNumber} notation={currentUser?.toothNumberDisplay || 'fdi'} /> : '—'}</td>
                        <td className="border border-black p-1 text-center">{formatToman(row.grossAmount)} ریال</td>
                        <td className="border border-black p-1 text-center">{formatToman(row.patientAmount)} ریال</td>
                        <td className="border border-black p-1 text-center">{formatToman(row.insuranceAmount)} ریال</td>
                        <td className="border border-black p-1" />
                      </tr>
                    ))}
                    {group.rows.length < 9 && (
                      <tr>
                        <td colSpan={8} className="border border-black p-1 align-top" style={{
                          height: `${Math.max(18, 105 - group.rows.length * 11)}mm`,
                        }} />
                      </tr>
                    )}
                    <tr className="h-9 font-bold">
                      <td colSpan={4} className="border border-black p-2">جمع کل:</td>
                      <td className="border border-black p-2 text-center">{formatToman(group.totals.gross)} ریال</td>
                      <td className="border border-black p-2 text-center">{formatToman(group.totals.patient)} ریال</td>
                      <td className="border border-black p-2 text-center">{formatToman(group.totals.insurance)} ریال</td>
                      <td className="border border-black p-2" />
                    </tr>
                  </tbody>
                </table>

                <div className="relative mt-3 min-h-[43mm] border border-black p-3">
                  <strong>توضیحات:</strong>
                  <div className="absolute bottom-4 left-4 text-center font-bold leading-6">
                    <div>مبلغ مورد تأیید کارشناس بیمه‌گر: ............................</div>
                    <div>مهر و امضای کارشناس</div>
                  </div>
                </div>
              </section>
            ))}
          </div>
        )}
        {/* TEMPLATE 3: APPOINTMENT CARD */}
        {selectedTemplate === 'appointment_card' && canViewAppointment && activePatient && (
          <div className="print-surface w-full max-w-md bg-white text-slate-900 rounded-3xl p-6 shadow-2xl space-y-4 font-sans border-2 border-purple-300">
            <div className="text-center pb-3 border-b border-purple-200">
              <h3 className="font-extrabold text-base text-purple-900">{clinicIdentity.name}</h3>
              <p className="text-xs text-slate-500">کارت یادآوری ویزیت دندان‌پزشکی</p>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between p-2 rounded-xl bg-purple-50">
                <span className="text-slate-500">نام بیمار:</span>
                <span className="font-bold text-slate-900">
                  {`${activePatient.firstName} ${activePatient.lastName}`}
                </span>
              </div>
              <div className="flex justify-between p-2 rounded-xl bg-purple-50">
                <span className="text-slate-500">دندان‌پزشک معالج:</span>
                <span className="font-bold text-purple-800">
                  {nextPatientAppointment?.doctorName || 'نوبت آینده‌ای ثبت نشده'}
                </span>
              </div>
              <div className="flex justify-between p-2 rounded-xl bg-purple-50">
                <span className="text-slate-500">تاریخ مراجعه:</span>
                <span className="font-bold text-slate-900 tabular-nums">
                  {toPersianDigits(nextPatientAppointment?.dateJalali || '—')}
                </span>
              </div>
              <div className="flex justify-between p-2 rounded-xl bg-purple-50">
                <span className="text-slate-500">ساعت حضور در مطب:</span>
                <span className="font-bold text-emerald-700 text-sm tabular-nums">
                  {toPersianDigits(nextPatientAppointment?.time || '—')}
                </span>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
              نکته: لطفاً ۱۵ دقیقه پیش از زمان نوبت در مطب حضور داشته باشید. در صورت انصراف، حداقل ۲۴ ساعت قبل با پذیرش تماس بگیرید.
            </div>

            <div className="text-center pt-2 text-[10px] text-slate-500">
              تلفن نوبت‌دهی: {clinicIdentity.phone}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
