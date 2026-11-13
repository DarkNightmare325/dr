/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Sparkles,
  Search,
  Check,
  AlertTriangle,
  User,
  Shield,
  FileText,
  RotateCcw,
  Plus,
} from 'lucide-react';
import { useClinic } from '../context/ClinicContext';
import { DentalChart } from '../components/dental/DentalChart';
import { toPersianDigits, formatToman, formatCurrencyWithCommas, parseCurrencyNumber, getCurrentJalaliDate, getCurrentTehranTime } from '../utils/jalali';
import { Patient, TariffItem } from '../types';
import { normalizeTariffServiceCode } from '../utils/financialValidation';
import { canManageHiddenTreatments, hasPermission } from '../utils/authorization';
import { isWorkDayOpenForDate } from '../utils/workDay';

export const TreatmentsPage: React.FC = () => {
  const {
    activePatient,
    setActivePatient,
    searchPatients,
    treatments,
    addTreatment,
    staffList,
    insurers,
    tariffs,
    logAuditEvent,
    workDay,
    currentUser,
  } = useClinic();

  const canViewFinancialBalance = hasPermission(currentUser, 'view_financial_balance');
  const isCurrentWorkDayOpen = isWorkDayOpenForDate(workDay, getCurrentJalaliDate());

  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupError, setLookupError] = useState('');
  const [lookupResults, setLookupResults] = useState<Patient[]>([]);

  // Selected tooth
  const [selectedTooth, setSelectedTooth] = useState<number | null>(null);

  // Doctors & Assistants
  const doctors = staffList.filter((s) => s.role === 'doctor' && s.status === 'active');
  const assistants = staffList.filter((s) => s.role === 'assistant' && s.status === 'active');

  // Treatment Form state (starts blank per Rule 12.1)
  const [selectedInsurerId, setSelectedInsurerId] = useState('');
  const [selectedTariffId, setSelectedTariffId] = useState('');
  const [letterOfIntroNumber, setLetterOfIntroNumber] = useState('');
  const [letterOfIntroDateJalali, setLetterOfIntroDateJalali] = useState('');
  const [insurancePolicyNumber, setInsurancePolicyNumber] = useState('');
  const [isHiddenFromReception, setIsHiddenFromReception] = useState(false);
  const [performingDoctorId, setPerformingDoctorId] = useState('');
  const [assistantId, setAssistantId] = useState('');
  const [discountAmount, setDiscountAmount] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const [notes, setNotes] = useState('');
  const [serviceCustomName, setServiceCustomName] = useState('');
  const [serviceCustomPrice, setServiceCustomPrice] = useState('');

  const selectLookupPatient = (patient: Patient) => {
    setSelectedTooth(null);
    setDiscountAmount('');
    setDiscountReason('');
    setNotes('');
    setServiceCustomName('');
    setServiceCustomPrice('');
    setSelectedTariffId('');
    setSelectedInsurerId('');
    setLetterOfIntroNumber('');
    setLetterOfIntroDateJalali('');
    setInsurancePolicyNumber('');
    setIsHiddenFromReception(false);
    setAssistantId('');
    setPerformingDoctorId('');
    setActivePatient(patient);
    setLookupQuery('');
    setLookupResults([]);
    setLookupError('');
  };

  // Multi-criteria lookup; ambiguous matches are displayed for explicit selection.
  const handleLookup = () => {
    setLookupError('');
    if (!lookupQuery.trim()) {
      setActivePatient(null);
      setLookupResults([]);
      setLookupError('لطفاً شماره پرونده، کد ملی یا نام بیمار را وارد کنید.');
      return;
    }
    const result = searchPatients(lookupQuery);
    const activeMatches = result.patients.filter((patient) => patient.isActive);
    if (activeMatches.length === 1) {
      selectLookupPatient(activeMatches[0]);
    } else if (activeMatches.length > 1) {
      setActivePatient(null);
      setLookupResults(activeMatches);
      setLookupError('چند پرونده پیدا شد؛ بیمار موردنظر را انتخاب کنید.');
    } else {
      setActivePatient(null);
      setLookupResults([]);
      setLookupError(result.error || 'پرونده فعال بیمار پیدا نشد.');
    }
  };

  const handleClearPatient = () => {
    setActivePatient(null);
    setLookupQuery('');
    setLookupError('');
    setLookupResults([]);
    setSelectedTooth(null);
    setDiscountAmount('');
    setDiscountReason('');
    setNotes('');
    setServiceCustomName('');
    setServiceCustomPrice('');
    setSelectedTariffId('');
    setSelectedInsurerId('');
    setPerformingDoctorId('');
    setAssistantId('');
  };

  // Show only active tariffs belonging to the insurer explicitly selected for this treatment.
  const activeInsurers = insurers.filter((insurer) => insurer.isActive);
  const availableTariffs = selectedInsurerId && activeInsurers.some((insurer) => insurer.id === selectedInsurerId)
    ? tariffs.filter((tariff) => tariff.isActive !== false && tariff.insuranceId === selectedInsurerId)
    : [];
  const activeTariff = availableTariffs.find((tariff) => tariff.id === selectedTariffId);

  // Computations
  const gross = activeTariff ? activeTariff.contractPrice : parseCurrencyNumber(serviceCustomPrice);
  const insShare = activeTariff ? activeTariff.insuranceShare : 0;
  const initialPatientShare = activeTariff ? activeTariff.patientShare : gross;
  const discount = parseCurrencyNumber(discountAmount);
  const netPayable = Math.max(0, initialPatientShare - discount);

  // Save treatment record
  const handleSaveTreatment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isCurrentWorkDayOpen) { alert('روز کاری بسته است. وضعیت روز کاری را از نوار پایین بررسی کنید.'); return; }
    if (!hasPermission(currentUser, 'create_treatments')) { alert('حساب کاربری شما مجوز ثبت درمان ندارد. با مدیر مطب تماس بگیرید.'); return; }
    if (!activePatient) {
      alert('لطفاً ابتدا پرونده بیمار را با شماره پرونده یا نام جست‌وجو و بارگذاری کنید.');
      return;
    }
    if (selectedInsurerId && (!letterOfIntroNumber.trim() || !insurancePolicyNumber.trim())) {
      alert('برای ثبت خدمت بیمه‌ای، شماره معرفی‌نامه و شماره بیمه‌نامه الزامی است.');
      return;
    }
    if (isHiddenFromReception && !canManageHiddenTreatments(currentUser)) {
      alert('مجوز ثبت خدمت مخفی برای این حساب فعال نیست.');
      return;
    }
    if (!selectedTooth) {
      alert('لطفاً شماره دندان تحت درمان را از چارت انتخاب کنید.');
      return;
    }
    if (!activeTariff && !serviceCustomName.trim()) {
      alert('لطفاً خدمت درمان را از تعرفه انتخاب کنید یا نام خدمت آزاد را وارد کنید.');
      return;
    }
    if (!activeTariff && (!Number.isSafeInteger(gross) || gross <= 0)) {
      alert('برای خدمت آزاد، مبلغ معتبر و بزرگ‌تر از صفر وارد کنید.');
      return;
    }
    const doctorObj = doctors.find((d) => d.id === performingDoctorId);
    if (!doctorObj) {
      alert('لطفاً یک پزشک فعال را به‌عنوان انجام‌دهنده درمان انتخاب کنید.');
      return;
    }
    if (!Number.isFinite(gross) || gross <= 0 || !Number.isFinite(insShare) || insShare < 0 || insShare > gross || !Number.isFinite(initialPatientShare) || initialPatientShare < 0 || initialPatientShare + insShare > gross) {
      alert('مبالغ تعرفه یا سهم بیمه معتبر نیستند. لطفاً تعرفه را بررسی کنید.');
      return;
    }
    if (!Number.isFinite(discount) || discount < 0 || discount > initialPatientShare) {
      alert('تخفیف نمی‌تواند منفی یا بیشتر از سهم بیمار باشد.');
      return;
    }
    if (discount > 0 && !hasPermission(currentUser, 'manage_discounts')) {
      alert('مجوز اعطای تخفیف برای این حساب فعال نیست.');
      return;
    }
    if (discount > 0 && !discountReason.trim()) {
      alert('برای تخفیف درمان، ثبت دلیل الزامی است.');
      return;
    }

    // Check if performing doctor differs from primary doctor (Section 4.5)
    if (performingDoctorId !== activePatient.primaryDoctorId) {
      const confirmDiff = confirm(
        'هشدار سیستم:\nپزشک انجام‌دهنده با پزشک اصلی پرونده متفاوت است. آیا از ثبت این درمان با پزشک حاضر مطمئن هستید؟'
      );
      if (!confirmDiff) return;
      logAuditEvent(
        'ثبت درمان',
        'تأیید پزشک غیرهمکار',
        `درمان با پزشک ${performingDoctorId} به جای ${activePatient.primaryDoctorName} ریالأیید شد.`
      );
    }

    const doctorName = doctorObj.fullName;

    const assistantObj = assistants.find((a) => a.id === assistantId);
    const assistantName = assistantObj ? assistantObj.fullName : undefined;

    const insurerObj = insurers.find((i) => i.id === selectedInsurerId);

    const createdTreatment = addTreatment({
      fileNumber: activePatient.fileNumber,
      patientName: `${activePatient.firstName} ${activePatient.lastName}`,
      doctorId: performingDoctorId,
      doctorName,
      assistantId,
      assistantName,
      serviceCode: activeTariff ? activeTariff.serviceCode : normalizeTariffServiceCode('', serviceCustomName),
      serviceName: activeTariff ? activeTariff.serviceName : serviceCustomName || 'خدمت دندانپزشکی',
      toothNumber: selectedTooth,
      dateJalali: getCurrentJalaliDate(),
      time: getCurrentTehranTime(),
      grossAmount: gross,
      insuranceShare: insShare,
      patientShare: initialPatientShare,
      discount,
      discountReason: discount > 0 ? discountReason.trim() : undefined,
      isFullDiscount: initialPatientShare > 0 && discount === initialPatientShare,
      netPayable,
      insuranceName: insurerObj ? insurerObj.name : 'آزاد',
      insurerId: selectedInsurerId || undefined,
      letterOfIntroNumber: selectedInsurerId ? letterOfIntroNumber.trim() : undefined,
      letterOfIntroDateJalali: selectedInsurerId ? letterOfIntroDateJalali.trim() : undefined,
      insurancePolicyNumber: selectedInsurerId ? insurancePolicyNumber.trim() : undefined,
      isHiddenFromReception,
      tariffVersion: activeTariff ? activeTariff.version : 'بدون تعرفه ثبت‌شده',
      notes,
    });

    if (!createdTreatment) {
      alert(isCurrentWorkDayOpen ? 'ثبت درمان انجام نشد. مجوز ثبت درمان، انتخاب بیمه و اعتبار مبالغ را بررسی کنید.' : 'روز کاری بسته است. وضعیت روز کاری را از نوار پایین بررسی کنید.');
      return;
    }
    alert('درمان دندانپزشکی با موفقیت ثبت شد و مانده حساب بیمار به‌روزرسانی گردید.');
    setSelectedTooth(null);
    setNotes('');
    setLetterOfIntroNumber('');
    setLetterOfIntroDateJalali('');
    setInsurancePolicyNumber('');
    setIsHiddenFromReception(false);
    setDiscountAmount('');
    setDiscountReason('');
  };

  // Get teeth with treatments for this patient
  const patientTreatments = activePatient
    ? treatments.filter((t) => t.fileNumber === activePatient.fileNumber)
    : treatments;
  const teethHistory = patientTreatments.map((t) => t.toothNumber);

  return (
    <div className="space-y-4">
      {/* ===================== TOP LOOKUP BAR (Rule 12.2 & 12.3) ===================== */}
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-[#F4F3F8]">ثبت درمان و چارت دندانی FDI</h2>
            <p className="text-xs text-[#B9B8C8]">
              انتخاب دندان، ثبت خدمت آزاد یا بیمه‌ای و ثبت کارکرد پزشک
            </p>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={lookupQuery}
              onChange={(e) => { setLookupQuery(e.target.value); setActivePatient(null); setLookupError(''); setLookupResults([]); }}
              onKeyDown={(e) => e.key === 'Enter' && handleLookup()}
              placeholder="شماره پرونده، کد ملی یا نام بیمار..."
              className="w-full sm:w-[220px] h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
            />
            <button
              onClick={handleLookup}
              className="h-10 px-4 bg-[#8B5CF6] hover:bg-[#9B70FA] text-white text-xs font-semibold rounded-xl shrink-0 cursor-pointer"
            >
              بارگذاری پرونده
            </button>
          </div>
        </div>

        {lookupError && (
          <div className="mt-3 text-xs text-[#EF5B6B] flex items-center gap-1.5">
            <AlertTriangle size={14} />
            <span>{lookupError}</span>
          </div>
        )}
        {lookupResults.length > 0 && (
          <div className="mt-3 rounded-xl border border-[#3D4050] bg-[#171821] p-2 space-y-1">
            {lookupResults.map((patient) => (
              <button key={patient.id} type="button" onClick={() => selectLookupPatient(patient)} className="w-full flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-right hover:bg-[#2B2D39] text-[#F4F3F8]">
                <span className="font-semibold">{patient.firstName} {patient.lastName}</span>
                <span className="text-[11px] text-[#A6A5B5]">پرونده {toPersianDigits(patient.fileNumber)} · {toPersianDigits(patient.mobile || '')}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ===================== PATIENT BAR OR EMPTY STATE ===================== */}
      {activePatient ? (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4 flex items-center justify-between">
          <div className="flex items-center gap-4 text-xs">
            <div className="w-10 h-10 rounded-xl bg-[#352746] text-[#8B5CF6] font-bold flex items-center justify-center">
              {toPersianDigits(activePatient.fileNumber)}
            </div>
            <div>
              <div className="font-bold text-sm text-[#F4F3F8]">
                {activePatient.firstName} {activePatient.lastName}
              </div>
              <div className="text-[#85869A] mt-0.5 flex gap-3">
                <span>پزشک معالج اصلی: <strong className="text-[#B9B8C8]">{activePatient.primaryDoctorName}</strong></span>
                <span>بیمه: <strong className="text-[#B9B8C8]">{activePatient.insuranceType || 'آزاد'}</strong></span>
                {activePatient.drugAllergies && (
                  <span className="text-[#EF5B6B] font-semibold">حساسیت: {activePatient.drugAllergies}</span>
                )}
              </div>
            </div>
          </div>

          <button
            onClick={handleClearPatient}
            className="text-xs text-[#B9B8C8] hover:text-[#F4F3F8] bg-[#2B2D39] px-3 py-1.5 rounded-lg border border-[#3D4050] flex items-center gap-1"
          >
            <RotateCcw size={12} />
            <span>تغییر پرونده</span>
          </button>
        </div>
      ) : (
        <div className="p-4 rounded-2xl bg-[#2B2D39]/50 border border-[#3D4050] text-center text-xs text-[#85869A]">
          برای ثبت درمان اختصاصی و به‌روزرسانی سوابق، برای ثبت درمان، ابتدا پرونده بیمار را با شماره پرونده، کد ملی یا نام جست‌وجو کنید.
        </div>
      )}

      {/* ===================== GRAPHICAL DENTAL CHART ===================== */}
      <DentalChart
        selectedTooth={selectedTooth}
        onSelectTooth={(t) => setSelectedTooth(t)}
        teethWithTreatments={teethHistory}
      />

      {/* ===================== TREATMENT RECORDING FORM ===================== */}
      <form onSubmit={handleSaveTreatment} className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-5 text-xs">
        <h3 className="text-sm font-bold text-[#F4F3F8] pb-2 border-b border-[#30323E]">
          مشخصات درمان و محاسبات مالی
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Insurer selection */}
          <div>
            <label className="block text-[#B9B8C8] mb-1 font-medium">پوشش بیمه / قرارداد</label>
            <select
              value={selectedInsurerId}
              onChange={(e) => {
                setSelectedInsurerId(e.target.value);
                setSelectedTariffId('');
                setServiceCustomName('');
                setServiceCustomPrice('');
              }}
              className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
            >
              <option value="">آزاد (بدون پوشش بیمه)</option>
              {activeInsurers.map((ins) => (
                <option key={ins.id} value={ins.id}>{ins.name}</option>
              ))}
            </select>
          </div>

          {selectedInsurerId && (
            <>
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">شماره معرفی‌نامه *</label>
                <input type="text" value={letterOfIntroNumber} onChange={(e) => setLetterOfIntroNumber(e.target.value)} required className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]" />
              </div>
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">تاریخ معرفی‌نامه</label>
                <input type="text" value={letterOfIntroDateJalali} onChange={(e) => setLetterOfIntroDateJalali(e.target.value)} placeholder="۱۴۰۵/۰۱/۰۱" className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]" />
              </div>
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">شماره بیمه‌نامه *</label>
                <input type="text" value={insurancePolicyNumber} onChange={(e) => setInsurancePolicyNumber(e.target.value)} required className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]" dir="ltr" />
              </div>
            </>
          )}

          {/* Service Tariff selection */}
          <div className="md:col-span-2">
            <label className="block text-[#B9B8C8] mb-1 font-medium">خدمت دندان‌پزشکی و تعرفه مصوب</label>
            <select
              value={selectedTariffId}
              onChange={(e) => { setSelectedTariffId(e.target.value); if (e.target.value) { setServiceCustomName(''); setServiceCustomPrice(''); } }}
              className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
            >
              <option value="">{selectedInsurerId ? '-- انتخاب خدمت از تعرفه بیمه انتخاب‌شده --' : '-- ابتدا بیمه طرف قرارداد را انتخاب کنید --'}</option>
              {availableTariffs.map((tar) => (
                <option key={tar.id} value={tar.id}>
                  {tar.serviceName} ({tar.serviceCode}) — نسخه {tar.version}{canViewFinancialBalance ? ` — قیمت مصوب: ${formatToman(tar.contractPrice)} ریال (سهم بیمه: ${formatToman(tar.insuranceShare)} ریال)` : ''}
                </option>
              ))}
            </select>
          </div>

          {!selectedTariffId && (
            <div className="md:col-span-3 grid grid-cols-1 md:grid-cols-2 gap-3 rounded-xl border border-[#3D4050] bg-[#20212B] p-3">
              <div className="md:col-span-2">
                <div className="text-xs font-semibold text-[#F4F3F8]">ثبت خدمت آزاد بدون تعرفه مصوب</div>
                <p className="mt-1 text-[11px] text-[#85869A]">برای درمانی که در تعرفه بیمه انتخاب‌شده وجود ندارد، نام و مبلغ را وارد کنید.</p>
              </div>
              <label className="block text-xs text-[#B9B8C8]">
                عنوان خدمت آزاد *
                <input
                  type="text"
                  value={serviceCustomName}
                  maxLength={160}
                  disabled={!canViewFinancialBalance}
                  onChange={(e) => setServiceCustomName(e.target.value)}
                  placeholder="مثال: ترمیم کامپوزیت"
                  className="mt-1 w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] disabled:opacity-40"
                />
              </label>
              <label className="block text-xs text-[#B9B8C8]">
                مبلغ خدمت آزاد (ریال) *
                <input
                  type="text"
                  inputMode="numeric"
                  value={serviceCustomPrice}
                  disabled={!canViewFinancialBalance}
                  onChange={(e) => setServiceCustomPrice(formatCurrencyWithCommas(e.target.value))}
                  placeholder="مبلغ را وارد کنید"
                  className="mt-1 w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] tabular-nums disabled:opacity-40"
                />
              </label>
              {!canViewFinancialBalance && <p className="md:col-span-2 text-[11px] text-[#F5B544]">برای ثبت خدمت آزاد و تعیین مبلغ، مجوز مشاهده و ثبت مبالغ مالی لازم است؛ یا یک تعرفه مصوب انتخاب کنید.</p>}
            </div>
          )}

          {/* Doctors */}
          <div>
            <label className="block text-[#B9B8C8] mb-1 font-medium">دندان‌پزشک معالج (انجام‌دهنده) *</label>
            <select
              value={performingDoctorId}
              onChange={(e) => setPerformingDoctorId(e.target.value)}
              className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
            >
              <option value="">-- انتخاب پزشک انجام‌دهنده --</option>
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>{d.fullName}</option>
              ))}
            </select>
          </div>

          {/* Assistant */}
          <div>
            <label className="block text-[#B9B8C8] mb-1 font-medium">دستیار یونیت (اختیاری)</label>
            <select
              value={assistantId}
              onChange={(e) => setAssistantId(e.target.value)}
              className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
            >
              <option value="">-- بدون دستیار یا انتخاب از لیست --</option>
              {assistants.map((a) => (
                <option key={a.id} value={a.id}>{a.fullName}</option>
              ))}
            </select>
          </div>

          {/* Discount */}
          <div>
            <label className="block text-[#B9B8C8] mb-1 font-medium">تخفیف (ریال)</label>
            <input
              type="text"
              inputMode="numeric"
              value={discountAmount}
              disabled={!hasPermission(currentUser, 'manage_discounts')}
              onChange={(e) => setDiscountAmount(formatCurrencyWithCommas(e.target.value))}
              className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] disabled:opacity-40 disabled:cursor-not-allowed"
            />
            {!hasPermission(currentUser, 'manage_discounts') && <p className="mt-1 text-[10px] text-[#85869A]">اعطای تخفیف فقط برای کاربران دارای مجوز امکان‌پذیر است.</p>}
            {hasPermission(currentUser, 'manage_discounts') && (
              <input
                type="text"
                value={discountReason}
                maxLength={500}
                onChange={(e) => setDiscountReason(e.target.value)}
                placeholder="دلیل اعطای تخفیف (الزامی)"
                className="w-full h-9 mt-2 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
              />
            )}
          </div>
        </div>

        {canViewFinancialBalance && (
          <div className="p-4 rounded-xl bg-[#171821] border border-[#30323E] grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <span className="text-[#85869A]">مبلغ کل تعرفه:</span>
              <div className="text-sm font-bold text-[#F4F3F8] mt-0.5 tabular-nums">{formatToman(gross)} ریال</div>
            </div>
            <div>
              <span className="text-[#85869A]">سهم تعهد بیمه:</span>
              <div className="text-sm font-bold text-[#59A7F5] mt-0.5 tabular-nums">{formatToman(insShare)} ریال</div>
            </div>
            <div>
              <span className="text-[#85869A]">تخفیف پزشک:</span>
              <div className="text-sm font-bold text-[#F5B544] mt-0.5 tabular-nums">{formatToman(discount)} ریال</div>
            </div>
            <div>
              <span className="text-[#85869A]">سهم خالص بیمار (قابل پرداخت):</span>
              <div className="text-base font-bold text-[#2EC4A6] mt-0.5 tabular-nums">{formatToman(netPayable)} ریال</div>
            </div>
          </div>
        )}


        {canManageHiddenTreatments(currentUser) && (
          <label className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-[#F4F3F8]">
            <input type="checkbox" checked={isHiddenFromReception} onChange={(e) => setIsHiddenFromReception(e.target.checked)} className="h-4 w-4 accent-amber-500" />
            مخفی از منشی و کاربران فاقد دسترسی بیمه
          </label>
        )}

        {/* Notes */}
        <div>
          <label className="block text-[#B9B8C8] mb-1 font-medium">یادداشت تخصصی درمان و نکات پیگیری</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="مثلاً: پاکسازی کانال‌ها تا طول کارکرد ۲۱mm، پانسمان با کویت و کلسیم هیدروکساید..."
            className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
          />
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            className="h-11 px-6 rounded-xl bg-[#8B5CF6] hover:bg-[#9B70FA] active:bg-[#7442D8] text-white text-xs font-bold flex items-center gap-2 shadow-md shadow-[#8B5CF6]/20 cursor-pointer"
          >
            <Check size={16} />
            <span>ثبت نهایی درمان دندانپزشکی</span>
          </button>
        </div>
      </form>

      {/* ===================== TREATMENTS HISTORY TABLE ===================== */}
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5">
        <h3 className="text-sm font-bold text-[#F4F3F8] pb-3 border-b border-[#30323E] mb-3">
          {activePatient ? `سوابق درمان پرونده ${activePatient.firstName} ${activePatient.lastName}` : 'آخرین درمان‌های ثبت شده در کلینیک'}
        </h3>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                <th className="py-2.5 font-medium">تاریخ و ساعت</th>
                <th className="py-2.5 font-medium">بیمار</th>
                <th className="py-2.5 font-medium">دندان و سطوح</th>
                <th className="py-2.5 font-medium">شرح خدمت</th>
                <th className="py-2.5 font-medium">پزشک انجام‌دهنده</th>
                <th className="py-2.5 font-medium">کاربر ثبت‌کننده</th>
                {canViewFinancialBalance && <th className="py-2.5 font-medium">مبلغ کل</th>}
                {canViewFinancialBalance && <th className="py-2.5 font-medium">سهم بیمه</th>}
                {canViewFinancialBalance && <th className="py-2.5 font-medium">تخفیف</th>}
                {canViewFinancialBalance && <th className="py-2.5 font-medium">سهم خالص بیمار</th>}
                <th className="py-2.5 font-medium">تعرفه</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#30323E]/50">
              {patientTreatments.map((t) => (
                <tr key={t.id} className="hover:bg-[#2B2D39]/40">
                  <td className="py-3 font-medium tabular-nums">{toPersianDigits(t.dateJalali)} - {toPersianDigits(t.time)}</td>
                  <td className="py-3 font-semibold text-[#F4F3F8]">
                    {t.patientName} <span className="text-[10px] text-[#85869A]">{toPersianDigits(t.fileNumber)}</span>
                  </td>
                  <td className="py-3">
                    <span className="px-2 py-0.5 rounded-md bg-[#352746] text-[#9B70FA] font-bold tabular-nums">
                      {toPersianDigits(t.toothNumber)}
                    </span>
                    {t.surfaces && t.surfaces.length > 0 && (
                      <span className="mr-1.5 text-[10px] text-[#85869A]">({t.surfaces.join('')})</span>
                    )}
                  </td>
                  <td className="py-3 font-medium text-[#F4F3F8]">{t.serviceName}</td>
                  <td className="py-3 text-[#B9B8C8]">{t.doctorName}</td>
                  <td className="py-3 text-[11px] text-[#9B70FA] font-medium">
                    {t.createdBy || 'نامشخص (اطلاعات تاریخی موجود نیست)'}
                  </td>
                  {canViewFinancialBalance && <td className="py-3 tabular-nums">{formatToman(t.grossAmount)} ریال</td>}
                  {canViewFinancialBalance && <td className="py-3 text-[#59A7F5] tabular-nums">{formatToman(t.insuranceShare)} ریال</td>}
                  {canViewFinancialBalance && <td className="py-3 text-[#F5B544] tabular-nums">{t.discount > 0 ? `${formatToman(t.discount)} ریال` : '—'}</td>}
                  {canViewFinancialBalance && (
                    <td className="py-3 text-[#2EC4A6] font-bold tabular-nums">
                      {t.netPayable === 0 && t.discount > 0 ? (
                        <span className="text-[#F5B544]">۰ ت (تخفیف کامل)</span>
                      ) : (
                        `${formatToman(t.netPayable)} ریال`
                      )}
                    </td>
                  )}
                  <td className="py-3 text-[#85869A] text-[11px]">{t.tariffVersion}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
