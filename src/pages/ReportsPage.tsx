/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { printElement } from '../utils/printing';
import {
  BarChart3,
  Printer,
  Download,
  Calendar,
  Filter,
  CheckCircle,
  FileText,
  DollarSign,
  TrendingUp,
  User,
  Shield,
  Clock,
  Layers,
  ArrowDownLeft,
  ArrowUpRight,
  Gift,
} from 'lucide-react';
import { useClinic } from '../context/ClinicContext';
import { ToothNumberDisplay } from '../components/dental/ToothNumberDisplay';
import { canViewAllInstallments, hasPermission } from '../utils/authorization';
import { toPersianDigits, formatRial, getCurrentJalaliDate, JALALI_MONTH_NAMES } from '../utils/jalali';
import { isValidJalaliDate, normalizeJalaliDateKey } from '../utils/financialValidation';
import { calculateCommissionAccrual, DEFAULT_DOCTOR_COMMISSION_RATE } from '../utils/financialCalculations';

export const ReportsPage: React.FC = () => {
  const {
    appointments,
    queryTreatments,
    queryPayments,
    queryReportDebtors,
    queryReportAppointments,
    queryReportExpenses,
    queryReportInsuranceReceipts,
    getDoctorReportSummary,
    getReportRangeSummary,
    expenses,
    staffList,
    claims,
    organizationInstallmentDues,
    doctorCommissionPayments,
    clinicIdentity,
    currentUser,
  } = useClinic();

  const [selectedReportType, setSelectedReportType] = useState<'daily' | 'doctor' | 'debtors' | 'claims' | 'range' | 'organizations'>('daily');
  const [reportDate, setReportDate] = useState(getCurrentJalaliDate());
  const [rangeStart, setRangeStart] = useState(getCurrentJalaliDate());
  const [rangeEnd, setRangeEnd] = useState(getCurrentJalaliDate());
  const [selectedDailyTables, setSelectedDailyTables] = useState<string[]>(['summary', 'appointments', 'treatments', 'payments', 'discounts', 'expenses']);

  // Doctor-centric report state: Doctor selection FIRST (Section 14.15)
  const doctors = staffList.filter((s) => s.role === 'doctor');
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>('');
  const todayParts = getCurrentJalaliDate().replace(/[۰-۹]/g, (w) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(w).toString()).split('/').map(Number);
  const [selectedMonth, setSelectedMonth] = useState(`${todayParts[0]}/${String(todayParts[1]).padStart(2, '0')}`);
  const monthOptions = Array.from({ length: 12 }, (_, index) => {
    const monthIndex = todayParts[1] - index;
    const year = todayParts[0] + Math.floor((monthIndex - 1) / 12);
    const month = ((monthIndex - 1) % 12 + 12) % 12 + 1;
    const adjustedYear = monthIndex <= 0 ? todayParts[0] - 1 : year;
    return { value: `${adjustedYear}/${String(month).padStart(2, '0')}`, label: `${JALALI_MONTH_NAMES[month - 1]} ${toPersianDigits(adjustedYear)}` };
  })

  const [reportTreatments, setReportTreatments] = useState<import('../types').TreatmentRecord[]>([]);
  const [reportPayments, setReportPayments] = useState<import('../types').PaymentRecord[]>([]);
  const [rangeSummary, setRangeSummary] = useState({
    appointmentCount: 0, treatmentCount: 0, paymentCount: 0, realPaymentCount: 0, discountPaymentCount: 0, insuranceReceiptCount: 0,
    treatmentGross: 0, treatmentPatientShare: 0, treatmentInsuranceShare: 0, treatmentDiscount: 0,
    paymentDiscount: 0, paymentCash: 0, paymentCard: 0, insuranceReceived: 0, expensesTotal: 0,
  });
  const [doctorReportSummary, setDoctorReportSummary] = useState({
    recordCount: 0, grossTotal: 0, discountTotal: 0, insuranceShareTotal: 0,
    patientShareTotal: 0, commissionBase: 0, doctorPaymentDiscount: 0,
  });
  const [doctorReportPage, setDoctorReportPage] = useState(1);
  const doctorReportPageSize = 100;
  const [dailyAppointmentPage, setDailyAppointmentPage] = useState(1);
  const [dailyTreatmentPage, setDailyTreatmentPage] = useState(1);
  const [dailyPaymentPage, setDailyPaymentPage] = useState(1);
  const [dailyExpensePage, setDailyExpensePage] = useState(1);
  const dailyActivityPageSize = 100;
  const [dailyAppointments, setDailyAppointments] = useState<import('../types').Appointment[]>([]);
  const [dailyExpenses, setDailyExpenses] = useState<import('../types').ExpenseRecord[]>([]);
  const [dailyAppointmentTotal, setDailyAppointmentTotal] = useState(0);
  const [dailyTreatmentTotal, setDailyTreatmentTotal] = useState(0);
  const [dailyPaymentTotal, setDailyPaymentTotal] = useState(0);
  const [dailyExpenseTotal, setDailyExpenseTotal] = useState(0);
  const [dailyAppointmentHasMore, setDailyAppointmentHasMore] = useState(false);
  const [dailyTreatmentHasMore, setDailyTreatmentHasMore] = useState(false);
  const [dailyPaymentHasMore, setDailyPaymentHasMore] = useState(false);
  const [dailyExpenseHasMore, setDailyExpenseHasMore] = useState(false);
  const [dailySummary, setDailySummary] = useState({
    appointmentCount: 0, treatmentCount: 0, paymentCount: 0, realPaymentCount: 0, discountPaymentCount: 0, insuranceReceiptCount: 0,
    treatmentGross: 0, treatmentPatientShare: 0, treatmentInsuranceShare: 0, treatmentDiscount: 0,
    paymentDiscount: 0, paymentCash: 0, paymentCard: 0, insuranceReceived: 0, expensesTotal: 0,
  });
  const [debtorPatients, setDebtorPatients] = useState<import('../types').Patient[]>([]);
  const [debtorReportTotal, setDebtorReportTotal] = useState(0);
  const [debtorBalanceTotal, setDebtorBalanceTotal] = useState(0);
  const [debtorReportPage, setDebtorReportPage] = useState(1);
  const debtorReportPageSize = 100;
  const [debtorReportHasMore, setDebtorReportHasMore] = useState(false);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState(false);

  useEffect(() => {
    setDoctorReportPage(1);
  }, [selectedDoctorId, selectedMonth]);

  useEffect(() => {
    setDailyAppointmentPage(1);
    setDailyTreatmentPage(1);
    setDailyPaymentPage(1);
    setDailyExpensePage(1);
  }, [reportDate]);

  useEffect(() => {
    setDebtorReportPage(1);
  }, [selectedReportType]);

  useEffect(() => {
    let active = true;
    setActivityLoading(true);
    setActivityError(false);
    (async () => {
      const monthlyStart = selectedMonth + '/01';
      const monthlyEnd = selectedMonth + '/31';
      const validRange = isValidJalaliDate(rangeStart) && isValidJalaliDate(rangeEnd) &&
        normalizeJalaliDateKey(rangeStart) <= normalizeJalaliDateKey(rangeEnd);
      const shouldLoadDaily = selectedReportType === 'daily' && isValidJalaliDate(reportDate);
      const shouldLoadDoctor = selectedReportType === 'doctor' && Boolean(selectedDoctorId);
      const shouldLoadRange = selectedReportType === 'range' && validRange;
      const [
        appointmentPageResult, expensePageResult, treatmentPageResult, paymentPageResult,
        rangeSummaryValue, doctorSummaryValue, dailySummaryValue, debtorPageResult,
      ] = await Promise.all([
        shouldLoadDaily
          ? queryReportAppointments({
              dateStart: reportDate, dateEnd: reportDate,
              limit: dailyActivityPageSize, offset: (dailyAppointmentPage - 1) * dailyActivityPageSize,
            })
          : Promise.resolve({ records: [] as import('../types').Appointment[], total: 0, hasMore: false }),
        shouldLoadDaily
          ? queryReportExpenses({
              dateStart: reportDate, dateEnd: reportDate,
              limit: dailyActivityPageSize, offset: (dailyExpensePage - 1) * dailyActivityPageSize,
            })
          : Promise.resolve({ records: [] as import('../types').ExpenseRecord[], total: 0, hasMore: false }),
        shouldLoadDaily
          ? queryTreatments({
              dateStart: reportDate, dateEnd: reportDate,
              limit: dailyActivityPageSize, offset: (dailyTreatmentPage - 1) * dailyActivityPageSize,
            })
          : shouldLoadDoctor
            ? queryTreatments({
                dateStart: monthlyStart, dateEnd: monthlyEnd, doctorId: selectedDoctorId,
                limit: doctorReportPageSize, offset: (doctorReportPage - 1) * doctorReportPageSize,
              })
            : Promise.resolve({ records: [] as import('../types').TreatmentRecord[], total: 0, hasMore: false }),
        shouldLoadDaily
          ? queryPayments({
              dateStart: reportDate, dateEnd: reportDate,
              limit: dailyActivityPageSize, offset: (dailyPaymentPage - 1) * dailyActivityPageSize,
            })
          : Promise.resolve({ records: [] as import('../types').PaymentRecord[], total: 0, hasMore: false }),
        shouldLoadRange
          ? getReportRangeSummary({ rangeStart, rangeEnd })
          : Promise.resolve(null),
        shouldLoadDoctor
          ? getDoctorReportSummary({ doctorId: selectedDoctorId, dateStart: monthlyStart, dateEnd: monthlyEnd })
          : Promise.resolve(null),
        shouldLoadDaily
          ? getReportRangeSummary({ rangeStart: reportDate, rangeEnd: reportDate })
          : Promise.resolve(null),
        selectedReportType === 'debtors'
          ? queryReportDebtors({
              limit: debtorReportPageSize,
              offset: (debtorReportPage - 1) * debtorReportPageSize,
            })
          : Promise.resolve({ records: [] as import('../types').Patient[], total: 0, balanceTotal: 0, hasMore: false }),
      ]);
      if (!active) return;
      setDailyAppointments(appointmentPageResult.records);
      setDailyExpenses(expensePageResult.records);
      setDailyAppointmentTotal(shouldLoadDaily ? appointmentPageResult.total : 0);
      setDailyExpenseTotal(shouldLoadDaily ? expensePageResult.total : 0);
      setDailyAppointmentHasMore(shouldLoadDaily && appointmentPageResult.hasMore);
      setDailyExpenseHasMore(shouldLoadDaily && expensePageResult.hasMore);
      setReportTreatments([...new Map(treatmentPageResult.records.map(row => [row.id, row])).values()]);
      setReportPayments([...new Map(paymentPageResult.records.map(row => [row.id, row])).values()]);
      setDailyTreatmentTotal(shouldLoadDaily ? treatmentPageResult.total : 0);
      setDailyPaymentTotal(shouldLoadDaily ? paymentPageResult.total : 0);
      setDailyTreatmentHasMore(shouldLoadDaily && treatmentPageResult.hasMore);
      setDailyPaymentHasMore(shouldLoadDaily && paymentPageResult.hasMore);
      if (dailySummaryValue) setDailySummary(dailySummaryValue);
      else setDailySummary({
        appointmentCount: 0, treatmentCount: 0, paymentCount: 0, realPaymentCount: 0, discountPaymentCount: 0, insuranceReceiptCount: 0,
        treatmentGross: 0, treatmentPatientShare: 0, treatmentInsuranceShare: 0, treatmentDiscount: 0,
        paymentDiscount: 0, paymentCash: 0, paymentCard: 0, insuranceReceived: 0, expensesTotal: 0,
      });
      if (rangeSummaryValue) setRangeSummary(rangeSummaryValue);
      else setRangeSummary({
        appointmentCount: 0, treatmentCount: 0, paymentCount: 0, realPaymentCount: 0, discountPaymentCount: 0, insuranceReceiptCount: 0,
        treatmentGross: 0, treatmentPatientShare: 0, treatmentInsuranceShare: 0, treatmentDiscount: 0,
        paymentDiscount: 0, paymentCash: 0, paymentCard: 0, insuranceReceived: 0, expensesTotal: 0,
      });
      if (doctorSummaryValue) setDoctorReportSummary(doctorSummaryValue);
      else setDoctorReportSummary({
        recordCount: 0, grossTotal: 0, discountTotal: 0, insuranceShareTotal: 0,
        patientShareTotal: 0, commissionBase: 0, doctorPaymentDiscount: 0,
      });
      setDebtorPatients(debtorPageResult.records);
      setDebtorReportTotal(debtorPageResult.total);
      setDebtorBalanceTotal(debtorPageResult.balanceTotal);
      setDebtorReportHasMore(selectedReportType === 'debtors' && debtorPageResult.hasMore);
    })().catch(error => {
      console.error('Could not load report activity for the selected period:', error);
      if (active) {
        setActivityError(true);
        setDailyAppointments([]);
        setDailyExpenses([]);
        setReportTreatments([]);
        setReportPayments([]);
        setDailyAppointmentTotal(0);
        setDailyExpenseTotal(0);
        setDailyTreatmentTotal(0);
        setDailyPaymentTotal(0);
        setDailyAppointmentHasMore(false);
        setDailyExpenseHasMore(false);
        setDailyTreatmentHasMore(false);
        setDailyPaymentHasMore(false);
        setDailySummary({
          appointmentCount: 0, treatmentCount: 0, paymentCount: 0, realPaymentCount: 0, discountPaymentCount: 0, insuranceReceiptCount: 0,
          treatmentGross: 0, treatmentPatientShare: 0, treatmentInsuranceShare: 0, treatmentDiscount: 0,
          paymentDiscount: 0, paymentCash: 0, paymentCard: 0, insuranceReceived: 0, expensesTotal: 0,
        });
        setDoctorReportSummary({
          recordCount: 0, grossTotal: 0, discountTotal: 0, insuranceShareTotal: 0,
          patientShareTotal: 0, commissionBase: 0, doctorPaymentDiscount: 0,
        });
        setRangeSummary({
          appointmentCount: 0, treatmentCount: 0, paymentCount: 0, realPaymentCount: 0, discountPaymentCount: 0, insuranceReceiptCount: 0,
          treatmentGross: 0, treatmentPatientShare: 0, treatmentInsuranceShare: 0, treatmentDiscount: 0,
          paymentDiscount: 0, paymentCash: 0, paymentCard: 0, insuranceReceived: 0, expensesTotal: 0,
        });
        setDebtorPatients([]);
        setDebtorReportTotal(0);
        setDebtorBalanceTotal(0);
        setDebtorReportHasMore(false);
      }
    }).finally(() => {
      if (active) setActivityLoading(false);
    });
    return () => { active = false; };
  }, [
    selectedReportType, rangeStart, rangeEnd, reportDate, selectedMonth, selectedDoctorId, doctorReportPage,
    dailyAppointmentPage, dailyExpensePage, dailyTreatmentPage, dailyPaymentPage, debtorReportPage,
    queryReportDebtors, queryReportAppointments, queryReportExpenses, queryTreatments, queryPayments,
    getDoctorReportSummary, getReportRangeSummary,
  ]);
;

  // Reports are a composition of separately authorized data sources. The
  // report grant opens the workspace; each source remains filtered by Context
  // and Main-process permissions before it reaches this page.
  const canViewExpenses = hasPermission(currentUser, 'view_accounting') ||
    hasPermission(currentUser, 'manage_expenses') ||
    hasPermission(currentUser, 'view_expenses');
  const canViewOrganizationInstallmentDues = canViewAllInstallments(currentUser);
  const canViewAnyReportSource = ([
    'view_accounting', 'view_appointments', 'view_treatments', 'view_all_treatments',
    'view_payments', 'view_all_payments', 'view_financial_balance',
    'view_expenses', 'manage_expenses', 'view_insurance', 'manage_tariffs',
    'submit_insurance_claims', 'approve_insurance', 'receive_insurance_payments',
    'view_payroll', 'settle_doctors',
  ] as const).some(permission => hasPermission(currentUser, permission)) || canViewOrganizationInstallmentDues;

  // 1. Daily Data
  const normalizeDate = normalizeJalaliDateKey;
  const reportDateKey = normalizeDate(reportDate);

  const dailyTreatments = reportTreatments.filter((t) => t.serviceRole !== 'insurance_claim' && normalizeDate(t.dateJalali) === reportDateKey);
  
  // Real payments (excluding 100% full discount zero receipts)
  const dailyRealPayments = reportPayments.filter((p) => normalizeDate(p.dateJalali) === reportDateKey && !p.isFullDiscountZeroReceipt && p.netAmount > 0);
  
  // Discounts and zero receipts (Section 14.14 Table 4)
  const dailyDiscountsAndZeros = reportPayments.filter((p) => normalizeDate(p.dateJalali) === reportDateKey && (p.isFullDiscountZeroReceipt || (p.discount && p.discount > 0)));
  
  // Daily expenses


  const dailyCommissionPayouts = doctorCommissionPayments.filter((payment) => normalizeDate(payment.paidAtJalali.split(' - ')[0]) === reportDateKey);

  const rangeStartKey = normalizeDate(rangeStart);
  const rangeEndKey = normalizeDate(rangeEnd);
  const rangeDatesAreValid = isValidJalaliDate(rangeStartKey) && isValidJalaliDate(rangeEndKey);
  const rangeIsValid = rangeDatesAreValid && rangeStartKey <= rangeEndKey;
  const rangeError = !rangeDatesAreValid
    ? 'تاریخ شروع و پایان باید تاریخ شمسی معتبر با قالب سال/ماه/روز باشند.'
    : rangeStartKey > rangeEndKey ? 'تاریخ شروع نمی‌تواند بعد از تاریخ پایان باشد.' : '';
  const isWithinReportRange = (value: string) => {
    const key = normalizeDate(value);
    return rangeIsValid && Boolean(key) && key >= rangeStartKey && key <= rangeEndKey;
  };


  const rangeDiscountTotal = rangeSummary.treatmentDiscount + rangeSummary.paymentDiscount;
  const rangeTotals = {
    gross: rangeSummary.treatmentGross,
    patientShare: rangeSummary.treatmentPatientShare,
    insuranceShare: rangeSummary.treatmentInsuranceShare,
    discounts: Number.isSafeInteger(rangeDiscountTotal) ? rangeDiscountTotal : 0,
    cash: rangeSummary.paymentCash,
    card: rangeSummary.paymentCard,
    insuranceReceived: rangeSummary.insuranceReceived,
    expenses: rangeSummary.expensesTotal,
  };

  // Daily Totals (Section 14.14 Table 6)
  const totalCashCollected = dailySummary.paymentCash;
  const totalCardCollected = dailySummary.paymentCard;
  const totalInsuranceReceived = dailySummary.insuranceReceived;
  const totalReceived = totalCashCollected + totalCardCollected + totalInsuranceReceived;
  const totalTreatmentsGross = dailySummary.treatmentGross;
  const dailyDiscountTotal = dailySummary.treatmentDiscount + dailySummary.paymentDiscount;
  const totalTreatmentsDiscounts = Number.isSafeInteger(dailyDiscountTotal) ? dailyDiscountTotal : 0;
  const totalTreatmentsInsShare = dailySummary.treatmentInsuranceShare;
  const totalTreatmentsPatientShare = dailySummary.treatmentPatientShare;
  const totalExpensesAmount = canViewExpenses ? dailySummary.expensesTotal : 0;
  const netDailyCashFlow = totalReceived - totalExpensesAmount;

  // 2. Doctor Performance Data (Section 14.15)
  const currentSelectedDoctor = doctors.find((d) => d.id === selectedDoctorId);
  const doctorTreatments = selectedDoctorId ? reportTreatments.filter((t) => t.serviceRole !== 'insurance_claim' && t.doctorId === selectedDoctorId && normalizeDate(t.dateJalali).startsWith(selectedMonth)) : [];
  const docGrossTotal = doctorReportSummary.grossTotal;
  const docDiscountTotal = doctorReportSummary.discountTotal;
  const docNetTotal = doctorReportSummary.patientShareTotal;
  const docInsShareTotal = doctorReportSummary.insuranceShareTotal;
  const commissionPercent = currentSelectedDoctor?.doctorCommissionRate ?? DEFAULT_DOCTOR_COMMISSION_RATE;
  const docCommissionBase = doctorReportSummary.commissionBase;
  const docPaymentDoctorDiscount = doctorReportSummary.doctorPaymentDiscount;
  const docCommissionEarnings = Math.max(0, calculateCommissionAccrual(docCommissionBase, commissionPercent) - docPaymentDoctorDiscount);

  // 3. Debtors
  const canViewPatientBalances = hasPermission(currentUser, 'view_financial_balance');
  const canViewReports = hasPermission(currentUser, 'view_reports');
  const canPrintReports = hasPermission(currentUser, 'print_documents') && canViewReports && hasPermission(currentUser, 'print_reports');
  const canExportReports = canViewReports && hasPermission(currentUser, 'export_reports');

  const csvCell = (value: unknown) => {
    const text = value == null ? '' : String(value);
    return '"' + text.replace(/"/g, '""') + '"';
  };
  const downloadReportCsv = (headers: string[], rows: unknown[][]) => {
    const csv = '\uFEFF' + [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'clinic-report-' + selectedReportType + '-' + getCurrentJalaliDate().replaceAll('/', '') + '.csv';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const handleExportReport = async () => {
    const headers = ['نوع', 'تاریخ', 'شماره پرونده', 'نام بیمار', 'شرح', 'مبلغ کل (ریال)', 'سهم بیمه (ریال)', 'سهم بیمار/دریافت (ریال)'];
    const rows: unknown[][] = [];
    const addTreatmentRows = (records: typeof reportTreatments) => records.filter(t => t.serviceRole !== 'insurance_claim').forEach(t => rows.push([
      'درمان', t.dateJalali, t.fileNumber, t.patientName, t.serviceName, t.grossAmount,
      t.insuranceShare, t.netPayable,
    ]));
    const addAppointmentRows = (records: typeof appointments) => records.forEach(a => rows.push([
      'نوبت', a.dateJalali, a.fileNumber, a.patientName, a.time + ' · ' + a.status, '', '', '',
    ]));
    const addPaymentRows = (records: typeof reportPayments) => records.forEach(p => rows.push([
      'دریافت', p.dateJalali, p.fileNumber, p.patientName, p.paymentMethod + (p.notes ? ' · ' + p.notes : ''),
      p.grossAmount, '', p.netAmount,
    ]));
    const addExpenseRows = (records: typeof expenses) => records.forEach(e => rows.push([
      'هزینه', e.dateJalali, '', '', e.category + ' · ' + e.description, e.amount, '', '',
    ]));

    switch (selectedReportType) {
      case 'daily': {
        if (selectedDailyTables.includes('appointments')) {
          const allDailyAppointments: import('../types').Appointment[] = [];
          let offset = 0;
          let hasMore = true;
          while (hasMore) {
            const page = await queryReportAppointments({ dateStart: reportDate, dateEnd: reportDate, limit: 200, offset });
            allDailyAppointments.push(...page.records);
            offset += page.records.length;
            hasMore = page.hasMore;
            if (page.records.length === 0) break;
          }
          addAppointmentRows(allDailyAppointments);
        }
        if (selectedDailyTables.includes('treatments')) {
          const allDailyTreatments: import('../types').TreatmentRecord[] = [];
          let offset = 0;
          let hasMore = true;
          while (hasMore) {
            const page = await queryTreatments({ dateStart: reportDate, dateEnd: reportDate, limit: 200, offset });
            allDailyTreatments.push(...page.records);
            offset += page.records.length;
            hasMore = page.hasMore;
            if (page.records.length === 0) break;
          }
          addTreatmentRows(allDailyTreatments);
        }
        if (selectedDailyTables.includes('payments') || selectedDailyTables.includes('discounts')) {
          const allDailyPayments: import('../types').PaymentRecord[] = [];
          let offset = 0;
          let hasMore = true;
          while (hasMore) {
            const page = await queryPayments({ dateStart: reportDate, dateEnd: reportDate, limit: 200, offset });
            allDailyPayments.push(...page.records);
            offset += page.records.length;
            hasMore = page.hasMore;
            if (page.records.length === 0) break;
          }
          if (selectedDailyTables.includes('payments')) {
            addPaymentRows(allDailyPayments.filter(payment => !payment.isFullDiscountZeroReceipt && payment.netAmount > 0));
          }
          if (selectedDailyTables.includes('discounts')) {
            allDailyPayments.filter(payment => payment.isFullDiscountZeroReceipt || (payment.discount || 0) > 0)
              .forEach(payment => rows.push([
                'تخفیف/صفر', payment.dateJalali, payment.fileNumber, payment.patientName,
                payment.notes || 'تخفیف ثبت‌شده', payment.grossAmount, '', payment.discount,
              ]));
          }
        }
        if (selectedDailyTables.includes('expenses') && canViewExpenses) {
          const allDailyExpenses: import('../types').ExpenseRecord[] = [];
          let offset = 0;
          let hasMore = true;
          while (hasMore) {
            const page = await queryReportExpenses({ dateStart: reportDate, dateEnd: reportDate, limit: 200, offset });
            allDailyExpenses.push(...page.records);
            offset += page.records.length;
            hasMore = page.hasMore;
            if (page.records.length === 0) break;
          }
          addExpenseRows(allDailyExpenses);
        }
        const allDailyInsuranceReceipts: import('../types').InsuranceReceiptRecord[] = [];
        {
          let offset = 0;
          let hasMore = true;
          while (hasMore) {
            const page = await queryReportInsuranceReceipts({ dateStart: reportDate, dateEnd: reportDate, limit: 200, offset });
            allDailyInsuranceReceipts.push(...page.records);
            offset += page.records.length;
            hasMore = page.hasMore;
            if (page.records.length === 0) break;
          }
        }
        allDailyInsuranceReceipts.forEach(receipt => rows.push([
          'دریافت بیمه', receipt.dateJalali, receipt.fileNumber, receipt.patientName, receipt.insurerName,
          receipt.amount, receipt.amount, '',
        ]));
        break;
      }
      case 'doctor': {
        const treatmentRows: import('../types').TreatmentRecord[] = [];
        let offset = 0;
        let hasMore = true;
        while (hasMore) {
          const page = await queryTreatments({
            doctorId: selectedDoctorId,
            dateStart: selectedMonth + '/01',
            dateEnd: selectedMonth + '/31',
            limit: 200,
            offset,
          });
          treatmentRows.push(...page.records);
          offset += page.records.length;
          hasMore = page.hasMore;
          if (page.records.length === 0) break;
        }
        addTreatmentRows(treatmentRows);
        break;
      }
      case 'debtors': {
        let offset = 0;
        let hasMore = true;
        while (hasMore) {
          const page = await queryReportDebtors({ limit: 200, offset });
          page.records.forEach(patient => rows.push([
            'بدهی بیمار', '', patient.fileNumber, patient.firstName + ' ' + patient.lastName,
            patient.mobile || '', patient.balance, '', patient.balance,
          ]));
          offset += page.records.length;
          hasMore = page.hasMore;
          if (page.records.length === 0) break;
        }
        break;
      }
      case 'claims':
        claims.forEach(claim => rows.push([
          'مطالبه بیمه', claim.submissionDateJalali || claim.decisionDateJalali || claim.closedAtJalali || '', claim.fileNumber, claim.patientName,
          claim.serviceName + ' · ' + claim.status, claim.claimedAmount, claim.expectedInsuranceAmount ?? claim.claimedAmount, '',
        ]));
        break;
      case 'range': {
        const collectAllPages = async <T,>(
          fetchPage: (offset: number) => Promise<{ records: T[]; hasMore: boolean }>,
        ): Promise<T[]> => {
          const records: T[] = [];
          let offset = 0;
          let hasMore = true;
          while (hasMore) {
            const page = await fetchPage(offset);
            records.push(...page.records);
            offset += page.records.length;
            hasMore = page.hasMore;
            if (page.records.length === 0) break;
          }
          return records;
        };
        const [appointmentRows, treatmentRows, paymentRows, expenseRows, receiptRows] = await Promise.all([
          collectAllPages(offset => queryReportAppointments({ dateStart: rangeStart, dateEnd: rangeEnd, limit: 200, offset })),
          collectAllPages(offset => queryTreatments({ dateStart: rangeStart, dateEnd: rangeEnd, limit: 200, offset })),
          collectAllPages(offset => queryPayments({ dateStart: rangeStart, dateEnd: rangeEnd, limit: 200, offset })),
          canViewExpenses
            ? collectAllPages(offset => queryReportExpenses({ dateStart: rangeStart, dateEnd: rangeEnd, limit: 200, offset }))
            : Promise.resolve([] as import('../types').ExpenseRecord[]),
          collectAllPages(offset => queryReportInsuranceReceipts({ dateStart: rangeStart, dateEnd: rangeEnd, limit: 200, offset })),
        ]);
        addAppointmentRows(appointmentRows);
        addTreatmentRows(treatmentRows);
        addPaymentRows(paymentRows);
        if (canViewExpenses) addExpenseRows(expenseRows);
        receiptRows.forEach(receipt => rows.push([
          'دریافت بیمه', receipt.dateJalali, receipt.fileNumber, receipt.patientName, receipt.insurerName,
          receipt.amount, receipt.amount, '',
        ]));
        break;
      }
      case 'organizations':
        organizationInstallmentDues.forEach(group => group.items.forEach(item => rows.push([
          'قسط سازمان', item.dueDateJalali, item.fileNumber, item.patientName,
          group.organizationName + ' · قسط ' + item.installmentIndex, item.amount, '', item.remaining,
        ])));
        break;
    }
    if (rows.length === 0) {
      alert('برای گزارش و فیلتر انتخاب‌شده، ردیفی برای خروجی وجود ندارد.');
      return;
    }
    downloadReportCsv(headers, rows);
  };

  if (!hasPermission(currentUser, 'view_reports')) {
    return (
      <div role="alert" className="rounded-2xl border border-[#EF5B6B]/40 bg-[#EF5B6B]/10 p-6 text-sm text-[#F4B3BA]">
        برای ورود به مرکز گزارش‌ها، مجوز «مشاهده گزارش‌ها» لازم است.
      </div>
    );
  }
  if (!canViewAnyReportSource) {
    return (
      <div role="alert" className="rounded-2xl border border-[#F5B544]/40 bg-[#F5B544]/10 p-6 text-sm leading-7 text-[#F5D58C]">
        مجوز ورود به مرکز گزارش‌ها فعال است؛ اما برای نمایش اطلاعات، دست‌کم یک مجوز مشاهدهٔ منبع داده مانند نوبت‌ها، درمان‌ها، پرداخت‌ها، هزینه‌ها یا بیمه نیز لازم است.
      </div>
    );
  }

  return (
    <div className="space-y-4" aria-busy={activityLoading}>
      {/* Top Header */}
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-[#F4F3F8]">مرکز گزارش‌گیری و هوش مالی مطب</h2>
          <p className="text-xs text-[#B9B8C8]">
            گزارش جامع ۶ گانه روزانه، کارکرد ماهانه پزشکان معالج با محاسبه کارانه، مطالبات بیمه و صورت بدهکاران
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canExportReports && <button
            type="button"
            onClick={handleExportReport}
            className="h-10 px-4 rounded-xl border border-[#3D4050] bg-[#2B2D39] hover:bg-[#343644] text-[#D8D7E1] text-xs font-bold flex items-center gap-2"
          >
            <Download size={15} /> خروجی CSV
          </button>}
          {canPrintReports && <button
            type="button"
            onClick={() => printElement('.report-print-surface')}
            className="h-10 px-5 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] text-white text-xs font-bold flex items-center gap-2 shadow-md shadow-[#59A7F5]/20 transition-all cursor-pointer"
          >
            <Printer size={15} />
            <span>چاپ رسمی این گزارش (A4)</span>
          </button>}
        </div>
      </div>

      {/* Report Switcher Tabs */}
      <div className="flex items-center gap-2 border-b border-[#30323E] pb-2 text-xs font-medium overflow-x-auto">
        <button
          onClick={() => setSelectedReportType('daily')}
          className={`px-4 py-2 rounded-xl transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 ${
            selectedReportType === 'daily' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <Calendar size={14} />
          <span>گزارش جامع ۶ گانه فعالیت روزانه</span>
        </button>
        <button
          onClick={() => setSelectedReportType('doctor')}
          className={`px-4 py-2 rounded-xl transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 ${
            selectedReportType === 'doctor' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <User size={14} />
          <span>عملکرد و تسویه‌حساب پزشک معالج</span>
        </button>
        <button
          onClick={() => setSelectedReportType('debtors')}
          className={`px-4 py-2 rounded-xl transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 ${
            selectedReportType === 'debtors' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <span>صورت بیماران بدهکار ({toPersianDigits(debtorReportTotal)})</span>
        </button>
        <button
          onClick={() => setSelectedReportType('claims')}
          className={`px-4 py-2 rounded-xl transition-colors cursor-pointer shrink-0 flex items-center gap-1.5 ${
            selectedReportType === 'claims' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          <span>تحلیل مطالبات و اسناد بیمه‌ها ({toPersianDigits(claims.length)})</span>
        </button>
        <button onClick={() => setSelectedReportType('range')} className={`px-4 py-2 rounded-xl shrink-0 ${selectedReportType === 'range' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'}`}>عملکرد از تاریخ تا تاریخ</button>
        {canViewOrganizationInstallmentDues && <button onClick={() => setSelectedReportType('organizations')} className={`px-4 py-2 rounded-xl shrink-0 ${selectedReportType === 'organizations' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'}`}>سررسید اقساط سازمان‌ها</button>}
      </div>

      {/* Filter Toolbar */}
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        {selectedReportType === 'daily' && (
          <div className="flex items-center gap-3">
            <span className="text-[#85869A] font-medium">تاریخ گزارش روز:</span>
            <input
              type="text"
              value={reportDate}
              onChange={(e) => setReportDate(e.target.value)}
              className="w-32 h-9 bg-[#343644] border border-[#3D4050] rounded-xl px-2.5 text-center text-[#F4F3F8] font-bold tabular-nums"
            />
            <span className="text-[11px] text-[#2EC4A6]">تاریخ انتخاب‌شده برای گزارش</span>
          </div>
        )}

        {selectedReportType === 'range' && (
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-[#B9B8C8]">از تاریخ
              <input value={rangeStart} onChange={(event) => setRangeStart(event.target.value)} placeholder="۱۴۰۵/۰۱/۰۱" className="w-32 h-9 rounded-xl border border-[#3D4050] bg-[#343644] px-2 text-center text-[#F4F3F8]" />
            </label>
            <label className="flex items-center gap-2 text-[#B9B8C8]">تا تاریخ
              <input value={rangeEnd} onChange={(event) => setRangeEnd(event.target.value)} placeholder="۱۴۰۵/۰۱/۳۰" className="w-32 h-9 rounded-xl border border-[#3D4050] bg-[#343644] px-2 text-center text-[#F4F3F8]" />
            </label>
            {rangeError && <span role="alert" className="text-[#EF5B6B] text-[11px]">{rangeError}</span>}
          </div>
        )}
        {selectedReportType === 'daily' && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[#85869A] font-medium">جدول‌های قابل چاپ:</span>
            {[
              ['summary', 'خلاصه'], ['appointments', 'نوبت‌ها'], ['treatments', 'خدمات'],
              ['payments', 'دریافت‌ها'], ['discounts', 'تخفیف‌ها'], ['expenses', 'هزینه‌ها'],
            ].map(([key, label]) => (
              <label key={key} className="inline-flex items-center gap-1.5 rounded-lg border border-[#3D4050] bg-[#171821] px-2 py-1.5 text-[11px] text-[#B9B8C8]">
                <input type="checkbox" checked={selectedDailyTables.includes(key)} onChange={(event) => setSelectedDailyTables((previous) => event.target.checked ? [...previous, key] : previous.filter((value) => value !== key))} />
                {label}
              </label>
            ))}
          </div>
        )}
        {selectedReportType === 'doctor' && (
          <div className="flex flex-wrap items-center gap-4">
            {/* Section 14.15: Doctor Selector FIRST */}
            <div className="flex items-center gap-2">
              <span className="text-[#59A7F5] font-bold">انتخاب دندان‌پزشک معالج *:</span>
              <select
                value={selectedDoctorId}
                onChange={(e) => setSelectedDoctorId(e.target.value)}
                className="h-10 bg-[#343644] border border-[#59A7F5] rounded-xl px-4 text-[#F4F3F8] font-bold cursor-pointer"
              >
                <option value="">-- انتخاب دندان‌پزشک --</option>
                {doctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName} (کارانه {toPersianDigits(d.doctorCommissionRate ?? DEFAULT_DOCTOR_COMMISSION_RATE)}٪)
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[#85869A]">دوره ماهانه:</span>
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="h-9 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-[#F4F3F8] cursor-pointer"
              >
                {monthOptions.map((month) => (
                  <option key={month.value} value={month.value}>{month.label}</option>
                ))}
              </select>
            </div>
          </div>
        )}

        <div className="text-left text-[11px] text-[#85869A]">
          واحد مبالغ مالی: <strong className="text-[#F4F3F8]">ریال ایران</strong>
        </div>
      </div>

      <div className="print-surface report-print-surface">
      {/* ========================================================
          REPORT 1: 6-TABLE DAILY COMPREHENSIVE REPORT (Section 14.14)
         ======================================================== */}
      {selectedReportType === 'daily' && (
        <div className="space-y-6">
          <style>{`
            @page { size: A4 landscape; margin: 7mm; }
            @media print {
              [data-daily-table][data-print-visible="false"] { display: none !important; }
              .report-print-surface { color: #111 !important; background: #fff !important; }
              .report-print-surface > div { gap: 5px !important; }
              .report-print-surface [data-daily-table] {
                color: #111 !important;
                background: #fff !important;
                border: 1px solid #bbb !important;
                border-radius: 3px !important;
                box-shadow: none !important;
                padding: 5px 7px !important;
                margin: 0 0 5px !important;
                gap: 4px !important;
                break-inside: auto;
              }
              .report-print-surface [data-daily-table] > div:first-child {
                padding-bottom: 3px !important;
                margin-bottom: 3px !important;
                border-color: #aaa !important;
              }
              .report-print-surface [data-daily-table] h3 {
                color: #111 !important;
                font-size: 9pt !important;
                line-height: 1.2 !important;
              }
              .report-print-surface [data-daily-table] span,
              .report-print-surface [data-daily-table] p,
              .report-print-surface [data-daily-table] div {
                line-height: 1.25 !important;
              }
              .report-print-surface [data-daily-table] .overflow-x-auto {
                overflow: visible !important;
              }
              .report-print-surface [data-daily-table] table {
                width: 100% !important;
                border-collapse: collapse !important;
                table-layout: auto !important;
                font-size: 7.2pt !important;
              }
              .report-print-surface [data-daily-table] th,
              .report-print-surface [data-daily-table] td {
                color: #111 !important;
                background: transparent !important;
                border-color: #ccc !important;
                padding: 2px 3px !important;
                font-size: 7.2pt !important;
                line-height: 1.2 !important;
                white-space: normal !important;
                vertical-align: middle !important;
              }
              .report-print-surface [data-daily-table] thead { display: table-header-group; }
              .report-print-surface [data-daily-table] tr {
                break-inside: avoid;
                page-break-inside: avoid;
              }
              .report-print-surface [data-daily-table] .grid {
                grid-template-columns: repeat(4, minmax(0, 1fr)) !important;
                gap: 4px !important;
              }
              .report-print-surface [data-daily-table] .grid > div {
                color: #111 !important;
                background: #fff !important;
                border: 1px solid #ddd !important;
                border-radius: 2px !important;
                padding: 4px !important;
                gap: 2px !important;
              }
              .report-print-surface [data-daily-table] .text-\\[\\#F4F3F8\\],
              .report-print-surface [data-daily-table] .text-\\[\\#B9B8C8\\],
              .report-print-surface [data-daily-table] .text-\\[\\#85869A\\] {
                color: #222 !important;
              }
              .report-print-surface [data-daily-table] svg { display: none !important; }
              .report-print-surface [data-daily-table] .rounded-xl,
              .report-print-surface [data-daily-table] .rounded-lg {
                border-radius: 2px !important;
              }
              .report-print-surface [data-daily-table] .py-2,
              .report-print-surface [data-daily-table] .py-2\\.5 {
                padding-top: 2px !important;
                padding-bottom: 2px !important;
              }
              .report-print-surface [data-daily-table] .text-sm { font-size: 8pt !important; }
              .report-print-surface [data-daily-table] .text-xs { font-size: 7pt !important; }
              .report-print-surface [data-daily-table] .text-\\[10px\\],
              .report-print-surface [data-daily-table] .text-\\[11px\\] { font-size: 6.5pt !important; }
              .report-print-surface [data-daily-table] .bg-\\[\\#171821\\],
              .report-print-surface [data-daily-table] .bg-\\[\\#242631\\],
              .report-print-surface [data-daily-table] .bg-\\[\\#2B2D39\\] {
                background: #fff !important;
              }
              .report-print-surface [data-daily-table] .text-\\[\\#2EC4A6\\],
              .report-print-surface [data-daily-table] .text-\\[\\#59A7F5\\],
              .report-print-surface [data-daily-table] .text-\\[\\#4B96E2\\],
              .report-print-surface [data-daily-table] .text-\\[\\#59A7F5\\],
              .report-print-surface [data-daily-table] .text-amber-400,
              .report-print-surface [data-daily-table] .text-\\[\\#EF5B6B\\] {
                color: #111 !important;
              }
              .report-print-surface [data-daily-table] .border-b { border-color: #bbb !important; }
              .report-print-surface > div > div:first-child {
                background: #fff !important;
                color: #111 !important;
                border: 0 !important;
                border-bottom: 1px solid #888 !important;
                border-radius: 0 !important;
                padding: 0 0 5px !important;
                margin-bottom: 5px !important;
              }
              .report-print-surface > div > div:first-child * { color: #111 !important; }
            }
          `}</style>
          {/* Letterhead */}
          <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#2B2D39] text-[#59A7F5] flex items-center justify-center font-bold">
                DS
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#F4F3F8]">{clinicIdentity.name} — گزارش جامع فعالیت روزانه</h3>
                <p className="text-xs text-[#85869A]">پروانه طبابت: {clinicIdentity.licenseNumber} | تاریخ روز: {toPersianDigits(reportDate)}</p>
              </div>
            </div>
            <div className="text-left text-xs text-[#85869A]">
              <div>استخراج کننده: <span className="text-[#F4F3F8] font-bold">{currentUser?.fullName || 'کاربر سیستم'}</span></div>
            </div>
          </div>

          {/* TABLE 6: DAILY TOTALS SUMMARY (Section 14.14 Item 6) */}
          <div data-daily-table="summary" data-print-visible={selectedDailyTables.includes('summary')} className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
              <div className="flex items-center gap-2">
                <BarChart3 className="text-[#2EC4A6]" size={18} />
                <h3 className="text-sm font-bold text-[#F4F3F8]">
                  جدول ۶: جمع‌های تفکیک‌شده کل روز (Financial Reconciliation)
                </h3>
              </div>
              <span className="text-xs text-[#85869A]">تطبیق حسابداری صندوق، درآمد و بیمه</span>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-[#171821] border border-[#30323E] space-y-1">
                <span className="text-[#85869A] text-[11px]">۱. دریافتی نقد صندوق</span>
                <div className="text-sm font-bold text-[#2EC4A6] tabular-nums">{formatRial(totalCashCollected)} ریال</div>
              </div>
              <div className="p-3 rounded-xl bg-[#171821] border border-[#30323E] space-y-1">
                <span className="text-[#85869A] text-[11px]">۲. دریافتی پوز (کارت)</span>
                <div className="text-sm font-bold text-[#2EC4A6] tabular-nums">{formatRial(totalCardCollected)} ریال</div>
              </div>
              <div className="p-3 rounded-xl bg-[#171821] border border-[#30323E] space-y-1">
                <span className="text-[#85869A] text-[11px]">۳. جمع کل خدمات (ناخالص)</span>
                <div className="text-sm font-bold text-[#F4F3F8] tabular-nums">{formatRial(totalTreatmentsGross)} ریال</div>
              </div>
              <div className="p-3 rounded-xl bg-[#171821] border border-[#30323E] space-y-1">
                <span className="text-[#85869A] text-[11px]">۴. جمع تخفیفات اعمالی</span>
                <div className="text-sm font-bold text-amber-400 tabular-nums">{formatRial(totalTreatmentsDiscounts)} ریال</div>
              </div>
              <div className="p-3 rounded-xl bg-[#171821] border border-[#30323E] space-y-1">
                <span className="text-[#85869A] text-[11px]">۵. جمع سهم بیمه</span>
                <div className="text-sm font-bold text-[#59A7F5] tabular-nums">{formatRial(totalTreatmentsInsShare)} ریال</div>
              </div>
              <div className="p-3 rounded-xl bg-[#171821] border border-[#30323E] space-y-1">
                <span className="text-[#85869A] text-[11px]">۶. جمع سهم بیماران</span>
                <div className="text-sm font-bold text-[#59A7F5] tabular-nums">{formatRial(totalTreatmentsPatientShare)} ریال</div>
              </div>
              <div className="p-3 rounded-xl bg-[#171821] border border-[#30323E] space-y-1">
                <span className="text-[#85869A] text-[11px]">۷. هزینه‌های روز</span>
                <div className="text-sm font-bold text-[#EF5B6B] tabular-nums">
                  {canViewExpenses ? `${formatRial(totalExpensesAmount)} ریال` : 'محرمانه'}
                </div>
              </div>
            </div>

            <div className="p-3 bg-[#1F212C] rounded-xl border border-[#30323E] flex flex-wrap items-center justify-between text-xs font-semibold">
              <span className="text-[#B9B8C8]">
                مجموع دریافتی کل صندوق و کارت‌خوان: <strong className="text-[#2EC4A6] tabular-nums">{formatRial(totalReceived)} ریال</strong>
              </span>
              {canViewExpenses && (
                <span className="text-[#B9B8C8]">
                  تراز نقدینگی خالص امروز (دریافتی منهای هزینه):{' '}
                  <strong className={netDailyCashFlow >= 0 ? 'text-[#2EC4A6] tabular-nums' : 'text-[#EF5B6B] tabular-nums'}>
                    {formatRial(netDailyCashFlow)} ریال
                  </strong>
                </span>
              )}
            </div>
          </div>

          {/* TABLE 1: APPOINTMENTS BREAKDOWN (Section 14.14 Item 1) */}
          <div data-daily-table="appointments" data-print-visible={selectedDailyTables.includes('appointments')} className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-[#30323E]">
              <div className="flex items-center gap-2">
                <Clock className="text-[#59A7F5]" size={16} />
                <h3 className="text-sm font-bold text-[#F4F3F8]">
                  جدول ۱: ریز نوبت‌های روز ({toPersianDigits(dailySummary.appointmentCount)} نوبت)
                </h3>
              </div>
              <span className="text-xs text-[#85869A]">شامل ساعت، نام بیمار، پزشک، وضعیت و ثبت‌کننده</span>
            </div>

            <div className="overflow-x-auto text-xs">
              <table className="w-full text-right">
                <thead>
                  <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                    <th className="py-2">ساعت</th>
                    <th className="py-2">شماره پرونده</th>
                    <th className="py-2">نام بیمار</th>
                    <th className="py-2">پزشک معالج</th>
                    <th className="py-2">خدمت برنامه‌ریزی شده</th>
                    <th className="py-2">وضعیت حضور</th>
                    <th className="py-2">وضعیت پیگیری</th>
                    <th className="py-2">ثبت‌کننده نوبت</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#30323E]/50">
                  {dailyAppointments.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-4 text-center text-[#85869A]">نوبتی برای این روز ثبت نشده است.</td>
                    </tr>
                  ) : (
                    dailyAppointments.map((apt) => (
                      <tr key={apt.id} className="hover:bg-[#2B2D39]/40">
                        <td className="py-2.5 font-bold tabular-nums text-[#59A7F5]">{toPersianDigits(apt.time)}</td>
                        <td className="py-2.5 tabular-nums text-[#B9B8C8]">{toPersianDigits(apt.fileNumber)}</td>
                        <td className="py-2.5 font-bold text-[#F4F3F8]">{apt.patientName}</td>
                        <td className="py-2.5 text-[#B9B8C8]">{apt.doctorName}</td>
                        <td className="py-2.5 text-[#85869A]">{apt.reason || 'معاینه / درمان'}</td>
                        <td className="py-2.5">
                          <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                            apt.status === 'done'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : apt.status === 'cancelled'
                              ? 'bg-red-500/20 text-red-300'
                              : 'bg-amber-500/20 text-amber-300'
                          }`}>
                            {apt.status === 'done' ? 'انجام شد' : apt.status === 'cancelled' ? 'لغو شد' : 'در انتظار / نوبت'}
                          </span>
                        </td>
                        <td className="py-2.5 text-[#B9B8C8]">{apt.followUp || '—'}</td>
                        <td className="py-2.5 font-medium text-[#2EC4A6]">{apt.createdBy || 'منشی'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#30323E] pt-3 text-xs">
              <span className="text-[#85869A]">
                {toPersianDigits(dailyAppointments.length)} نوبت در این صفحه از {toPersianDigits(dailyAppointmentTotal)} نوبت · صفحه {toPersianDigits(dailyAppointmentPage)}
              </span>
              <div className="flex items-center gap-2">
                <button type="button" disabled={dailyAppointmentPage <= 1 || activityLoading}
                  onClick={() => setDailyAppointmentPage(page => Math.max(1, page - 1))}
                  className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">قبلی</button>
                <button type="button" disabled={!dailyAppointmentHasMore || activityLoading}
                  onClick={() => setDailyAppointmentPage(page => page + 1)}
                  className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">بعدی</button>
              </div>
            </div>
          </div>

          {/* TABLE 2: TREATMENTS BREAKDOWN (Section 14.14 Item 2) */}
          <div data-daily-table="treatments" data-print-visible={selectedDailyTables.includes('treatments')} className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-[#30323E]">
              <div className="flex items-center gap-2">
                <FileText className="text-[#59A7F5]" size={16} />
                <h3 className="text-sm font-bold text-[#F4F3F8]">
                  جدول ۲: ریز خدمات و درمان‌های انجام شده ({toPersianDigits(dailySummary.treatmentCount)} مورد)
                </h3>
              </div>
              <span className="text-xs text-[#85869A]">تفکیک پزشک معالج، ثبت‌کننده سند و سهم‌های مالی</span>
            </div>

            <div className="overflow-x-auto text-xs">
              <table className="w-full text-right">
                <thead>
                  <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                    <th className="py-2">پرونده</th>
                    <th className="py-2">نام بیمار</th>
                    <th className="py-2">دندان و سطح</th>
                    <th className="py-2">خدمت</th>
                    <th className="py-2">پزشک انجام‌دهنده</th>
                    <th className="py-2">ثبت‌کننده سند (createdBy)</th>
                    <th className="py-2">مبلغ کل</th>
                    <th className="py-2">سهم بیمه</th>
                    <th className="py-2">سهم بیمار</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#30323E]/50">
                  {dailyTreatments.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-4 text-center text-[#85869A]">درمانی برای این روز ثبت نشده است.</td>
                    </tr>
                  ) : (
                    dailyTreatments.map((t) => (
                      <tr key={t.id} className="hover:bg-[#2B2D39]/40">
                        <td className="py-2.5 tabular-nums text-[#59A7F5] font-semibold">{toPersianDigits(t.fileNumber)}</td>
                        <td className="py-2.5 font-bold text-[#F4F3F8]">{t.patientName}</td>
                        <td className="py-2.5 font-bold text-[#4B96E2] tabular-nums">
                          <ToothNumberDisplay toothNumber={t.toothNumber} notation={currentUser?.toothNumberDisplay || 'fdi'} /> {t.toothSurface ? `(${t.toothSurface})` : ''}
                        </td>
                        <td className="py-2.5 text-[#F4F3F8]">{t.serviceName}</td>
                        <td className="py-2.5 text-[#B9B8C8]">{t.doctorName}</td>
                        <td className="py-2.5">
                          <span className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                            t.createdBy.includes('نامشخص') ? 'bg-amber-500/20 text-amber-300' : 'bg-[#2B2D39] text-[#2EC4A6]'
                          }`}>
                            {t.createdBy}
                          </span>
                        </td>
                        <td className="py-2.5 tabular-nums">{formatRial(t.grossAmount)} ریال</td>
                        <td className="py-2.5 text-[#59A7F5] tabular-nums">{formatRial(t.insuranceShare)} ریال</td>
                        <td className="py-2.5 text-[#2EC4A6] font-bold tabular-nums">{formatRial(t.netPayable)} ریال</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#30323E] pt-3 text-xs">
              <span className="text-[#85869A]">
                {toPersianDigits(dailyTreatments.length)} مورد در این صفحه از {toPersianDigits(dailyTreatmentTotal)} درمان · صفحه {toPersianDigits(dailyTreatmentPage)}
              </span>
              <div className="flex items-center gap-2">
                <button type="button" disabled={dailyTreatmentPage <= 1 || activityLoading}
                  onClick={() => setDailyTreatmentPage(page => Math.max(1, page - 1))}
                  className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">قبلی</button>
                <button type="button" disabled={!dailyTreatmentHasMore || activityLoading}
                  onClick={() => setDailyTreatmentPage(page => page + 1)}
                  className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">بعدی</button>
              </div>
            </div>
          </div>

          {/* TABLE 3: RECEIPTS (CASH & POS) (Section 14.14 Item 3) */}
          <div data-daily-table="payments" data-print-visible={selectedDailyTables.includes('payments')} className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-[#30323E]">
              <div className="flex items-center gap-2">
                <DollarSign className="text-[#2EC4A6]" size={16} />
                <h3 className="text-sm font-bold text-[#F4F3F8]">
                  جدول ۳: ریز دریافت‌های واقعی صندوق ({toPersianDigits(dailySummary.realPaymentCount)} رسید)
                </h3>
              </div>
              <span className="text-xs text-[#85869A]">نقد و کارت‌خوان (بدون احتساب رسیدهای تخفیف صفر)</span>
            </div>

            <div className="overflow-x-auto text-xs">
              <table className="w-full text-right">
                <thead>
                  <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                    <th className="py-2">شماره رسید</th>
                    <th className="py-2">نام بیمار</th>
                    <th className="py-2">پرونده</th>
                    <th className="py-2">روش دریافت</th>
                    <th className="py-2">مبلغ نقد</th>
                    <th className="py-2">مبلغ پوز / کارت</th>
                    <th className="py-2">مجموع دریافتی</th>
                    <th className="py-2">ثبت‌کننده صندوق</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#30323E]/50">
                  {dailyRealPayments.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-4 text-center text-[#85869A]">دریافتی در این روز ثبت نشده است.</td>
                    </tr>
                  ) : (
                    dailyRealPayments.map((p) => (
                      <tr key={p.id} className="hover:bg-[#2B2D39]/40">
                        <td className="py-2.5 font-mono text-[#59A7F5] font-bold">{toPersianDigits(p.receiptNumber)}</td>
                        <td className="py-2.5 font-bold text-[#F4F3F8]">{p.patientName}</td>
                        <td className="py-2.5 tabular-nums text-[#85869A]">{toPersianDigits(p.fileNumber)}</td>
                        <td className="py-2.5">
                          <span className="px-2 py-0.5 rounded bg-[#2B2D39] text-[#B9B8C8] text-[11px]">
                            {p.paymentMethod === 'pos' ? 'دستگاه کارت‌خوان' : p.paymentMethod === 'cash' ? 'وجه نقد' : 'ترکیبی'}
                          </span>
                        </td>
                        <td className="py-2.5 tabular-nums text-[#B9B8C8]">{formatRial(p.cashAmount)} ریال</td>
                        <td className="py-2.5 tabular-nums text-[#B9B8C8]">{formatRial(p.cardAmount)} ریال</td>
                        <td className="py-2.5 font-bold text-[#2EC4A6] tabular-nums text-sm">{formatRial(p.netAmount)} ریال</td>
                        <td className="py-2.5 font-medium text-[#2EC4A6]">{p.createdBy}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* TABLE 4: DISCOUNTS & ZERO RECEIPTS (Section 14.14 Item 4) */}
          <div data-daily-table="discounts" data-print-visible={selectedDailyTables.includes('discounts')} className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-[#30323E]">
              <div className="flex items-center gap-2">
                <Gift className="text-amber-400" size={16} />
                <h3 className="text-sm font-bold text-[#F4F3F8]">
                  جدول ۴: ریز تخفیف‌ها و تسویه‌های صفر ({toPersianDigits(dailySummary.discountPaymentCount)} مورد)
                </h3>
              </div>
              <span className="text-xs text-[#85869A]">رسید صفر ۱۰۰٪ تخفیف (بدون اضافه شدن به مانده صندوق)</span>
            </div>

            <div className="overflow-x-auto text-xs">
              <table className="w-full text-right">
                <thead>
                  <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                    <th className="py-2">شماره رسید</th>
                    <th className="py-2">نام بیمار</th>
                    <th className="py-2">نوع تخفیف</th>
                    <th className="py-2">مبلغ تخفیف</th>
                    <th className="py-2">مبلغ دریافتی صندوق</th>
                    <th className="py-2">دلیل / توجیه تخفیف</th>
                    <th className="py-2">ثبت‌کننده سند</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#30323E]/50">
                  {dailyDiscountsAndZeros.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-4 text-center text-[#85869A]">تخفیف یا رسید صفری در این روز ثبت نشده است.</td>
                    </tr>
                  ) : (
                    dailyDiscountsAndZeros.map((p) => (
                      <tr key={p.id} className="hover:bg-[#2B2D39]/40">
                        <td className="py-2.5 font-mono text-[#59A7F5] font-bold">{toPersianDigits(p.receiptNumber)}</td>
                        <td className="py-2.5 font-bold text-[#F4F3F8]">{p.patientName}</td>
                        <td className="py-2.5">
                          <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                            p.isFullDiscountZeroReceipt
                              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                              : 'bg-blue-500/20 text-blue-300'
                          }`}>
                            {(p.discountCategory === 'clinic' ? 'تخفیف مطب' : p.discountCategory === 'employee' ? 'تخفیف کارکنان' : 'تخفیف پزشک') + (p.isFullDiscountZeroReceipt ? ' · کامل ۱۰۰٪ (رسید صفر)' : ' · جزئی')}
                          </span>
                        </td>
                        <td className="py-2.5 font-bold text-amber-400 tabular-nums">
                          {formatRial(p.discount || 0)} ریال
                        </td>
                        <td className="py-2.5 font-bold text-[#85869A] tabular-nums">
                          {p.isFullDiscountZeroReceipt ? '۰ ریال' : `${formatRial(p.netAmount)} ریال`}
                        </td>
                        <td className="py-2.5 text-[#B9B8C8]">{p.discountReason || 'مساعدت پزشک معالج'}</td>
                        <td className="py-2.5 font-medium text-[#2EC4A6]">{p.createdBy}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#30323E] pt-3 text-xs">
              <span className="text-[#85869A]">
                {toPersianDigits(reportPayments.length)} رسید در این صفحه از {toPersianDigits(dailyPaymentTotal)} رسید · صفحه {toPersianDigits(dailyPaymentPage)}
              </span>
              <div className="flex items-center gap-2">
                <button type="button" disabled={dailyPaymentPage <= 1 || activityLoading}
                  onClick={() => setDailyPaymentPage(page => Math.max(1, page - 1))}
                  className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">قبلی</button>
                <button type="button" disabled={!dailyPaymentHasMore || activityLoading}
                  onClick={() => setDailyPaymentPage(page => page + 1)}
                  className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">بعدی</button>
              </div>
            </div>
          </div>

          {/* TABLE 5: EXPENSES BREAKDOWN (Section 14.14 Item 5 - Authorized Roles Only) */}
          {canViewExpenses ? (
            <div data-daily-table="expenses" data-print-visible={selectedDailyTables.includes('expenses')} className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between pb-2 border-b border-[#30323E]">
                <div className="flex items-center gap-2">
                  <TrendingUp className="text-[#EF5B6B]" size={16} />
                  <h3 className="text-sm font-bold text-[#F4F3F8]">
                    جدول ۵: ریز هزینه‌های پرداخت‌شده مطب ({toPersianDigits(dailyExpenseTotal)} هزینه)
                  </h3>
                </div>
                <span className="text-xs text-[#2EC4A6] flex items-center gap-1">
                  <Shield size={12} />
                  <span>دسترسی محرمانه مدیر / حسابدار</span>
                </span>
              </div>

              <div className="overflow-x-auto text-xs">
                <table className="w-full text-right">
                  <thead>
                    <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                      <th className="py-2">سرفصل هزینه</th>
                      <th className="py-2">شرح هزینه</th>
                      <th className="py-2">نحوه پرداخت</th>
                      <th className="py-2">مبلغ پرداختی</th>
                      <th className="py-2">ثبت‌کننده هزینه</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#30323E]/50">
                    {dailyExpenses.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-4 text-center text-[#85869A]">هزینه‌ای برای این روز ثبت نشده است.</td>
                      </tr>
                    ) : (
                      dailyExpenses.map((exp) => (
                        <tr key={exp.id} className="hover:bg-[#2B2D39]/40">
                          <td className="py-2.5 font-bold text-[#F4F3F8]">{exp.category}</td>
                          <td className="py-2.5 text-[#B9B8C8]">{exp.description}</td>
                          <td className="py-2.5 text-[#85869A]">{exp.method}</td>
                          <td className="py-2.5 font-bold text-[#EF5B6B] tabular-nums text-sm">{formatRial(exp.amount)} ریال</td>
                          <td className="py-2.5 font-medium text-[#2EC4A6]">{exp.createdBy}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#30323E] pt-3 text-xs">
                <span className="text-[#85869A]">
                  {toPersianDigits(dailyExpenses.length)} هزینه در این صفحه از {toPersianDigits(dailyExpenseTotal)} هزینه · صفحه {toPersianDigits(dailyExpensePage)}
                </span>
                <div className="flex items-center gap-2">
                  <button type="button" disabled={dailyExpensePage <= 1 || activityLoading}
                    onClick={() => setDailyExpensePage(page => Math.max(1, page - 1))}
                    className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">قبلی</button>
                  <button type="button" disabled={!dailyExpenseHasMore || activityLoading}
                    onClick={() => setDailyExpensePage(page => page + 1)}
                    className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">بعدی</button>
                </div>
              </div>
            </div>
          ) : (
            <div data-daily-table="expenses" data-print-visible={selectedDailyTables.includes('expenses')} className="bg-[#242631]/50 border border-dashed border-[#3D4050] rounded-2xl p-4 text-center text-xs text-[#85869A] flex items-center justify-center gap-2">
              <Shield size={14} className="text-amber-400" />
              <span>جدول ۵ (ریز هزینه‌ها) به دلیل سطح دسترسی برای نقش منشی قابل نمایش نیست.</span>
            </div>
          )}
        </div>
      )}

      {selectedReportType === 'range' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            {[
              ['تعداد نوبت‌ها', rangeSummary.appointmentCount],
              ['تعداد خدمات ثبت‌شده', rangeSummary.treatmentCount],
              ['تعداد رسیدها', rangeSummary.paymentCount],
              ['تعداد وصولی بیمه', rangeSummary.insuranceReceiptCount],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-[#3D4050] bg-[#242631] p-4">
                <div className="text-[#85869A]">{label}</div>
                <div className="mt-1 text-lg font-bold text-[#F4F3F8] tabular-nums">{toPersianDigits(value)}</div>
              </div>
            ))}
          </div>
          <div className="rounded-2xl border border-[#3D4050] bg-[#242631] p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#F4F3F8]">خلاصه کارکرد از {toPersianDigits(rangeStart)} تا {toPersianDigits(rangeEnd)}</h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              {[
                ['مبلغ ناخالص خدمات', rangeTotals.gross],
                ['سهم بیمار', rangeTotals.patientShare],
                ['سهم بیمه', rangeTotals.insuranceShare],
                ['مجموع تخفیف‌ها', rangeTotals.discounts],
                ['دریافت نقدی', rangeTotals.cash],
                ['دریافت کارتخوان', rangeTotals.card],
                ['وصولی بیمه', rangeTotals.insuranceReceived],
                ['هزینه‌های مطب', rangeTotals.expenses],
              ].map(([label, amount]) => (
                <div key={label} className="rounded-xl border border-[#30323E] bg-[#171821] p-3">
                  <div className="text-[#85869A]">{label}</div>
                  <div className="mt-1 font-bold text-[#F4F3F8] tabular-nums">{formatRial(Number(amount))} ریال</div>
                </div>
              ))}
            </div>
            <div className="border-t border-[#30323E] pt-3 flex flex-wrap justify-between gap-2 text-xs">
              <span className="text-[#B9B8C8]">جمع دریافت صندوق و کارتخوان: <strong className="text-[#2EC4A6]">{formatRial(rangeTotals.cash + rangeTotals.card)} ریال</strong></span>
              <span className="text-[#B9B8C8]">تراز پس از هزینه‌ها: <strong className="text-[#2EC4A6]">{formatRial(rangeTotals.cash + rangeTotals.card + rangeTotals.insuranceReceived - rangeTotals.expenses)} ریال</strong></span>
            </div>
          </div>
        </div>
      )}
      {selectedReportType === 'organizations' && canViewOrganizationInstallmentDues && (
        <div className="rounded-2xl border border-[#3D4050] bg-[#242631] p-5 space-y-4">
          <div className="flex items-center justify-between gap-3 border-b border-[#30323E] pb-3">
            <h3 className="text-sm font-bold text-[#F4F3F8]">مجموع اقساط سازمان‌ها به تفکیک سررسید</h3>
            <span className="text-xs text-[#85869A]">{toPersianDigits(organizationInstallmentDues.length)} ردیف</span>
          </div>
          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead><tr className="border-b border-[#30323E] text-[#85869A]">
                <th className="py-2">سازمان</th><th className="py-2">سررسید</th><th className="py-2">تعداد بیمار</th><th className="py-2">تعداد قسط</th><th className="py-2">مبلغ باقیمانده (ریال)</th>
              </tr></thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {organizationInstallmentDues.map((row, index) => (
                  <tr key={index}>
                    <td className="py-3 font-semibold text-[#F4F3F8]">{row.organizationName}</td>
                    <td className="py-3 tabular-nums">{toPersianDigits(row.dueDateJalali)}</td>
                    <td className="py-3 tabular-nums">{toPersianDigits(row.patientCount)}</td>
                    <td className="py-3 tabular-nums">{toPersianDigits(row.installmentCount)}</td>
                    <td className="py-3 font-bold text-[#2EC4A6] tabular-nums">{formatRial(row.totalDue)} ریال</td>
                  </tr>
                ))}
                {organizationInstallmentDues.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-[#85869A]">برای بیماران سازمانی قسط باز ثبت نشده است.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {/* ========================================================
          REPORT 2: DOCTOR-CENTRIC MONTHLY PERFORMANCE (Section 14.15)
         ======================================================== */}
      {selectedReportType === 'doctor' && (
        <div className="space-y-5">
          {/* Doctor Header & Settlement Summary */}
          <div className="bg-[#242631] border border-[#59A7F5]/40 rounded-2xl p-5 shadow-lg space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-3 border-b border-[#30323E]">
              <div>
                <span className="text-[11px] text-[#59A7F5] font-bold">صورت عملکرد و کارانه پزشک معالج:</span>
                <h3 className="text-base font-bold text-[#F4F3F8] mt-0.5">
                  {currentSelectedDoctor?.fullName} — {selectedMonth}
                </h3>
                <span className="text-xs text-[#85869A]">
                  مدل پرداخت: کارانه درصدی معادل <strong className="text-[#59A7F5]">{toPersianDigits(commissionPercent)}٪</strong> از خالص خدمات انجام شده
                </span>
              </div>

              <div className="bg-[#171821] p-3 rounded-xl border border-[#30323E] text-left">
                <span className="text-[11px] text-[#85869A]">مبلغ خالص قابل تسویه پزشک:</span>
                <div className="text-lg font-bold text-[#2EC4A6] tabular-nums mt-0.5">
                  {formatRial(docCommissionEarnings)} ریال
                </div>
              </div>
            </div>

            {/* Financial metrics */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-[#171821] border border-[#30323E]">
                <span className="text-[#85869A]">تعداد کل درمان‌ها:</span>
                <div className="text-base font-bold text-[#F4F3F8] mt-1 tabular-nums">
                  {toPersianDigits(doctorReportSummary.recordCount)} خدمت
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#171821] border border-[#30323E]">
                <span className="text-[#85869A]">کل کارکرد ناخالص تعرفه:</span>
                <div className="text-base font-bold text-[#F4F3F8] mt-1 tabular-nums">
                  {formatRial(docGrossTotal)} ریال
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#171821] border border-[#30323E]">
                <span className="text-[#85869A]">مجموع تخفیفات:</span>
                <div className="text-base font-bold text-amber-400 mt-1 tabular-nums">
                  {formatRial(docDiscountTotal)} ریال
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#171821] border border-[#30323E]">
                <span className="text-[#85869A]">تعهد سهم بیمه‌ها:</span>
                <div className="text-base font-bold text-[#59A7F5] mt-1 tabular-nums">
                  {formatRial(docInsShareTotal)} ریال
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#171821] border border-[#30323E]">
                <span className="text-[#85869A]">سهم خالص بیمار:</span>
                <div className="text-base font-bold text-[#2EC4A6] mt-1 tabular-nums">
                  {formatRial(docNetTotal)} ریال
                </div>
              </div>
            </div>
          </div>

          {/* Full Doctor Treatments Breakdown (Section 14.15) */}
          <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-3">
            {activityError && <p role="alert" className="rounded-lg border border-[#EF5B6B]/40 bg-[#EF5B6B]/10 p-3 text-xs text-[#F4B3BA]">دریافت گزارش انجام نشد؛ ارقام این صفحه قابل اتکا نیستند. پس از بررسی اتصال دیتابیس دوباره تلاش کنید.</p>}
            <div className="flex items-center justify-between pb-2 border-b border-[#30323E]">
              <h4 className="text-sm font-bold text-[#F4F3F8]">
                ریز درمان‌های دندان‌پزشک معالج ({toPersianDigits(doctorReportSummary.recordCount)} مورد)
              </h4>
              <span className="text-xs text-[#85869A]">تفکیک ناخالص، تخفیف، سهم بیمه و ثبت‌کننده</span>
            </div>

            <div className="overflow-x-auto text-xs">
              <table className="w-full text-right">
                <thead>
                  <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                    <th className="py-2.5">تاریخ</th>
                    <th className="py-2.5">پرونده</th>
                    <th className="py-2.5">نام بیمار</th>
                    <th className="py-2.5">دندان و سطوح</th>
                    <th className="py-2.5">نام خدمت</th>
                    <th className="py-2.5">مبلغ ناخالص</th>
                    <th className="py-2.5">تخفیف</th>
                    <th className="py-2.5">سهم بیمه</th>
                    <th className="py-2.5">سهم بیمار</th>
                    <th className="py-2.5">وضعیت تسویه</th>
                    <th className="py-2.5">ثبت‌کننده سند</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#30323E]/50">
                  {doctorTreatments.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-4 text-center text-[#85869A]">
                        هیچ درمانی برای این پزشک معالج ثبت نشده است.
                      </td>
                    </tr>
                  ) : (
                    doctorTreatments.map((t) => (
                      <tr key={t.id} className="hover:bg-[#2B2D39]/40">
                        <td className="py-3 tabular-nums text-[#85869A]">{toPersianDigits(t.dateJalali)}</td>
                        <td className="py-3 tabular-nums font-semibold text-[#59A7F5]">{toPersianDigits(t.fileNumber)}</td>
                        <td className="py-3 font-bold text-[#F4F3F8]">{t.patientName}</td>
                        <td className="py-3 font-bold text-[#4B96E2] tabular-nums">
                          <ToothNumberDisplay toothNumber={t.toothNumber} notation={currentUser?.toothNumberDisplay || 'fdi'} /> {t.toothSurface ? `(${t.toothSurface})` : ''}
                        </td>
                        <td className="py-3 text-[#F4F3F8]">{t.serviceName}</td>
                        <td className="py-3 tabular-nums">{formatRial(t.grossAmount)} ریال</td>
                        <td className="py-3 tabular-nums text-amber-400">
                          {t.discount && t.discount > 0 ? `${formatRial(t.discount)} ریال` : '—'}
                        </td>
                        <td className="py-3 text-[#59A7F5] tabular-nums">
                          {t.insuranceShare > 0 ? `${formatRial(t.insuranceShare)} ریال` : '—'}
                        </td>
                        <td className="py-3 text-[#2EC4A6] font-bold tabular-nums">
                          {formatRial(t.netPayable)} ریال
                        </td>
                        <td className="py-3">
                          <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                            t.isFullySettled ? 'bg-[#2EC4A6]/20 text-[#2EC4A6]' : 'bg-amber-500/20 text-amber-300'
                          }`}>
                            {t.isFullySettled ? 'تسویه شده' : 'مانده‌حساب'}
                          </span>
                        </td>
                        <td className="py-3">
                          <span className={`px-2 py-0.5 rounded text-[11px] ${
                            t.createdBy.includes('نامشخص') ? 'bg-amber-500/20 text-amber-300' : 'bg-[#2B2D39] text-[#2EC4A6]'
                          }`}>
                            {t.createdBy}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#30323E] pt-3 text-xs">
              <span className="text-[#85869A]">
                {toPersianDigits(doctorTreatments.length)} مورد در این صفحه از {toPersianDigits(doctorReportSummary.recordCount)} درمان · صفحه {toPersianDigits(doctorReportPage)}
              </span>
              <div className="flex items-center gap-2">
                <button type="button" disabled={doctorReportPage <= 1 || activityLoading}
                  onClick={() => setDoctorReportPage(page => Math.max(1, page - 1))}
                  className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">قبلی</button>
                <button type="button" disabled={doctorReportPage * doctorReportPageSize >= doctorReportSummary.recordCount || activityLoading}
                  onClick={() => setDoctorReportPage(page => page + 1)}
                  className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">بعدی</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================
          REPORT 3: DEBTORS LIST
         ======================================================== */}
      {selectedReportType === 'debtors' && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <h4 className="text-sm font-bold text-[#EF5B6B]">
              لیست تفصیلی بیماران دارای مانده بدهی ({toPersianDigits(debtorReportTotal)} پرونده)
            </h4>
            <span className="text-xs text-[#85869A]">
              مجموع کل مطالبات از بیماران:{' '}
              <strong className="text-[#EF5B6B] tabular-nums">
                {formatRial(debtorBalanceTotal)} ریال
              </strong>
            </span>
          </div>

          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                  <th className="py-2.5">پرونده</th>
                  <th className="py-2.5">نام بیمار</th>
                  <th className="py-2.5">شماره همراه</th>
                  <th className="py-2.5">پزشک معالج</th>
                  <th className="py-2.5">آخرین مراجعه</th>
                  <th className="py-2.5">مبلغ بدهی (ریال)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {debtorPatients.map((p) => (
                  <tr key={p.id} className="hover:bg-[#2B2D39]/40">
                    <td className="py-3 font-semibold text-[#59A7F5] tabular-nums">{toPersianDigits(p.fileNumber)}</td>
                    <td className="py-3 font-bold text-[#F4F3F8]">{p.firstName} {p.lastName}</td>
                    <td className="py-3 font-mono tabular-nums text-[#B9B8C8]">{toPersianDigits(p.mobile)}</td>
                    <td className="py-3 text-[#B9B8C8]">{p.primaryDoctorName}</td>
                    <td className="py-3 tabular-nums text-[#85869A]">{toPersianDigits(p.lastVisitJalali)}</td>
                    <td className="py-3 font-bold text-[#EF5B6B] tabular-nums text-sm">{formatRial(p.balance)} ریال</td>
                  </tr>
                ))}
                {debtorPatients.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-[#85869A]">{activityLoading ? 'در حال دریافت فهرست بدهکاران...' : 'پرونده بدهکار پیدا نشد.'}</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-[#30323E] pt-3 text-xs">
            <span className="text-[#85869A]">
              {toPersianDigits(debtorPatients.length)} پرونده در این صفحه از {toPersianDigits(debtorReportTotal)} · صفحه {toPersianDigits(debtorReportPage)}
              {activityLoading ? ' · در حال دریافت...' : ''}
              {activityError ? ' · خطا در دریافت اطلاعات' : ''}
            </span>
            <div className="flex items-center gap-2">
              <button type="button" disabled={debtorReportPage <= 1 || activityLoading}
                onClick={() => setDebtorReportPage(page => Math.max(1, page - 1))}
                className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">قبلی</button>
              <button type="button" disabled={!debtorReportHasMore || activityLoading}
                onClick={() => setDebtorReportPage(page => page + 1)}
                className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">بعدی</button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================
          REPORT 4: INSURANCE CLAIMS & DEDUCTIONS
         ======================================================== */}
      {selectedReportType === 'claims' && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <h4 className="text-sm font-bold text-[#59A7F5]">
              گزارش تفکیکی اسناد و مطالبات ارسالی به شرکت‌های بیمه ({toPersianDigits(claims.length)} سند)
            </h4>
            <span className="text-xs text-[#85869A]">وضعیت ارسال، عکس پایان کار، وصولی و کسورات</span>
          </div>

          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                  <th className="py-2.5">شرکت بیمه</th>
                  <th className="py-2.5">پرونده و بیمار</th>
                  <th className="py-2.5">خدمت درمانی</th>
                  <th className="py-2.5">وضعیت ارسال</th>
                  <th className="py-2.5">عکس مدارک</th>
                  <th className="py-2.5">مبلغ ادعا شده</th>
                  <th className="py-2.5">مبلغ تایید شده</th>
                  <th className="py-2.5">کسورات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {claims.map((c) => (
                  <tr key={c.id} className="hover:bg-[#2B2D39]/40">
                    <td className="py-3 font-bold text-[#F4F3F8]">{c.insurerName}</td>
                    <td className="py-3">
                      <span className="font-bold text-[#F4F3F8]">{c.patientName}</span>
                      <span className="text-[#85869A] text-[11px] block">پرونده {toPersianDigits(c.fileNumber)}</span>
                    </td>
                    <td className="py-3 text-[#B9B8C8]">{c.serviceName}</td>
                    <td className="py-3">
                      <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                        c.submissionStatus === 'submitted' ? 'bg-[#2EC4A6]/20 text-[#2EC4A6]' : 'bg-amber-500/20 text-amber-300'
                      }`}>
                        {c.submissionStatus === 'submitted' ? 'ارسال شده' : 'ارسال نشده'}
                      </span>
                    </td>
                    <td className="py-3 text-[11px]">
                      {c.postOpPhotoReceived ? (
                        <span className="text-[#2EC4A6]">✓ عکس موجود است</span>
                      ) : (
                        <span className="text-amber-400">✗ فاقد عکس</span>
                      )}
                    </td>
                    <td className="py-3 font-bold text-[#59A7F5] tabular-nums">{formatRial(c.claimedAmount)} ریال</td>
                    <td className="py-3 font-bold text-[#2EC4A6] tabular-nums">{formatRial(c.acceptedAmount)} ریال</td>
                    <td className="py-3 font-bold text-[#EF5B6B] tabular-nums">{formatRial(c.rejectedAmount)} ریال</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      </div>
    </div>
  );
};
