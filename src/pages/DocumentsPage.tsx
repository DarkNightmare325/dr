/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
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
import { toPersianDigits, toEnglishDigits, formatToman, getCurrentJalaliDate, maskIranianNationalId } from '../utils/jalali';
import { canPrintDocumentTemplate, hasPermission } from '../utils/authorization';

export const DocumentsPage: React.FC = () => {
  const { activePatient, setActivePatient, searchPatient, treatments, clinicIdentity, claims, appointments, currentUser } = useClinic();
  const canPrintTreatment = canPrintDocumentTemplate(currentUser, 'treatment_sheet');
  const canPrintInsurance = canPrintDocumentTemplate(currentUser, 'insurance_list');
  const canPrintAppointment = canPrintDocumentTemplate(currentUser, 'appointment_card');
  const canViewFullNationalId = hasPermission(currentUser, 'view_all_patients');
  const [selectedTemplate, setSelectedTemplate] = useState<'treatment_sheet' | 'insurance_list' | 'appointment_card'>(() =>
    canPrintTreatment ? 'treatment_sheet' : canPrintAppointment ? 'appointment_card' : 'insurance_list'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [searchError, setSearchError] = useState('');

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
            صدور برگه شرح درمان (ریز خدمات)، لیست ارسال به بیمه و کارت نوبت بیمار
          </p>
        </div>

        <button
          onClick={() => window.print()}
          className="h-10 px-5 rounded-xl bg-[#8B5CF6] hover:bg-[#9B70FA] text-white text-xs font-bold flex items-center gap-2 shadow-md shadow-[#8B5CF6]/20 transition-all cursor-pointer"
        >
          <Printer size={16} />
          <span>چاپ سند فعلی (A4)</span>
        </button>
      </div>

      {/* Template Selector & Patient Search Bar */}
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2">
          <span className="text-[#85869A]">قالب سند:</span>
          <div className="flex gap-1.5">
            {canPrintTreatment && (
              <button
                onClick={() => setSelectedTemplate('treatment_sheet')}
                className={`px-3 py-1.5 rounded-xl font-medium transition-colors ${
                  selectedTemplate === 'treatment_sheet'
                    ? 'bg-[#352746] text-[#8B5CF6] font-bold border border-[#8B5CF6]/40'
                    : 'bg-[#343644] text-[#B9B8C8]'
                }`}
              >
                شرح درمان (ریز خدمات پزشکی)
              </button>
            )}
            {canPrintInsurance && (
              <button
                onClick={() => setSelectedTemplate('insurance_list')}
                className={`px-3 py-1.5 rounded-xl font-medium transition-colors ${
                  selectedTemplate === 'insurance_list'
                    ? 'bg-[#352746] text-[#8B5CF6] font-bold border border-[#8B5CF6]/40'
                    : 'bg-[#343644] text-[#B9B8C8]'
                }`}
              >
                لیست بیماران ارسالی به بیمه
              </button>
            )}
            {canPrintAppointment && (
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

        {selectedTemplate !== 'insurance_list' && (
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
        {selectedTemplate !== 'insurance_list' && !activePatient ? (
          <div className="w-full max-w-3xl rounded-2xl border border-dashed border-[#55586A] bg-[#242631] p-10 text-center space-y-3">
            <FileText size={32} className="mx-auto text-[#8B5CF6]" />
            <h3 className="text-sm font-bold text-[#F4F3F8]">ابتدا پرونده بیمار را انتخاب کنید</h3>
            <p className="text-xs text-[#B9B8C8]">برای جلوگیری از نمایش اطلاعات نمونه یا بیمار اشتباه، پیش‌نمایش اسناد درمان و کارت نوبت فقط پس از انتخاب پرونده نمایش داده می‌شود.</p>
          </div>
        ) : null}
        {/* TEMPLATE 1: TREATMENT SHEET */}
        {selectedTemplate === 'treatment_sheet' && canPrintTreatment && activePatient && (
          <div className="w-full max-w-3xl bg-white text-slate-900 rounded-2xl p-8 shadow-2xl space-y-6 font-sans">
            {/* Letterhead Header */}
            <div className="flex items-center justify-between pb-4 border-b-2 border-slate-900">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-xl bg-purple-100 border border-purple-300 flex items-center justify-center text-purple-700 font-bold text-xl">
                  DS
                </div>
                <div>
                  <h3 className="font-extrabold text-lg text-slate-900">{clinicIdentity.name}</h3>
                  <p className="text-xs text-slate-600">{clinicIdentity.subtitle}</p>
                  <p className="text-[11px] text-slate-500">{clinicIdentity.licenseNumber}</p>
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
                  #{toPersianDigits(activePatient.fileNumber)}
                </div>
              </div>
              <div>
                <span className="text-slate-500">کد ملی بیمار:</span>
                <div className="font-bold tabular-nums text-slate-900 mt-0.5">
                  {canViewFullNationalId ? toPersianDigits(activePatient.nationalId) : (activePatient.nationalId ? `${toPersianDigits(activePatient.nationalId.slice(0, 3))}****${toPersianDigits(activePatient.nationalId.slice(-3))}` : '***')}
                </div>
              </div>
              <div>
                <span className="text-slate-500">پوشش بیمه:</span>
                <div className="font-bold text-slate-900 mt-0.5">
                  {activePatient.insuranceType || 'آزاد'}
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
                    <th className="p-2 border border-slate-300">سطوح</th>
                    <th className="p-2 border border-slate-300">شرح کامل درمان دندان‌پزشکی</th>
                    <th className="p-2 border border-slate-300">تعرفه مصوب</th>
                    <th className="p-2 border border-slate-300">سهم بیمه</th>
                    <th className="p-2 border border-slate-300">سهم بیمار</th>
                  </tr>
                </thead>
                <tbody>
                  {patientTreatments.length === 0 && (
                    <tr>
                      <td colSpan={8} className="p-6 border border-slate-300 text-center text-slate-500">
                        برای این بیمار هنوز درمانی ثبت نشده است.
                      </td>
                    </tr>
                  )}
                  {patientTreatments.map((t, index) => (
                    <tr key={t.id} className="border border-slate-300">
                      <td className="p-2 border border-slate-300 tabular-nums text-center">{toPersianDigits(index + 1)}</td>
                      <td className="p-2 border border-slate-300 tabular-nums">{toPersianDigits(t.dateJalali)}</td>
                      <td className="p-2 border border-slate-300 tabular-nums font-bold text-center">#{toPersianDigits(t.toothNumber)}</td>
                      <td className="p-2 border border-slate-300 text-center">{t.surfaces ? t.surfaces.join('') : '—'}</td>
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

        {/* TEMPLATE 2: INSURANCE LIST */}
        {selectedTemplate === 'insurance_list' && canPrintInsurance && (
          <div className="w-full max-w-3xl bg-white text-slate-900 rounded-2xl p-8 shadow-2xl space-y-6 font-sans">
            <div className="flex items-center justify-between pb-4 border-b-2 border-slate-900">
              <div>
                <h3 className="font-extrabold text-base text-slate-900">{clinicIdentity.name}</h3>
                <p className="text-xs text-slate-600">فهرست بیماران و خدمات ارسالی به بیمه درمان</p>
              </div>
              <div className="text-left text-xs text-slate-600">
                <div>تاریخ صورتجلسه: <span className="font-bold tabular-nums">{getCurrentJalaliDate()}</span></div>
                <div>شناسه نظام پزشکی: <span className="font-mono">{clinicIdentity.licenseNumber || '—'}</span></div>
              </div>
            </div>

            <div className="overflow-x-auto text-xs">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-slate-100 border border-slate-300 text-slate-700">
                    <th className="p-2 border border-slate-300">ردیف</th>
                    <th className="p-2 border border-slate-300">شماره پرونده</th>
                    <th className="p-2 border border-slate-300">نام بیمار</th>
                    <th className="p-2 border border-slate-300">کد ملی</th>
                    <th className="p-2 border border-slate-300">شرکت بیمه</th>
                    <th className="p-2 border border-slate-300">شرح خدمت</th>
                    <th className="p-2 border border-slate-300">سهم درخواستی بیمه</th>
                  </tr>
                </thead>
                <tbody>
                  {claims.filter((claim) => claim.submissionStatus === 'submitted').length === 0 && (
                    <tr>
                      <td colSpan={7} className="p-6 border border-slate-300 text-center text-slate-500">
                        پرونده‌ای برای ارسال به بیمه ثبت نشده است.
                      </td>
                    </tr>
                  )}
                  {claims.filter((claim) => claim.submissionStatus === 'submitted').map((c, i) => (
                    <tr key={c.id} className="border border-slate-300">
                      <td className="p-2 border border-slate-300 tabular-nums text-center">{toPersianDigits(i + 1)}</td>
                      <td className="p-2 border border-slate-300 tabular-nums font-bold">#{toPersianDigits(c.fileNumber)}</td>
                      <td className="p-2 border border-slate-300 font-bold">{c.patientName}</td>
                      <td className="p-2 border border-slate-300 tabular-nums">{canViewFullNationalId ? toPersianDigits(c.patientNationalId || '—') : toPersianDigits(maskIranianNationalId(c.patientNationalId))}</td>
                      <td className="p-2 border border-slate-300">{c.insurerName}</td>
                      <td className="p-2 border border-slate-300">{c.serviceName}</td>
                      <td className="p-2 border border-slate-300 tabular-nums font-bold text-emerald-800">{formatToman(c.claimedAmount)} ریال</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="pt-6 flex justify-between items-center text-xs">
              <span>تأیید کننده اسناد: حسابداری کلینیک</span>
              <div className="text-center font-bold">مهر و امضای مدیریت مطب</div>
            </div>
          </div>
        )}

        {/* TEMPLATE 3: APPOINTMENT CARD */}
        {selectedTemplate === 'appointment_card' && canPrintAppointment && activePatient && (
          <div className="w-full max-w-md bg-white text-slate-900 rounded-3xl p-6 shadow-2xl space-y-4 font-sans border-2 border-purple-300">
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
