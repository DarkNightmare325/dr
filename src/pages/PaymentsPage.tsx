/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { printElement } from '../utils/printing';
import {
  CreditCard,
  FolderOpen,
  Wallet,
  Receipt,
  Printer,
  Plus,
  AlertTriangle,
  RotateCcw,
  CheckCircle,
  Calendar,
  X,
  Pencil,
  Trash2,
} from 'lucide-react';
import { useClinic } from '../context/ClinicContext';
import { canManageInstallments as hasInstallmentManagement, canRecordInstallmentPayment as canRecordInstallmentAccess, canViewAllInstallments as canViewAllPlans, hasPermission } from '../utils/authorization';
import { toPersianDigits, formatRial, formatCurrencyWithCommas, parseRialInput, getCurrentJalaliDate, getCurrentTehranTime, getDaysInJalaliMonth, toEnglishDigits } from '../utils/jalali';
import { InstallmentPlan, Patient, PaymentRecord } from '../types';
import { calculateInstallmentAmounts } from '../utils/financialValidation';

export const PaymentsPage: React.FC = () => {
  const {
    activePatient,
    setActivePatient,
    queryPatients,
    getPatientByFileNumber,
    getLatestPayments,
    queryPayments,
    addPayment,
    updatePayment,
    deletePayment,
    installmentPlans,
    organizationInstallmentDues,
    addInstallmentPlan,
    createInstallmentPlanWithDownpayment,
    payInstallment,
    getOptionsFor,
    currentUser,
    staffList,
  } = useClinic();

  const [latestClinicPayments, setLatestClinicPayments] = useState<PaymentRecord[]>([]);
  const addLatestClinicPayment = (record: PaymentRecord) => {
    setLatestClinicPayments(previous =>
      [record, ...previous.filter(item => item.id !== record.id)].slice(0, 10)
    );
  };
  const updateLatestClinicPayment = (record: PaymentRecord) => {
    setLatestClinicPayments(previous => previous.map(item => item.id === record.id ? record : item));
  };
  const removeLatestClinicPayment = (id: string) => {
    setLatestClinicPayments(previous => previous.filter(item => item.id !== id));
  };
  useEffect(() => {
    let active = true;
    getLatestPayments().then((rows) => {
      if (active) setLatestClinicPayments(rows);
    }).catch((error) => {
      console.error('Could not load latest clinic payments:', error);
      if (active) setLatestClinicPayments([]);
    });
    return () => { active = false; };
  }, [getLatestPayments]);

  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupError, setLookupError] = useState('');
  const [lookupResults, setLookupResults] = useState<Patient[]>([]);
  const [lookupTotal, setLookupTotal] = useState(0);
  const [lookupPage, setLookupPage] = useState(1);
  const [lookupHasMore, setLookupHasMore] = useState(false);
  const [lookupLoading, setLookupLoading] = useState(false);
  const lookupPageSize = 25;

  // Payment Form State (starts blank)
  const [cashAmount, setCashAmount] = useState('');
  const [cardAmount, setCardAmount] = useState('');
  const [discountAmount, setDiscountAmount] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const [discountCategory, setDiscountCategory] = useState<NonNullable<PaymentRecord['discountCategory']>>('doctor');
  const [discountEmployeeId, setDiscountEmployeeId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [paymentNotes, setPaymentNotes] = useState('');
  const [editingPayment, setEditingPayment] = useState<PaymentRecord | null>(null);
  const [editPaymentForm, setEditPaymentForm] = useState({
    netAmount: '', cashAmount: '', cardAmount: '', paymentMethod: '',
    trackingNumber: '', dateJalali: '', time: '', notes: '',
  });

  // Installment Plan Modal State
  const [isPlanModalOpen, setIsPlanModalOpen] = useState(false);
  const [planTotal, setPlanTotal] = useState('');
  const [planCount, setPlanCount] = useState('');
  const [firstDueDate, setFirstDueDate] = useState('');
  const [planNotes, setPlanNotes] = useState('');
  const [installmentAmounts, setInstallmentAmounts] = useState<Record<string, string>>({});
  const [installmentPaymentMethods, setInstallmentPaymentMethods] = useState<Record<string, 'cash' | 'card'>>({});
  const [installmentPaymentTerminals, setInstallmentPaymentTerminals] = useState<Record<string, string>>({});
  const [installmentPaymentTrackingNumbers, setInstallmentPaymentTrackingNumbers] = useState<Record<string, string>>({});
  const [selectedOrganizationDue, setSelectedOrganizationDue] = useState<(typeof organizationInstallmentDues)[number] | null>(null);
  const [organizationDuePaymentMethod, setOrganizationDuePaymentMethod] = useState<'cash' | 'bank' | 'card'>('cash');
  const [organizationDuePaymentChannel, setOrganizationDuePaymentChannel] = useState('');
  const [organizationDueTrackingNumber, setOrganizationDueTrackingNumber] = useState('');
  const [installmentStatusFilter, setInstallmentStatusFilter] = useState<'all' | 'unpaid' | 'partial' | 'paid'>('all');
  const [installmentSortOrder, setInstallmentSortOrder] = useState<'due_asc' | 'due_desc' | 'status'>('due_asc');

  // Printable Receipt Modal State
  const [printedReceipt, setPrintedReceipt] = useState<any | null>(null);

  const paymentMethodOptions = getOptionsFor('paymentMethod');
  const paymentChannelOptions = paymentMethodOptions.filter((option) => !/نقد|cash/i.test(option.label));

  // Section 14.6: Secretary restriction - only manager and accountant see full installment management
  const canCreatePayments = hasPermission(currentUser, 'create_payments');
  const canDeletePayments = hasPermission(currentUser, 'delete_payments');
  const [installmentReceiptRows, setInstallmentReceiptRows] = useState<PaymentRecord[]>([]);
  const [installmentReceiptLookup, setInstallmentReceiptLookup] = useState<Record<string, {
    loaded: boolean; loading: boolean; hasMore: boolean; total: number; loadedCount: number; error: boolean;
  }>>({});
  const installmentReceiptRequestsRef = useRef(new Set<string>());
  const installmentReceiptAccessEpochRef = useRef(0);
  useEffect(() => {
    if (canDeletePayments) return;
    installmentReceiptAccessEpochRef.current += 1;
    setInstallmentReceiptRows([]);
    setInstallmentReceiptLookup({});
    installmentReceiptRequestsRef.current.clear();
  }, [canDeletePayments]);

  const loadInstallmentReceipts = async (planId: string, installmentId: string) => {
    if (!canDeletePayments) return;
    const key = planId + ':' + installmentId;
    if (installmentReceiptRequestsRef.current.has(key)) return;
    const lookup = installmentReceiptLookup[key];
    if (lookup?.loaded && !lookup.hasMore) return;
    const offset = lookup?.loadedCount ?? 0;
    installmentReceiptRequestsRef.current.add(key);
    const accessEpoch = installmentReceiptAccessEpochRef.current;
    setInstallmentReceiptLookup(previous => ({
      ...previous,
      [key]: { loaded: previous[key]?.loaded || false, loading: true, hasMore: previous[key]?.hasMore || false,
        total: previous[key]?.total || 0, loadedCount: previous[key]?.loadedCount || 0, error: false },
    }));
    try {
      const page = await queryPayments({
        installmentPaymentKind: 'installment',
        installmentPlanId: planId,
        installmentId,
        limit: 50,
        offset,
      });
      if (accessEpoch !== installmentReceiptAccessEpochRef.current || !canDeletePayments) return;
      setInstallmentReceiptRows(previous => [
        ...previous,
        ...page.records.filter(record => !previous.some(item => item.id === record.id)),
      ]);
      setInstallmentReceiptLookup(previous => ({
        ...previous,
        [key]: { loaded: true, loading: false, hasMore: page.hasMore, total: page.total,
          loadedCount: offset + page.records.length, error: false },
      }));
    } catch (error) {
      if (accessEpoch !== installmentReceiptAccessEpochRef.current || !canDeletePayments) return;
      console.error('Could not load receipts for selected installment:', error);
      setInstallmentReceiptLookup(previous => ({
        ...previous,
        [key]: { loaded: previous[key]?.loaded || false, loading: false, hasMore: previous[key]?.hasMore || false,
          total: previous[key]?.total || 0, loadedCount: previous[key]?.loadedCount || 0, error: true },
      }));
    } finally {
      installmentReceiptRequestsRef.current.delete(key);
    }
  };

  const rememberInstallmentReceipt = (receipt: PaymentRecord) => {
    setInstallmentReceiptRows(previous => [receipt, ...previous.filter(item => item.id !== receipt.id)]);
    if (receipt.installmentPaymentKind !== 'installment' || !receipt.installmentPlanId || !receipt.installmentId) return;
    const key = receipt.installmentPlanId + ':' + receipt.installmentId;
    setInstallmentReceiptLookup(previous => {
      const current = previous[key];
      if (!current?.loaded) return previous;
      return {
        ...previous,
        [key]: {
          ...current,
          total: current.total + 1,
          loadedCount: current.loadedCount + 1,
        },
      };
    });
  };

  const canEditPayments = hasPermission(currentUser, 'edit_payments');
  const canRecordRestrictedInstallments = canRecordInstallmentAccess(currentUser);
  const canManageInstallments = hasInstallmentManagement(currentUser);
  const canViewAllInstallmentPlans = canViewAllPlans(currentUser);
  const canViewSelectedPatientInstallments = Boolean(activePatient) && hasPermission(currentUser, 'view_patient_installments');
  const canPrintInstallments = hasPermission(currentUser, 'print_documents') && hasPermission(currentUser, 'print_installments') && canViewAllInstallmentPlans;
  const canPrintPayments = hasPermission(currentUser, 'print_documents') && hasPermission(currentUser, 'print_payments') && hasPermission(currentUser, 'view_payments');
  const canApplyDiscount = hasPermission(currentUser, 'manage_discounts');
  const canCreateZeroDiscountReceipt = hasPermission(currentUser, 'create_zero_discount_receipts');

  const selectLookupPatient = (patient: Patient) => {
    // Never carry payment amounts or installment details from the previously selected patient.
    setCashAmount('');
    setCardAmount('');
    setDiscountAmount('');
    setDiscountReason('');
    setDiscountCategory('doctor');
    setDiscountEmployeeId('');
    setPaymentMethod('');
    setTrackingNumber('');
    setPaymentNotes('');
    setInstallmentAmounts({});
    setInstallmentPaymentMethods({});
    setInstallmentPaymentTerminals({});
    setInstallmentPaymentTrackingNumbers({});
    setActivePatient(patient);
    setLookupQuery('');
    setLookupResults([]);
    setLookupError('');
  };

  const handleLookup = async (pageNumber = 1) => {
    const query = lookupQuery.trim();
    setLookupError('');
    if (!query) {
      handleClearPatient();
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
        handleClearPatient();
        setLookupResults([]);
        setLookupError('پرونده فعال بیمار پیدا نشد.');
      }
    } catch (error) {
      handleClearPatient();
      setLookupError(error instanceof Error ? error.message : 'جستجوی پرونده ناموفق بود.');
    } finally {
      setLookupLoading(false);
    }
  };

  const handleClearPatient = () => {
    setActivePatient(null);
    setLookupQuery('');
    setLookupError('');
    setLookupResults([]);
    setCashAmount('');
    setCardAmount('');
    setDiscountAmount('');
    setDiscountReason('');
    setDiscountCategory('doctor');
    setDiscountEmployeeId('');
    setPaymentMethod('');
    setInstallmentAmounts({});
    setInstallmentPaymentMethods({});
    setInstallmentPaymentTerminals({});
    setInstallmentPaymentTrackingNumbers({});
  };

  const parsedCash = parseRialInput(cashAmount);
  const parsedCard = parseRialInput(cardAmount);
  const parsedDiscount = parseRialInput(discountAmount);
  const totalPaid = parsedCash + parsedCard;

  // Submit payment (Section 14.7: Support 100% discount zero receipt)
  const handleRecordPayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePatient) {
      alert('لطفاً ابتدا پرونده بیمار را با شماره پرونده یا نام جست‌وجو و بارگذاری کنید.');
      return;
    }

    if (
      !Number.isSafeInteger(parsedCash) ||
      !Number.isSafeInteger(parsedCard) ||
      !Number.isSafeInteger(parsedDiscount) ||
      !Number.isSafeInteger(totalPaid) ||
      parsedCash < 0 ||
      parsedCard < 0 ||
      parsedDiscount < 0
    ) {
      alert('مبالغ پرداخت و تخفیف باید عدد صحیح و غیرمنفی باشند.');
      return;
    }

    const isZeroReceipt = totalPaid === 0 && parsedDiscount > 0;
    if (parsedDiscount > 0 && !canApplyDiscount && !(isZeroReceipt && canCreateZeroDiscountReceipt)) {
      alert('مجوز اعطای تخفیف برای این حساب فعال نیست.');
      return;
    }
    if (parsedDiscount > 0 && !discountReason.trim()) {
      alert('برای ثبت تخفیف، وارد کردن دلیل الزامی است.');
      return;
    }
    if (parsedDiscount > 0 && discountCategory === 'employee' && !discountEmployeeId) {
      alert('برای تخفیف کارکنان، کارمند موردنظر را انتخاب کنید.');
      return;
    }

    if (totalPaid <= 0 && parsedDiscount <= 0) {
      alert('لطفاً مبلغ پرداختی نقد، پوز یا مبلغ تخفیف کامل را مشخص کنید.');
      return;
    }
    if (!isZeroReceipt && parsedCard > 0 && !paymentMethod.trim()) {
      alert('برای مبلغ کارتخوان، انتخاب دستگاه یا درگاه پرداخت الزامی است.');
      return;
    }
    if (!isZeroReceipt && parsedCard > 0 && !trackingNumber.trim()) {
      alert('برای پرداخت با کارتخوان، شماره پیگیری الزامی است.');
      return;
    }
    const resolvedPaymentMethod = isZeroReceipt
      ? 'تسویه غیرنقدی (تخفیف ۱۰۰٪)'
      : parsedCard > 0
        ? paymentMethod.trim()
        : 'نقدی';

    const recorded = addPayment({
      fileNumber: activePatient.fileNumber,
      patientName: `${activePatient.firstName} ${activePatient.lastName}`,
      grossAmount: totalPaid + parsedDiscount,
      discount: parsedDiscount,
      discountReason: parsedDiscount > 0 ? discountReason.trim() : '',
      discountCategory: parsedDiscount > 0 ? discountCategory : undefined,
      discountDoctorId: parsedDiscount > 0 && discountCategory === 'doctor' ? activePatient.primaryDoctorId : undefined,
      discountEmployeeId: parsedDiscount > 0 && discountCategory === 'employee' ? discountEmployeeId : undefined,
      discountEmployeeName: parsedDiscount > 0 && discountCategory === 'employee' ? staffList.find((staff) => staff.id === discountEmployeeId)?.fullName : undefined,
      isFullDiscountZeroReceipt: isZeroReceipt,
      netAmount: totalPaid,
      cashAmount: parsedCash,
      cardAmount: parsedCard,
      paymentMethod: resolvedPaymentMethod,
      trackingNumber,
      dateJalali: getCurrentJalaliDate(),
      time: getCurrentTehranTime(),
      notes: paymentNotes,
    });

    if (!recorded) {
      alert('روز کاری بسته است؛ برای ثبت دریافت وجه ابتدا مدیر مطب باید روز کاری را بازگشایی کند.');
      return;
    }
    addLatestClinicPayment(recorded);
    setPrintedReceipt(recorded);
    setCashAmount('');
    setCardAmount('');
    setDiscountAmount('');
    setDiscountReason('');
    setDiscountCategory('doctor');
    setDiscountEmployeeId('');
    setPaymentNotes('');
    setTrackingNumber('');
  };

  // Create Installment Plan (with rounding reconciliation on last installment)
  const handleCreatePlan = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePatient) {
      alert('لطفاً پرونده بیمار را مشخص کنید.');
      return;
    }
    const total = parseRialInput(planTotal);
    const countText = toEnglishDigits(planCount).replace(/[^0-9]/g, '');
    const count = countText ? Number.parseInt(countText, 10) : 0;

    if (!Number.isSafeInteger(total) || total <= 0) {
      alert('مبلغ کل اقساط باید عدد صحیح و بزرگ‌تر از صفر باشد.');
      return;
    }

    if (!Number.isInteger(count) || count < 2 || count > 20 || count > total) {
      alert('تعداد اقساط باید عددی بین ۲ تا ۲۰ باشد.');
      return;
    }

    const installmentAmounts = calculateInstallmentAmounts(total, count);
    if (!installmentAmounts) {
      alert('تقسیم مبلغ به تعداد اقساط انتخاب‌شده امکان‌پذیر نیست.');
      return;
    }
    const [startYear, startMonth, startDay] = firstDueDate.replace(/[۰-۹]/g, (w) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(w).toString()).split('/').map(Number);
    if (!startYear || startYear < 1 || !startMonth || startMonth < 1 || startMonth > 12 || !startDay || startDay < 1 || startDay > getDaysInJalaliMonth(startYear, startMonth)) {
      alert('تاریخ اولین قسط معتبر نیست.');
      return;
    }

    const installments = [];
    for (let i = 1; i <= count; i++) {
      const monthIndex = startMonth + i - 1;
      const yearNum = startYear + Math.floor((monthIndex - 1) / 12);
      const monthNum = ((monthIndex - 1) % 12) + 1;
      const dueDay = Math.min(startDay, getDaysInJalaliMonth(yearNum, monthNum));
      const dueJalali = toPersianDigits(`${yearNum}/${String(monthNum).padStart(2, '0')}/${String(dueDay).padStart(2, '0')}`);

      // The first installment absorbs the rounding difference; the remaining installments stay equal and rounded.
      const amount = installmentAmounts[i - 1];

      installments.push({
        id: `inst_${Date.now()}_${i}`,
        installmentIndex: i,
        dueDateJalali: dueJalali,
        amount,
        paidAmount: 0,
        status: 'unpaid' as const,
      });
    }

    const result = createInstallmentPlanWithDownpayment({
      fileNumber: activePatient.fileNumber,
      patientName: `${activePatient.firstName} ${activePatient.lastName}`,
      totalAmount: total,
      downpayment: 0,
      installmentCount: count,
      firstDueDateJalali: firstDueDate,
      status: 'active',
      notes: planNotes,
      installments,
    }, null);

    if (!result) {
      alert('ایجاد طرح اقساط انجام نشد؛ مانده حساب و وضعیت روز کاری را بررسی کنید.');
      return;
    }
    if (result.receipt) { addLatestClinicPayment(result.receipt); setPrintedReceipt(result.receipt); }
    alert('برنامه اقساط با موفقیت ثبت شد.');
    setIsPlanModalOpen(false);
  };

  const beginEditPayment = (payment: PaymentRecord) => {
    if (!hasPermission(currentUser, 'edit_payments') || payment.installmentPaymentKind ||
        payment.installmentPlanId || payment.installmentId ||
        /پرداخت قسط|پیش‌پرداخت طرح اقساط/.test(payment.notes || '')) return;
    setEditingPayment(payment);
    setEditPaymentForm({
      netAmount: formatCurrencyWithCommas(String(payment.netAmount)),
      cashAmount: formatCurrencyWithCommas(String(payment.cashAmount)),
      cardAmount: formatCurrencyWithCommas(String(payment.cardAmount)),
      paymentMethod: payment.paymentMethod,
      trackingNumber: payment.trackingNumber || '',
      dateJalali: payment.dateJalali,
      time: payment.time,
      notes: payment.notes || '',
    });
  };

  const handleUpdatePayment = (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingPayment) return;
    const netAmount = parseRialInput(editPaymentForm.netAmount);
    const cashAmount = parseRialInput(editPaymentForm.cashAmount);
    const cardAmount = parseRialInput(editPaymentForm.cardAmount);
    const saved = updatePayment(editingPayment.id, {
      netAmount,
      grossAmount: netAmount + editingPayment.discount,
      cashAmount,
      cardAmount,
      paymentMethod: editPaymentForm.paymentMethod.trim(),
      trackingNumber: editPaymentForm.trackingNumber.trim(),
      dateJalali: editPaymentForm.dateJalali.trim(),
      time: editPaymentForm.time.trim(),
      notes: editPaymentForm.notes.trim(),
    });
    if (!saved) {
      alert('ویرایش رسید انجام نشد؛ مجوز، مبالغ و اطلاعات پرداخت را بررسی کنید.');
      return;
    }
    updateLatestClinicPayment({ ...editingPayment, netAmount, grossAmount: netAmount + editingPayment.discount,
      cashAmount, cardAmount, paymentMethod: editPaymentForm.paymentMethod.trim(),
      trackingNumber: editPaymentForm.trackingNumber.trim(), dateJalali: editPaymentForm.dateJalali.trim(),
      time: editPaymentForm.time.trim(), notes: editPaymentForm.notes.trim() });
    setEditingPayment(null);
    alert('رسید پرداخت با موفقیت اصلاح شد و تغییر مانده بیمار ثبت گردید.');
  };

  const handleVoidPayment = (payment: PaymentRecord) => {
    if (!canDeletePayments) return;
    const note = typeof payment.notes === 'string' ? payment.notes : '';
    const isDownpayment = payment.installmentPaymentKind === 'downpayment' || note.includes('پیش‌پرداخت طرح اقساط');
    const isInstallment = payment.installmentPaymentKind === 'installment' && note.includes('پرداخت قسط') &&
      Boolean(payment.installmentPlanId) && Boolean(payment.installmentId);
    const hasInstallmentLink = payment.installmentPaymentKind !== undefined || Boolean(payment.installmentPlanId) ||
      Boolean(payment.installmentId) || note.includes('پرداخت قسط');
    if (isDownpayment || (hasInstallmentLink && !isInstallment)) {
      alert('رسید پیش‌پرداخت طرح یا رسید با پیوند نامعتبر از این مسیر قابل حذف نیست.');
      return;
    }
    const effect = isInstallment
      ? 'مبلغ به مانده همان قسط برمی‌گردد و ممکن است طرح دوباره فعال شود.'
      : 'مبلغ به مانده حساب بیمار بازگردانده می‌شود.';
    if (!confirm(`رسید شماره ${toPersianDigits(payment.receiptNumber)} حذف شود؟ ${effect} سابقه حذف در گزارش ممیزی حفظ می‌شود.`)) return;
    if (!deletePayment(payment.id)) {
      alert('حذف رسید انجام نشد؛ مجوز و مانده مربوط به بیمار یا قسط را بررسی کنید.');
      return;
    }
    setInstallmentReceiptRows(previous => previous.filter(item => item.id !== payment.id));
    if (isInstallment && payment.installmentPlanId && payment.installmentId) {
      const key = payment.installmentPlanId + ':' + payment.installmentId;
      setInstallmentReceiptLookup(previous => {
        const current = previous[key];
        if (!current?.loaded) return previous;
        return {
          ...previous,
          [key]: {
            ...current,
            total: Math.max(0, current.total - 1),
            loadedCount: Math.max(0, current.loadedCount - 1),
          },
        };
      });
    }
    removeLatestClinicPayment(payment.id);
    alert(isInstallment ? 'رسید قسط حذف شد و مانده همان قسط اصلاح گردید.' : 'رسید حذف شد و مانده حساب بیمار اصلاح گردید.');
  };

  const patientPlans = activePatient
    ? installmentPlans.filter((p) => p.fileNumber === activePatient.fileNumber)
    : canViewAllInstallmentPlans ? installmentPlans : [];
  const selectedDueItems = selectedOrganizationDue?.items ?? [];
  const selectedDuePatientGroups = Array.from(selectedDueItems.reduce((groups, item) => {
    const group = groups.get(item.fileNumber) || { fileNumber: item.fileNumber, patientName: item.patientName, patientNationalId: item.patientNationalId, patientPhone: item.patientPhone, items: [] as typeof selectedDueItems };
    group.items.push(item);
    groups.set(item.fileNumber, group);
    return groups;
  }, new Map<number, { fileNumber: number; patientName: string; patientNationalId?: string; patientPhone?: string; items: typeof selectedDueItems }>()).values());
  const visiblePatientPlans = patientPlans.map((plan) => {
    const installments = [...plan.installments].filter((item) => installmentStatusFilter === 'all' || item.status === installmentStatusFilter);
    installments.sort((left, right) => {
      if (installmentSortOrder === 'status') return left.status.localeCompare(right.status) || toEnglishDigits(left.dueDateJalali).localeCompare(toEnglishDigits(right.dueDateJalali));
      const direction = installmentSortOrder === 'due_desc' ? -1 : 1;
      return direction * toEnglishDigits(left.dueDateJalali).localeCompare(toEnglishDigits(right.dueDateJalali));
    });
    return { ...plan, installments };
  }).filter((plan) => installmentStatusFilter === 'all' || plan.installments.length > 0);

  const payOrganizationDueItem = (item: (typeof organizationInstallmentDues)[number]['items'][number]) => {
    if (organizationDuePaymentMethod === 'cash') {
      return payInstallment(item.planId, item.installmentId, item.remaining, 'cash', undefined, undefined, (receipt) => {
        addLatestClinicPayment(receipt);
        rememberInstallmentReceipt(receipt);
      });
    }
    const channel = organizationDuePaymentMethod === 'bank'
      ? paymentChannelOptions.find((option) => /بانک|انتقال/i.test(option.label))?.label
      : organizationDuePaymentChannel;
    if (!channel) {
      alert(organizationDuePaymentMethod === 'bank'
        ? 'ابتدا گزینه «انتقال بانکی» را در تنظیمات روش‌های پرداخت فعال کنید.'
        : 'لطفاً دستگاه یا درگاه کارتخوان را انتخاب کنید.');
      return false;
    }
    if (!organizationDueTrackingNumber.trim()) {
      alert('برای پرداخت غیرنقدی، شماره پیگیری یا شماره مرجع الزامی است.');
      return false;
    }
    return payInstallment(item.planId, item.installmentId, item.remaining, 'card', channel, organizationDueTrackingNumber.trim(), (receipt) => {
      addLatestClinicPayment(receipt);
      rememberInstallmentReceipt(receipt);
    });
  };

  const handleInstallmentPayment = (planId: string, installmentId: string, remaining: number) => {
    const amount = parseRialInput(installmentAmounts[installmentId] || '');
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > remaining) {
      alert('مبلغ پرداختی باید بیشتر از صفر و حداکثر برابر مانده قسط باشد.');
      return;
    }
    const selectedMethod = installmentPaymentMethods[installmentId] || 'cash';
    const selectedChannel = installmentPaymentTerminals[installmentId];
    const selectedTracking = installmentPaymentTrackingNumbers[installmentId] || '';
    if (selectedMethod === 'card' && !selectedChannel) {
      alert('برای پرداخت غیرنقدی قسط، دستگاه یا درگاه را انتخاب کنید.');
      return;
    }
    if (selectedMethod === 'card' && !selectedTracking.trim()) {
      alert('شماره پیگیری کارتخوان برای پرداخت قسط الزامی است.');
      return;
    }
    const success = payInstallment(planId, installmentId, amount, selectedMethod, selectedChannel, selectedTracking, (receipt) => {
      addLatestClinicPayment(receipt);
      setPrintedReceipt(receipt);
      rememberInstallmentReceipt(receipt);
    });
    if (!success) {
      alert('پرداخت قسط انجام نشد؛ روز کاری ممکن است بسته باشد یا اطلاعات پرداخت معتبر نباشد.');
      return;
    }
    setInstallmentAmounts((prev) => ({ ...prev, [installmentId]: '' }));
    setInstallmentPaymentTrackingNumbers((prev) => ({ ...prev, [installmentId]: '' }));
  };

  return (
    <div className="space-y-4">
      {/* ===================== TOP LOOKUP BAR ===================== */}
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-[#F4F3F8]">پرداخت، صندوق و اقساط ماهانه</h2>
            <p className="text-xs text-[#B9B8C8]">
              تسویه حساب بیمار، ثبت دریافتی کارتخوان و نقد، و صدور برنامه تقسیط منظم
            </p>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={lookupQuery}
              onChange={(e) => { const query = e.target.value; handleClearPatient(); setLookupQuery(query); setLookupResults([]); }}
              onKeyDown={(e) => e.key === 'Enter' && handleLookup()}
              placeholder="شماره پرونده، کد ملی یا نام بیمار..."
              className="w-full sm:w-[240px] h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
            />
            <button
              onClick={() => { void handleLookup(); }}
              className="h-10 px-4 bg-[#59A7F5] hover:bg-[#4B96E2] text-white text-xs font-semibold rounded-xl shrink-0 cursor-pointer"
            >
              بارگذاری مالی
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
            <div className="flex items-center justify-between gap-2 border-t border-[#30323E] pt-2 text-[10px] text-[#85869A]">
              <span>{toPersianDigits(lookupResults.length)} مورد از {toPersianDigits(lookupTotal)} · صفحه {toPersianDigits(lookupPage)} {lookupLoading ? '· در حال دریافت...' : ''}</span>
              <div className="flex items-center gap-1.5">
                <button type="button" disabled={lookupPage <= 1 || lookupLoading}
                  onClick={() => handleLookup(lookupPage - 1)}
                  className="rounded-lg bg-[#343644] px-2 py-1.5 text-[#D2D3DE] disabled:opacity-40">قبلی</button>
                <button type="button" disabled={!lookupHasMore || lookupLoading}
                  onClick={() => handleLookup(lookupPage + 1)}
                  className="rounded-lg bg-[#343644] px-2 py-1.5 text-[#D2D3DE] disabled:opacity-40">بعدی</button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ===================== PATIENT FINANCIAL BAR ===================== */}
      {activePatient ? (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-4 text-xs">
            <div className="w-10 h-10 rounded-xl bg-[#2B2D39] text-[#59A7F5] font-bold flex items-center justify-center">
              {toPersianDigits(activePatient.fileNumber)}
            </div>
            <div>
              <div className="font-bold text-sm text-[#F4F3F8]">
                {activePatient.firstName} {activePatient.lastName}
              </div>
              <div className="text-[#85869A] mt-0.5 flex gap-4">
                <span>تلفن: <strong className="text-[#B9B8C8] tabular-nums">{toPersianDigits(activePatient.mobile)}</strong></span>
                <span>پزشک معالج: <strong className="text-[#B9B8C8]">{activePatient.primaryDoctorName}</strong></span>
                <span>
                  وضعیت مانده حساب:{' '}
                  <strong className={`font-bold tabular-nums ${activePatient.balance > 0 ? 'text-[#EF5B6B]' : 'text-[#2EC4A6]'}`}>
                    {activePatient.balance > 0
                      ? `${formatRial(activePatient.balance)} ریال بدهکار`
                      : activePatient.balance < 0
                      ? `${formatRial(Math.abs(activePatient.balance))} ریال بستانکار`
                      : 'تسویه کامل (صفر)'}
                  </strong>
                </span>
                {(hasPermission(currentUser, 'view_patient_payment_balance') || hasPermission(currentUser, 'view_financial_balance')) && (
                  <span>
                    مانده اقساط: <strong className="font-bold tabular-nums text-[#D2D3DE]">
                      {formatRial(activePatient.installmentBalance || 0)} ریال
                    </strong>
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {canManageInstallments && (
            <button
              onClick={() => {
                setPlanTotal('');
                setPlanCount('');
                setFirstDueDate('');
                setPlanNotes('');
                setInstallmentAmounts({});
                setInstallmentPaymentMethods({});
                setIsPlanModalOpen(true);
              }}
              className="h-9 px-3.5 bg-[#59A7F5] hover:bg-[#4B96E2] text-white text-xs font-semibold rounded-xl border border-[#59A7F5] flex items-center gap-1.5"
            >
              <Calendar size={13} />
              <span>ایجاد طرح اقساط</span>
            </button>
            )}

            <button
              onClick={handleClearPatient}
              className="h-9 px-3 bg-[#2B2D39] hover:bg-[#343644] text-[#B9B8C8] hover:text-[#F4F3F8] text-xs font-medium rounded-xl border border-[#3D4050] flex items-center gap-1"
            >
              <RotateCcw size={12} />
              <span>تغییر پرونده</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="p-4 rounded-2xl bg-[#2B2D39]/50 border border-[#3D4050] text-center text-xs text-[#85869A]">
          برای ثبت دریافت وجه یا تعریف اقساط بیمار، لطفاً ابتدا شماره پرونده را در کادر بالا بارگذاری نمایید.
        </div>
      )}

      {/* ===================== PAYMENT FORM & SUMMARY ===================== */}
      {activePatient && canCreatePayments && (
        <form onSubmit={handleRecordPayment} className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4 text-xs">
          <h3 className="text-sm font-bold text-[#F4F3F8] pb-2 border-b border-[#30323E]">
            ثبت دریافت وجه جدید (صندوق / پوز)
          </h3>
          <div className="rounded-xl border border-[#59A7F5]/30 bg-[#59A7F5]/10 px-3 py-2 text-[#B9B8C8] leading-6">
            دریافت وجه می‌تواند بیشتر از بدهی فعلی باشد؛ مبلغ اضافه به‌صورت اعتبار بستانکاری برای بیمار باقی می‌ماند.
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
              <label className="block text-[#B9B8C8] mb-1 font-medium">مبلغ واریز کارتخوان / پوز (ریال)</label>
              <input
                type="text"
                value={cardAmount}
                onChange={(e) => setCardAmount(formatCurrencyWithCommas(e.target.value))}
                placeholder="۰ ریال"
                className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[#B9B8C8] mb-1 font-medium">مبلغ نقدی / صندوق (ریال)</label>
              <input
                type="text"
                value={cashAmount}
                onChange={(e) => setCashAmount(formatCurrencyWithCommas(e.target.value))}
                placeholder="۰ ریال"
                className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[#B9B8C8] mb-1 font-medium">تخفیف پزشک / تخفیف ۱۰۰٪ (ریال)</label>
              <input
                type="text"
                value={discountAmount}
                disabled={!canApplyDiscount && !canCreateZeroDiscountReceipt}
                onChange={(e) => setDiscountAmount(formatCurrencyWithCommas(e.target.value))}
                placeholder="۰ ریال"
                className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] tabular-nums disabled:opacity-40 disabled:cursor-not-allowed"
              />
              {!canApplyDiscount && <p className="mt-1 text-[10px] text-[#85869A]">{canCreateZeroDiscountReceipt ? 'این حساب فقط مجاز به ثبت رسید تخفیف کامل صفر است.' : 'اعطای تخفیف فقط برای کاربران دارای مجوز امکان‌پذیر است.'}</p>}
            </div>

            <div>
              <label className="block text-[#B9B8C8] mb-1 font-medium">درگاه / دستگاه کارتخوان</label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
              >
                <option value="">-- انتخاب روش پرداخت --</option>
                {paymentChannelOptions.map((opt) => (
                  <option key={opt.id} value={opt.label}>{opt.label}</option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block text-[#B9B8C8] mb-1 font-medium">نوع تخفیف</label>
              <select value={discountCategory} onChange={(e) => { setDiscountCategory(e.target.value as NonNullable<PaymentRecord['discountCategory']>); setDiscountEmployeeId(''); }} disabled={!canApplyDiscount || parseRialInput(discountAmount) <= 0} className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] disabled:opacity-40">
                <option value="doctor">تخفیف پزشک (از سهم پزشک)</option>
                <option value="clinic">تخفیف کلینیک / مطب</option>
                <option value="employee">تخفیف کارکنان (ثبت در فیش حقوقی)</option>
              </select>
            </div>
            {discountCategory === 'employee' && (
              <div className="md:col-span-2">
                <label className="block text-[#B9B8C8] mb-1 font-medium">کارمند دریافت‌کننده تخفیف *</label>
                <select value={discountEmployeeId} onChange={(e) => setDiscountEmployeeId(e.target.value)} disabled={!canApplyDiscount || parsedDiscount <= 0} className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] disabled:opacity-40">
                  <option value="">انتخاب کارمند</option>
                  {staffList.filter((staff) => staff.status === 'active' && staff.role !== 'doctor').map((staff) => <option key={staff.id} value={staff.id}>{staff.fullName}</option>)}
                </select>
              </div>
            )}
            <div className="md:col-span-2">
              <label className="block text-[#B9B8C8] mb-1 font-medium">دلیل تخفیف (در صورت اعمال تخفیف یا تخفیف ۱۰۰٪)</label>
              <input
                type="text"
                value={discountReason}
                disabled={!canApplyDiscount && !canCreateZeroDiscountReceipt}
                maxLength={500}
                onChange={(e) => setDiscountReason(e.target.value)}
                placeholder="دلیل اعطای تخفیف را وارد کنید"
                className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] disabled:opacity-40 disabled:cursor-not-allowed"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-[#B9B8C8] mb-1 font-medium">شماره پیگیری فیش کارتخوان {parseRialInput(cardAmount) > 0 ? '*' : '(در صورت پرداخت کارتخوان)'}</label>
              <input
                type="text"
                value={trackingNumber}
                required={parseRialInput(cardAmount) > 0}
                onChange={(e) => setTrackingNumber(e.target.value)}
                placeholder="مثلاً: POS-98432"
                className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                dir="ltr"
              />
            </div>

            <div className="md:col-span-4">
              <label className="block text-[#B9B8C8] mb-1 font-medium">توضیحات و بابت</label>
              <input
                type="text"
                value={paymentNotes}
                onChange={(e) => setPaymentNotes(e.target.value)}
                placeholder="مثال: توضیحات مربوط به طرح اقساط"
                className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
              />
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[#171821] border border-[#30323E] flex items-center justify-between">
            <span className="text-xs text-[#B9B8C8]">
              مجموع دریافتی خالص: <strong className="text-sm font-bold text-[#2EC4A6] tabular-nums">{formatRial(totalPaid)} ریال</strong>
              {totalPaid === 0 && parsedDiscount > 0 && (
                <span className="mr-2 text-[#F5B544] font-semibold">(تسویه با تخفیف ۱۰۰٪ — رسید مبلغ ۰ ریال)</span>
              )}
            </span>

            <button
              type="submit"
              className="h-10 px-6 rounded-xl bg-[#2EC4A6] hover:bg-[#2EC4A6]/80 text-[#171821] text-xs font-bold flex items-center gap-2 cursor-pointer shadow-md shadow-[#2EC4A6]/20"
            >
              <Receipt size={16} />
              <span>{totalPaid === 0 && parsedDiscount > 0 ? 'ثبت خدمت با تخفیف کامل (رسید ۰)' : 'ثبت دریافت و صدور رسید'}</span>
            </button>
          </div>
        </form>
      )}

      {canRecordRestrictedInstallments && !canManageInstallments && activePatient && patientPlans.length > 0 && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4 space-y-3">
          <h3 className="text-sm font-bold text-[#F4F3F8]">ثبت پرداخت قسط</h3>
          <p className="text-[11px] text-[#85869A]">نمای محدود پذیرش؛ فقط امکان ثبت مبلغ پرداختی هر قسط وجود دارد.</p>
          {patientPlans.flatMap((plan) => plan.installments.filter((inst) => inst.amount > inst.paidAmount).map((inst) => (
            <div key={inst.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-[#171821] p-3">
              <span className="text-xs text-[#F4F3F8] font-semibold">{plan.patientName} · پرونده {toPersianDigits(plan.fileNumber)}</span>
              <span className="text-xs text-[#B9B8C8]">قسط {toPersianDigits(inst.installmentIndex)}</span>
              <span className="text-[11px] text-[#85869A]">مانده: {formatRial(Math.max(0, inst.amount - inst.paidAmount))} ریال</span>
              <input
                type="text"
                value={installmentAmounts[inst.id] ?? ''}
                onChange={(e) => setInstallmentAmounts((prev) => ({ ...prev, [inst.id]: formatCurrencyWithCommas(e.target.value) }))}
                placeholder="مبلغ پرداختی (ریال)"
                className="h-9 min-w-[150px] flex-1 bg-[#343644] border border-[#3D4050] rounded-lg px-3 text-xs text-[#F4F3F8]"
              />
              <select
                value={installmentPaymentMethods[inst.id] || 'cash'}
                onChange={(e) => {
                  const nextMethod = e.target.value as 'cash' | 'card';
                  setInstallmentPaymentMethods((prev) => ({ ...prev, [inst.id]: nextMethod }));
                  if (nextMethod === 'cash') {
                    setInstallmentPaymentTerminals((prev) => ({ ...prev, [inst.id]: '' }));
                    setInstallmentPaymentTrackingNumbers((prev) => ({ ...prev, [inst.id]: '' }));
                  }
                }}
                aria-label="روش پرداخت قسط"
                className="h-9 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8]"
              >
                <option value="cash">نقدی</option>
                <option value="card">غیرنقدی / کارتخوان</option>
              </select>
              {installmentPaymentMethods[inst.id] === 'card' && (
                <>
                <select
                  value={installmentPaymentTerminals[inst.id] || ''}
                  onChange={(e) => setInstallmentPaymentTerminals((prev) => ({ ...prev, [inst.id]: e.target.value }))}
                  aria-label="انتخاب درگاه یا دستگاه پرداخت قسط"
                  className="h-9 min-w-[170px] rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8]"
                >
                  <option value="">انتخاب دستگاه / درگاه</option>
                  {paymentChannelOptions.map((option) => <option key={option.id} value={option.label}>{option.label}</option>)}
                </select>
                <input type="text" value={installmentPaymentTrackingNumbers[inst.id] || ''} onChange={(event) => setInstallmentPaymentTrackingNumbers((previous) => ({ ...previous, [inst.id]: event.target.value }))} placeholder="شماره پیگیری کارتخوان *" aria-label="شماره پیگیری پرداخت قسط" dir="ltr" className="h-9 min-w-[150px] rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8]" />
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  handleInstallmentPayment(plan.id, inst.id, inst.amount - inst.paidAmount);
                }}
                className="h-9 px-3 rounded-lg bg-[#59A7F5] text-white text-xs font-semibold"
              >
                ثبت مبلغ
              </button>
            </div>
          )))}
        </div>
      )}

      {canViewAllInstallmentPlans && organizationInstallmentDues.length > 0 && (
        <section className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#F4F3F8]">سررسید اقساط سازمان‌ها</h3>
            <span className="text-[11px] text-[#85869A]">تجمیع بر اساس سازمان و تاریخ سررسید</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead><tr className="text-[#85869A] border-b border-[#30323E]">
                <th className="py-2.5">سازمان</th><th className="py-2.5">سررسید</th><th className="py-2.5">تعداد بیمار</th><th className="py-2.5">تعداد قسط</th><th className="py-2.5">مبلغ قابل دریافت (ریال)</th><th className="py-2.5">عملیات</th>
              </tr></thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {organizationInstallmentDues.map((due, index) => (
                  <tr key={`${due.organizationName}-${due.dueDateJalali}-${index}`}>
                    <td className="py-3 font-semibold text-[#F4F3F8]">{due.organizationName}</td>
                    <td className="py-3 tabular-nums">{toPersianDigits(due.dueDateJalali)}</td>
                    <td className="py-3 tabular-nums">{toPersianDigits(due.patientCount)}</td>
                    <td className="py-3 tabular-nums">{toPersianDigits(due.installmentCount)}</td>
                    <td className="py-3 font-bold text-[#2EC4A6] tabular-nums">{formatRial(due.totalDue)} ریال</td>
                    <td className="py-3"><button type="button" onClick={() => setSelectedOrganizationDue(due)} className="rounded-lg bg-[#2B2D39] px-3 py-1.5 text-[10px] font-semibold text-[#59A7F5] hover:bg-[#343644]">جزئیات و پرداخت</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {selectedOrganizationDue && (
        <div className="fixed inset-0 z-[80] bg-black/70 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-2xl border border-[#3D4050] bg-[#242631] p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 border-b border-[#3D4050] pb-3">
              <div><h3 className="text-sm font-bold text-[#F4F3F8]">بیماران سررسید {toPersianDigits(selectedOrganizationDue.dueDateJalali)}</h3><p className="mt-1 text-[11px] text-[#85869A]">{selectedOrganizationDue.organizationName}</p></div>
              <button type="button" onClick={() => setSelectedOrganizationDue(null)} className="rounded-lg bg-[#343644] px-3 py-2 text-xs text-[#F4F3F8]">بستن</button>
            </div>
            <div className="rounded-xl border border-[#3D4050] bg-[#2B2D39] p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-bold text-[#F4F3F8]">{toPersianDigits(selectedOrganizationDue.items.length)} قسط · {formatRial(selectedOrganizationDue.totalDue)} ریال</span>
                {canRecordRestrictedInstallments && <button type="button" onClick={() => {
                  if (!window.confirm('تمام اقساط این سررسید با روش پرداخت انتخاب‌شده ثبت شوند؟ هر قسط یک رسید مستقل خواهد داشت.')) return;
                  const failed = selectedOrganizationDue.items.filter((item) => !payOrganizationDueItem(item));
                  if (failed.length) alert(`پرداخت ${toPersianDigits(failed.length)} قسط انجام نشد؛ روش پرداخت، شماره پیگیری، مجوز و باز بودن روز کاری را بررسی کنید.`);
                  else { alert('پرداخت تمام اقساط این سررسید ثبت شد.'); setSelectedOrganizationDue(null); }
                }} className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-l from-[#20B99A] to-[#2EC4A6] px-4 py-2.5 text-xs font-extrabold text-[#111820] shadow-lg shadow-[#2EC4A6]/10 hover:brightness-110 transition"><CreditCard size={15} /> پرداخت کل سررسید</button>}
              </div>
              {canRecordRestrictedInstallments && <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <select value={organizationDuePaymentMethod} onChange={(event) => { setOrganizationDuePaymentMethod(event.target.value as 'cash' | 'bank' | 'card'); setOrganizationDuePaymentChannel(''); setOrganizationDueTrackingNumber(''); }} className="h-10 rounded-lg border border-[#4A4D5D] bg-[#343644] px-3 text-xs font-semibold text-[#F4F3F8]">
                  <option value="cash">پرداخت نقدی</option><option value="bank">انتقال بانکی</option><option value="card">کارتخوان</option>
                </select>
                {organizationDuePaymentMethod !== 'cash' && <>
                  {organizationDuePaymentMethod === 'card' && <select value={organizationDuePaymentChannel} onChange={(event) => setOrganizationDuePaymentChannel(event.target.value)} className="h-10 rounded-lg border border-[#4A4D5D] bg-[#343644] px-3 text-xs text-[#F4F3F8]"><option value="">انتخاب دستگاه کارتخوان</option>{paymentChannelOptions.filter((option) => !/بانک|انتقال/i.test(option.label)).map((option) => <option key={option.id} value={option.label}>{option.label}</option>)}</select>}
                  {organizationDuePaymentMethod === 'bank' && <div className="flex items-center rounded-lg border border-[#4A4D5D] bg-[#343644] px-3 text-xs font-semibold text-[#B9B8C8]">انتقال بانکی</div>}
                  <input value={organizationDueTrackingNumber} onChange={(event) => setOrganizationDueTrackingNumber(event.target.value)} placeholder="شماره پیگیری / مرجع" className="h-10 rounded-lg border border-[#4A4D5D] bg-[#343644] px-3 text-xs text-[#F4F3F8]" dir="ltr" />
                </>}
              </div>}
            </div>
            <div className="space-y-3">
              {selectedDuePatientGroups.map((group) => <div key={group.fileNumber} className="rounded-xl border border-[#3D4050] bg-[#2B2D39] p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div><p className="text-sm font-extrabold text-white">{group.patientName} <span className="text-[#59A7F5]">· پرونده {toPersianDigits(group.fileNumber)}</span></p><p className="mt-1.5 text-[11px] font-semibold text-[#D0D1DC]">کد ملی: <span className="text-white font-bold">{group.patientNationalId || '—'}</span> · تماس: <span className="text-white font-bold">{group.patientPhone || '—'}</span></p></div>
                  {canRecordRestrictedInstallments && <button type="button" onClick={() => {
                    if (!window.confirm(`تمام اقساط سررسید این بیمار، به مبلغ ${formatRial(group.items.reduce((sum,item)=>sum+item.remaining,0))} ریال پرداخت شود؟`)) return;
                    const failed = group.items.filter((item) => !payOrganizationDueItem(item));
                    if (failed.length) alert(`پرداخت ${toPersianDigits(failed.length)} قسط انجام نشد؛ مجوز و وضعیت روز کاری را بررسی کنید.`);
                    else alert('اقساط سررسید این بیمار ثبت شد.');
                  }} className="inline-flex items-center gap-1.5 rounded-lg bg-[#2EC4A6] px-3 py-2 text-[10px] font-extrabold text-[#111820] shadow-md hover:brightness-110 transition"><CreditCard size={13} /> پرداخت اقساط این بیمار</button>}
                </div>
                <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-right text-[11px]"><thead><tr className="border-b border-[#3D4050] text-[#85869A]"><th className="py-2">قسط</th><th>مانده (ریال)</th><th>عملیات</th></tr></thead><tbody className="divide-y divide-[#30323E]">
                  {group.items.map((item) => <tr key={item.installmentId}><td className="py-2">{toPersianDigits(item.installmentIndex)}</td><td className="font-bold text-[#2EC4A6]">{formatRial(item.remaining)} ریال</td><td>{canRecordRestrictedInstallments ? <button type="button" onClick={() => { const ok=payOrganizationDueItem(item); if(!ok) alert('پرداخت این قسط انجام نشد.'); }} className="inline-flex items-center gap-1.5 rounded-lg border border-[#367DC3] bg-[#367DC3] px-3 py-2 text-[10px] font-bold text-white shadow-sm hover:bg-[#2F66A6] hover:border-[#2F66A6] transition"><CreditCard size={12} /> پرداخت این قسط</button> : <span className="text-[10px] text-[#85869A]">بدون مجوز پرداخت</span>}</td></tr>)}
                </tbody></table></div>
              </div>)}
            </div>
          </div>
        </div>
      )}

      {/* ===================== INSTALLMENT PLANS LIST (Section 14.6: Restricted from Secretary) ===================== */}
      {(canViewAllInstallmentPlans || (Boolean(activePatient) && (canManageInstallments || canDeletePayments || hasPermission(currentUser, 'view_patient_installments')))) && patientPlans.length > 0 && (
        <div className="print-surface installment-plans-print-surface bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
          <div className="no-print flex items-center justify-between gap-3 pb-2 border-b border-[#30323E]">
            <h3 className="text-sm font-bold text-[#F4F3F8]">
              {canManageInstallments ? 'مدیریت و پیگیری اقساط بیمار' : canDeletePayments ? 'رسیدهای اقساط پرونده انتخاب‌شده' : canViewSelectedPatientInstallments ? 'اقساط پرونده انتخاب‌شده' : 'فهرست تمام طرح‌های اقساط (فقط مشاهده)'}
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <select value={installmentStatusFilter} onChange={(event) => setInstallmentStatusFilter(event.target.value as typeof installmentStatusFilter)} className="h-9 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-[11px] text-[#F4F3F8]">
                <option value="all">همه وضعیت‌ها</option><option value="unpaid">پرداخت‌نشده</option><option value="partial">پرداخت ناقص</option><option value="paid">تسویه‌شده</option>
              </select>
              <select value={installmentSortOrder} onChange={(event) => setInstallmentSortOrder(event.target.value as typeof installmentSortOrder)} className="h-9 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-[11px] text-[#F4F3F8]">
                <option value="due_asc">سررسید: قدیمی به جدید</option><option value="due_desc">سررسید: جدید به قدیم</option><option value="status">مرتب‌سازی بر اساس وضعیت</option>
              </select>
              {canPrintInstallments && <button type="button" onClick={() => printElement('.installment-plans-print-surface')} className="h-9 rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-[11px] font-bold text-[#D2D3DE] flex items-center gap-1.5">
                <Printer size={13} /> چاپ طرح‌های اقساط
              </button>}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4">
            {visiblePatientPlans.map((plan) => {
              const patientRecord = getPatientByFileNumber(plan.fileNumber);
              return (
              <div key={plan.id} className="p-4 rounded-xl bg-[#2B2D39] border border-[#3D4050] space-y-3 text-xs">
                <div className="flex items-center justify-between pb-2 border-b border-[#30323E]">
                  <div>
                    <span className="font-bold text-[#F4F3F8]">طرح اقساط شماره {toPersianDigits(plan.planNumber)}</span>
                    <div className="mt-2 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2 w-full">
                      <div className="min-w-0 rounded-lg border border-[#3D4050] bg-[#242631]/70 px-3 py-2">
                        <span className="block text-[10px] text-[#85869A] mb-1">نام بیمار</span>
                        <span className="block truncate font-bold text-[#F4F3F8]" title={plan.patientName}>{plan.patientName || '—'}</span>
                      </div>
                      <div className="min-w-0 rounded-lg border border-[#3D4050] bg-[#242631]/70 px-3 py-2">
                        <span className="block text-[10px] text-[#85869A] mb-1">شماره پرونده</span>
                        <span className="block truncate font-bold text-[#D2D3DE] tabular-nums">{toPersianDigits(plan.fileNumber)}</span>
                      </div>
                      <div className="min-w-0 rounded-lg border border-[#3D4050] bg-[#242631]/70 px-3 py-2">
                        <span className="block text-[10px] text-[#85869A] mb-1">کد ملی</span>
                        <span className="block truncate font-bold text-[#F4F3F8] tabular-nums" title={patientRecord?.nationalId || '—'}>{patientRecord?.nationalId || '—'}</span>
                      </div>
                      <div className="min-w-0 rounded-lg border border-[#3D4050] bg-[#242631]/70 px-3 py-2">
                        <span className="block text-[10px] text-[#85869A] mb-1">شماره تماس</span>
                        <span className="block truncate font-bold text-[#F4F3F8] tabular-nums" title={patientRecord?.mobile || patientRecord?.phone || '—'}>{patientRecord?.mobile || patientRecord?.phone || '—'}</span>
                      </div>
                      <div className="min-w-0 rounded-lg border border-[#3D4050] bg-[#242631]/70 px-3 py-2">
                        <span className="block text-[10px] text-[#85869A] mb-1">سازمان</span>
                        <span className="block truncate font-bold text-[#F4F3F8]" title={patientRecord?.organizationName || '—'}>{patientRecord?.organizationName || '—'}</span>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {patientRecord && <button type="button" onClick={() => setActivePatient(patientRecord)} className="h-10 px-4 bg-[#59A7F5] hover:bg-[#4B96E2] text-white text-xs font-semibold rounded-xl shrink-0 cursor-pointer inline-flex items-center justify-center gap-2 shadow-sm transition-colors"><FolderOpen size={14} /> مشاهده پرونده</button>}
                      <span className="text-[11px] text-[#85869A]">{plan.notes || 'طرح درمان تخصصی'}</span>
                    </div>
                  </div>
                  <span className={`px-2 py-0.5 rounded-md font-semibold text-[10px] ${
                    plan.status === 'completed' ? 'bg-[#2EC4A6]/20 text-[#2EC4A6]' : 'bg-[#F5B544]/20 text-[#F5B544]'
                  }`}>
                    {plan.status === 'completed' ? 'تسویه شده' : 'در حال پرداخت'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[#C4C5D1] font-semibold">
                  <div>مبلغ کل: <strong className="text-[#F4F3F8] tabular-nums">{formatRial(plan.totalAmount)} ریال</strong></div>
                  <div>مانده اقساط: <strong className="text-[#2EC4A6] tabular-nums">{formatRial(plan.installments.reduce((sum, item) => sum + Math.max(0, item.amount - item.paidAmount), 0))} ریال</strong></div>
                  <div>تعداد اقساط: <strong className="text-[#F4F3F8] tabular-nums">{toPersianDigits(plan.installmentCount)} ماهه</strong></div>
                </div>

                {/* Installments table: stable column layout keeps every installment easy to scan. */}
                <div className="overflow-x-auto pt-2 border-t border-[#30323E]">
                  <table className="w-full min-w-[760px] text-right text-[11px]">
                    <thead>
                      <tr className="border-b border-[#30323E] text-[#85869A]">
                        <th className="px-3 py-3 font-semibold">شماره قسط</th>
                        <th className="px-3 py-3 font-semibold">تاریخ سررسید</th>
                        <th className="px-3 py-3 font-semibold">مبلغ قسط (ریال)</th>
                        <th className="px-3 py-3 font-semibold">پرداخت‌شده (ریال)</th>
                        <th className="px-3 py-3 font-semibold">مانده (ریال)</th>
                        <th className="px-3 py-3 font-semibold">وضعیت</th>
                        <th className="px-3 py-3 font-semibold">عملیات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#30323E]/60">
                      {plan.installments.map((inst) => {
                        const remaining = Math.max(0, inst.amount - inst.paidAmount);
                        return (
                          <tr key={inst.id} className="align-middle hover:bg-[#171821]/40">
                            <td className="px-3 py-3 font-semibold text-[#B9B8C8]">قسط {toPersianDigits(inst.installmentIndex)}</td>
                            <td className="px-3 py-3 tabular-nums text-[#B9B8C8]">{toPersianDigits(inst.dueDateJalali)}</td>
                            <td className="px-3 py-3 font-bold text-[#F4F3F8] tabular-nums whitespace-nowrap">{formatRial(inst.amount)}</td>
                            <td className="px-3 py-3 font-semibold text-[#2EC4A6] tabular-nums whitespace-nowrap">{formatRial(inst.paidAmount)}</td>
                            <td className="px-3 py-3 font-semibold text-[#F5B544] tabular-nums whitespace-nowrap">{formatRial(remaining)}</td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              {inst.status === 'paid' ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-[#2EC4A6]/15 px-2.5 py-1 text-[#2EC4A6] font-semibold">
                                  <CheckCircle size={12} /> تسویه‌شده
                                </span>
                              ) : inst.status === 'partial' ? (
                                <span className="inline-flex rounded-full bg-[#59A7F5]/15 px-2.5 py-1 text-[#59A7F5] font-semibold">پرداخت ناقص</span>
                              ) : (
                                <span className="inline-flex rounded-full bg-[#F5B544]/15 px-2.5 py-1 text-[#F5B544] font-semibold">پرداخت‌نشده</span>
                              )}
                            </td>
                            <td className="px-3 py-2">
                              {inst.status === 'paid' ? (
                                (() => {
                                  const receiptKey = plan.id + ':' + inst.id;
                                  const receiptState = installmentReceiptLookup[receiptKey];
                                  const linkedReceipts = canDeletePayments ? installmentReceiptRows.filter((item) =>
                                    item.installmentPaymentKind === 'installment' && item.installmentPlanId === plan.id && item.installmentId === inst.id
                                  ) : [];
                                  if (!canDeletePayments) return <span className="text-[10px] text-[#85869A]">—</span>;
                                  if (receiptState?.loading) return <span className="text-[10px] text-[#85869A]">در حال دریافت رسیدها...</span>;
                                  if (linkedReceipts.length > 0) return (
                                    <div className="flex min-w-[180px] flex-col items-start gap-1">
                                      {linkedReceipts.map((receipt) => <button key={receipt.id} type="button" onClick={() => handleVoidPayment(receipt)} className="inline-flex items-center gap-1 rounded-lg border border-rose-300/20 bg-rose-500/10 px-2.5 py-1.5 text-[10px] font-semibold text-rose-200 hover:bg-rose-500/20" title={`حذف رسید شماره ${toPersianDigits(receipt.receiptNumber)}`}><Trash2 size={12} /> حذف رسید {toPersianDigits(receipt.receiptNumber)}</button>)}
                                      {receiptState?.hasMore && <button type="button" onClick={() => loadInstallmentReceipts(plan.id, inst.id)} className="text-[10px] text-[#59A7F5] hover:underline">رسیدهای بیشتر ({toPersianDigits(receiptState.total)})</button>}
                                    </div>
                                  );
                                  if (receiptState?.loaded && !receiptState.hasMore) return <span className="text-[10px] text-[#85869A]">رسیدی برای این قسط پیدا نشد</span>;
                                  return <button type="button" onClick={() => loadInstallmentReceipts(plan.id, inst.id)}
                                    className="rounded-lg bg-[#343644] px-2.5 py-1.5 text-[10px] font-semibold text-[#B9B8C8] hover:bg-[#414653]">
                                    {receiptState?.error ? 'تلاش دوباره برای دریافت رسید' : 'دریافت رسیدهای این قسط'}
                                  </button>;
                                })()
                              ) : canRecordRestrictedInstallments ? (
                                <div className="flex min-w-[360px] items-center gap-2">
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    value={installmentAmounts[inst.id] ?? ''}
                                    onChange={(event) => setInstallmentAmounts((prev) => ({ ...prev, [inst.id]: formatCurrencyWithCommas(event.target.value) }))}
                                    placeholder={`مبلغ تا ${formatRial(remaining)}`}
                                    aria-label={`مبلغ پرداخت قسط ${inst.installmentIndex}`}
                                    className="h-8 w-32 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-[10px] text-[#F4F3F8]"
                                  />
                                  <select
                                    value={installmentPaymentMethods[inst.id] || 'cash'}
                                    onChange={(event) => {
                                      const nextMethod = event.target.value as 'cash' | 'card';
                                      setInstallmentPaymentMethods((prev) => ({ ...prev, [inst.id]: nextMethod }));
                                      if (nextMethod === 'cash') {
                                        setInstallmentPaymentTerminals((prev) => ({ ...prev, [inst.id]: '' }));
                                        setInstallmentPaymentTrackingNumbers((prev) => ({ ...prev, [inst.id]: '' }));
                                      }
                                    }}
                                    aria-label="روش پرداخت قسط"
                                    className="h-8 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-[10px] text-[#F4F3F8]"
                                  >
                                    <option value="cash">نقدی</option>
                                    <option value="card">غیرنقدی / کارتخوان</option>
                                  </select>
                                  {installmentPaymentMethods[inst.id] === 'card' && (
                                    <>
                                      <select
                                        value={installmentPaymentTerminals[inst.id] || ''}
                                        onChange={(event) => setInstallmentPaymentTerminals((prev) => ({ ...prev, [inst.id]: event.target.value }))}
                                        aria-label="انتخاب دستگاه یا درگاه پرداخت قسط"
                                        className="h-8 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-[10px] text-[#F4F3F8]"
                                      >
                                        <option value="">انتخاب دستگاه</option>
                                        {paymentChannelOptions.map((option) => <option key={option.id} value={option.label}>{option.label}</option>)}
                                      </select>
                                      <input
                                        type="text"
                                        value={installmentPaymentTrackingNumbers[inst.id] || ''}
                                        onChange={(event) => setInstallmentPaymentTrackingNumbers((prev) => ({ ...prev, [inst.id]: event.target.value }))}
                                        placeholder="شماره پیگیری"
                                        aria-label="شماره پیگیری پرداخت قسط"
                                        dir="ltr"
                                        className="h-8 min-w-[110px] rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-[10px] text-[#F4F3F8]"
                                      />
                                    </>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleInstallmentPayment(plan.id, inst.id, remaining)}
                                    className="inline-flex h-8 items-center justify-center rounded-lg bg-gradient-to-l from-[#4B96E2] to-[#367DC3] px-3 text-[10px] font-extrabold text-white shadow-sm hover:brightness-110 transition"
                                  >
                                    ثبت پرداخت
                                  </button>
                                </div>
                              ) : (
                                <span className="text-[10px] text-[#85869A]">{canDeletePayments ? 'بدون رسید پرداخت‌شده' : 'بدون مجوز ثبت پرداخت'}</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );})}
          </div>
        </div>
      )}

      {/* ===================== PAYMENTS HISTORY TABLE ===================== */}
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5">
        <h3 className="text-sm font-bold text-[#F4F3F8] pb-3 border-b border-[#30323E] mb-3">
          {hasPermission(currentUser, 'view_all_payments') || hasPermission(currentUser, 'view_accounting') ? 'تاریخچه پرداخت‌های کلینیک' : 'تمام پرداخت‌های ثبت‌شده امروز در کلینیک'}
        </h3>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                <th className="py-2.5">رسید</th>
                <th className="py-2.5">تاریخ و ساعت</th>
                <th className="py-2.5">نام بیمار</th>
                <th className="py-2.5">مبلغ پرداختی</th>
                <th className="py-2.5">روش پرداخت</th>
                <th className="py-2.5">نوع و دلیل تخفیف</th>
                <th className="py-2.5">پیگیری فیش</th>
                <th className="py-2.5">صندوق‌دار</th>
                {canPrintPayments && <th className="py-2.5 text-center">چاپ مجدد</th>}
                {(hasPermission(currentUser, 'edit_payments') || hasPermission(currentUser, 'delete_payments')) && <th className="py-2.5 text-center">عملیات</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#30323E]/50">
              {latestClinicPayments.map((p) => (
                <tr key={p.id} className="hover:bg-[#2B2D39]/40">
                  <td className="py-3 font-semibold text-[#59A7F5] tabular-nums">{toPersianDigits(p.receiptNumber)}</td>
                  <td className="py-3 tabular-nums">{toPersianDigits(p.dateJalali)} - {toPersianDigits(p.time)}</td>
                  <td className="py-3 font-semibold text-[#F4F3F8]">{p.patientName}</td>
                  <td className="py-3 text-[#2EC4A6] font-bold tabular-nums">{formatRial(p.netAmount)} ریال</td>
                  <td className="py-3 text-[#B9B8C8]">{p.paymentMethod}</td>
                  <td className="py-3 text-[#B9B8C8]">{p.discount > 0 ? <><span className="font-semibold">{p.discountCategory === 'clinic' ? 'تخفیف مطب' : p.discountCategory === 'employee' ? `تخفیف کارکنان · ${p.discountEmployeeName || 'کارمند'}` : 'تخفیف پزشک'}</span><small className="block text-[10px] text-[#85869A]">{p.discountReason || '—'}</small></> : '—'}</td>
                  <td className="py-3 font-mono text-[#85869A]">{p.trackingNumber || '—'}</td>
                  <td className="py-3 text-[#F4F3F8]">{p.createdBy}</td>
                  {canPrintPayments && <td className="py-3 text-center">
                    <button
                      type="button"
                      onClick={() => setPrintedReceipt(p)}
                      className="p-1.5 rounded-lg bg-[#343644] hover:bg-[#3D4050] text-[#B9B8C8] hover:text-[#F4F3F8] transition-colors"
                      title="چاپ رسید رسمی"
                    >
                      <Printer size={14} />
                    </button>
                  </td>}
                  {(canEditPayments || canDeletePayments) && (
                    <td className="py-3 text-center">
                      {(() => {
                        const note = typeof p.notes === 'string' ? p.notes : '';
                        const isDownpayment = p.installmentPaymentKind === 'downpayment' || note.includes('پیش‌پرداخت طرح اقساط');
                        const isInstallment = p.installmentPaymentKind === 'installment' && note.includes('پرداخت قسط') &&
                          Boolean(p.installmentPlanId) && Boolean(p.installmentId);
                        const hasInstallmentLink = p.installmentPaymentKind !== undefined || Boolean(p.installmentPlanId) ||
                          Boolean(p.installmentId) || note.includes('پرداخت قسط');
                        if (isDownpayment || (hasInstallmentLink && !isInstallment)) {
                          return <span className="text-[10px] text-[#85869A]">پیش‌پرداخت طرح — عملیات محدود</span>;
                        }
                        if (isInstallment) {
                          return canDeletePayments
                            ? <button type="button" onClick={() => handleVoidPayment(p)} className="p-1.5 rounded-lg text-[#EF8B96] hover:bg-[#4A2932]" title="حذف رسید قسط"><Trash2 size={14} /></button>
                            : <span className="text-[10px] text-[#85869A]">رسید قسط</span>;
                        }
                        return <div className="inline-flex items-center gap-1">
                          {canEditPayments && <button type="button" onClick={() => beginEditPayment(p)} className="p-1.5 rounded-lg text-[#59A7F5] hover:bg-[#343644]" title="ویرایش رسید"><Pencil size={14} /></button>}
                          {canDeletePayments && <button type="button" onClick={() => handleVoidPayment(p)} className="p-1.5 rounded-lg text-[#EF8B96] hover:bg-[#4A2932]" title="حذف رسید پرداخت"><Trash2 size={14} /></button>}
                        </div>;
                      })()}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* ===================== NEW INSTALLMENT PLAN MODAL ===================== */}
      {isPlanModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-[#242631] border border-[#3D4050] rounded-3xl p-6 shadow-2xl relative text-right text-xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
              <h3 className="text-sm font-bold text-[#F4F3F8]">تعریف طرح تقسیط ماهانه درمان</h3>
              <button onClick={() => setIsPlanModalOpen(false)} className="text-[#85869A] hover:text-[#F4F3F8]">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreatePlan} className="space-y-4">
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">مبلغ کل هزینه درمان (ریال) *</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={planTotal}
                  onChange={(e) => setPlanTotal(formatCurrencyWithCommas(e.target.value))}
                  placeholder="مثلاً: ۱۵,۰۰۰,۰۰۰"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  required
                />
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">تعداد اقساط ماهانه</label>
                <select
                  value={planCount}
                  onChange={(e) => setPlanCount(e.target.value)}
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                >
                  <option value="">-- انتخاب تعداد اقساط --</option>
                  <option value="2">۲ قسط (۲ ماهه)</option>
                  <option value="3">۳ قسط (۳ ماهه)</option>
                  <option value="4">۴ قسط (۴ ماهه)</option>
                  <option value="5">۵ قسط (۵ ماهه)</option>
                  <option value="6">۶ قسط (۶ ماهه)</option>
                  <option value="7">۷ قسط (۷ ماهه)</option>
                  <option value="8">۸ قسط (۸ ماهه)</option>
                  <option value="9">۹ قسط (۹ ماهه)</option>
                  <option value="10">۱۰ قسط (۱۰ ماهه)</option>
                  <option value="11">۱۱ قسط (۱۱ ماهه)</option>
                  <option value="12">۱۲ قسط (۱۲ ماهه)</option>
                  <option value="13">۱۳ قسط (۱۳ ماهه)</option>
                  <option value="14">۱۴ قسط (۱۴ ماهه)</option>
                  <option value="15">۱۵ قسط (۱۵ ماهه)</option>
                  <option value="16">۱۶ قسط (۱۶ ماهه)</option>
                  <option value="17">۱۷ قسط (۱۷ ماهه)</option>
                  <option value="18">۱۸ قسط (۱۸ ماهه)</option>
                  <option value="19">۱۹ قسط (۱۹ ماهه)</option>
                  <option value="20">۲۰ قسط (۲۰ ماهه)</option>
                </select>
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">تاریخ سررسید اولین قسط (شمسی)</label>
                <input
                  type="text"
                  value={firstDueDate}
                  onChange={(e) => setFirstDueDate(e.target.value)}
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                />
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">بابت / توضیحات قرارداد اقساط</label>
                <input
                  type="text"
                  value={planNotes}
                  onChange={(e) => setPlanNotes(e.target.value)}
                  placeholder="مثال: هزینه ارتودنسی یا ایمپلنت دندان"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                />
              </div>

              <div className="pt-3 border-t border-[#30323E] flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setIsPlanModalOpen(false)}
                  className="h-10 px-4 rounded-xl bg-[#343644] text-[#B9B8C8]"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  className="h-10 px-5 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] text-white font-bold"
                >
                  ایجاد برنامه اقساط
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ===================== PRINT RECEIPT MODAL (Section 4.7 & 4.13) ===================== */}
      {editingPayment && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4">
          <form onSubmit={handleUpdatePayment} className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-[#3D4050] bg-[#242631] p-5 shadow-2xl space-y-4" dir="rtl">
            <div className="flex items-center justify-between gap-3 border-b border-[#30323E] pb-3">
              <div>
                <h3 className="text-sm font-bold text-[#F4F3F8]">ویرایش رسید شماره {toPersianDigits(editingPayment.receiptNumber)}</h3>
                <p className="mt-1 text-[11px] text-[#85869A]">{editingPayment.patientName} · پرونده {toPersianDigits(editingPayment.fileNumber)}</p>
              </div>
              <button type="button" onClick={() => setEditingPayment(null)} className="rounded-lg p-2 text-[#B9B8C8] hover:bg-[#343644]" aria-label="بستن"><X size={18} /></button>
            </div>
            <div className="rounded-xl border border-[#59A7F5]/30 bg-[#59A7F5]/10 px-3 py-2 text-xs text-[#B9B8C8]">
              تخفیف ثبت‌شده ({formatRial(editingPayment.discount)} ریال) و هویت رسید ثابت هستند. برای اصلاح مبلغ، مبلغ خالص و سهم نقد/کارتخوان را هماهنگ وارد کنید.
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-xs text-[#B9B8C8]">مبلغ خالص دریافتی (ریال)
                <input required inputMode="numeric" value={editPaymentForm.netAmount} onChange={(e) => setEditPaymentForm((p) => ({ ...p, netAmount: formatCurrencyWithCommas(e.target.value) }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" />
              </label>
              <label className="text-xs text-[#B9B8C8]">مبلغ نقدی (ریال)
                <input required inputMode="numeric" value={editPaymentForm.cashAmount} onChange={(e) => setEditPaymentForm((p) => ({ ...p, cashAmount: formatCurrencyWithCommas(e.target.value) }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" />
              </label>
              <label className="text-xs text-[#B9B8C8]">مبلغ کارتخوان (ریال)
                <input required inputMode="numeric" value={editPaymentForm.cardAmount} onChange={(e) => setEditPaymentForm((p) => ({ ...p, cardAmount: formatCurrencyWithCommas(e.target.value) }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" />
              </label>
              <label className="text-xs text-[#B9B8C8]">روش پرداخت
                <input required value={editPaymentForm.paymentMethod} onChange={(e) => setEditPaymentForm((p) => ({ ...p, paymentMethod: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" />
              </label>
              <label className="text-xs text-[#B9B8C8]">شماره پیگیری
                <input value={editPaymentForm.trackingNumber} onChange={(e) => setEditPaymentForm((p) => ({ ...p, trackingNumber: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" />
              </label>
              <label className="text-xs text-[#B9B8C8]">تاریخ شمسی
                <input required value={editPaymentForm.dateJalali} onChange={(e) => setEditPaymentForm((p) => ({ ...p, dateJalali: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" />
              </label>
              <label className="text-xs text-[#B9B8C8]">ساعت
                <input required value={editPaymentForm.time} onChange={(e) => setEditPaymentForm((p) => ({ ...p, time: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-sm text-[#F4F3F8]" />
              </label>
            </div>
            <label className="block text-xs text-[#B9B8C8]">توضیحات
              <textarea rows={2} maxLength={500} value={editPaymentForm.notes} onChange={(e) => setEditPaymentForm((p) => ({ ...p, notes: e.target.value }))} className="mt-1 w-full rounded-lg border border-[#3D4050] bg-[#343644] p-3 text-sm text-[#F4F3F8]" />
            </label>
            <div className="flex flex-col-reverse sm:flex-row gap-2 justify-end border-t border-[#30323E] pt-3">
              <button type="button" onClick={() => setEditingPayment(null)} className="h-10 rounded-lg border border-[#3D4050] px-4 text-xs text-[#B9B8C8]">انصراف</button>
              <button type="submit" className="h-10 rounded-lg bg-[#59A7F5] px-5 text-xs font-bold text-white">ذخیره اصلاحات رسید</button>
            </div>
          </form>
        </div>
      )}

      {printedReceipt && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#242631] border border-[#3D4050] rounded-3xl p-6 shadow-2xl relative text-right text-xs space-y-4">
            <div className="no-print flex items-center justify-between pb-3 border-b border-[#30323E]">
              <h3 className="text-sm font-bold text-[#F4F3F8]">{printedReceipt.installmentPaymentKind === 'installment' ? 'پیش‌نمایش رسید پرداخت قسط' : 'پیش‌نمایش قبض رسید صندوق مطب'}</h3>
              <button onClick={() => setPrintedReceipt(null)} className="text-[#85869A] hover:text-[#F4F3F8]">
                <X size={18} />
              </button>
            </div>

            {/* Receipt Preview Box */}
            <div className="print-surface payment-receipt-print-surface p-4 rounded-2xl bg-white text-slate-900 border border-slate-300 font-sans space-y-3">
              <div className="text-center pb-2 border-b border-dashed border-slate-300">
                <h4 className="font-bold text-sm">مطب دندان‌پزشکی دکتر سعادت</h4>
                <p className="text-[10px] font-semibold text-slate-600 mt-0.5">
                  {printedReceipt.installmentPaymentKind === 'installment'
                    ? 'رسید دریافت وجه قسط از طرح اقساط'
                    : printedReceipt.isFullDiscountZeroReceipt
                      ? 'رسید ثبت خدمت با تخفیف کامل — مبلغ دریافتی: ۰ ریال'
                      : 'رسید دریافت وجه صندوق مطب'}
                </p>
              </div>

              <div className="space-y-1 text-[11px]">
                <div className="flex justify-between">
                  <span className="text-slate-500">شماره رسید رسمی:</span>
                  <span className="font-bold tabular-nums">{toPersianDigits(printedReceipt.receiptNumber)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">شماره پرونده:</span>
                  <span className="font-bold tabular-nums">{toPersianDigits(printedReceipt.fileNumber)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">نام بیمار:</span>
                  <span className="font-bold">{printedReceipt.patientName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">تاریخ و ساعت:</span>
                  <span className="tabular-nums">{toPersianDigits(printedReceipt.dateJalali)} - {toPersianDigits(printedReceipt.time)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">نوع تراکنش:</span>
                  <span className="font-medium">{printedReceipt.paymentMethod}</span>
                </div>
                {printedReceipt.installmentPaymentKind === 'installment' && printedReceipt.notes && (
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500">شرح قسط:</span>
                    <span className="font-medium text-left">{printedReceipt.notes}</span>
                  </div>
                )}
                {printedReceipt.discount > 0 && (
                  <div className="flex justify-between text-amber-700">
                    <span>مبلغ تخفیف اعطا شده:</span>
                    <span className="font-bold tabular-nums">{formatRial(printedReceipt.discount)} ریال</span>
                  </div>
                )}
                {printedReceipt.discountReason && (
                  <div className="flex justify-between text-slate-600 text-[10px]">
                    <span>دلیل تخفیف:</span>
                    <span>{printedReceipt.discountReason}</span>
                  </div>
                )}
                {printedReceipt.trackingNumber && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">کد پیگیری:</span>
                    <span className="font-mono">{printedReceipt.trackingNumber}</span>
                  </div>
                )}
                <div className={`flex justify-between pt-2 border-t border-slate-200 text-sm font-bold ${
                  printedReceipt.isFullDiscountZeroReceipt ? 'text-amber-800' : 'text-emerald-700'
                }`}>
                  <span>مبلغ دریافت شده از بیمار:</span>
                  <span className="tabular-nums">
                    {printedReceipt.isFullDiscountZeroReceipt ? '۰ ریال' : `${formatRial(printedReceipt.netAmount)} ریال`}
                  </span>
                </div>

                {printedReceipt.isFullDiscountZeroReceipt && (
                  <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-[10px] text-amber-900 text-center font-medium">
                    توجه: این تراکنش جهت اعمال تخفیف کامل ۱۰۰٪ ثبت شده و به موجودی صندوق نقد/کارتخوان اضافه نمی‌شود.
                  </div>
                )}
              </div>

              <div className="text-center pt-2 border-t border-dashed border-slate-300 text-[10px] text-slate-400">
                صادر شده توسط کاربر: {printedReceipt.createdBy} — با آرزوی لبخندی درخشان
              </div>
            </div>

            <div className="no-print flex items-center justify-between pt-2">
              <button
                onClick={() => setPrintedReceipt(null)}
                className="h-10 px-4 rounded-xl bg-[#343644] text-[#B9B8C8]"
              >
                بستن
              </button>
              {canPrintPayments && <button
                type="button"
                onClick={() => printElement('.payment-receipt-print-surface')}
                className="h-10 px-6 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] text-white font-bold flex items-center gap-2"
              >
                <Printer size={15} />
                <span>چاپ فیش پرینتر</span>
              </button>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
