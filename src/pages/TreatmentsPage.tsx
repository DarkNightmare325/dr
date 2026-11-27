/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  Search,
  Pencil,
  Trash2,
  Check,
  X,
  AlertTriangle,
  User,
  Shield,
  FileText,
  RotateCcw,
  Plus,
} from 'lucide-react';
import { useClinic } from '../context/ClinicContext';
import { DentalChart } from '../components/dental/DentalChart';
import { ReferralCapBreakdown } from '../components/treatments/ReferralCapBreakdown';
import { TariffSearchPicker } from '../components/treatments/TariffSearchPicker';
import { ToothNumberDisplay } from '../components/dental/ToothNumberDisplay';
import { toPersianDigits, formatRial, formatRialInputPreservingInvalid, parseRialInput, getCurrentJalaliDate, getCurrentTehranTime } from '../utils/jalali';
import { Patient, TreatmentRecord } from '../types';
import { applyReferralInsuranceCap, calculateInsuranceSettlement } from '../utils/financialCalculations';
import { isValidFdiToothNumber, normalizeTariffServiceCode } from '../utils/financialValidation';
import { canManageHiddenTreatments, hasPermission } from '../utils/authorization';
import { isWorkDayOpenForDate } from '../utils/workDay';

export const TreatmentsPage: React.FC = () => {
  const {
    activePatient,
    setActivePatient,
    queryPatients,
    getLatestTreatments,
    getPatientTreatments,
    getPatientTreatmentOverview,
    addTreatment,
    waitForTreatmentPersistence,
    updateTreatment,
    deleteTreatment,
    staffList,
    insurers,
    tariffs,
    logAuditEvent,
    workDay,
    currentUser,
  } = useClinic();

  const canViewFinancialBalance = hasPermission(currentUser, 'view_financial_balance');
  // Treatment creators can inspect this service's calculation without seeing the patient's overall balance.
  const canViewTreatmentFinancialDetails = canViewFinancialBalance ||
    hasPermission(currentUser, 'create_treatments') || hasPermission(currentUser, 'edit_treatments');
  const canReadTreatmentHistory = currentUser?.role === 'manager' ||
    hasPermission(currentUser, 'view_treatments') ||
    hasPermission(currentUser, 'edit_treatments') ||
    hasPermission(currentUser, 'delete_treatments') ||
    (hasPermission(currentUser, 'edit_treatment_financials') && canViewFinancialBalance);
  const isCurrentWorkDayOpen = isWorkDayOpenForDate(workDay, getCurrentJalaliDate());

  const [latestClinicTreatments, setLatestClinicTreatments] = useState<TreatmentRecord[]>([]);
  const [latestClinicTreatmentsLoading, setLatestClinicTreatmentsLoading] = useState(true);
  const [latestClinicTreatmentsError, setLatestClinicTreatmentsError] = useState('');
  const [activePatientTreatmentRows, setActivePatientTreatmentRows] = useState<TreatmentRecord[]>([]);
  const [activePatientTreatmentError, setActivePatientTreatmentError] = useState('');
  const [activePatientTreatmentPage, setActivePatientTreatmentPage] = useState(1);
  const [activePatientTreatmentTotal, setActivePatientTreatmentTotal] = useState(0);
  const [activePatientTreatmentHasMore, setActivePatientTreatmentHasMore] = useState(false);
  const [activePatientTreatmentLoading, setActivePatientTreatmentLoading] = useState(false);
  const [activePatientTreatmentRefresh, setActivePatientTreatmentRefresh] = useState(0);
  const [patientTreatmentToothNumbers, setPatientTreatmentToothNumbers] = useState<number[]>([]);
  const [referralInsuranceUsageFromStore, setReferralInsuranceUsageFromStore] = useState<number | null>(null);
  const [patientTreatmentOverviewLoading, setPatientTreatmentOverviewLoading] = useState(false);
  const [patientTreatmentOverviewError, setPatientTreatmentOverviewError] = useState('');
  const patientTreatmentPageSize = 100;

  useEffect(() => {
    setActivePatientTreatmentPage(1);
    setActivePatientTreatmentRows([]);
    setActivePatientTreatmentTotal(0);
    setActivePatientTreatmentHasMore(false);
    setActivePatientTreatmentError('');
  }, [activePatient?.fileNumber]);

  useEffect(() => {
    const fileNumber = activePatient?.fileNumber;
    if (!fileNumber) {
      setActivePatientTreatmentRows([]);
      setActivePatientTreatmentTotal(0);
      setActivePatientTreatmentHasMore(false);
      setActivePatientTreatmentLoading(false);
      setActivePatientTreatmentError('');
      return;
    }
    let active = true;
    setActivePatientTreatmentLoading(true);
    setActivePatientTreatmentError('');
    getPatientTreatments(fileNumber, {
      limit: patientTreatmentPageSize,
      offset: (activePatientTreatmentPage - 1) * patientTreatmentPageSize,
    }).then(page => {
      if (!active) return;
      setActivePatientTreatmentRows(page.records);
      setActivePatientTreatmentTotal(page.total);
      setActivePatientTreatmentHasMore(page.hasMore);
    }).catch(error => {
      console.error('Could not load patient treatment history page:', error);
      if (active) {
        setActivePatientTreatmentRows([]);
        setActivePatientTreatmentTotal(0);
        setActivePatientTreatmentHasMore(false);
        setActivePatientTreatmentError(error instanceof Error ? error.message : 'دریافت سوابق درمان ناموفق بود.');
      }
    }).finally(() => {
      if (active) setActivePatientTreatmentLoading(false);
    });
    return () => { active = false; };
  }, [activePatient?.fileNumber, activePatientTreatmentPage, activePatientTreatmentRefresh, getPatientTreatments]);

  useEffect(() => {
    let active = true;
    setLatestClinicTreatmentsLoading(true);
    setLatestClinicTreatmentsError('');
    getLatestTreatments().then((rows) => {
      if (active) setLatestClinicTreatments(rows);
    }).catch((error) => {
      console.error('Could not load latest clinic treatments:', error);
      if (active) {
        setLatestClinicTreatments([]);
        setLatestClinicTreatmentsError(error instanceof Error ? error.message : 'دریافت آخرین درمان‌ها ناموفق بود.');
      }
    }).finally(() => {
      if (active) setLatestClinicTreatmentsLoading(false);
    });
    return () => { active = false; };
  }, [getLatestTreatments]);

  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupError, setLookupError] = useState('');
  const [lookupResults, setLookupResults] = useState<Patient[]>([]);
  const [lookupTotal, setLookupTotal] = useState(0);
  const [lookupPage, setLookupPage] = useState(1);
  const [lookupHasMore, setLookupHasMore] = useState(false);
  const [lookupLoading, setLookupLoading] = useState(false);
  const lookupRequestVersionRef = useRef(0);
  const lookupPageSize = 25;
  const [editingTreatment, setEditingTreatment] = useState<TreatmentRecord | null>(null);
  const [treatmentEditForm, setTreatmentEditForm] = useState({
    serviceName: '', serviceCode: '', toothNumber: '', dateJalali: '',
    time: '', doctorId: '', notes: '', grossAmount: '',
  });
  const canEditTreatmentRecords = hasPermission(currentUser, 'edit_treatments');
  const canDeleteTreatmentRecords = hasPermission(currentUser, 'delete_treatments');
  const canEditTreatmentFinancials = canViewFinancialBalance &&
    hasPermission(currentUser, 'edit_treatment_financials');

  // Selected tooth
  const [selectedTooth, setSelectedTooth] = useState<number | null>(null);
  const treatmentSubmitLock = useRef(false);
  const [isSavingTreatment, setIsSavingTreatment] = useState(false);
  const [showReferralCapConfirmation, setShowReferralCapConfirmation] = useState(false);

  // Doctors & Assistants
  const doctors = staffList.filter((s) => s.role === 'doctor' && s.status === 'active');
  const assistants = staffList.filter((s) => s.role === 'assistant' && s.status === 'active');

  // Treatment Form state (starts blank per Rule 12.1)
  const [selectedInsurerId, setSelectedInsurerId] = useState('');
  const [selectedTariffId, setSelectedTariffId] = useState('');
  const [selectedInsuranceTariffId, setSelectedInsuranceTariffId] = useState('');
  const [franchisePercent, setFranchisePercent] = useState('');
  const [isInsuranceOnly, setIsInsuranceOnly] = useState(false);
  const [isHiddenFromReception, setIsHiddenFromReception] = useState(false);
  const [performingDoctorId, setPerformingDoctorId] = useState('');
  const [assistantId, setAssistantId] = useState('');
  const [discountAmount, setDiscountAmount] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const [notes, setNotes] = useState('');
  const [serviceCustomName, setServiceCustomName] = useState('');
  const [serviceCustomPrice, setServiceCustomPrice] = useState('');

  const selectLookupPatient = (patient: Patient) => {
    lookupRequestVersionRef.current += 1;
    setLookupLoading(false);
    setShowReferralCapConfirmation(false);
    setSelectedTooth(null);
    setDiscountAmount('');
    setDiscountReason('');
    setNotes('');
    setServiceCustomName('');
    setServiceCustomPrice('');
    setSelectedTariffId('');
    setSelectedInsuranceTariffId('');
    const patientReferralLetters = patient.referralLetters ?? [];
    const patientLatestReferral = patientReferralLetters[patientReferralLetters.length - 1];
    setFranchisePercent(patientLatestReferral?.franchisePercent == null ? '' : String(patientLatestReferral.franchisePercent));
    const patientLatestInsurer = insurers.find((insurer) => insurer.id === patientLatestReferral?.insurerId && insurer.isActive);
    setSelectedInsurerId(patientLatestInsurer?.id || '');
    setIsInsuranceOnly(false);
    setIsHiddenFromReception(false);
    setAssistantId('');
    setPerformingDoctorId('');
    setActivePatient(patient);
    setLookupQuery('');
    setLookupResults([]);
    setLookupError('');
  };

  // Multi-criteria lookup; each request returns one bounded SQLite page.
  const handleLookup = async (pageNumber = 1) => {
    const requestVersion = ++lookupRequestVersionRef.current;
    const query = lookupQuery.trim();
    setLookupError('');
    if (!query) {
      setLookupLoading(false);
      setActivePatient(null);
      setLookupResults([]);
      setLookupTotal(0);
      setLookupHasMore(false);
      setLookupError('لطفاً شماره پرونده، کد ملی یا نام بیمار را وارد کنید.');
      return;
    }
    setLookupLoading(true);
    try {
      const result = await queryPatients({
        query, includeInactive: false, limit: lookupPageSize,
        offset: (pageNumber - 1) * lookupPageSize,
      });
      if (requestVersion !== lookupRequestVersionRef.current) return;
      const activeMatches = result.records.filter(patient => patient.isActive);
      setLookupTotal(result.total);
      setLookupHasMore(result.hasMore);
      setLookupPage(pageNumber);
      if (result.total === 1 && activeMatches.length === 1) {
        selectLookupPatient(activeMatches[0]);
      } else if (activeMatches.length > 0) {
        setActivePatient(null);
        setLookupResults(activeMatches);
        setLookupError('چند پرونده پیدا شد؛ بیمار موردنظر را انتخاب کنید.');
      } else {
        setActivePatient(null);
        setLookupResults([]);
        setLookupError('پرونده فعال بیمار پیدا نشد.');
      }
    } catch (error) {
      if (requestVersion !== lookupRequestVersionRef.current) return;
      setActivePatient(null);
      setLookupResults([]);
      setLookupError(error instanceof Error ? error.message : 'جستجوی پرونده ناموفق بود.');
    } finally {
      if (requestVersion === lookupRequestVersionRef.current) setLookupLoading(false);
    }
  };

  const beginEditTreatment = (treatment: TreatmentRecord) => {
    setEditingTreatment(treatment);
    setTreatmentEditForm({
      serviceName: treatment.serviceName || '',
      serviceCode: treatment.serviceCode || '',
      toothNumber: String(treatment.toothNumber || ''),
      dateJalali: treatment.dateJalali || '',
      time: treatment.time || '',
      doctorId: treatment.doctorId || '',
      notes: treatment.notes || '',
      grossAmount: Number.isSafeInteger(treatment.grossAmount) ? formatRialInputPreservingInvalid(String(treatment.grossAmount)) : '',
    });
  };

  const handleSaveTreatmentEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingTreatment) return;
    const updates: Partial<Pick<TreatmentRecord,
      'serviceName' | 'serviceCode' | 'toothNumber' | 'dateJalali' | 'time' | 'doctorId' | 'notes' | 'grossAmount'
    >> = {};
    if (canEditTreatmentRecords) {
      updates.serviceName = treatmentEditForm.serviceName.trim();
      updates.serviceCode = treatmentEditForm.serviceCode.trim();
      const editedToothNumber = Number(treatmentEditForm.toothNumber);
      if (!Number.isSafeInteger(editedToothNumber) || !isValidFdiToothNumber(editedToothNumber)) {
        alert('شماره دندان معتبر نیست؛ شماره باید یکی از موقعیت‌های معتبر سیستم FDI باشد.');
        return;
      }
      updates.toothNumber = editedToothNumber;
      updates.dateJalali = treatmentEditForm.dateJalali.trim();
      updates.time = treatmentEditForm.time.trim();
      updates.doctorId = treatmentEditForm.doctorId;
      updates.notes = treatmentEditForm.notes.trim();
    }
    const protectedTreatment = editingTreatment.insurerId === '__protected__' ||
      Boolean(editingTreatment.insurerId || editingTreatment.isInsuranceOnly ||
        editingTreatment.isFreeByZeroFranchise || editingTreatment.insuranceClaimBaseAmount ||
        (editingTreatment.insuranceShare || 0) > 0);
    if (canEditTreatmentFinancials && !protectedTreatment && treatmentEditForm.grossAmount.trim()) {
      const amount = parseRialInput(treatmentEditForm.grossAmount);
      if (!Number.isSafeInteger(amount) || amount <= 0) {
        alert('مبلغ درمان باید عدد صحیح و بزرگ‌تر از صفر باشد.');
        return;
      }
      updates.grossAmount = amount;
    }
    const hasChanges = Object.entries(updates).some(([key, value]) =>
      JSON.stringify((editingTreatment as any)[key]) !== JSON.stringify(value)
    );
    if (!Object.keys(updates).length) {
      alert('هیچ فیلد قابل ویرایشی برای این حساب فعال نیست.');
      return;
    }
    if (!hasChanges) {
      setEditingTreatment(null);
      return;
    }
    if (!updateTreatment(editingTreatment.id, updates)) {
      alert('ویرایش درمان انجام نشد؛ مجوزها یا اطلاعات واردشده را بررسی کنید.');
      return;
    }
    const editPersisted = await waitForTreatmentPersistence(editingTreatment.id);
    if (!editPersisted) {
      alert('تغییرات درمان در دیتابیس تأیید نشد؛ آن‌ها را ثبت‌شده در نظر نگیر.');
      return;
    }
    setActivePatientTreatmentRows(previous => previous.map(item =>
      item.id === editingTreatment.id ? { ...item, ...updates } : item
    ));
    setActivePatientTreatmentRefresh(value => value + 1);
    setLatestClinicTreatments(previous => previous.map(item =>
      item.id === editingTreatment.id ? { ...item, ...updates } : item
    ));
    setEditingTreatment(null);
    alert('اطلاعات درمان با موفقیت اصلاح شد.');
  };

  const handleDeleteTreatmentRecord = async (treatment: TreatmentRecord) => {
    if (!canDeleteTreatmentRecords) return;
    const protectedTreatment = treatment.insurerId === '__protected__' ||
      Boolean(treatment.insurerId || treatment.isInsuranceOnly || treatment.isFreeByZeroFranchise ||
        treatment.insuranceClaimBaseAmount || (treatment.insuranceShare || 0) > 0);
    if (protectedTreatment || treatment.serviceRole === 'insurance_claim') {
      alert('این درمان به اطلاعات بیمه یا سند مطالبه مرتبط است و از مسیر حذف عادی قابل حذف نیست.');
      return;
    }
    if (!confirm(`درمان «${treatment.serviceName}» برای پرونده ${toPersianDigits(treatment.fileNumber)} حذف شود؟ مانده بیمار در Main Process به‌صورت امن اصلاح می‌شود.`)) return;
    if (!deleteTreatment(treatment.id)) {
      alert('حذف درمان انجام نشد؛ ممکن است رکورد محافظت‌شده باشد یا مانده قابل تطبیق نباشد.');
      return;
    }
    const deletePersisted = await waitForTreatmentPersistence(treatment.id);
    if (!deletePersisted) {
      alert('حذف درمان در دیتابیس تأیید نشد؛ ماندهٔ پرونده را ثبت‌شده فرض نکن.');
      return;
    }
    setActivePatientTreatmentRows(previous => previous.filter(item => item.id !== treatment.id));
    setActivePatientTreatmentRefresh(value => value + 1);
    setLatestClinicTreatments(previous => previous.filter(item => item.id !== treatment.id));
    alert('درمان حذف شد و مانده پرونده اصلاح گردید.');
  };

  const handleClearPatient = () => {
    lookupRequestVersionRef.current += 1;
    setLookupLoading(false);
    setShowReferralCapConfirmation(false);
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
    setSelectedInsuranceTariffId('');
    setFranchisePercent('');
    setSelectedInsurerId('');
    setIsInsuranceOnly(false);
    setPerformingDoctorId('');
    setAssistantId('');
  };

  // The performed service can be selected from free tariffs or the selected insurer's tariffs.
  // The equivalent insurance service is optional; otherwise the performed service is the claim basis.
  const activePatientReferralLetters = activePatient?.referralLetters ?? [];
  const latestReferralLetter = activePatientReferralLetters[activePatientReferralLetters.length - 1];
  const activeInsurers = insurers.filter((insurer) => insurer.isActive && insurer.id === latestReferralLetter?.insurerId);
  const latestActiveInsurerId = activeInsurers[0]?.id || '';
  useEffect(() => {
    const fileNumber = activePatient?.fileNumber;
    if (!fileNumber) {
      setPatientTreatmentToothNumbers([]);
      setReferralInsuranceUsageFromStore(0);
      setPatientTreatmentOverviewLoading(false);
      setPatientTreatmentOverviewError('');
      return;
    }
    let active = true;
    setPatientTreatmentToothNumbers([]);
    setReferralInsuranceUsageFromStore(null);
    setPatientTreatmentOverviewLoading(true);
    setPatientTreatmentOverviewError('');
    getPatientTreatmentOverview(
      fileNumber,
      latestReferralLetter?.insurerId ?? null,
      latestReferralLetter ?? null,
    ).then(overview => {
      if (!active) return;
      setPatientTreatmentToothNumbers(overview.toothNumbers);
      setReferralInsuranceUsageFromStore(overview.referralInsuranceUsage);
    }).catch(error => {
      console.error('Could not load scoped patient treatment overview:', error);
      if (active) {
        setPatientTreatmentToothNumbers([]);
        setReferralInsuranceUsageFromStore(null);
        setPatientTreatmentOverviewError(error instanceof Error ? error.message : 'دریافت خلاصه سوابق درمان ناموفق بود.');
      }
    }).finally(() => {
      if (active) setPatientTreatmentOverviewLoading(false);
    });
    return () => { active = false; };
  }, [
    activePatient?.fileNumber,
    latestReferralLetter?.id,
    latestReferralLetter?.number,
    latestReferralLetter?.dateJalali,
    latestReferralLetter?.insurerId,
    activePatientTreatmentRefresh,
    getPatientTreatmentOverview,
  ]);

  const referralInsuranceUsed = latestReferralLetter && activePatient
    ? referralInsuranceUsageFromStore
    : 0;
  const referralInsuranceRemaining = latestReferralLetter?.insuranceCapAmount != null && referralInsuranceUsed !== null
    ? Math.max(0, latestReferralLetter.insuranceCapAmount - referralInsuranceUsed)
    : null;

  useEffect(() => {
    setSelectedInsurerId(latestActiveInsurerId);
    setSelectedTariffId('');
    setSelectedInsuranceTariffId('');
    setFranchisePercent(latestReferralLetter?.franchisePercent == null ? '' : String(latestReferralLetter.franchisePercent));
    setIsInsuranceOnly(false);
  }, [activePatient?.id, latestReferralLetter?.id, latestReferralLetter?.franchisePercent, latestActiveInsurerId]);
  const tariffTypeOf = (tariff: (typeof tariffs)[number]) =>
    tariff.tariffType ?? (tariff.insuranceId ? 'insurance' : 'free');
  const availablePerformedTariffs = tariffs.filter((tariff) => {
    if (tariff.isActive === false) return false;
    const type = tariffTypeOf(tariff);
    return type === 'free' || (Boolean(selectedInsurerId) && type === 'insurance' && tariff.insuranceId === selectedInsurerId);
  });
  const availableInsuranceTariffs = selectedInsurerId && activeInsurers.some((insurer) => insurer.id === selectedInsurerId)
    ? tariffs.filter((tariff) => tariff.isActive !== false && tariffTypeOf(tariff) === 'insurance' && tariff.insuranceId === selectedInsurerId)
    : [];
  const activeTariff = availablePerformedTariffs.find((tariff) => tariff.id === selectedTariffId);
  const activeInsuranceTariff = availableInsuranceTariffs.find((tariff) => tariff.id === selectedInsuranceTariffId);
  const actualTariffType = activeTariff ? tariffTypeOf(activeTariff) : null;
  const referralFranchisePercent = latestReferralLetter?.franchisePercent;
  const hasConfiguredReferralFranchise = typeof referralFranchisePercent === 'number' &&
    Number.isFinite(referralFranchisePercent) && referralFranchisePercent >= 0 && referralFranchisePercent <= 100;
  const franchisePercentValue = Number(franchisePercent);
  const isFreeByZeroFranchise = Boolean(selectedInsurerId && !isInsuranceOnly && franchisePercentValue === 0 && hasConfiguredReferralFranchise && referralFranchisePercent !== 0);
  const hasInsuranceCoverage = Boolean(selectedInsurerId && hasConfiguredReferralFranchise && !isFreeByZeroFranchise);
  const gross = activeTariff
    ? (isFreeByZeroFranchise && actualTariffType === 'insurance'
        ? activeTariff.freePrice
        : actualTariffType === 'insurance' ? activeTariff.contractPrice : activeTariff.freePrice)
    : parseRialInput(serviceCustomPrice);
  const actualServiceName = activeTariff?.serviceName || serviceCustomName || 'خدمت دندانپزشکی';
  const actualServiceCode = activeTariff?.serviceCode || normalizeTariffServiceCode('', actualServiceName);
  const actualTariffVersion = activeTariff?.version || 'ثبت دستی';
  const insuranceBaseAmount = hasInsuranceCoverage ? (activeInsuranceTariff?.contractPrice ?? gross) : 0;
  const insuranceSettlement = hasInsuranceCoverage
    ? calculateInsuranceSettlement(gross, insuranceBaseAmount, franchisePercentValue)
    : null;
  const referralCapAdjustment = hasInsuranceCoverage &&
      latestReferralLetter?.insuranceCapAmount != null &&
      referralInsuranceUsed !== null && insuranceSettlement
    ? applyReferralInsuranceCap(
        gross,
        insuranceSettlement.insuranceShare,
        latestReferralLetter.insuranceCapAmount,
        referralInsuranceUsed,
      )
    : null;
  const referralCapCalculationInvalid = Boolean(
    hasInsuranceCoverage && latestReferralLetter?.insuranceCapAmount != null && !referralCapAdjustment
  );
  const referralCapExcessToPatient = referralCapAdjustment?.excessToPatient ?? 0;
  const franchiseAmount = insuranceSettlement?.franchiseAmount || 0;
  const insShare = referralCapAdjustment?.insuranceShare ?? insuranceSettlement?.insuranceShare ?? 0;
  const initialPatientShare = hasInsuranceCoverage
    ? (referralCapAdjustment?.patientShare ?? insuranceSettlement?.patientShare ?? 0)
    : gross;
  const discount = isInsuranceOnly ? 0 : parseRialInput(discountAmount);
  const netPayable = isInsuranceOnly ? 0 : Math.max(0, initialPatientShare - discount);

  // Save treatment record
  const handleSaveTreatment = async (capOverrunConfirmed = false) => {
    if (treatmentSubmitLock.current) return;
    if (activePatientTreatmentLoading || patientTreatmentOverviewLoading) {
      alert('خلاصه سوابق درمان پرونده هنوز در حال دریافت است؛ پس از تکمیل دریافت ثبت را انجام دهید.');
      return;
    }
    if (!isCurrentWorkDayOpen) { alert('روز کاری بسته است. وضعیت روز کاری را از نوار پایین بررسی کنید.'); return; }
    if (!hasPermission(currentUser, 'create_treatments')) { alert('حساب کاربری شما مجوز ثبت درمان ندارد. با مدیر مطب تماس بگیرید.'); return; }
    if (!activePatient) {
      alert('لطفاً ابتدا پرونده بیمار را با شماره پرونده یا نام جست‌وجو و بارگذاری کنید.');
      return;
    }
    if (selectedInsurerId && (!latestReferralLetter || latestReferralLetter.insurerId !== selectedInsurerId)) {
      alert('برای ثبت خدمت بیمه‌ای، ابتدا آخرین معرفی‌نامه بیمار را در پرونده او ثبت کنید.');
      return;
    }
    if (selectedInsurerId && (!hasConfiguredReferralFranchise || !franchisePercent.trim())) {
      alert('درصد فرانشیز این معرفی‌نامه ثبت نشده است. ابتدا آن را در پرونده بیمار تکمیل کنید.');
      return;
    }
    if (selectedInsurerId &&
        franchisePercentValue !== referralFranchisePercent && franchisePercentValue !== 0) {
      alert('درصد فرانشیز قابل تغییر نیست و باید مطابق معرفی‌نامه باشد؛ فقط صفر برای ثبت خدمت به‌صورت آزاد مجاز است.');
      return;
    }
    if (hasInsuranceCoverage && !insuranceSettlement) {
      alert('مبنای تعرفه بیمه (خدمت معادل در صورت انتخاب) نباید از قیمت خدمت واقعی بیشتر باشد و درصد فرانشیز باید بین صفر تا صد باشد.');
      return;
    }
    if (selectedInsurerId && latestReferralLetter?.insuranceCapAmount != null && patientTreatmentOverviewError) {
      alert('دریافت مصرف قبلی سقف معرفی‌نامه از دیتابیس ناموفق بود؛ تا رفع خطا ثبت درمان بیمه‌ای انجام نمی‌شود.');
      return;
    }
    if (referralCapCalculationInvalid) {
      alert('مصرف قبلی سقف معرفی‌نامه قابل محاسبه نیست؛ برای جلوگیری از محاسبه اشتباه، ثبت خدمت متوقف شد.');
      return;
    }
    if (referralCapExcessToPatient > 0 && isInsuranceOnly) {
      alert('سقف تعهد بیمه برای این خدمت کافی نیست. چون حالت «مطالبه کامل از بیمه» سهمی به بدهی بیمار اضافه نمی‌کند، ابتدا این حالت را غیرفعال کنید تا مازاد سقف به‌صورت آزاد محاسبه شود.');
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
    if (!Number.isSafeInteger(gross) || gross <= 0 || !Number.isSafeInteger(insShare) || insShare < 0 || insShare > gross || !Number.isSafeInteger(initialPatientShare) || initialPatientShare < 0 || initialPatientShare + insShare !== gross || (isInsuranceOnly && (discount !== 0 || netPayable !== 0))) {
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

    if (referralCapExcessToPatient > 0 && referralCapAdjustment && latestReferralLetter && !capOverrunConfirmed) {
      setShowReferralCapConfirmation(true);
      return;
    }
    setShowReferralCapConfirmation(false);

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

    const insurerObj = hasInsuranceCoverage ? insurers.find((i) => i.id === selectedInsurerId) : undefined;

    treatmentSubmitLock.current = true;
    setIsSavingTreatment(true);
    try {
      const createdTreatment = addTreatment({
      fileNumber: activePatient.fileNumber,
      patientName: `${activePatient.firstName} ${activePatient.lastName}`,
      doctorId: performingDoctorId,
      doctorName,
      assistantId,
      assistantName,
      serviceCode: actualServiceCode,
      serviceName: actualServiceName,
      performedTariffId: isFreeByZeroFranchise && actualTariffType === 'insurance' ? undefined : activeTariff?.id,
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
      insurerId: hasInsuranceCoverage ? selectedInsurerId : undefined,
      referralLetterId: selectedInsurerId ? latestReferralLetter?.id : undefined,
      isFreeByZeroFranchise,
      isInsuranceOnly: currentUser?.role !== 'receptionist' && hasInsuranceCoverage ? isInsuranceOnly : false,
      insuranceClaimBaseAmount: hasInsuranceCoverage ? insuranceBaseAmount : undefined,
      insuranceClaimServiceName: hasInsuranceCoverage ? (activeInsuranceTariff?.serviceName || actualServiceName) : undefined,
      insuranceClaimServiceCode: hasInsuranceCoverage ? (activeInsuranceTariff?.serviceCode || actualServiceCode) : undefined,
      insuranceClaimTariffVersion: hasInsuranceCoverage ? (activeInsuranceTariff?.version || actualTariffVersion) : undefined,
      franchisePercent: hasInsuranceCoverage || isFreeByZeroFranchise ? franchisePercentValue : undefined,
      franchiseAmount: hasInsuranceCoverage || isFreeByZeroFranchise ? franchiseAmount : undefined,
      referralInsuranceCapAmount: referralCapAdjustment ? latestReferralLetter?.insuranceCapAmount : undefined,
      referralInsuranceUsedBefore: referralCapAdjustment?.usedBefore,
      referralInsuranceRemainingBefore: referralCapAdjustment?.remainingBefore,
      insuranceShareBeforeCap: referralCapAdjustment?.insuranceShareBeforeCap,
      referralCapExcessToPatient: referralCapAdjustment?.excessToPatient,
      referralCapOverrunConfirmed: referralCapExcessToPatient > 0 ? true : undefined,
      isHiddenFromReception: currentUser?.role === 'receptionist' ? false : isHiddenFromReception,
      tariffVersion: activeTariff ? (isFreeByZeroFranchise && actualTariffType === 'insurance' ? `تعرفه آزاد · ${activeTariff.version}` : activeTariff.version) : 'ثبت دستی',
      notes,
    });

      if (!createdTreatment) {
        alert(isCurrentWorkDayOpen ? 'ثبت درمان انجام نشد. مجوز ثبت درمان، انتخاب بیمه و اعتبار مبالغ را بررسی کنید.' : 'روز کاری بسته است. وضعیت روز کاری را از نوار پایین بررسی کنید.');
        return;
      }
      const saveConfirmed = await waitForTreatmentPersistence(createdTreatment.id);
      if (!saveConfirmed) {
        alert('SQLite ثبت این درمان را تأیید نکرد؛ آن را ثبت‌شده فرض نکن و پیام خطای ذخیره‌سازی را بررسی کن.');
        return;
      }
      setLatestClinicTreatments(previous =>
      [createdTreatment, ...previous.filter(item => item.id !== createdTreatment.id)].slice(0, 10)
    );
    setActivePatientTreatmentRows(previous =>
      activePatient && activePatient.fileNumber === createdTreatment.fileNumber
        ? [createdTreatment, ...previous.filter(item => item.id !== createdTreatment.id)].slice(0, patientTreatmentPageSize)
        : previous
    );
    if (activePatient && activePatient.fileNumber === createdTreatment.fileNumber) {
      setActivePatientTreatmentPage(1);
      setActivePatientTreatmentRefresh(value => value + 1);
    }
    alert(isFreeByZeroFranchise
      ? 'فرانشیز این خدمت صفر انتخاب شد؛ خدمت به‌صورت آزاد ثبت شد، مبلغ آن از بیمار محاسبه می‌شود و در فهرست خدمات ارسالی به بیمه نمایش داده نخواهد شد.'
      : isInsuranceOnly
        ? 'خدمت بیمه‌ای خاص با فرانشیز معرفی‌نامه محاسبه شد؛ سهم بیمار به بدهی اضافه نشد و سهم واقعی بیمه ثبت شد.'
        : 'درمان دندانپزشکی با موفقیت ثبت شد و مانده حساب بیمار به‌روزرسانی گردید.');
    setSelectedTooth(null);
    setNotes('');
    setSelectedInsuranceTariffId('');
    setFranchisePercent(latestReferralLetter?.franchisePercent == null ? '' : String(latestReferralLetter.franchisePercent));
    setIsInsuranceOnly(false);
    setIsHiddenFromReception(false);
    setDiscountAmount('');
      setDiscountReason('');
    } finally {
      treatmentSubmitLock.current = false;
      setIsSavingTreatment(false);
    }
  };

  // Get teeth with treatments for this patient
  const patientTreatments = (activePatient ? activePatientTreatmentRows : latestClinicTreatments)
    .filter((treatment) => treatment.serviceRole !== 'insurance_claim');
  const teethHistory = activePatient ? patientTreatmentToothNumbers : patientTreatments.map((t) => t.toothNumber);
  const visibleTreatmentHistory = patientTreatments;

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
              onChange={(e) => {
                lookupRequestVersionRef.current += 1;
                setLookupLoading(false);
                setLookupQuery(e.target.value);
                setActivePatient(null);
                setLookupError('');
                setLookupResults([]);
                setLookupTotal(0);
                setLookupHasMore(false);
              }}
              onKeyDown={(e) => e.key === 'Enter' && handleLookup()}
              placeholder={hasPermission(currentUser, 'view_patients') && hasPermission(currentUser, 'view_national_id')
                ? "شماره پرونده، کد ملی یا نام بیمار..."
                : "شماره پرونده یا نام بیمار..."}
              className="w-full sm:w-[220px] h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
            />
            <button
              onClick={() => { void handleLookup(); }}
              className="h-10 px-4 bg-[#59A7F5] hover:bg-[#4B96E2] text-white text-xs font-semibold rounded-xl shrink-0 cursor-pointer"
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
          <div className="mt-3 rounded-xl border border-[#3D4050] bg-[#20212B] p-2 space-y-1">
            {lookupResults.map((patient) => (
              <button key={patient.id} type="button" onClick={() => selectLookupPatient(patient)} className="w-full flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-right hover:bg-[#2B2D39] text-[#F4F3F8]">
                <span className="font-semibold">{patient.firstName} {patient.lastName}</span>
                <span className="text-[11px] text-[#A6A5B5]">پرونده {toPersianDigits(patient.fileNumber)} · {toPersianDigits(patient.mobile || '')}</span>
              </button>
            ))}
            <div className="flex items-center justify-between gap-2 border-t border-[#30323E] pt-2 text-[10px] text-[#85869A]">
              <span>{toPersianDigits(lookupResults.length)} مورد از {toPersianDigits(lookupTotal)} · صفحه {toPersianDigits(lookupPage)} {lookupLoading ? '· در حال دریافت...' : ''}</span>
              <div className="flex items-center gap-1.5">
                <button type="button" disabled={lookupPage <= 1 || lookupLoading}
                  onClick={() => handleLookup(lookupPage - 1)}
                  className="rounded-lg bg-[#343644] px-2 py-1.5 text-[#F4F3F8] disabled:opacity-40">قبلی</button>
                <button type="button" disabled={!lookupHasMore || lookupLoading}
                  onClick={() => handleLookup(lookupPage + 1)}
                  className="rounded-lg bg-[#343644] px-2 py-1.5 text-[#F4F3F8] disabled:opacity-40">بعدی</button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ===================== PATIENT BAR OR EMPTY STATE ===================== */}
      {activePatient ? (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4 flex items-center justify-between">
          <div className="flex items-center gap-4 text-xs">
            <div className="w-10 h-10 rounded-xl bg-[#2B2D39] text-[#59A7F5] font-bold flex items-center justify-center">
              {toPersianDigits(activePatient.fileNumber)}
            </div>
            <div>
              <div className="font-bold text-sm text-[#F4F3F8]">
                {activePatient.firstName} {activePatient.lastName}
              </div>
              <div className="text-[#B9B8C8] mt-0.5 flex gap-3">
                <span>پزشک معالج اصلی: <strong className="text-[#B9B8C8]">{activePatient.primaryDoctorName}</strong></span>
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
        <div className="p-5 rounded-2xl bg-[#2B2D39] border border-[#3D4050] text-center text-sm leading-7 text-[#B9B8C8]">
          برای ثبت درمان اختصاصی و به‌روزرسانی سوابق، برای ثبت درمان، ابتدا پرونده بیمار را با شماره پرونده، کد ملی یا نام جست‌وجو کنید.
        </div>
      )}

      {/* ===================== GRAPHICAL DENTAL CHART ===================== */}
      <DentalChart
        notation={currentUser?.toothNumberDisplay || 'fdi'}
        selectedTooth={selectedTooth}
        onSelectTooth={(t) => setSelectedTooth(t)}
        teethWithTreatments={teethHistory}
        canView={hasPermission(currentUser, 'view_dental_chart')}
        canSelect={hasPermission(currentUser, 'create_treatments') ||
          (hasPermission(currentUser, 'view_dental_chart') && hasPermission(currentUser, 'edit_dental_chart'))}
        canPrint={hasPermission(currentUser, 'view_dental_chart') && hasPermission(currentUser, 'print_dental_chart')}
      />

      {/* ===================== TREATMENT RECORDING FORM ===================== */}
      {hasPermission(currentUser, 'create_treatments') && <form onSubmit={(event) => { event.preventDefault(); void handleSaveTreatment(); }} className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-5 text-xs">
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
                setSelectedInsuranceTariffId('');
                setFranchisePercent(latestReferralLetter?.franchisePercent == null ? '' : String(latestReferralLetter.franchisePercent));
                setIsInsuranceOnly(false);
              }}
              className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
            >
              <option value="">آزاد (بدون پوشش بیمه)</option>
              {activeInsurers.map((ins) => (
                <option key={ins.id} value={ins.id}>{ins.name} — معرفی‌نامه {toPersianDigits(latestReferralLetter?.number || '')}</option>
              ))}
            </select>
          </div>
          {activePatient && !latestReferralLetter && <p className="md:col-span-3 rounded-lg border border-dashed border-[#F5B544]/40 bg-[#F5B544]/5 px-3 py-2 text-[11px] text-[#F5B544]">برای ثبت خدمات بیمه‌ای، ابتدا شماره و تاریخ معرفی‌نامه را در بخش «معرفی‌نامه‌های بیمه» پرونده بیمار ثبت کنید. در حال حاضر فقط تعرفه آزاد قابل انتخاب است.</p>}
          {activePatient && latestReferralLetter && activeInsurers.length === 0 && <p className="md:col-span-3 rounded-lg border border-dashed border-[#F5B544]/40 bg-[#F5B544]/5 px-3 py-2 text-[11px] text-[#F5B544]">شرکت بیمه آخرین معرفی‌نامه غیرفعال است؛ برای ثبت خدمت بیمه‌ای، یک معرفی‌نامه جدید با بیمه فعال در پرونده بیمار ثبت کنید.</p>}

          {selectedInsurerId && latestReferralLetter && (
            <div className="md:col-span-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#59A7F5]/30 bg-[#59A7F5]/10 px-4 py-3">
              <div className="text-xs text-[#F4F3F8]">
                <span className="font-semibold">معرفی‌نامه فعال:</span> {latestReferralLetter.insurerName} · شماره {toPersianDigits(latestReferralLetter.number)} · تاریخ {toPersianDigits(latestReferralLetter.dateJalali)}
              </div>
              <span className="text-[11px] text-[#59A7F5]">خدمات جدید فقط به این معرفی‌نامه متصل می‌شوند</span>
            </div>
          )}

          {/* Actual service tariff: searchable; the full list is shown while the query is empty. */}
          <div className="md:col-span-2">
            <label className="mb-1 block font-medium text-[#B9B8C8]">خدمت واقعی انجام‌شده (تعرفه آزاد یا بیمه)</label>
            <TariffSearchPicker
              options={availablePerformedTariffs}
              value={selectedTariffId}
              onChange={(nextId) => {
                setSelectedTariffId(nextId);
                if (nextId) { setServiceCustomName(''); setServiceCustomPrice(''); }
              }}
              placeholder="نام خدمت یا بخشی از کد را تایپ کنید؛ با خالی گذاشتن، همه خدمات نمایش داده می‌شوند"
              ariaLabel="جستجوی خدمت واقعی انجام‌شده"
              allowClear
              clearLabel="بدون انتخاب از فهرست تعرفه‌ها"
              priceForOption={(tar) => tariffTypeOf(tar) === 'insurance' && !isFreeByZeroFranchise ? tar.contractPrice : tar.freePrice}
              descriptionForOption={(tar) => `${tariffTypeOf(tar) === 'insurance' && !isFreeByZeroFranchise ? 'تعرفه بیمه' : 'تعرفه آزاد'} · نسخه ${tar.version}`}
            />
          </div>
          {selectedInsurerId && (
            <>
              {hasInsuranceCoverage && (
                <div className="md:col-span-2">
                  <label className="mb-1 block font-medium text-[#B9B8C8]">خدمت معادل برای درج در اسناد بیمه (اختیاری)</label>
                  <TariffSearchPicker
                    options={availableInsuranceTariffs}
                    value={selectedInsuranceTariffId}
                    onChange={setSelectedInsuranceTariffId}
                    placeholder="نام خدمت بیمه‌ای یا بخشی از کد را تایپ کنید؛ با خالی گذاشتن، همه خدمات نمایش داده می‌شوند"
                    ariaLabel="جستجوی خدمت معادل بیمه‌ای"
                    allowClear
                    clearLabel="بدون خدمت معادل — محاسبه بر اساس خدمت واقعی"
                    priceForOption={(tar) => canViewTreatmentFinancialDetails ? tar.contractPrice : null}
                    descriptionForOption={(tar) => `نسخه ${tar.version}`}
                  />
                </div>
              )}
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">فرانشیز معرفی‌نامه *</label>
                <select
                  value={franchisePercent}
                  disabled={isInsuranceOnly || !hasConfiguredReferralFranchise}
                  onChange={(event) => {
                    const nextValue = event.target.value;
                    if (nextValue === '0' && Number(referralFranchisePercent) > 0) {
                      const confirmed = window.confirm('با انتخاب فرانشیز صفر، این خدمت آزاد محاسبه می‌شود؛ مبلغ آن از بیمار دریافت خواهد شد و در فهرست خدمات ارسالی به بیمه قرار نمی‌گیرد. ادامه می‌دهید؟');
                      if (!confirmed) return;
                    }
                    setFranchisePercent(nextValue);
                    setSelectedInsuranceTariffId('');
                  }}
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] tabular-nums disabled:opacity-50"
                >
                  {hasConfiguredReferralFranchise ? (
                    <>
                      <option value={String(referralFranchisePercent)}>{toPersianDigits(referralFranchisePercent)}٪ · مطابق معرفی‌نامه</option>
                      {referralFranchisePercent !== 0 && <option value="0">۰٪ · ثبت این خدمت به‌صورت آزاد</option>}
                    </>
                  ) : <option value="">درصد فرانشیز در معرفی‌نامه ثبت نشده</option>}
                </select>
              </div>
              {!hasConfiguredReferralFranchise && (
                <p className="md:col-span-3 rounded-lg border border-dashed border-[#F5B544]/40 bg-[#F5B544]/5 px-3 py-2 text-[11px] text-[#F5B544]">
                  درصد فرانشیز این معرفی‌نامه قدیمی ثبت نشده است. برای فعال‌شدن خدمات بیمه‌ای، آن را در پرونده بیمار تکمیل کنید.
                </p>
              )}
              {isFreeByZeroFranchise && (
                <p className="md:col-span-3 rounded-lg border border-[#F5B544]/40 bg-[#F5B544]/5 px-3 py-2 text-[11px] leading-5 text-[#F5B544]">
                  فرانشیز صفر انتخاب شده است؛ این خدمت با قیمت آزاد محاسبه می‌شود، به حساب بیمار منظور می‌شود و هیچ ردیفی از آن برای بیمه ساخته یا ارسال نخواهد شد.
                </p>
              )}
            </>
          )}

          {!selectedTariffId && (
            <div className="md:col-span-3 grid grid-cols-1 md:grid-cols-2 gap-3 rounded-xl border border-[#3D4050] bg-[#20212B] p-3">
              <div className="md:col-span-2">
                <div className="text-xs font-semibold text-[#F4F3F8]">ثبت خدمت واقعی با قیمت دستی</div>
                <p className="mt-1 text-xs leading-6 text-[#B9B8C8]">اگر خدمت واقعی در فهرست تعرفه‌ها نیست، عنوان و مبلغ آن را دستی وارد کنید.</p>
              </div>
              <label className="block text-xs text-[#B9B8C8]">
                عنوان خدمت واقعی *
                <input
                  type="text"
                  value={serviceCustomName}
                  maxLength={160}
                  disabled={!canViewTreatmentFinancialDetails}
                  onChange={(e) => setServiceCustomName(e.target.value)}
                  placeholder="مثال: ترمیم کامپوزیت"
                  className="mt-1 w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] disabled:opacity-40"
                />
              </label>
              <label className="block text-xs text-[#B9B8C8]">
                مبلغ واقعی خدمت (ریال) *
                <input
                  type="text"
                  inputMode="numeric"
                  value={serviceCustomPrice}
                  disabled={!canViewTreatmentFinancialDetails}
                  onChange={(e) => setServiceCustomPrice(formatRialInputPreservingInvalid(e.target.value))}
                  placeholder="مبلغ را وارد کنید"
                  className="mt-1 w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] tabular-nums disabled:opacity-40"
                />
              </label>
              {!canViewTreatmentFinancialDetails && <p className="md:col-span-2 text-[11px] text-[#F5B544]">برای ثبت خدمت آزاد و تعیین مبلغ، مجوز مشاهده محاسبات درمان جاری لازم است؛ یا یک تعرفه مصوب انتخاب کنید.</p>}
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
              disabled={!hasPermission(currentUser, 'manage_discounts') || isInsuranceOnly}
              onChange={(e) => setDiscountAmount(formatRialInputPreservingInvalid(e.target.value))}
              className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] disabled:opacity-40 disabled:cursor-not-allowed"
            />
            {!hasPermission(currentUser, 'manage_discounts') && <p className="mt-1 text-xs leading-6 text-[#B9B8C8]">اعطای تخفیف فقط برای کاربران دارای مجوز امکان‌پذیر است.</p>}
            {hasPermission(currentUser, 'manage_discounts') && !isInsuranceOnly && (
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

        {currentUser?.role !== 'receptionist' && hasPermission(currentUser, 'view_insurance_only_treatments') && hasPermission(currentUser, 'create_insurance_only_treatments') && selectedInsurerId && !isFreeByZeroFranchise && (
          <label className="flex items-start gap-2 rounded-xl border border-[#59A7F5]/30 bg-[#59A7F5]/5 px-3 py-3 text-xs text-[#F4F3F8]">
            <input type="checkbox" checked={isInsuranceOnly} onChange={(e) => {
              const checked = e.target.checked;
              setIsInsuranceOnly(checked);
              if (checked) { setDiscountAmount(''); setDiscountReason(''); }
            }} className="mt-0.5 h-4 w-4 accent-[#59A7F5]" />
            <span><strong>مطالبه کامل از بیمه (استثنای مستقل از فرانشیز معرفی‌نامه)</strong><span className="mt-1 block text-[11px] text-[#B9B8C8]">در این حالت فقط برای همین خدمت سهم بیمار صفر و تمام مبنای تعرفه از بیمه مطالبه می‌شود؛ درصد ثبت‌شده روی معرفی‌نامه تغییر نمی‌کند.</span></span>
          </label>
        )}

        {canViewTreatmentFinancialDetails && (
          <div className="rounded-2xl bg-[#20212B] border border-[#3D4050] p-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 text-xs">
            <div className="min-w-0 rounded-xl border border-[#3D4050] bg-[#2B2D39] px-3 py-3"><span className="block text-[11px] leading-5 text-[#B9B8C8]">قیمت خدمت واقعی:</span><div className="mt-1 text-sm font-bold text-[#F4F3F8] tabular-nums">{formatRial(gross)} ریال</div></div>
            <div className="min-w-0 rounded-xl border border-[#3D4050] bg-[#2B2D39] px-3 py-3"><span className="block text-[11px] leading-5 text-[#B9B8C8]">مبنای سند بیمه:</span><div className="mt-1 text-sm font-bold text-[#B9B8C8] tabular-nums">{formatRial(insuranceBaseAmount)} ریال</div></div>
            <div className="min-w-0 rounded-xl border border-[#3D4050] bg-[#2B2D39] px-3 py-3"><span className="block text-[11px] leading-5 text-[#B9B8C8]">فرانشیز ({franchisePercentValue || 0}٪):</span><div className="mt-1 text-sm font-bold text-[#F5B544] tabular-nums">{formatRial(franchiseAmount)} ریال</div></div>
            <div className="min-w-0 rounded-xl border border-[#3D4050] bg-[#2B2D39] px-3 py-3"><span className="block text-[11px] leading-5 text-[#B9B8C8]">سهم قابل وصول بیمه:</span><div className="mt-1 text-sm font-bold text-[#59A7F5] tabular-nums">{formatRial(insShare)} ریال</div></div>
            <div className="min-w-0 rounded-xl border border-[#3D4050] bg-[#2B2D39] px-3 py-3"><span className="block text-[11px] leading-5 text-[#B9B8C8]">تخفیف:</span><div className="mt-1 text-sm font-bold text-[#F5B544] tabular-nums">{formatRial(discount)} ریال</div></div>
            <div className="min-w-0 rounded-xl border border-[#3D4050] bg-[#2B2D39] px-3 py-3"><span className="block text-[11px] leading-5 text-[#B9B8C8]">{isInsuranceOnly ? 'سهم بیمار (بدون مطالبه)' : 'سهم نهایی بیمار'}:</span><div className="mt-1 text-base font-bold text-[#2EC4A6] tabular-nums">{formatRial(isInsuranceOnly ? initialPatientShare : netPayable)} ریال</div></div>
            {selectedInsurerId && <p className="col-span-full text-[11px] leading-5 text-[#B9B8C8]">{isFreeByZeroFranchise ? 'این خدمت آزاد ثبت می‌شود و برای بیمه ارسال نمی‌شود.' : isInsuranceOnly ? 'فرانشیز و سهم بیمه طبق معرفی‌نامه محاسبه می‌شود؛ سهم بیمار فقط برای گزارش نمایش داده شده و به بدهی اضافه نمی‌شود.' : 'درصد فرانشیز از معرفی‌نامه خوانده شده است و قابل ویرایش نیست؛ در صورت انتخاب صفر، خدمت به‌صورت آزاد ثبت می‌شود.'}</p>}
            {selectedInsurerId && latestReferralLetter?.insuranceCapAmount != null && (
              <p className="col-span-full text-[11px] leading-5 text-[#B9B8C8]">
                سقف سهم بیمه معرفی‌نامه: {formatRial(latestReferralLetter.insuranceCapAmount)} ریال · مصرف‌شده: {referralInsuranceUsed == null ? 'نامعتبر' : `${formatRial(referralInsuranceUsed)} ریال`} · مانده: {referralInsuranceRemaining == null ? 'نامشخص' : `${formatRial(referralInsuranceRemaining)} ریال`}
              </p>
            )}
            {referralCapAdjustment && referralCapAdjustment.excessToPatient > 0 && !isInsuranceOnly && (
              <div className="col-span-full">
                <ReferralCapBreakdown compact
                  letterNumber={latestReferralLetter?.number}
                  capAmount={latestReferralLetter?.insuranceCapAmount || 0}
                  usedBefore={referralCapAdjustment.usedBefore}
                  remainingBefore={referralCapAdjustment.remainingBefore}
                  insuranceShareBeforeCap={referralCapAdjustment.insuranceShareBeforeCap}
                  insuranceShare={referralCapAdjustment.insuranceShare}
                  excessToPatient={referralCapAdjustment.excessToPatient}
                  patientShareBeforeCap={referralCapAdjustment.patientShareBeforeCap}
                  patientShare={referralCapAdjustment.patientShare}
                  discount={discount}
                  netPayable={netPayable}
                />
              </div>
            )}
          </div>
        )}

        {currentUser?.role !== 'receptionist' && hasPermission(currentUser, 'view_hidden_treatments') && canManageHiddenTreatments(currentUser) && (
          <label className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-[#F4F3F8]">
            <input type="checkbox" checked={isHiddenFromReception} onChange={(e) => setIsHiddenFromReception(e.target.checked)} className="h-4 w-4 accent-amber-500" />
            مخفی از پذیرش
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
            disabled={isSavingTreatment || activePatientTreatmentLoading || patientTreatmentOverviewLoading}
            aria-busy={isSavingTreatment || activePatientTreatmentLoading || patientTreatmentOverviewLoading}
            className="h-11 px-6 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] active:bg-[#367DC3] text-white text-xs font-bold flex items-center gap-2 shadow-md shadow-[#59A7F5]/20 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Check size={16} />
            <span>{isSavingTreatment ? 'در حال ثبت درمان…' : 'ثبت نهایی درمان دندانپزشکی'}</span>
          </button>
        </div>
      </form>}

      {showReferralCapConfirmation && referralCapAdjustment && latestReferralLetter && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center overflow-y-auto bg-[#080910]/80 px-3 py-6 backdrop-blur-sm">
          <button
            type="button"
            aria-label="بستن پنجره تأیید"
            onClick={() => setShowReferralCapConfirmation(false)}
            className="absolute inset-0 h-full w-full cursor-default"
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="referral-cap-confirmation-title"
            className="relative z-10 my-auto w-full max-w-3xl overflow-hidden rounded-2xl border border-[#F5B544]/40 bg-[#242631] shadow-2xl shadow-black/60"
          >
            <div className="border-b border-[#F5B544]/25 bg-[#302B24] p-5 sm:p-6">
              <div className="flex items-start gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-amber-300/25 bg-amber-300/10 text-amber-200">
                  <AlertTriangle size={22} />
                </span>
                <div className="min-w-0 flex-1">
                  <h3 id="referral-cap-confirmation-title" className="text-base font-bold leading-7 text-[#F5B544]">
                    هشدار سقف معرفی‌نامه؛ تأیید انتقال مازاد به بیمار
                  </h3>
                  <p className="mt-2 text-sm leading-7 text-[#F4F3F8]">
                    مانده تعهد بیمه برای این خدمت کمتر از سهم بیمه محاسبه‌شده است. در صورت تأیید، بیمه فقط تا سقف باقی‌مانده پرداخت می‌کند و مازاد به سهم بیمار منتقل می‌شود. بدهی پرونده تنها پس از ثبت موفق درمان تغییر می‌کند.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowReferralCapConfirmation(false)}
                  aria-label="بستن"
                  className="rounded-lg p-1.5 text-[#A6A5B5] transition hover:bg-white/5 hover:text-white"
                >
                  <X size={17} />
                </button>
              </div>
            </div>

            <div className="space-y-4 p-5">
              <ReferralCapBreakdown
                letterNumber={latestReferralLetter.number}
                capAmount={latestReferralLetter.insuranceCapAmount || 0}
                usedBefore={referralCapAdjustment.usedBefore}
                remainingBefore={referralCapAdjustment.remainingBefore}
                insuranceShareBeforeCap={referralCapAdjustment.insuranceShareBeforeCap}
                insuranceShare={referralCapAdjustment.insuranceShare}
                excessToPatient={referralCapAdjustment.excessToPatient}
                patientShareBeforeCap={referralCapAdjustment.patientShareBeforeCap}
                patientShare={referralCapAdjustment.patientShare}
                discount={discount}
                netPayable={netPayable}
              />
              <div className="rounded-xl border border-[#F5B544]/35 bg-[#302B24] px-4 py-3 text-xs leading-7 text-[#FFE2A6]">
                این مبلغ وجه دریافتی نیست و فقط پس از ثبت موفق درمان به بدهی پرونده افزوده می‌شود. با تغییر خدمت، مبلغ یا تخفیف، محاسبه و تأیید قبلی معتبر نخواهد بود.
              </div>

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={() => setShowReferralCapConfirmation(false)}
                  className="h-10 rounded-xl border border-[#4A4D5D] bg-[#2A2D39] px-4 text-xs font-semibold text-[#D7D6E0] transition hover:bg-[#353847]"
                >
                  بازگشت و بازبینی
                </button>
                <button
                  type="button"
                  disabled={isSavingTreatment}
                  onClick={() => { void handleSaveTreatment(true); }}
                  className="h-10 rounded-xl border border-emerald-300/30 bg-emerald-500/15 px-5 text-xs font-bold text-emerald-100 transition hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="inline-flex items-center gap-2"><Check size={15} /> تأیید و ثبت؛ افزایش بدهی {formatRial(netPayable)} ریال</span>
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {editingTreatment && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-2xl rounded-2xl border border-[#3D4050] bg-[#242631] p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-[#30323E] pb-3">
              <div>
                <h3 className="text-sm font-bold text-[#F4F3F8]">ویرایش درمان</h3>
                <p className="mt-1 text-[11px] text-[#B9B8C8]">
                  {editingTreatment.patientName} · پرونده {toPersianDigits(editingTreatment.fileNumber)}
                </p>
              </div>
              <button type="button" onClick={() => setEditingTreatment(null)}
                className="rounded-lg px-2 py-1 text-[#B9B8C8] hover:bg-[#343644]">بستن</button>
            </div>
            <form onSubmit={handleSaveTreatmentEdit} className="space-y-3 text-xs">
              {canEditTreatmentRecords && (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block text-[#B9B8C8]">عنوان خدمت
                      <input value={treatmentEditForm.serviceName}
                        onChange={event => setTreatmentEditForm(prev => ({ ...prev, serviceName: event.target.value }))}
                        maxLength={160} required
                        className="mt-1 h-10 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8]" />
                    </label>
                    <label className="block text-[#B9B8C8]">کد خدمت
                      <input value={treatmentEditForm.serviceCode}
                        onChange={event => setTreatmentEditForm(prev => ({ ...prev, serviceCode: event.target.value }))}
                        maxLength={80} required
                        className="mt-1 h-10 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8]" />
                    </label>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block text-[#B9B8C8]">شماره دندان
                      <input type="number" value={treatmentEditForm.toothNumber}
                        onChange={event => setTreatmentEditForm(prev => ({ ...prev, toothNumber: event.target.value }))}
                        min={11} max={85} required
                        className="mt-1 h-10 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8]" />
                    </label>
                    <label className="block text-[#B9B8C8]">پزشک انجام‌دهنده
                      <select value={treatmentEditForm.doctorId}
                        onChange={event => setTreatmentEditForm(prev => ({ ...prev, doctorId: event.target.value }))}
                        required
                        className="mt-1 h-10 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8]">
                        <option value="">انتخاب پزشک</option>
                        {treatmentEditForm.doctorId && !doctors.some(doctor => doctor.id === treatmentEditForm.doctorId) &&
                          <option value={treatmentEditForm.doctorId}>{editingTreatment.doctorName || 'پزشک قبلی'}</option>}
                        {doctors.map(doctor => <option key={doctor.id} value={doctor.id}>{doctor.fullName}</option>)}
                      </select>
                    </label>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block text-[#B9B8C8]">تاریخ
                      <input value={treatmentEditForm.dateJalali}
                        onChange={event => setTreatmentEditForm(prev => ({ ...prev, dateJalali: event.target.value }))}
                        dir="ltr" required
                        className="mt-1 h-10 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8]" />
                    </label>
                    <label className="block text-[#B9B8C8]">ساعت
                      <input value={treatmentEditForm.time}
                        onChange={event => setTreatmentEditForm(prev => ({ ...prev, time: event.target.value }))}
                        dir="ltr" required
                        className="mt-1 h-10 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8]" />
                    </label>
                  </div>
                  <label className="block text-[#B9B8C8]">یادداشت
                    <input value={treatmentEditForm.notes}
                      onChange={event => setTreatmentEditForm(prev => ({ ...prev, notes: event.target.value }))}
                      maxLength={1000}
                      className="mt-1 h-10 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8]" />
                  </label>
                </>
              )}
              {canEditTreatmentFinancials && !editingTreatment.insurerId &&
                !editingTreatment.isInsuranceOnly && !editingTreatment.isFreeByZeroFranchise && (
                <label className="block text-[#B9B8C8]">مبلغ کل درمان (ریال)
                  <input type="text" inputMode="numeric" value={treatmentEditForm.grossAmount}
                    onChange={event => setTreatmentEditForm(prev => ({ ...prev, grossAmount: formatRialInputPreservingInvalid(event.target.value) }))}
                    className="mt-1 h-10 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8]" />
                </label>
              )}
              <div className="flex justify-end gap-2 border-t border-[#30323E] pt-3">
                <button type="button" onClick={() => setEditingTreatment(null)}
                  className="rounded-xl border border-[#3D4050] px-4 py-2 text-[#B9B8C8]">انصراف</button>
                <button type="submit"
                  className="rounded-xl bg-[#367DC3] px-5 py-2 font-bold text-white">ذخیره تغییرات</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================== TREATMENTS HISTORY TABLE ===================== */}
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5">
        <h3 className="text-sm font-bold text-[#F4F3F8] pb-3 border-b border-[#30323E] mb-3">
          {activePatient ? `سوابق درمان پرونده ${activePatient.firstName} ${activePatient.lastName}` : 'آخرین درمان‌های ثبت شده در کلینیک'}
        </h3>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="text-[#B9B8C8] border-b border-[#30323E] pb-2">
                <th className="py-2.5 font-medium">تاریخ و ساعت</th>
                <th className="py-2.5 font-medium">بیمار</th>
                <th className="py-2.5 font-medium">شماره دندان</th>
                <th className="py-2.5 font-medium">شرح خدمت</th>
                <th className="py-2.5 font-medium">پزشک انجام‌دهنده</th>
                <th className="py-2.5 font-medium">کاربر ثبت‌کننده</th>
                {canViewFinancialBalance && <th className="py-2.5 font-medium">مبلغ کل</th>}
                {canViewFinancialBalance && <th className="py-2.5 font-medium">سهم بیمه</th>}
                {canViewFinancialBalance && <th className="py-2.5 font-medium">تخفیف</th>}
                {canViewFinancialBalance && <th className="py-2.5 font-medium">سهم خالص بیمار</th>}
                <th className="py-2.5 font-medium">تعرفه</th>
                {(canEditTreatmentRecords || canEditTreatmentFinancials || canDeleteTreatmentRecords) &&
                  <th className="py-2.5 font-medium text-center">عملیات</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#30323E]/50">
              {visibleTreatmentHistory.map((t) => (
                <tr key={t.id} className="hover:bg-[#2B2D39]/40">
                  <td className="py-3 font-medium tabular-nums">{toPersianDigits(t.dateJalali)} - {toPersianDigits(t.time)}</td>
                  <td className="py-3 font-semibold text-[#F4F3F8]">
                    {t.patientName} <span className="text-[11px] text-[#B9B8C8]">{toPersianDigits(t.fileNumber)}</span>
                  </td>
                  <td className="py-3">
                    <span className="px-2 py-0.5 rounded-md bg-[#2B2D39] text-[#59A7F5] font-bold tabular-nums">
                      <ToothNumberDisplay toothNumber={t.toothNumber} notation={currentUser?.toothNumberDisplay || 'fdi'} />
                    </span>
                  </td>
                  <td className="py-3 font-medium text-[#F4F3F8]">{t.serviceName}</td>
                  <td className="py-3 text-[#B9B8C8]">{t.doctorName}</td>
                  <td className="py-3 text-[11px] text-[#59A7F5] font-medium">
                    {t.createdBy || 'نامشخص (اطلاعات تاریخی موجود نیست)'}
                  </td>
                  {canViewFinancialBalance && <td className="py-3 tabular-nums">{formatRial(t.grossAmount)} ریال</td>}
                  {canViewFinancialBalance && <td className="py-3 text-[#59A7F5] tabular-nums">{formatRial(t.insuranceShare)} ریال</td>}
                  {canViewFinancialBalance && <td className="py-3 text-[#F5B544] tabular-nums">{t.discount > 0 ? `${formatRial(t.discount)} ریال` : '—'}</td>}
                  {canViewFinancialBalance && (
                    <td className="py-3 text-[#2EC4A6] font-bold tabular-nums">
                      {t.netPayable === 0 && t.discount > 0 ? (
                        <span className="text-[#F5B544]">۰ ریال (تخفیف کامل)</span>
                      ) : (
                        `${formatRial(t.netPayable)} ریال`
                      )}
                    </td>
                  )}
                  <td className="py-3 text-[#B9B8C8] text-[11px]">{t.tariffVersion || '—'}</td>
                  {(canEditTreatmentRecords || canEditTreatmentFinancials || canDeleteTreatmentRecords) && (
                    <td className="py-3 text-center">
                      <div className="inline-flex items-center gap-1">
                        {(canEditTreatmentRecords || (canEditTreatmentFinancials && t.insurerId !== '__protected__' && !t.insurerId)) && (
                          <button type="button" onClick={() => beginEditTreatment(t)}
                            className="rounded-lg p-1.5 text-[#59A7F5] hover:bg-[#343644]"
                            title="ویرایش درمان">
                            <Pencil size={14} />
                          </button>
                        )}
                        {canDeleteTreatmentRecords && !t.insurerId && !t.isInsuranceOnly &&
                          !t.isFreeByZeroFranchise && !(t.insuranceShare > 0) &&
                          !t.insuranceClaimBaseAmount && (
                          <button type="button" onClick={() => handleDeleteTreatmentRecord(t)}
                            className="rounded-lg p-1.5 text-[#EF8B96] hover:bg-[#4A2932]"
                            title="حذف درمان">
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
              {visibleTreatmentHistory.length === 0 && (
                <tr>
                  <td colSpan={7 + (canViewFinancialBalance ? 4 : 0) + ((canEditTreatmentRecords || canEditTreatmentFinancials || canDeleteTreatmentRecords) ? 1 : 0)}
                    className="py-6 text-center text-[#85869A]">
                    {!canReadTreatmentHistory
                      ? 'این حساب مجوز مشاهده سوابق درمان را ندارد؛ فقط امکان ثبت درمان فعال است.'
                      : activePatient
                        ? activePatientTreatmentLoading
                          ? 'در حال دریافت سوابق درمان...'
                          : activePatientTreatmentError || 'درمانی برای این پرونده ثبت نشده است.'
                        : latestClinicTreatmentsLoading
                          ? 'در حال دریافت آخرین درمان‌ها...'
                          : latestClinicTreatmentsError || 'درمانی برای نمایش وجود ندارد.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {activePatient && canReadTreatmentHistory && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[#30323E] pt-3 text-xs">
            <span className="text-[#85869A]">
              {toPersianDigits(activePatientTreatmentRows.length)} مورد از {toPersianDigits(activePatientTreatmentTotal)} درمان · صفحه {toPersianDigits(activePatientTreatmentPage)}
            </span>
            <div className="flex items-center gap-2">
              <button type="button"
                disabled={activePatientTreatmentPage <= 1 || activePatientTreatmentLoading}
                onClick={() => setActivePatientTreatmentPage(page => Math.max(1, page - 1))}
                className="rounded-lg bg-[#343644] px-3 py-2 text-[#F4F3F8] disabled:opacity-40">صفحه قبل</button>
              <button type="button"
                disabled={!activePatientTreatmentHasMore || activePatientTreatmentLoading}
                onClick={() => setActivePatientTreatmentPage(page => page + 1)}
                className="rounded-lg bg-[#343644] px-3 py-2 text-[#F4F3F8] disabled:opacity-40">
                {activePatientTreatmentLoading ? 'در حال دریافت...' : 'صفحه بعد'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
