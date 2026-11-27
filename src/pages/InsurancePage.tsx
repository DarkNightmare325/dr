/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { printElement } from '../utils/printing';
import {
  ShieldCheck,
  FileText,
  Plus,
  CheckCircle2,
  AlertTriangle,
  X,
  Edit2,
  Printer,
  Clock,
  Send,
  Camera,
  Image,
} from 'lucide-react';
import { useClinic } from '../context/ClinicContext';
import { formatRial, toPersianDigits, formatCurrencyWithCommas, parseRialInput, getCurrentJalaliDate, jalaliToGregorian } from '../utils/jalali';
import { InsuranceCompany, TariffItem, Patient, PatientReferralLetter } from '../types';
import { toEnglishDigits } from '../utils/jalali';
import { normalizeTariffServiceCode } from '../utils/financialValidation';
import { hasPermission } from '../utils/authorization';
import { InsuranceSubmissionPrintPreview } from '../components/InsuranceSubmissionPrintPreview';

export const InsurancePage: React.FC = () => {
  const {
    insurers,
    tariffs,
    getPatientByFileNumber,
    queryPatientReferralsByInsurer,
    getClaimTreatments,
    clinicIdentity,
    claims,
    insuranceReceipts,
    getInsuranceClaimAccountingSummary,
    setActivePatient,
    setActiveModule,
    setActiveReferralLetterId,
    addInsuranceCompany,
    updateInsuranceCompany,
    addTariff,
    updateTariff,
    updateClaimReview,
    closeInsuranceClaim,
    updateReferralLetterMaterials,
    submitClaimBatch,
    currentUser,
  } = useClinic();

  const canManageTariffs = hasPermission(currentUser, 'manage_tariffs');
  const canCreateInsurers = hasPermission(currentUser, 'create_insurance');
  const canEditInsurers = hasPermission(currentUser, 'edit_insurance');
  const canDeleteInsurers = hasPermission(currentUser, 'delete_insurance');
  const canApproveInsurers = hasPermission(currentUser, 'approve_insurance');
  const canViewInsuranceServices = hasPermission(currentUser, 'view_insurance_services');
  const canCreateTariffs = canManageTariffs || hasPermission(currentUser, 'create_tariffs');
  const canEditTariffs = canManageTariffs || hasPermission(currentUser, 'edit_tariffs');
  const canDeleteTariffs = canManageTariffs || hasPermission(currentUser, 'delete_tariffs');
  const canApproveTariffs = canManageTariffs || hasPermission(currentUser, 'approve_tariffs');
  const canSubmitInsuranceClaims = hasPermission(currentUser, 'submit_insurance_claims');
  const canApproveInsuranceClaims = hasPermission(currentUser, 'approve_insurance');
  const canReceiveInsurancePayments = hasPermission(currentUser, 'receive_insurance_payments');
  const canViewInsurerDirectory = hasPermission(currentUser, 'view_insurance') ||
    canCreateInsurers || canEditInsurers || canDeleteInsurers || canApproveInsurers;
  const canViewTariffDirectory = hasPermission(currentUser, 'view_tariffs') ||
    canManageTariffs || canViewInsuranceServices ||
    canCreateTariffs || canEditTariffs || canDeleteTariffs || canApproveTariffs;
  const canViewInsuranceDetails = canViewInsurerDirectory || canViewTariffDirectory;
  const [insuranceReceiptTotalsByClaim, setInsuranceReceiptTotalsByClaim] = useState<Record<string, number>>({});
  const [insuranceReceiptSummaryLoading, setInsuranceReceiptSummaryLoading] = useState(false);
  const [insuranceReceiptSummaryError, setInsuranceReceiptSummaryError] = useState('');
  useEffect(() => {
    if (!canApproveInsuranceClaims && !canReceiveInsurancePayments && !hasPermission(currentUser, 'view_accounting')) {
      setInsuranceReceiptTotalsByClaim({});
      setInsuranceReceiptSummaryLoading(false);
      setInsuranceReceiptSummaryError('');
      return;
    }
    let active = true;
    setInsuranceReceiptSummaryLoading(true);
    setInsuranceReceiptSummaryError('');
    getInsuranceClaimAccountingSummary().then(summary => {
      if (!active) return;
      setInsuranceReceiptTotalsByClaim(Object.fromEntries(
        summary.receiptTotalsByClaim.map(row => [row.claimId, row.received])
      ));
    }).catch(error => {
      console.error('Could not load SQL insurance receipt totals:', error);
      if (active) {
        setInsuranceReceiptTotalsByClaim({});
        setInsuranceReceiptSummaryError(error instanceof Error ? error.message : 'دریافت مجموع وصول بیمه ناموفق بود.');
      }
    }).finally(() => {
      if (active) setInsuranceReceiptSummaryLoading(false);
    });
    return () => { active = false; };
  }, [canApproveInsuranceClaims, canReceiveInsurancePayments, currentUser, insuranceReceipts, getInsuranceClaimAccountingSummary]);

  const getClaimReceivedTotal = (claimId: string) => insuranceReceiptTotalsByClaim[claimId] || 0;


  const canPrintInsuranceServices = hasPermission(currentUser, 'print_documents') && hasPermission(currentUser, 'print_insurance_services') && canViewInsuranceDetails;
  const initialInsuranceTab = canSubmitInsuranceClaims
    ? 'patient_claims'
    : (canApproveInsuranceClaims || canReceiveInsurancePayments)
      ? 'deductions'
      : canViewInsurerDirectory
        ? 'insurers'
        : 'tariffs';
  const [activeTab, setActiveTab] = useState<'patient_claims' | 'submission_history' | 'insurers' | 'tariffs' | 'deductions'>(initialInsuranceTab);
  const [selectedPrintBatchKey, setSelectedPrintBatchKey] = useState<string | null>(null);
  const [selectedPrintTreatments, setSelectedPrintTreatments] = useState<import('../types').TreatmentRecord[]>([]);
  const [selectedPrintPatients, setSelectedPrintPatients] = useState<Patient[]>([]);
  useEffect(() => {
    const batch = submissionHistory.find(item => item.key === selectedPrintBatchKey);
    if (!batch) {
      setSelectedPrintTreatments([]);
      return;
    }
    let active = true;
    getClaimTreatments(batch.claims.map(claim => claim.id)).then(rows => {
      if (active) setSelectedPrintTreatments(rows);
    }).catch(error => {
      console.error('Could not load batch-linked treatment rows for insurance print:', error);
      if (active) setSelectedPrintTreatments([]);
    });
    return () => { active = false; };
  }, [selectedPrintBatchKey, getClaimTreatments]);


  // Selected Insurer for Patient Claims Tab (Section 14.9: Insurer selection first)
  const [selectedInsurerIdForClaims, setSelectedInsurerIdForClaims] = useState<string>('ins_iran');
  const [claimsSubFilter, setClaimsSubFilter] = useState<'all' | 'unsubmitted' | 'submitted' | 'overdue_20'>('all');
  const [insuranceReferralPageRows, setInsuranceReferralPageRows] = useState<Array<{
    patient: Pick<Patient, 'id' | 'fileNumber' | 'firstName' | 'lastName'>;
    letter: PatientReferralLetter;
  }>>([]);
  const [insuranceReferralPage, setInsuranceReferralPage] = useState(1);
  const [insuranceReferralTotal, setInsuranceReferralTotal] = useState(0);
  const [insuranceReferralHasMore, setInsuranceReferralHasMore] = useState(false);
  const [insuranceReferralLoading, setInsuranceReferralLoading] = useState(false);
  const [insuranceReferralError, setInsuranceReferralError] = useState('');
  const insuranceReferralPageSize = 100;

  useEffect(() => {
    if (activeTab !== 'patient_claims' || !selectedInsurerIdForClaims) {
      setInsuranceReferralPageRows([]);
      setInsuranceReferralTotal(0);
      setInsuranceReferralHasMore(false);
      setInsuranceReferralLoading(false);
      setInsuranceReferralError('');
      return;
    }
    let active = true;
    setInsuranceReferralLoading(true);
    setInsuranceReferralError('');
    queryPatientReferralsByInsurer({
      insurerId: selectedInsurerIdForClaims,
      limit: insuranceReferralPageSize,
      offset: (insuranceReferralPage - 1) * insuranceReferralPageSize,
    }).then(page => {
      if (!active) return;
      setInsuranceReferralPageRows(page.records);
      setInsuranceReferralTotal(page.total);
      setInsuranceReferralHasMore(page.hasMore);
    }).catch(error => {
      console.error('Could not load insurer referral worklist page:', error);
      if (active) {
        setInsuranceReferralPageRows([]);
        setInsuranceReferralTotal(0);
        setInsuranceReferralHasMore(false);
        setInsuranceReferralError(error instanceof Error ? error.message : 'دریافت فهرست معرفی‌نامه‌ها ناموفق بود.');
      }
    }).finally(() => {
      if (active) setInsuranceReferralLoading(false);
    });
    return () => { active = false; };
  }, [activeTab, selectedInsurerIdForClaims, insuranceReferralPage, queryPatientReferralsByInsurer]);

  // Selected claims for Batch submission
  const [selectedClaimIds, setSelectedClaimIds] = useState<string[]>([]);
  const [batchNumberInput, setBatchNumberInput] = useState<string>('BATCH-1404-01');


  // Insurer Add / Edit Modal (Section 14.12)
  const [isInsurerModalOpen, setIsInsurerModalOpen] = useState(false);
  const [editingInsurerId, setEditingInsurerId] = useState<string | null>(null);
  const [insurerName, setInsurerName] = useState('');
  const [insurerContractNo, setInsurerContractNo] = useState('');
  const [insurerValidity, setInsurerValidity] = useState('۱۴۰۴/۱۲/۲۹');
  const [insurerCapAmount, setInsurerCapAmount] = useState(''); // empty = null (no cap)
  const [insurerIsActive, setInsurerIsActive] = useState(true);

  // New Tariff Modal
  const [isTariffModalOpen, setIsTariffModalOpen] = useState(false);
  const [editingTariffId, setEditingTariffId] = useState<string | null>(null);
  const [tariffType, setTariffType] = useState<'free' | 'insurance'>('insurance');
  const [selectedInsurerIdForTariff, setSelectedInsurerIdForTariff] = useState('');
  const [serviceCode, setServiceCode] = useState('');
  const [serviceName, setServiceName] = useState('');
  const [freePrice, setFreePrice] = useState('');
  const [contractPrice, setContractPrice] = useState('');
  const [tariffVersion, setTariffVersion] = useState('');

  // Claim Decision Modal
  const [activeClaimId, setActiveClaimId] = useState<string | null>(null);
  const activeClaim = claims.find((claim) => claim.id === activeClaimId) || null;
  const [claimDecision, setClaimDecision] = useState<'transfer_to_patient' | 'discount' | 'remain_receivable'>('remain_receivable');
  const [decisionNotes, setDecisionNotes] = useState('');
  const [claimAcceptedAmount, setClaimAcceptedAmount] = useState('');
  const [claimRejectedAmount, setClaimRejectedAmount] = useState('');
  const [claimReceiptAmount, setClaimReceiptAmount] = useState('');
  const [claimReceiptDate, setClaimReceiptDate] = useState(getCurrentJalaliDate());
  const [claimReceiptMethod, setClaimReceiptMethod] = useState('انتقال بانکی');
  const [claimReceiptTracking, setClaimReceiptTracking] = useState('');

  // Flag introduction letters more than 20 calendar days old (Tehran local date).
  const isOverdue20Days = (dateJalali?: string) => {
    if (!dateJalali) return false;
    const parse = (value: string) => value.replace(/[۰-۹]/g, (w) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(w).toString()).split('/').map(Number);
    const [year, month, day] = parse(dateJalali);
    const [todayYear, todayMonth, todayDay] = parse(getCurrentJalaliDate());
    if (!year || !month || !day || month > 12 || day > 31) return false;
    try {
      const [gy, gm, gd] = jalaliToGregorian(year, month, day);
      const [ty, tm, td] = jalaliToGregorian(todayYear, todayMonth, todayDay);
      const introUtc = Date.UTC(gy, gm - 1, gd);
      const todayUtc = Date.UTC(ty, tm - 1, td);
      return Math.floor((todayUtc - introUtc) / 86400000) > 20;
    } catch {
      return false;
    }
  };

  // Build the worklist from patient referral letters so a letter appears even before any service is registered.
  const insurerClaims = claims.filter((claim) => claim.insurerId === selectedInsurerIdForClaims);
  const allReferralRows = insuranceReferralPageRows.map(({ patient, letter }) => {
    const letterClaims = insurerClaims.filter((claim) =>
      claim.fileNumber === patient.fileNumber &&
      (claim.referralLetterId
        ? claim.referralLetterId === letter.id
        : claim.letterOfIntroNumber === letter.number && claim.letterOfIntroDateJalali === letter.dateJalali)
    );
    const activeClaims = letterClaims.filter((claim) => !claim.isClosed);
    const pendingClaims = activeClaims.filter((claim) => claim.submissionStatus === 'unsubmitted');
    const preOpReceived = letter.preOpPhotoReceived ?? (letterClaims.length > 0 && letterClaims.every((claim) => Boolean(claim.preOpPhotoReceived)));
    const postOpReceived = letter.postOpPhotoReceived ?? (letterClaims.length > 0 && letterClaims.every((claim) => Boolean(claim.postOpPhotoReceived)));
    const cbctReceived = letter.cbctPhotoReceived ?? (letterClaims.length > 0 && letterClaims.every((claim) => Boolean(claim.cbctPhotoReceived)));
    return {
      key: patient.id + ':' + letter.id,
      patient,
      letter,
      claims: letterClaims,
      pendingClaims,
      services: [...new Set(letterClaims.map((claim) => claim.serviceName))],
      isOverdue: isOverdue20Days(letter.dateJalali),
      isSubmitted: activeClaims.length > 0 && activeClaims.every((claim) => claim.submissionStatus === 'submitted'),
      preOpReceived,
      postOpReceived,
      cbctReceived,
      claimedTotal: letterClaims.reduce((total, claim) => total + (Number.isSafeInteger(claim.claimedAmount) ? claim.claimedAmount : 0), 0),
      expectedTotal: letterClaims.reduce((total, claim) => total + (Number.isSafeInteger(claim.expectedInsuranceAmount) ? (claim.expectedInsuranceAmount ?? 0) : 0), 0),
    };
  });
  const displayedPatientClaims = allReferralRows.filter((row) => {
    if (claimsSubFilter === 'unsubmitted') return row.pendingClaims.length > 0;
    if (claimsSubFilter === 'submitted') return row.claims.some((claim) => claim.submissionStatus === 'submitted');
    if (claimsSubFilter === 'overdue_20') return row.isOverdue;
    return true;
  });
  const submissionHistory = Array.from(claims
    .filter((claim) => claim.submissionStatus === 'submitted' && Boolean(claim.submissionBatchNo?.trim()))
    .reduce((groups, claim) => {
      const date = claim.submissionDateJalali || 'نامشخص';
      const key = [claim.insurerId, claim.submissionBatchNo!.trim(), date].join('|');
      const group = groups.get(key) || {
        key,
        insurerId: claim.insurerId,
        insurerName: claim.insurerName,
        batchNo: claim.submissionBatchNo!.trim(),
        date,
        submittedBy: claim.submittedBy || 'نامشخص',
        claims: [] as typeof claims,
      };
      group.claims.push(claim);
      groups.set(key, group);
      return groups;
    }, new Map<string, {
      key: string;
      insurerId: string;
      insurerName: string;
      batchNo: string;
      date: string;
      submittedBy: string;
      claims: typeof claims;
    }>()).values())
    .map((batch) => ({
      ...batch,
      totalClaimed: batch.claims.reduce((sum, claim) => sum + claim.claimedAmount, 0),
      totalExpected: batch.claims.reduce((sum, claim) => sum + (claim.expectedInsuranceAmount ?? claim.claimedAmount), 0),
    }))
    .sort((left, right) => toEnglishDigits(right.date).localeCompare(toEnglishDigits(left.date)) || right.batchNo.localeCompare(left.batchNo));

  const handlePrintReferral = (patient: Pick<Patient, 'fileNumber'>, referralLetterId: string) => {
    const fullPatient = getPatientByFileNumber(patient.fileNumber);
    if (!fullPatient) {
      alert('دریافت اطلاعات کامل پرونده برای چاپ معرفی‌نامه انجام نشد.');
      return;
    }
    setActivePatient(fullPatient);
    setActiveReferralLetterId(referralLetterId);
    setActiveModule('documents');
  };

  // Toggle claim selection for batch submission
  const handleToggleClaimSelect = (id: string) => {
    if (selectedClaimIds.includes(id)) {
      setSelectedClaimIds(selectedClaimIds.filter((cid) => cid !== id));
    } else {
      setSelectedClaimIds([...selectedClaimIds, id]);
    }
  };

  const handleSelectAllUnsubmitted = () => {
    const unsubmittedIds = displayedPatientClaims.flatMap((row) => row.pendingClaims.map((claim) => claim.id));
    setSelectedClaimIds(unsubmittedIds);
  };

  // Batch Submit Action
  const handleExecuteBatchSubmission = () => {
    if (!canSubmitInsuranceClaims) { alert('مجوز ارسال پرونده‌های بیمه برای این حساب فعال نیست.'); return; }
    if (selectedClaimIds.length === 0) {
      alert('لطفاً حداقل یک پرونده را برای ارسال به بیمه انتخاب کنید.');
      return;
    }
    const submitted = submitClaimBatch(selectedClaimIds, batchNumberInput);
    if (!submitted) {
      alert('ارسال انجام نشد؛ شماره دسته را بررسی کنید و فقط پرونده‌های ارسال‌نشده را انتخاب کنید.');
      return;
    }
    alert(`تعداد ${selectedClaimIds.length} پرونده با موفقیت در قالب دسته "${batchNumberInput}" به شرکت بیمه ارسال گردید.`);
    setSelectedClaimIds([]);
  };

  // Insurer Modal Open/Save
  const handleOpenAddInsurer = () => {
    if (!canCreateInsurers) { alert('مجوز ایجاد شرکت بیمه برای این حساب فعال نیست.'); return; }
    setEditingInsurerId(null);
    setInsurerName('');
    setInsurerContractNo('');
    setInsurerValidity(getCurrentJalaliDate());
    setInsurerCapAmount('');
    setInsurerIsActive(canApproveInsurers);
    setIsInsurerModalOpen(true);
  };

  const handleOpenEditInsurer = (ins: InsuranceCompany) => {
    if (!canEditInsurers) { alert('مجوز ویرایش شرکت بیمه برای این حساب فعال نیست.'); return; }
    setEditingInsurerId(ins.id);
    setInsurerName(ins.name);
    setInsurerContractNo(ins.contractNumber);
    setInsurerValidity(ins.validityJalali);
    setInsurerCapAmount(ins.capAmount !== null && ins.capAmount !== undefined ? formatCurrencyWithCommas(String(ins.capAmount)) : '');
    setInsurerIsActive(ins.isActive);
    setIsInsurerModalOpen(true);
  };

  const handleSetInsurerActive = (insurer: InsuranceCompany, nextActive: boolean) => {
    if (nextActive ? !canApproveInsurers : !canDeleteInsurers) {
      alert(nextActive ? 'مجوز تأیید و فعال‌سازی بیمه‌گر برای این حساب فعال نیست.' : 'مجوز غیرفعال‌سازی بیمه‌گر برای این حساب فعال نیست.');
      return;
    }
    if (!updateInsuranceCompany(insurer.id, { isActive: nextActive })) {
      alert('تغییر وضعیت بیمه‌گر انجام نشد؛ مجوز مستقل و وضعیت قرارداد را بررسی کنید.');
      return;
    }
    alert(nextActive ? 'شرکت بیمه فعال شد.' : 'شرکت بیمه غیرفعال شد و سوابق آن حفظ گردید.');
  };

  const handleSaveInsurer = (e: React.FormEvent) => {
    e.preventDefault();
    if (editingInsurerId ? !canEditInsurers : !canCreateInsurers) {
      alert('مجوز ایجاد یا ویرایش شرکت بیمه برای این حساب فعال نیست.');
      return;
    }
    const previousInsurer = editingInsurerId ? insurers.find(item => item.id === editingInsurerId) : undefined;
    const activeStatusChanged = Boolean(previousInsurer) && previousInsurer!.isActive !== insurerIsActive;
    if ((insurerIsActive && !previousInsurer && !canApproveInsurers) ||
        (activeStatusChanged && insurerIsActive && !canApproveInsurers) ||
        (activeStatusChanged && !insurerIsActive && !canDeleteInsurers)) {
      alert('تغییر وضعیت فعال‌بودن شرکت بیمه به مجوز تأیید یا غیرفعال‌سازی مستقل نیاز دارد.');
      return;
    }
    if (!insurerName.trim()) {
      alert('نام شرکت بیمه الزامی است.');
      return;
    }

    const capVal = insurerCapAmount.trim() ? parseRialInput(insurerCapAmount) : null;

    if (!insurerContractNo.trim()) {
      alert('شماره قرارداد شرکت بیمه الزامی است.');
      return;
    }
    if (insurerCapAmount.trim() && (!Number.isSafeInteger(capVal) || (capVal ?? -1) < 0)) {
      alert('سقف تعهد باید عدد صحیح و غیرمنفی باشد.');
      return;
    }

    const saved = editingInsurerId
      ? updateInsuranceCompany(editingInsurerId, {
          name: insurerName,
          contractNumber: insurerContractNo,
          validityJalali: insurerValidity,
          capAmount: capVal,
          isActive: insurerIsActive,
        })
      : addInsuranceCompany({
          name: insurerName,
          contractNumber: insurerContractNo,
          validityJalali: insurerValidity,
          capAmount: capVal,
          isActive: insurerIsActive,
        });
    if (!saved) {
      alert('ذخیره بیمه‌گر انجام نشد؛ تاریخ اعتبار، نام تکراری، شماره قرارداد و سقف تعهد را بررسی کنید.');
      return;
    }
    alert(editingInsurerId ? 'مشخصات شرکت بیمه با موفقیت ویرایش شد.' : 'شرکت بیمه جدید با موفقیت اضافه شد.');
    setIsInsurerModalOpen(false);
  };

  const handleOpenEditTariff = (tariff: TariffItem) => {
    if (!canEditTariffs) return;
    setEditingTariffId(tariff.id);
    const resolvedTariffType = tariff.tariffType ?? (tariff.insuranceId ? 'insurance' : 'free');
    setTariffType(resolvedTariffType);
    setSelectedInsurerIdForTariff(tariff.insuranceId || '');
    setServiceCode(tariff.serviceCode);
    setServiceName(tariff.serviceName);
    setFreePrice(tariff.freePrice > 0 ? formatCurrencyWithCommas(String(tariff.freePrice)) : '');
    setContractPrice(formatCurrencyWithCommas(String(tariff.contractPrice)));
    setTariffVersion(tariff.version);
    setIsTariffModalOpen(true);
  };

  const handleSetTariffActive = (tariff: TariffItem, nextActive: boolean) => {
    if (nextActive ? !canApproveTariffs : !canDeleteTariffs) {
      alert(nextActive ? 'مجوز تأیید و فعال‌سازی نسخه تعرفه برای این حساب فعال نیست.' : 'مجوز غیرفعال‌سازی نسخه تعرفه برای این حساب فعال نیست.');
      return;
    }
    if (!updateTariff(tariff.id, { isActive: nextActive })) {
      alert('تغییر وضعیت نسخه تعرفه انجام نشد؛ مجوز یا سوابق نسخه را بررسی کنید.');
      return;
    }
    alert(nextActive ? 'نسخه تعرفه تأیید و فعال شد.' : 'نسخه تعرفه غیرفعال شد؛ سوابق درمان قبلی حفظ شدند.');
  };

  const handleAddTariffSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (editingTariffId ? !canEditTariffs : !canCreateTariffs) {
      alert('مجوز ایجاد یا ویرایش تعرفه برای این حساب فعال نیست.');
      return;
    }
    if ((tariffType === 'insurance' && !selectedInsurerIdForTariff) || !serviceName.trim() || !tariffVersion.trim()) {
      alert(tariffType === 'insurance'
        ? 'لطفاً شرکت بیمه، عنوان خدمت و نسخه تعرفه را مشخص کنید.'
        : 'لطفاً عنوان خدمت و نسخه تعرفه آزاد را مشخص کنید.');
      return;
    }

    const free = freePrice.trim() ? parseRialInput(freePrice) : 0;
    const contract = tariffType === 'free' ? free : (contractPrice.trim() ? parseRialInput(contractPrice) : 0);
    const existingTariff = editingTariffId ? tariffs.find((item) => item.id === editingTariffId) : undefined;
    const keepLegacySplit = Boolean(existingTariff && tariffType === 'insurance' &&
      (existingTariff.tariffType ?? (existingTariff.insuranceId ? 'insurance' : 'free')) === 'insurance' &&
      existingTariff.contractPrice === contract);
    const tariffData = {
      tariffType,
      insuranceId: tariffType === 'insurance' ? selectedInsurerIdForTariff : undefined,
      serviceCode: normalizeTariffServiceCode(serviceCode, serviceName),
      serviceName,
      freePrice: free,
      contractPrice: contract,
      // Keep an old split only when its contract base is unchanged. New treatment entries
      // calculate the actual split from the selected franchise percentage.
      insuranceShare: keepLegacySplit ? existingTariff!.insuranceShare : 0,
      patientShare: keepLegacySplit ? existingTariff!.patientShare : 0,
      version: tariffVersion.trim(),
      validFromJalali: existingTariff?.validFromJalali || getCurrentJalaliDate(),
      isActive: existingTariff ? existingTariff.isActive !== false : canApproveTariffs,
    };
    if (tariffType === 'free' && (!Number.isSafeInteger(free) || free <= 0)) {
      alert('مبلغ تعرفه آزاد باید عدد صحیح و بزرگ‌تر از صفر باشد.');
      return;
    }
    if (tariffType === 'insurance' && (!Number.isSafeInteger(contract) || contract <= 0)) {
      alert('مبنای تعرفه بیمه باید عدد صحیح و بزرگ‌تر از صفر باشد.');
      return;
    }
    if (editingTariffId) {
      const saved = updateTariff(editingTariffId, tariffData);
      if (!saved) { alert('ویرایش انجام نشد. اگر این نسخه در درمان قبلی استفاده شده، برای حفظ سوابق باید نسخه جدید بسازید؛ همچنین مبلغ، تاریخ و مجوز را بررسی کنید.'); return; }
      alert('نسخه تعرفه ویرایش شد؛ سوابق درمان قبلی تغییر نمی‌کنند.');
    } else {
      const saved = addTariff(tariffData);
      if (!saved) {
        alert('ثبت تعرفه انجام نشد. نوع تعرفه، بیمه‌گر، کد و نسخه یکتا و مبلغ را بررسی کنید.');
        return;
      }
      alert('نسخه جدید تعرفه با موفقیت ثبت شد (سوابق تعرفه‌های قبلی دست‌نخورده حفظ گردید).');
    }
    setEditingTariffId(null);
    setServiceCode(''); setServiceName(''); setFreePrice(''); setContractPrice(''); setTariffVersion('');
    setSelectedInsurerIdForTariff('');
    setTariffType('insurance');
    setIsTariffModalOpen(false);
  };

  const handleApplyClaimDecision = () => {
    if (!activeClaimId) return;
    if (insuranceReceiptSummaryLoading || insuranceReceiptSummaryError) {
      alert(insuranceReceiptSummaryError
        ? 'دریافت مجموع وصول‌های قبلی بیمه ناموفق بود؛ برای جلوگیری از ثبت مالی اشتباه، ابتدا خطا را برطرف کنید.'
        : 'مجموع وصول‌های قبلی بیمه هنوز در حال دریافت است.');
      return;
    }
    const claim = claims.find((item) => item.id === activeClaimId);
    if (!claim) return;
    const acceptedInput = claimAcceptedAmount.trim() ? parseRialInput(claimAcceptedAmount) : 0;
    const rejectedInput = claimRejectedAmount.trim() ? parseRialInput(claimRejectedAmount) : 0;
    const receivedNow = claimReceiptAmount.trim() ? parseRialInput(claimReceiptAmount) : 0;
    const requestedDecision = claim.isInsuranceOnly ? 'remain_receivable' : claimDecision;
    const reviewChanged = claim.acceptedAmount !== acceptedInput ||
      claim.rejectedAmount !== rejectedInput ||
      claim.managerDecision !== requestedDecision ||
      (claim.decisionNotes || '') !== decisionNotes.trim();
    if (reviewChanged && !canApproveInsuranceClaims) {
      alert('برای تأیید/رد مبلغ و تعیین تکلیف کسورات، مجوز مستقل «تأیید بیمه» لازم است.');
      return;
    }
    if (claimReceiptAmount.trim() && (!Number.isSafeInteger(receivedNow) || receivedNow < 0)) {
      alert('مبلغ وصولی معتبر نیست.');
      return;
    }
    if (receivedNow > 0 && !canReceiveInsurancePayments) {
      alert('برای ثبت وصول واقعی وجه از بیمه، مجوز مستقل «دریافت مطالبات بیمه» لازم است.');
      return;
    }
    if (!reviewChanged && receivedNow === 0) {
      alert('هیچ تغییر یا وصول جدیدی برای ثبت وارد نشده است.');
      return;
    }
    const accepted = canApproveInsuranceClaims ? acceptedInput : claim.acceptedAmount;
    const rejected = canApproveInsuranceClaims ? rejectedInput : claim.rejectedAmount;
    const effectiveDecision = canApproveInsuranceClaims
      ? requestedDecision
      : (claim.managerDecision || 'remain_receivable');
    const receipt = receivedNow > 0 && canReceiveInsurancePayments
      ? { amount: receivedNow, dateJalali: claimReceiptDate, method: claimReceiptMethod, trackingNumber: claimReceiptTracking }
      : undefined;
    const notes = canApproveInsuranceClaims ? decisionNotes : (claim.decisionNotes || '');
    if (!updateClaimReview(activeClaimId, accepted, rejected, effectiveDecision, notes, receipt)) {
      alert('ثبت انجام نشد؛ مجوز عملیات، مبلغ قابل وصول، تاریخ و روش وصول را بررسی کنید.');
      return;
    }
    alert(reviewChanged && receivedNow > 0
      ? 'تصمیم رسیدگی و رسید وصول بیمه ثبت شد.'
      : reviewChanged
        ? 'تصمیم رسیدگی بیمه ثبت شد و اثر آن بر مانده بیمار اعمال گردید.'
        : 'رسید وصول واقعی بیمه ثبت شد.');
    setActiveClaimId(null);
  };

  return (
    <div className="space-y-4">
      {/* Top Header */}
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-[#F4F3F8]">مدیریت بیمه‌ها، ارسال پرونده‌ها و تعرفه‌ها</h2>
          <p className="text-xs text-[#B9B8C8]">
            تفکیک پرونده‌ها بر اساس شرکت بیمه، کنترل عکس پایان کار و CBCT، هشدارهای معرفی‌نامه و ثبت دسته‌ای
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canCreateInsurers && (
          <button
            onClick={handleOpenAddInsurer}
            className="h-10 px-4 bg-[#343644] hover:bg-[#3D4050] text-[#F4F3F8] text-xs font-semibold rounded-xl flex items-center gap-2 border border-[#3D4050] cursor-pointer"
          >
            <Plus size={15} />
            <span>افزودن شرکت بیمه جدید</span>
          </button>
          )}
          {canCreateTariffs && (
          <button
            onClick={() => { setEditingTariffId(null); setTariffType('insurance'); setSelectedInsurerIdForTariff(''); setServiceCode(''); setServiceName(''); setFreePrice(''); setContractPrice(''); setTariffVersion(''); setIsTariffModalOpen(true); }}
            className="h-10 px-4 bg-[#59A7F5] hover:bg-[#4B96E2] text-[#101827] text-xs font-bold rounded-xl flex items-center gap-2 shadow-sm cursor-pointer"
          >
            <Plus size={15} />
            <span>نسخه جدید تعرفه</span>
          </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-[#30323E] pb-2 text-xs font-medium">
        {canSubmitInsuranceClaims && (
        <button
          onClick={() => setActiveTab('patient_claims')}
          className={`px-4 py-2 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer ${
            activeTab === 'patient_claims' ? 'bg-[#352746] text-[#8B5CF6] font-bold border-b-2 border-[#8B5CF6]' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <Send size={14} />
          <span>بیماران بیمه‌ای و ارسال به بیمه</span>
        </button>
        )}
        {canSubmitInsuranceClaims && (
        <button
          onClick={() => setActiveTab('submission_history')}
          className={`px-4 py-2 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer ${
            activeTab === 'submission_history' ? 'bg-[#352746] text-[#8B5CF6] font-bold border-b-2 border-[#8B5CF6]' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <Clock size={14} />
          <span>تاریخچه ارسال‌ها ({toPersianDigits(submissionHistory.length)})</span>
        </button>
        )}
        {canViewInsurerDirectory && (
        <button
          onClick={() => setActiveTab('insurers')}
          className={`px-4 py-2 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer ${
            activeTab === 'insurers' ? 'bg-[#352746] text-[#8B5CF6] font-bold border-b-2 border-[#8B5CF6]' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <ShieldCheck size={14} />
          <span>شرکت‌های بیمه و سقف‌ها ({toPersianDigits(insurers.length)})</span>
        </button>
        )}
        {canViewTariffDirectory && (
        <button
          onClick={() => setActiveTab('tariffs')}
          className={`px-4 py-2 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer ${
            activeTab === 'tariffs' ? 'bg-[#352746] text-[#8B5CF6] font-bold border-b-2 border-[#8B5CF6]' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <FileText size={14} />
          <span>جدول تعرفه‌ها و نسخه‌ها ({toPersianDigits(tariffs.length)})</span>
        </button>
        )}
        {(canApproveInsuranceClaims || canReceiveInsurancePayments) && (
        <button
          onClick={() => setActiveTab('deductions')}
          className={`px-4 py-2 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer ${
            activeTab === 'deductions' ? 'bg-[#352746] text-[#8B5CF6] font-bold border-b-2 border-[#8B5CF6]' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <AlertTriangle size={14} />
          <span>کسورات و رسیدگی به ادعاها ({insuranceReceiptSummaryLoading ? '...' : insuranceReceiptSummaryError ? 'خطا' : toPersianDigits(claims.filter((claim)=>!claim.isClosed&&claim.submissionStatus==='submitted'&&(claim.acceptedAmount+claim.rejectedAmount===0||claim.acceptedAmount+(claim.managerDecision==='remain_receivable'?claim.rejectedAmount:0)>getClaimReceivedTotal(claim.id))).length)})</span>
        </button>
        )}
      </div>
      {/* ===================== TAB 1: PATIENT CLAIMS & SUBMISSION (Section 14.9) ===================== */}
      {activeTab === 'patient_claims' && (
        <div className="space-y-4">
          {/* Top Selection: Insurer First (Mandatory per Section 14.9) */}
          <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="text-xs font-bold text-[#F4F3F8]">شرکت بیمه طرف قرارداد:</span>
              <select
                value={selectedInsurerIdForClaims}
                onChange={(e) => {
                  setSelectedInsurerIdForClaims(e.target.value);
                  setInsuranceReferralPage(1);
                  setSelectedClaimIds([]);
                }}
                className="h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-4 text-xs font-bold text-[#FFFFFF] focus:border-[#59A7F5]"
              >
                {insurers.filter((i) => i.id !== 'ins_free').map((ins) => (
                  <option key={ins.id} value={ins.id}>
                    {ins.name}{ins.contractNumber ? ` (قرارداد: ${ins.contractNumber})` : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* Sub-Filters: all, unsubmitted, submitted, 20-day overdue */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {[
                { key: 'all', label: 'همه پرونده‌های این بیمه' },
                { key: 'unsubmitted', label: 'ارسال نشده‌ها' },
                { key: 'submitted', label: 'ارسال شده‌ها' },
                { key: 'overdue_20', label: 'گذشت ۲۰ روز از معرفی‌نامه (هشدار پیگیری)' },
              ].map((f) => (
                <button
                  key={f.key}
                  onClick={() => setClaimsSubFilter(f.key as any)}
                  className={`px-3 py-1.5 rounded-xl font-medium transition-colors cursor-pointer ${
                    claimsSubFilter === f.key
                      ? f.key === 'overdue_20'
                        ? 'bg-[#EF5B6B] text-white font-bold'
                        : 'bg-[#59A7F5] text-[#101827] font-bold'
                      : f.key === 'overdue_20'
                      ? 'bg-[#EF5B6B]/15 text-[#EF5B6B] border border-[#EF5B6B]/30'
                      : 'bg-[#343644] text-[#B9B8C8] hover:text-[#F4F3F8]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Batch Submission Bar */}
          {canSubmitInsuranceClaims && (
            <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs">
              <div className="flex items-center gap-3">
                <button
                  onClick={handleSelectAllUnsubmitted}
                  className="px-3 py-1.5 bg-[#343644] hover:bg-[#3D4050] text-[#B9B8C8] hover:text-white rounded-lg font-medium cursor-pointer"
                >
                  انتخاب همه ارسال‌نشده‌های این صفحه
                </button>
                <span className="text-[#B9B8C8]">
                  {toPersianDigits(selectedClaimIds.length)} پرونده برای ارسال انتخاب شده است
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[#B9B8C8]">شناسه دسته (Batch):</span>
                <input
                  type="text"
                  value={batchNumberInput}
                  onChange={(e) => setBatchNumberInput(e.target.value)}
                  placeholder="BATCH-1404-01"
                  className="h-9 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] font-mono text-center"
                />
                <button
                  disabled={selectedClaimIds.length === 0}
                  onClick={handleExecuteBatchSubmission}
                  className="h-9 px-4 bg-[#2EC4A6] hover:bg-[#2EC4A6]/80 disabled:opacity-40 text-[#171821] font-bold rounded-xl flex items-center gap-1.5 cursor-pointer shadow-sm"
                >
                  <Send size={14} />
                  <span>ارسال دسته به بیمه</span>
                </button>
                {canPrintInsuranceServices && <button
                  type="button"
                  onClick={() => printElement('.insurance-claims-list-print-surface')}
                  className="h-9 px-3 bg-[#343644] hover:bg-[#3D4050] text-[#F4F3F8] rounded-xl flex items-center gap-1 cursor-pointer"
                  title="چاپ فهرست خدمات بیمه"
                >
                  <Printer size={14} />
                  <span>چاپ لیست</span>
                </button>}
              </div>
            </div>
          )}

          {/* Claims Table */}
          <div className="print-surface insurance-claims-list-print-surface bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-3 shadow-sm">
            <div className="overflow-x-auto rounded-xl border border-[#3D4050] text-xs">
              <table className="w-full min-w-[1380px] text-right">
                <thead className="bg-[#2B2D39]">
                  <tr className="text-[#D2D3DE] border-b border-[#3D4050] pb-2">
                    {canSubmitInsuranceClaims && <th className="no-print px-3 py-3 w-8 text-center">انتخاب</th>}
                    <th className="px-3 py-3">شماره پرونده</th>
                    <th className="px-3 py-3">نام بیمار</th>
                    <th className="px-3 py-3">نوع بیمه</th>
                    <th className="px-3 py-3">شماره معرفی‌نامه</th>
                    <th className="px-3 py-3">تاریخ معرفی‌نامه</th>
                    <th className="px-3 py-3">خدمت انجام‌شده</th>
                    <th className="px-3 py-3 text-center">عکس قبل از درمان</th>
                    <th className="px-3 py-3 text-center">عکس پایان کار</th>
                    <th className="px-3 py-3 text-center">عکس CBCT</th>
                    <th className="px-3 py-3">وضعیت ارسال</th>
                    <th className="px-3 py-3">هشدار ۲۰ روزه</th>
                    <th className="no-print px-3 py-3">گزارش</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#30323E]/50">
                  {displayedPatientClaims.map((row) => {
                    const allSelected = row.pendingClaims.length > 0 && row.pendingClaims.every((claim) => selectedClaimIds.includes(claim.id));
                    const togglePendingClaims = (checked: boolean) => setSelectedClaimIds((previous) => checked
                      ? [...new Set([...previous, ...row.pendingClaims.map((claim) => claim.id)])]
                      : previous.filter((id) => !row.pendingClaims.some((claim) => claim.id === id)));
                    const saveMaterial = (field: 'preOpPhotoReceived' | 'postOpPhotoReceived' | 'cbctPhotoReceived', checked: boolean) => {
                      if (!canSubmitInsuranceClaims) { alert('مجوز ارسال مدارک بیمه برای این حساب فعال نیست.'); return; }
                      if (!updateReferralLetterMaterials(row.patient.id, row.letter.id, { [field]: checked })) {
                        alert('ذخیره وضعیت مدارک انجام نشد؛ مجوز بیمه را بررسی کنید.');
                      }
                    };
                    return (
                      <tr key={row.key} className="bg-[#242631] even:bg-[#2B2D39] hover:bg-[#303440] transition-colors">
                        {canSubmitInsuranceClaims && (
                          <td className="no-print py-3 text-center">
                            <input type="checkbox" disabled={row.pendingClaims.length === 0} checked={allSelected} onChange={(e) => togglePendingClaims(e.target.checked)} className="w-4 h-4 accent-[#59A7F5] rounded cursor-pointer disabled:opacity-30" />
                          </td>
                        )}
                        <td className="py-3 px-2 font-bold text-[#59A7F5] tabular-nums">{toPersianDigits(row.patient.fileNumber)}</td>
                        <td className="py-3 px-2 font-semibold leading-6 text-[#FFFFFF]">{row.patient.firstName} {row.patient.lastName}<span className="block text-[11px] leading-5 text-[#B9B8C8]">{toPersianDigits(row.claims.length)} خدمت ثبت‌شده</span></td>
                        <td className="py-3 px-2 text-[#D2D3DE]">{row.letter.insurerName}</td>
                        <td className="py-3 px-2 font-semibold tabular-nums text-[#FFFFFF]">{toPersianDigits(row.letter.number)}</td>
                        <td className="py-3 px-2 tabular-nums text-[#D2D3DE]">{toPersianDigits(row.letter.dateJalali)}</td>
                        <td className="py-3 px-2 font-medium leading-6 text-[#FFFFFF]">{row.services.length ? row.services.join('، ') : 'هنوز خدمتی ثبت نشده'}<span className="mt-1 block text-[11px] leading-5 text-[#B9B8C8]">سهم بیمه: {formatRial(row.expectedTotal)} ریال</span></td>
                        <td className="py-3 text-center">
                          {canSubmitInsuranceClaims ? (
                            <label className="inline-flex items-center gap-1.5 cursor-pointer bg-[#2B2D39] px-2.5 py-1 rounded-lg border border-[#3D4050]">
                              <input type="checkbox" checked={row.preOpReceived} onChange={(e) => saveMaterial('preOpPhotoReceived', e.target.checked)} className="w-3.5 h-3.5 accent-[#59A7F5] rounded" />
                              <span className={row.preOpReceived ? 'text-[#59A7F5] font-bold' : 'text-[#B9B8C8]'}>{row.preOpReceived ? 'دریافت شد' : 'نرسیده'}</span>
                            </label>
                          ) : <span className={row.preOpReceived ? 'text-[#59A7F5] font-bold' : 'text-[#B9B8C8]'}>{row.preOpReceived ? 'دریافت شد' : 'نرسیده'}</span>}
                        </td>
                        <td className="py-3 text-center">
                          {canSubmitInsuranceClaims ? (
                            <label className="inline-flex items-center gap-1.5 cursor-pointer bg-[#2B2D39] px-2.5 py-1 rounded-lg border border-[#3D4050]">
                              <input type="checkbox" checked={row.postOpReceived} onChange={(e) => saveMaterial('postOpPhotoReceived', e.target.checked)} className="w-3.5 h-3.5 accent-[#2EC4A6] rounded" />
                              <span className={row.postOpReceived ? 'text-[#2EC4A6] font-bold' : 'text-[#B9B8C8]'}>{row.postOpReceived ? 'دریافت شد' : 'نرسیده'}</span>
                            </label>
                          ) : <span className={row.postOpReceived ? 'text-[#2EC4A6] font-bold' : 'text-[#B9B8C8]'}>{row.postOpReceived ? 'دریافت شد' : 'نرسیده'}</span>}
                        </td>
                        <td className="py-3 text-center">
                          {canSubmitInsuranceClaims ? (
                            <label className="inline-flex items-center gap-1.5 cursor-pointer bg-[#2B2D39] px-2.5 py-1 rounded-lg border border-[#3D4050]">
                              <input type="checkbox" checked={row.cbctReceived} onChange={(e) => saveMaterial('cbctPhotoReceived', e.target.checked)} className="w-3.5 h-3.5 accent-[#59A7F5] rounded" />
                              <span className={row.cbctReceived ? 'text-[#59A7F5] font-bold' : 'text-[#B9B8C8]'}>{row.cbctReceived ? 'دریافت شد' : 'نرسیده'}</span>
                            </label>
                          ) : <span className={row.cbctReceived ? 'text-[#59A7F5] font-bold' : 'text-[#B9B8C8]'}>{row.cbctReceived ? 'دریافت شد' : 'نرسیده'}</span>}
                        </td>
                        <td className="py-3">
                          {row.isSubmitted ? (
                            <span className="px-2 py-0.5 rounded-md bg-[#2EC4A6]/20 text-[#2EC4A6] font-bold text-[11px]">همه ارسال شده</span>
                          ) : row.pendingClaims.length > 0 ? (
                            <span className="px-2 py-0.5 rounded-md bg-[#F5B544]/20 text-[#F5B544] font-semibold text-[11px]">{row.claims.some((claim) => claim.submissionStatus === 'submitted') ? 'ارسال بخشی' : 'ارسال نشده'}</span>
                          ) : row.claims.length === 0 ? (
                            <span className="text-[11px] text-[#B9B8C8]">بدون خدمت</span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md bg-[#F5B544]/20 text-[#F5B544] font-semibold text-[11px]">ارسال بخشی / بسته‌شده</span>
                          )}
                        </td>
                        <td className="py-3">
                          {row.isOverdue ? <span className="px-2 py-0.5 rounded-md bg-[#EF5B6B]/20 text-[#EF5B6B] font-bold text-[11px] flex items-center gap-1 w-fit"><AlertTriangle size={11} /><span>گذشت ۲۰ روز</span></span> : <span className="text-[#2EC4A6] text-[11px]">بدون هشدار</span>}
                        </td>
                        <td className="no-print py-3">
                          {canPrintInsuranceServices && <button type="button" onClick={() => handlePrintReferral(row.patient, row.letter.id)} className="inline-flex items-center gap-1 rounded-lg border border-[#3D4050] bg-[#2B2D39] px-3 py-2 text-[11px] font-semibold text-[#FFFFFF] hover:bg-[#343644]">
                            <Printer size={12} /> پیش‌نمایش فرم بیمه
                          </button>}
                        </td>
                      </tr>
                    );
                  })}
                  {displayedPatientClaims.length === 0 && (
                    <tr>
                      <td colSpan={canSubmitInsuranceClaims ? 13 : 12} className="py-12 text-center text-[#B9B8C8]">
                        {insuranceReferralLoading ? 'در حال دریافت معرفی‌نامه‌ها...' : insuranceReferralError || 'معرفی‌نامه‌ای برای این شرکت بیمه و فیلتر انتخاب‌شده یافت نشد.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-[#30323E] pt-3 text-xs">
              <span className="text-[#85869A]">
                {toPersianDigits(insuranceReferralPageRows.length)} معرفی‌نامه در این صفحه از {toPersianDigits(insuranceReferralTotal)} · صفحه {toPersianDigits(insuranceReferralPage)}
                {insuranceReferralLoading ? ' · در حال دریافت...' : ''}
              </span>
              <div className="flex items-center gap-2">
                <button type="button" disabled={insuranceReferralPage <= 1 || insuranceReferralLoading}
                  onClick={() => setInsuranceReferralPage(page => Math.max(1, page - 1))}
                  className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">قبلی</button>
                <button type="button" disabled={!insuranceReferralHasMore || insuranceReferralLoading}
                  onClick={() => setInsuranceReferralPage(page => page + 1)}
                  className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">بعدی</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================== SUBMISSION HISTORY ===================== */}
      {activeTab === 'submission_history' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#3D4050] bg-[#242631] p-4">
            <h3 className="text-sm font-bold text-[#F4F3F8]">تاریخچه دسته‌های ارسال‌شده به بیمه</h3>
            <p className="mt-1 text-[11px] leading-5 text-[#A6A5B5]">
              هر ردیف یک ارسال مستقل است؛ شماره دسته، تاریخ، ثبت‌کننده و اقلام همان ارسال از سوابق ثبت‌شده بازیابی می‌شود.
            </p>
          </div>
          {submissionHistory.map((batch) => (
            <section key={batch.key} className="overflow-hidden rounded-2xl border border-[#3D4050] bg-[#242631]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#3D4050] bg-[#20212B] px-4 py-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-[#F4F3F8]">{batch.batchNo}</span>
                    <span className="rounded-full bg-[#2EC4A6]/10 px-2 py-0.5 text-[11px] font-semibold text-[#2EC4A6]">ارسال‌شده</span>
                  </div>
                  <p className="text-[11px] text-[#A6A5B5]">{batch.insurerName} · تاریخ ارسال: {toPersianDigits(batch.date)} · ثبت‌کننده: {batch.submittedBy}</p>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px]">
                  <span className="text-[#B9B8C8]">{toPersianDigits(batch.claims.length)} خدمت/مطالبه</span>
                  <span className="font-bold text-[#59A7F5]">سهم قابل مطالبه: {formatRial(batch.totalExpected)} ریال</span>
                  <button type="button" disabled={!canPrintInsuranceServices} title={!canPrintInsuranceServices ? "مجوز چاپ گزارش بیمه فعال نیست" : undefined} onClick={() => {
                    if (selectedPrintBatchKey === batch.key) {
                      setSelectedPrintBatchKey(null);
                      setSelectedPrintPatients([]);
                      return;
                    }
                    const fileNumbers = [...new Set(batch.claims.map(claim => claim.fileNumber))];
                    const resolved = fileNumbers.map(fileNumber => getPatientByFileNumber(fileNumber))
                      .filter((patient): patient is Patient => Boolean(patient));
                    if (resolved.length !== fileNumbers.length) {
                      alert('دریافت پرونده‌های این دسته برای پیش‌نمایش چاپ کامل نشد.');
                      return;
                    }
                    setSelectedPrintPatients(resolved);
                    setSelectedPrintBatchKey(batch.key);
                  }} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#59A7F5]/50 bg-[#59A7F5]/10 px-3 text-[11px] font-semibold text-[#59A7F5] disabled:opacity-40">
                    <Printer size={13} /> {selectedPrintBatchKey === batch.key ? 'بستن پیش‌نمایش' : 'پیش‌نمایش و چاپ'}
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto p-3">
                <table className="w-full text-right text-[11px]">
                  <thead>
                    <tr className="border-b border-[#3D4050] text-[#B9B8C8]">
                      <th className="px-2 py-2">شماره پرونده</th>
                      <th className="px-2 py-2">نام بیمار</th>
                      <th className="px-2 py-2">شماره معرفی‌نامه</th>
                      <th className="px-2 py-2">شرح خدمت بیمه‌ای</th>
                      <th className="px-2 py-2">مبلغ مبنا</th>
                      <th className="px-2 py-2">سهم بیمه ارسالی</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#30323E]/70">
                    {batch.claims.map((claim) => (
                      <tr key={claim.id} className="text-[#D4D2DE]">
                        <td className="px-2 py-2 tabular-nums">{toPersianDigits(claim.fileNumber)}</td>
                        <td className="px-2 py-2">{claim.patientName}</td>
                        <td className="px-2 py-2 tabular-nums">{toPersianDigits(claim.letterOfIntroNumber || '—')}</td>
                        <td className="px-2 py-2">{claim.serviceName}</td>
                        <td className="px-2 py-2 tabular-nums">{formatRial(claim.claimedAmount)} ریال</td>
                        <td className="px-2 py-2 tabular-nums font-semibold text-[#59A7F5]">{formatRial(claim.expectedInsuranceAmount ?? claim.claimedAmount)} ریال</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-[#3D4050] font-bold text-[#F4F3F8]">
                      <td colSpan={4} className="px-2 py-2">جمع این ارسال</td>
                      <td className="px-2 py-2 tabular-nums">{formatRial(batch.totalClaimed)} ریال</td>
                      <td className="px-2 py-2 tabular-nums text-[#59A7F5]">{formatRial(batch.totalExpected)} ریال</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              {selectedPrintBatchKey === batch.key && <div className="border-t border-[#3D4050] p-3"><InsuranceSubmissionPrintPreview batch={batch} patients={selectedPrintPatients} treatments={selectedPrintTreatments} clinicIdentity={clinicIdentity} /></div>}
            </section>
          ))}
          {submissionHistory.length === 0 && (
            <div className="rounded-2xl border border-dashed border-[#41404E] bg-[#20212B] px-4 py-12 text-center">
              <Clock size={24} className="mx-auto mb-2 text-[#B9B8C8]" />
              <p className="text-xs font-semibold text-[#D4D2DE]">هنوز دسته‌ای به بیمه ارسال نشده است</p>
              <p className="mt-1 text-[11px] text-[#B9B8C8]">پس از اولین ارسال دسته‌ای، تاریخچه آن در همین قسمت باقی می‌ماند.</p>
            </div>
          )}
        </div>
      )}

      {/* ===================== TAB 2: INSURERS & CAPS (Section 14.12) ===================== */}
      {activeTab === 'insurers' && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <div>
              <h3 className="text-sm font-bold text-[#F4F3F8]">شرکت‌های بیمه طرف قرارداد و سقف تعهد کلینیک</h3>
              <p className="text-xs text-[#B9B8C8] mt-0.5">
                طبق بند ۱۴.۱۲: تعیین سقف تعهد کلینیک اختیاری است و مقدار خالی به معنی «سقف تعیین نشده» می‌باشد (نه صفر).
              </p>
            </div>
          </div>

          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#B9B8C8] border-b border-[#30323E] pb-2">
                  <th className="px-3 py-3">نام شرکت / صندوق بیمه</th>
                  <th className="px-3 py-3">شماره قرارداد</th>
                  <th className="px-3 py-3">اعتبار قرارداد</th>
                  <th className="px-3 py-3">سقف کلی کلینیک</th>
                  <th className="px-3 py-3">وضعیت</th>
                  <th className="px-3 py-3 text-center">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {insurers.map((ins) => (
                  <tr key={ins.id} className="hover:bg-[#2B2D39]/40">
                    <td className="py-3 font-bold text-[#F4F3F8]">{ins.name}</td>
                    <td className="py-3 font-mono text-[#B9B8C8]">{ins.contractNumber}</td>
                    <td className="py-3 tabular-nums">{toPersianDigits(ins.validityJalali)}</td>
                    <td className="py-3 tabular-nums font-bold">
                      {ins.capAmount ? (
                        <span className="text-[#2EC4A6]">{formatRial(ins.capAmount)} ریال</span>
                      ) : (
                        <span className="text-[#B9B8C8] font-normal">سقف تعیین نشده (نامحدود)</span>
                      )}
                    </td>
                    <td className="py-3">                      <span className={`px-2 py-0.5 rounded-md font-semibold text-[11px] ${
                        ins.isActive ? 'bg-[#2EC4A6]/20 text-[#2EC4A6]' : 'bg-[#B9B8C8]/20 text-[#B9B8C8]'
                      }`}>
                        {ins.isActive ? 'قرارداد فعال' : 'غیرفعال'}
                      </span>
                    </td>
                    <td className="py-3 text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        {canEditInsurers && <button
                          type="button"
                          onClick={() => handleOpenEditInsurer(ins)}
                          className="p-1.5 rounded-lg bg-[#343644] hover:bg-[#3D4050] text-[#B9B8C8] hover:text-[#F4F3F8] transition-colors cursor-pointer"
                          title="ویرایش اطلاعات قرارداد"
                        >
                          <Edit2 size={14} />
                        </button>}
                        {ins.isActive && canDeleteInsurers && <button type="button" onClick={() => {
                          if (window.confirm('شرکت بیمه غیرفعال شود؟ سوابق و اسناد قبلی حفظ می‌شوند.')) handleSetInsurerActive(ins, false);
                        }} className="rounded-lg bg-[#343644] px-2 py-1 text-[11px] text-[#EF8B96]" title="غیرفعال‌سازی">غیرفعال‌سازی</button>}
                        {!ins.isActive && canApproveInsurers && <button type="button" onClick={() => handleSetInsurerActive(ins, true)} className="rounded-lg bg-[#343644] px-2 py-1 text-[11px] text-[#2EC4A6]" title="فعال‌سازی">فعال‌سازی</button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================== TAB 3: TARIFFS & VERSIONS ===================== */}
      {activeTab === 'tariffs' && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#B9B8C8] border-b border-[#30323E] pb-2">
                  <th className="px-3 py-3">کد خدمت</th>
                  <th className="px-3 py-3">عنوان خدمت دندان‌پزشکی</th>
                  <th className="px-3 py-3">شرکت بیمه</th>
                  <th className="px-3 py-3">تعرفه آزاد</th>
                  <th className="px-3 py-3">تعرفه قرارداد</th>
                  <th className="px-3 py-3">نسخه تعرفه</th>
                  <th className="px-3 py-3">وضعیت و عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {tariffs.map((t) => {
                  const isFreeTariff = (t.tariffType ?? (t.insuranceId ? 'insurance' : 'free')) === 'free';
                  const ins = insurers.find((i) => i.id === t.insuranceId);
                  return (
                    <tr key={t.id} className="hover:bg-[#2B2D39]/40">
                      <td className="py-3 font-mono text-[#59A7F5] font-bold">{t.serviceCode}</td>
                      <td className="py-3 font-semibold text-[#F4F3F8]">{t.serviceName}</td>
                      <td className="py-3 text-[#B9B8C8]">{isFreeTariff ? 'تعرفه آزاد' : (ins?.name || 'بیمه غیرفعال/نامشخص')}</td>
                      <td className="py-3 tabular-nums text-[#B9B8C8]">{t.freePrice > 0 ? `${formatRial(t.freePrice)} ریال` : '—'}</td>
                      <td className="py-3 tabular-nums font-bold text-[#F4F3F8]">{isFreeTariff ? '—' : `${formatRial(t.contractPrice)} ریال`}</td>
                      <td className="py-3">
                        <span className="px-2 py-0.5 rounded-md bg-[#343644] text-[#59A7F5] font-bold text-[11px]">
                          {t.version}
                        </span>
                      </td>
                      <td className="py-3">
                        <div className="flex items-center gap-2">
                          <span className={t.isActive === false ? 'text-[#EF5B6B]' : 'text-[#2EC4A6]'}>{t.isActive === false ? 'غیرفعال' : 'فعال'}</span>
                          {canEditTariffs && <button type="button" onClick={() => handleOpenEditTariff(t)} className="px-2 py-1 rounded bg-[#343644] text-[#B9B8C8]">ویرایش</button>}
                          {canDeleteTariffs && t.isActive !== false && <button type="button" onClick={() => { if (confirm('این نسخه فقط از انتخاب‌های ثبت درمان حذف می‌شود و سوابق قبلی حفظ خواهند شد. ادامه می‌دهید؟')) handleSetTariffActive(t, false); }} className="px-2 py-1 rounded bg-[#343644] text-[#EF8B96]">غیرفعال‌سازی</button>}
                          {canApproveTariffs && t.isActive === false && <button type="button" onClick={() => handleSetTariffActive(t, true)} className="px-2 py-1 rounded bg-[#343644] text-[#2EC4A6]">تأیید و فعال‌سازی</button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================== TAB 4: CLAIMS DEDUCTIONS ===================== */}
      {activeTab === 'deductions' && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <h3 className="text-sm font-bold text-[#F4F3F8]">اسناد ارسالی به بیمه و رسیدگی به کسورات</h3>
            <span className="text-xs text-[#B9B8C8]">تصمیم مدیر درباره مبالغ رد شده نیاز به ممیزی دارد</span>
          </div>

          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#B9B8C8] border-b border-[#30323E] pb-2">
                  <th className="px-3 py-3">پرونده</th>
                  <th className="px-3 py-3">نام بیمار</th>
                  <th className="px-3 py-3">بیمه</th>
                  <th className="px-3 py-3">خدمت</th>
                  <th className="px-3 py-3">مبلغ کل</th>
                  <th className="px-3 py-3">مبلغ قابل پرداخت</th>
                  <th className="px-3 py-3">مبلغ تأییدشده</th>
                  <th className="px-3 py-3">کسری</th>
                  <th className="px-3 py-3">وضعیت</th>
                  <th className="px-3 py-3 text-center">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {!insuranceReceiptSummaryLoading && !insuranceReceiptSummaryError && claims.filter((c) => !c.isClosed && c.submissionStatus === 'submitted' && (c.acceptedAmount + c.rejectedAmount === 0 || c.acceptedAmount + (c.managerDecision === 'remain_receivable' ? c.rejectedAmount : 0) > getClaimReceivedTotal(c.id))).map((c) => (
                  <tr key={c.id} className="hover:bg-[#2B2D39]/40">
                    <td className="py-3 font-semibold text-[#59A7F5] tabular-nums">{toPersianDigits(c.fileNumber)}</td>
                    <td className="py-3 font-bold text-[#F4F3F8]">{c.patientName}</td>
                    <td className="py-3 text-[#B9B8C8]">{c.insurerName}</td>
                    <td className="py-3 text-[#F4F3F8]">{c.serviceName}</td>
                    <td className="py-3 font-semibold text-[#F4F3F8] tabular-nums">{formatRial(c.claimedAmount)} ریال</td>
                    <td className="py-3 font-bold text-[#59A7F5] tabular-nums">{formatRial(c.expectedInsuranceAmount ?? c.claimedAmount)} ریال</td>
                    <td className="py-3 font-bold text-[#2EC4A6] tabular-nums">{formatRial(c.acceptedAmount)} ریال</td>
                    <td className="py-3 font-bold text-[#EF5B6B] tabular-nums">{formatRial(c.rejectedAmount)} ریال</td>
                    <td className="py-3">
                      <span className={`px-2 py-0.5 rounded-md font-semibold text-[11px] ${
                        c.status === 'accepted' ? 'bg-[#2EC4A6]/20 text-[#2EC4A6]' : 'bg-[#59A7F5]/20 text-[#59A7F5]'
                      }`}>
                        {c.status === 'accepted' ? 'تأیید بیمه' : 'در حال بررسی'}
                      </span>
                    </td>
                    <td className="py-3 text-center">
                      <div className="flex flex-col items-center gap-1.5">
                        {(canApproveInsuranceClaims || canReceiveInsurancePayments) && <button type="button" onClick={() => { setActiveClaimId(c.id); setClaimAcceptedAmount(formatCurrencyWithCommas(c.acceptedAmount)); setClaimRejectedAmount(formatCurrencyWithCommas(c.rejectedAmount)); setDecisionNotes(c.decisionNotes || ''); setClaimDecision(c.isInsuranceOnly ? 'remain_receivable' : c.managerDecision || 'remain_receivable'); setClaimReceiptAmount(''); setClaimReceiptDate(getCurrentJalaliDate()); setClaimReceiptMethod('انتقال بانکی'); setClaimReceiptTracking(''); }} className="px-2.5 py-1 rounded-lg bg-[#343644] hover:bg-[#3D4050] text-[#B9B8C8] text-[11px] cursor-pointer">{canApproveInsuranceClaims ? 'رسیدگی به کسورات' : 'ثبت وصول بیمه'}</button>}
                        {canApproveInsuranceClaims && <button type="button" onClick={() => { if (!window.confirm('این پرونده از کارتابل بیمه خارج و فقط در سوابق حسابداری نگهداری شود؟')) return; if (!closeInsuranceClaim(c.id)) alert('بستن پرونده انجام نشد؛ مجوز تأیید بیمه را بررسی کنید.'); }} className="px-2.5 py-1 rounded-lg bg-[#2EC4A6]/15 text-[#2EC4A6] text-[11px] cursor-pointer">بستن پرونده</button>}
                      </div>
                    </td>
                  </tr>
                ))}
              {insuranceReceiptSummaryLoading && <tr><td colSpan={10} className="py-6 text-center text-[#85869A]">در حال دریافت مجموع کامل وصول‌های بیمه از دیتابیس...</td></tr>}
                {insuranceReceiptSummaryError && <tr><td colSpan={10} role="alert" className="py-6 text-center text-[#EF5B6B]">{insuranceReceiptSummaryError}</td></tr>}
                {!insuranceReceiptSummaryLoading && !insuranceReceiptSummaryError &&
                  claims.filter((c) => !c.isClosed && c.submissionStatus === 'submitted' &&
                    (c.acceptedAmount + c.rejectedAmount === 0 ||
                      c.acceptedAmount + (c.managerDecision === 'remain_receivable' ? c.rejectedAmount : 0) > getClaimReceivedTotal(c.id))).length === 0 &&
                  <tr><td colSpan={10} className="py-6 text-center text-[#85869A]">مطالبه‌ای در انتظار رسیدگی یا وصول باقی نمانده است.</td></tr>}
                </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================== INSURER ADD / EDIT MODAL (Section 14.12) ===================== */}
      {isInsurerModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#242631] border border-[#3D4050] rounded-3xl p-6 shadow-2xl relative text-right text-xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
              <h3 className="text-sm font-bold text-[#F4F3F8]">
                {editingInsurerId ? 'ویرایش مشخصات شرکت بیمه' : 'افزودن شرکت بیمه جدید'}
              </h3>
              <button onClick={() => setIsInsurerModalOpen(false)} className="text-[#B9B8C8] hover:text-[#F4F3F8] cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveInsurer} className="space-y-4">
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">نام شرکت یا صندوق بیمه *</label>
                <input
                  type="text"
                  value={insurerName}
                  onChange={(e) => setInsurerName(e.target.value)}
                  placeholder="مثلاً: بیمه پاسارگاد"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  required                />
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">شماره قرارداد</label>
                <input
                  type="text"
                  value={insurerContractNo}
                  onChange={(e) => setInsurerContractNo(e.target.value)}
                  placeholder="PAS-1404-01"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  dir="ltr"
                />
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">اعتبار قرارداد (شمسی)</label>
                <input
                  type="text"
                  value={insurerValidity}
                  onChange={(e) => setInsurerValidity(e.target.value)}
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                />
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">
                  سقف کلی تعهد کلینیک (ریال) — اختیاری
                </label>
                <input
                  type="text"
                  value={insurerCapAmount}
                  onChange={(e) => setInsurerCapAmount(formatCurrencyWithCommas(e.target.value))}
                  placeholder="در صورت عدم وجود سقف، خالی بگذارید"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] tabular-nums"
                />
                <span className="text-[11px] text-[#B9B8C8] mt-1 block">
                  نکته: خالی گذاشتن این فیلد به معنای «سقف تعیین نشده» است و با سقف صفر متفاوت می‌باشد.
                </span>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="insurer_active_toggle"
                  checked={insurerIsActive}
                  disabled={insurerIsActive ? !canDeleteInsurers : !canApproveInsurers}
                  onChange={(e) => {
                    const next = e.target.checked;
                    if ((next && !canApproveInsurers) || (!next && !canDeleteInsurers)) return;
                    setInsurerIsActive(next);
                  }}
                  className="w-4 h-4 accent-[#59A7F5] rounded cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                />
                <label htmlFor="insurer_active_toggle" className="text-xs text-[#F4F3F8] font-medium cursor-pointer">
                  قرارداد این بیمه فعال و در دسترس باشد
                </label>
              </div>

              <div className="pt-3 border-t border-[#30323E] flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setIsInsurerModalOpen(false)}
                  className="h-10 px-4 rounded-xl bg-[#343644] text-[#B9B8C8] cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  className="h-10 px-5 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] text-[#101827] font-bold cursor-pointer"
                >
                  ذخیره اطلاعات بیمه
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================== NEW TARIFF MODAL ===================== */}
      {isTariffModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-[#242631] border border-[#3D4050] rounded-3xl p-6 shadow-2xl relative text-right text-xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
              <h3 className="text-sm font-bold text-[#F4F3F8]">{editingTariffId ? 'ویرایش نسخه تعرفه خدمات' : 'افزودن نسخه جدید به تعرفه خدمات'}</h3>
              <button onClick={() => setIsTariffModalOpen(false)} className="text-[#B9B8C8] hover:text-[#F4F3F8] cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleAddTariffSubmit} className="space-y-4">
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">نوع تعرفه</label>
                <select
                  value={tariffType}
                  onChange={(e) => { setTariffType(e.target.value as 'free' | 'insurance'); setSelectedInsurerIdForTariff(''); }}
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                >
                  <option value="insurance">تعرفه بیمه</option>
                  <option value="free">تعرفه آزاد</option>
                </select>
              </div>
              {tariffType === 'insurance' && (
                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">شرکت بیمه طرف قرارداد *</label>
                  <select
                    value={selectedInsurerIdForTariff}
                    onChange={(e) => setSelectedInsurerIdForTariff(e.target.value)}
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                    required
                  >
                    <option value="">-- انتخاب شرکت بیمه --</option>
                    {insurers.map((i) => (
                      <option key={i.id} value={i.id}>{i.name}</option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">کد خدمت (اختیاری)</label>
                  <input
                    type="text"
                    value={serviceCode}
                    onChange={(e) => setServiceCode(e.target.value)}
                    placeholder="مثلاً: RCT-03"
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                    dir="ltr"
                  />
                </div>
                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">عنوان خدمت *</label>
                  <input
                    type="text"
                    value={serviceName}
                    onChange={(e) => setServiceName(e.target.value)}
                    placeholder="عنوان خدمت دندان‌پزشکی"
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div><label className="block text-[#B9B8C8] mb-1 font-medium">نسخه تعرفه *</label><input type="text" value={tariffVersion} onChange={(e) => setTariffVersion(e.target.value)} placeholder="مثلاً ۱۴۰۵-V1" className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]" required dir="ltr" /></div>
                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">قیمت خدمت آزاد (ریال){tariffType === 'free' ? ' *' : ' — اختیاری'}</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={freePrice}
                    onChange={(e) => setFreePrice(formatCurrencyWithCommas(e.target.value))}
                    required={tariffType === 'free'}
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] tabular-nums"                  />
                </div>
                {tariffType === 'insurance' && (
                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">مبنای درج خدمت در سند بیمه (ریال) *</label>
                  <input
                    type="text"
                    value={contractPrice}
                    onChange={(e) => setContractPrice(formatCurrencyWithCommas(e.target.value))}
                    required
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] tabular-nums"
                  />
                </div>
                )}
              </div>
              {tariffType === 'insurance' && <p className="text-[11px] leading-5 text-[#B9B8C8]">این مبلغ فقط مبنای ثبت خدمت در اسناد ارسالی به بیمه است. سهم نهایی بیمه و بیمار هنگام ثبت درمان و بر اساس درصد فرانشیز محاسبه می‌شود.</p>}

              <div className="pt-3 border-t border-[#30323E] flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setIsTariffModalOpen(false)}
                  className="h-10 px-4 rounded-xl bg-[#343644] text-[#B9B8C8] cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  className="h-10 px-5 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] text-[#101827] font-bold cursor-pointer"
                >
                  ثبت نسخه جدید تعرفه
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================== CLAIM DECISION MODAL ===================== */}
      {activeClaimId && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#242631] border border-[#3D4050] rounded-3xl p-6 shadow-2xl relative text-right text-xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
              <h3 className="text-sm font-bold text-[#F4F3F8]">{canApproveInsuranceClaims ? 'تصمیم‌گیری درباره کسورات بیمه' : 'ثبت وصول واقعی از بیمه'}</h3>
              <button onClick={() => setActiveClaimId(null)} className="text-[#B9B8C8] hover:text-[#F4F3F8] cursor-pointer">
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3">
              {activeClaim && <div className="rounded-xl border border-[#3D4050] bg-[#2B2D39] p-3 grid grid-cols-2 gap-3"><div><span className="text-[#B9B8C8]">مبنای درج‌شده در سند بیمه</span><div className="mt-1 font-bold tabular-nums">{formatRial(activeClaim.claimedAmount)} ریال</div></div><div><span className="text-[#B9B8C8]">سقف سهم بیمه پس از فرانشیز</span><div className="mt-1 font-bold tabular-nums text-[#59A7F5]">{formatRial(activeClaim.expectedInsuranceAmount ?? activeClaim.claimedAmount)} ریال</div></div></div>}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[#B9B8C8] mb-1">مبلغ پذیرفته‌شده بیمه (ریال)</label>
                  <input type="text" inputMode="numeric" value={claimAcceptedAmount} disabled={!canApproveInsuranceClaims} onChange={(e) => setClaimAcceptedAmount(formatCurrencyWithCommas(e.target.value))} className="w-full h-10 rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8] disabled:opacity-50 disabled:cursor-not-allowed" />
                </div>
                <div>
                  <label className="block text-[#B9B8C8] mb-1">مبلغ ردشده / کسورات (ریال)</label>
                  <input type="text" inputMode="numeric" value={claimRejectedAmount} disabled={!canApproveInsuranceClaims} onChange={(e) => setClaimRejectedAmount(formatCurrencyWithCommas(e.target.value))} className="w-full h-10 rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8] disabled:opacity-50 disabled:cursor-not-allowed" />
                </div>
              </div>
              <p className="text-[11px] text-[#B9B8C8]">مجموع مبالغ تأیید و ردشده نباید از سهم خالص بیمه پس از فرانشیز بیشتر باشد؛ مبنای سند بیمه ممکن است مبلغ متفاوتی داشته باشد.</p>
              <div className="rounded-xl border border-[#3D4050] bg-[#2B2D39] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#F4F3F8]">ثبت وصول واقعی از بیمه</span>
                  <span className="text-[11px] text-[#B9B8C8]">وصول قبلی: {insuranceReceiptSummaryLoading ? 'در حال محاسبه...' : insuranceReceiptSummaryError ? 'خطا در دریافت' : formatRial(getClaimReceivedTotal(activeClaimId || '')) + ' ریال'}</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[11px] text-[#B9B8C8]">مبلغی که اکنون وصول شد (ریال)
                    <input type="text" inputMode="numeric" value={claimReceiptAmount} disabled={!canReceiveInsurancePayments || insuranceReceiptSummaryLoading || Boolean(insuranceReceiptSummaryError)} onChange={(e) => setClaimReceiptAmount(formatCurrencyWithCommas(e.target.value))} className="mt-1 h-9 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8] disabled:opacity-50 disabled:cursor-not-allowed" placeholder="در صورت عدم وصول خالی بماند" />
                  </label>
                  <label className="text-[11px] text-[#B9B8C8]">تاریخ وصول (شمسی)
                    <input type="text" value={claimReceiptDate} disabled={!canReceiveInsurancePayments || insuranceReceiptSummaryLoading || Boolean(insuranceReceiptSummaryError)} onChange={(e) => setClaimReceiptDate(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8] disabled:opacity-50 disabled:cursor-not-allowed" />
                  </label>
                  <label className="text-[11px] text-[#B9B8C8]">روش وصول
                    <select value={claimReceiptMethod} disabled={!canReceiveInsurancePayments || insuranceReceiptSummaryLoading || Boolean(insuranceReceiptSummaryError)} onChange={(e) => setClaimReceiptMethod(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8] disabled:opacity-50 disabled:cursor-not-allowed">
                      <option value="انتقال بانکی">انتقال بانکی</option><option value="چک">چک</option><option value="نقدی">نقدی</option><option value="سایر">سایر</option>
                    </select>
                  </label>
                  <label className="text-[11px] text-[#B9B8C8]">شناسه/شماره پیگیری
                    <input type="text" value={claimReceiptTracking} disabled={!canReceiveInsurancePayments} onChange={(e) => setClaimReceiptTracking(e.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8] disabled:opacity-50 disabled:cursor-not-allowed" />
                  </label>
                </div>
                <p className="text-[11px] text-[#B9B8C8]">کارانه فصلی پزشک بر اساس مبلغی محاسبه می‌شود که واقعاً از بیمه وصول شده است.</p>
              </div>
              <label className="block text-[#B9B8C8] font-medium">نحوه برخورد با مبلغ رد شده توسط بیمه:</label>

              {activeClaim?.isInsuranceOnly && <p className="rounded-xl border border-[#59A7F5]/40 bg-[#59A7F5]/10 p-3 text-[11px] text-[#59A7F5]">این خدمت فقط از بیمه قابل وصول است؛ حتی در صورت رد مبلغ، هیچ بدهی برای بیمار ایجاد نمی‌شود و کسری در مطالبات بیمه باقی می‌ماند.</p>}
              <div className="space-y-2">
                <label className="flex items-center gap-2 p-3 rounded-xl bg-[#343644] border border-[#3D4050] cursor-pointer">
                  <input
                    type="radio"
                    name="claimDecision"
                    checked={claimDecision === 'transfer_to_patient'}
                    onChange={() => setClaimDecision('transfer_to_patient')}
                    disabled={!canApproveInsuranceClaims || Boolean(activeClaim?.isInsuranceOnly)}
                    className="accent-[#59A7F5]"
                  />
                  <span>انتقال کسورات به بدهی بیمار (مطالبه از بیمار)</span>
                </label>

                <label className="flex items-center gap-2 p-3 rounded-xl bg-[#343644] border border-[#3D4050] cursor-pointer">
                  <input
                    type="radio"
                    name="claimDecision"
                    checked={claimDecision === 'discount'}
                    onChange={() => setClaimDecision('discount')}
                    disabled={!canApproveInsuranceClaims}
                    className="accent-[#59A7F5]"
                  />
                  <span>اعمال تخفیف مطب و بستن پرونده (بخشودگی)</span>
                </label>

                <label className="flex items-center gap-2 p-3 rounded-xl bg-[#343644] border border-[#3D4050] cursor-pointer">
                  <input
                    type="radio"
                    name="claimDecision"
                    checked={claimDecision === 'remain_receivable'}
                    onChange={() => setClaimDecision('remain_receivable')}
                    disabled={!canApproveInsuranceClaims}
                    className="accent-[#59A7F5]"
                  />
                  <span>باقی ماندن در مطالبات بیمه جهت اعتراض و پیگیری</span>
                </label>
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">توضیحات و دلیل تصمیم مدیر</label>
                <textarea
                  value={decisionNotes}
                  disabled={!canApproveInsuranceClaims}
                  onChange={(e) => setDecisionNotes(e.target.value)}
                  placeholder="دلیل تصمیم مدیریتی..."
                  rows={2}
                  className="w-full bg-[#343644] border border-[#3D4050] rounded-xl p-3 text-xs text-[#F4F3F8] disabled:opacity-50 disabled:cursor-not-allowed"
                />
              </div>

              <div className="pt-3 border-t border-[#30323E] flex items-center justify-between">
                <button
                  onClick={() => setActiveClaimId(null)}
                  className="h-10 px-4 rounded-xl bg-[#343644] text-[#B9B8C8] cursor-pointer"
                >
                  انصراف
                </button>
                {(canApproveInsuranceClaims || canReceiveInsurancePayments) && <button
                  type="button"
                  onClick={handleApplyClaimDecision}
                  className="h-10 px-5 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] text-[#101827] font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {canApproveInsuranceClaims && canReceiveInsurancePayments
                    ? 'ثبت تصمیم و وصول'
                    : canApproveInsuranceClaims
                      ? 'ثبت تصمیم رسیدگی'
                      : 'ثبت وصول واقعی'}
                </button>}
              </div>
            </div>
          </div>        </div>
      )}
    </div>
  );
};