/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { printElement } from '../utils/printing';
import {
  Calculator,
  TrendingUp,
  TrendingDown,
  DollarSign,
  Wallet,
  Users,
  ShieldCheck,
  Plus,
  Search,
  RotateCcw,
  Printer,
  Download,
  Calendar,
} from 'lucide-react';
import { useClinic } from '../context/ClinicContext';
import { ToothNumberDisplay } from '../components/dental/ToothNumberDisplay';
import { formatRial, toPersianDigits, toEnglishDigits, getCurrentJalaliDate, parseRialInput, formatCurrencyWithCommas } from '../utils/jalali';
import { normalizeJalaliDateKey } from '../utils/financialValidation';
import { DEFAULT_DOCTOR_COMMISSION_RATE, isJalaliMonth, isJalaliQuarter } from '../utils/financialCalculations';
import { canViewAllInstallments, canViewInsuranceWorklist, hasPermission } from '../utils/authorization';

export const AccountingPage: React.FC = () => {
  const {
    activePatient,
    setActivePatient,
    getLatestPayments,
    queryPayments,
    queryTreatments,
    getPatientPayments,
    getPatientTreatments,
    getClaimTreatments,
    getPaymentSummary,
    getEmployeeDiscountTotals,
    getDoctorPayrollMonthlyTotals,
    getDashboardFinancialSummary,
    queryPatients,
    queryReportDebtors,
    queryInsuranceReceipts,
    getInsuranceClaimAccountingSummary,
    queryExpenses,
    getExpenseAccountingSummary,
    getPatientByFileNumber,
    expenses,
    addExpense,
    staffList,
    claims,
    insuranceReceipts,
    doctorCommissionPayments,
    doctorPayrollPayments,
    addDoctorPayrollPayment,
    updateStaff,
    shifts,
    addStaffPayrollPayment,
    addPayrollAdjustment,
    installmentPlans,
    voidInstallmentPlan,
    getOptionsFor,
    currentUser,
  } = useClinic();

  const canViewAccountingSummary = hasPermission(currentUser, 'view_accounting');
  const canViewFinancialBalance = hasPermission(currentUser, 'view_financial_balance');
  const canViewPatientAccount = canViewFinancialBalance;
  const canViewExpenses = (['view_expenses', 'manage_expenses', 'edit_expenses', 'delete_expenses', 'approve_expenses'] as const)
    .some(permission => hasPermission(currentUser, permission)) || canViewAccountingSummary;
  const canCreateExpenses = hasPermission(currentUser, 'create_expenses') ||
    hasPermission(currentUser, 'manage_expenses');
  const canOpenExpenses = canViewExpenses || canCreateExpenses;
  const canViewPayroll = ([
    'view_payroll', 'settle_doctors', 'manage_payroll_adjustments',
    'create_payroll_payments', 'edit_payroll', 'approve_payroll',
  ] as const).some(permission => hasPermission(currentUser, permission));
  const canViewInsuranceClaims = canViewInsuranceWorklist(currentUser);
  const canSeeInstallmentDashboard = canViewAllInstallments(currentUser);
  const [activeTab, setActiveTab] = useState<'summary' | 'patient_account' | 'expenses' | 'debtors' | 'settlements' | 'claims' | 'installments'>(() => {
    if (canViewAccountingSummary) return 'summary';
    if (canOpenExpenses) return 'expenses';
    if (canViewPayroll) return 'settlements';
    if (canViewInsuranceClaims) return 'claims';
    if (canSeeInstallmentDashboard) return 'installments';
    return 'summary';
  });
  const [patientLookupQuery, setPatientLookupQuery] = useState('');
  const [commissionMonth, setCommissionMonth] = useState(() => getCurrentJalaliDate().replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).slice(0, 7));
  const [selectedPayrollStaffId, setSelectedPayrollStaffId] = useState<string | null>(null);
  const [payrollSubTab, setPayrollSubTab] = useState<'calculation' | 'slips'>('calculation');

  useEffect(() => {
    if (!canViewExpenses) {
      setExpenseSummary({ recordCount: 0, totalAmount: 0 });
      setExpenseSummaryLoading(false);
      setExpenseSummaryError('');
      return;
    }
    let active = true;
    setExpenseSummaryLoading(true);
    setExpenseSummaryError('');
    getExpenseAccountingSummary().then(summary => {
      if (!active) return;
      setExpenseSummary(summary);
    }).catch(error => {
      console.error('Could not load SQL expense accounting summary:', error);
      if (active) {
        setExpenseSummaryError(error instanceof Error ? error.message : 'دریافت خلاصه هزینه‌ها ناموفق بود.');
        setExpenseSummary({ recordCount: 0, totalAmount: 0 });
      }
    }).finally(() => {
      if (active) setExpenseSummaryLoading(false);
    });
    return () => { active = false; };
  }, [canViewExpenses, getExpenseAccountingSummary]);

  useEffect(() => {
    if (activeTab !== 'expenses' || !canViewExpenses) {
      setExpenseRows([]);
      setExpenseTotal(0);
      setExpenseHasMore(false);
      setExpenseLoading(false);
      setExpenseError('');
      return;
    }
    let active = true;
    setExpenseLoading(true);
    setExpenseError('');
    queryExpenses({
      limit: expensePageSize,
      offset: (expensePage - 1) * expensePageSize,
      sort: 'desc',
    }).then(page => {
      if (!active) return;
      setExpenseRows(page.records);
      setExpenseTotal(page.total);
      setExpenseHasMore(page.hasMore);
    }).catch(error => {
      console.error('Could not load accounting expense page:', error);
      if (active) {
        setExpenseRows([]);
        setExpenseTotal(0);
        setExpenseHasMore(false);
        setExpenseError(error instanceof Error ? error.message : 'دریافت صفحه هزینه‌ها ناموفق بود.');
      }
    }).finally(() => {
      if (active) setExpenseLoading(false);
    });
    return () => { active = false; };
  }, [activeTab, canViewExpenses, expensePage, queryExpenses]);

  useEffect(() => {
    if (!canViewAccountingSummary && !canViewInsuranceClaims) {
      setInsuranceAccountingSummary({
        totalReceived: 0, totalOutstanding: 0, activeOutstanding: 0, closedOutstanding: 0, receiptTotalsByClaim: [],
      });
      setInsuranceAccountingSummaryLoading(false);
      setInsuranceAccountingSummaryError('');
      return;
    }
    let active = true;
    setInsuranceAccountingSummaryLoading(true);
    setInsuranceAccountingSummaryError('');
    getInsuranceClaimAccountingSummary().then(summary => {
      if (!active) return;
      setInsuranceAccountingSummary(summary);
    }).catch(error => {
      console.error('Could not load SQL insurance accounting summary:', error);
      if (active) {
        setInsuranceAccountingSummaryError(error instanceof Error ? error.message : 'دریافت خلاصه حسابداری بیمه ناموفق بود.');
        setInsuranceAccountingSummary({
          totalReceived: 0, totalOutstanding: 0, activeOutstanding: 0, closedOutstanding: 0, receiptTotalsByClaim: [],
        });
      }
    }).finally(() => {
      if (active) setInsuranceAccountingSummaryLoading(false);
    });
    return () => { active = false; };
  }, [canViewAccountingSummary, canViewInsuranceClaims, insuranceReceipts, getInsuranceClaimAccountingSummary]);

  useEffect(() => {
    if (activeTab !== 'claims' || !canViewInsuranceClaims) {
      setAccountingReceiptRows([]);
      setAccountingReceiptTotal(0);
      setAccountingReceiptHasMore(false);
      setAccountingReceiptLoading(false);
      setAccountingReceiptError('');
      return;
    }
    let active = true;
    setAccountingReceiptLoading(true);
    setAccountingReceiptError('');
    queryInsuranceReceipts({
      limit: accountingReceiptPageSize,
      offset: (accountingReceiptPage - 1) * accountingReceiptPageSize,
      sort: 'desc',
    }).then(page => {
      if (!active) return;
      setAccountingReceiptRows(page.records);
      setAccountingReceiptTotal(page.total);
      setAccountingReceiptHasMore(page.hasMore);
    }).catch(error => {
      console.error('Could not load accounting insurance receipt page:', error);
      if (active) {
        setAccountingReceiptRows([]);
        setAccountingReceiptTotal(0);
        setAccountingReceiptHasMore(false);
        setAccountingReceiptError(error instanceof Error ? error.message : 'دریافت صفحه وصول بیمه ناموفق بود.');
      }
    }).finally(() => {
      if (active) setAccountingReceiptLoading(false);
    });
    return () => { active = false; };
  }, [activeTab, canViewInsuranceClaims, accountingReceiptPage, queryInsuranceReceipts]);

  const [expenseSummary, setExpenseSummary] = useState({ recordCount: 0, totalAmount: 0 });
  const [expenseSummaryLoading, setExpenseSummaryLoading] = useState(false);
  const [expenseSummaryError, setExpenseSummaryError] = useState('');
  const [expenseRows, setExpenseRows] = useState<import('../types').ExpenseRecord[]>([]);
  const [expensePage, setExpensePage] = useState(1);
  const [expenseTotal, setExpenseTotal] = useState(0);
  const [expenseHasMore, setExpenseHasMore] = useState(false);
  const [expenseLoading, setExpenseLoading] = useState(false);
  const [expenseError, setExpenseError] = useState('');
  const expensePageSize = 100;
  const [latestAccountPayments, setLatestAccountPayments] = useState<import('../types').PaymentRecord[]>([]);
  const [paymentSummary, setPaymentSummary] = useState({ recordCount: 0, netRevenue: 0 });
  const [patientLedgerTreatments, setPatientLedgerTreatments] = useState<import('../types').TreatmentRecord[]>([]);
  const [patientLedgerPayments, setPatientLedgerPayments] = useState<import('../types').PaymentRecord[]>([]);
  const [patientLedgerTreatmentPage, setPatientLedgerTreatmentPage] = useState(1);
  const [patientLedgerPaymentPage, setPatientLedgerPaymentPage] = useState(1);
  const [patientLedgerTreatmentTotal, setPatientLedgerTreatmentTotal] = useState(0);
  const [patientLedgerPaymentTotal, setPatientLedgerPaymentTotal] = useState(0);
  const [patientLedgerTreatmentHasMore, setPatientLedgerTreatmentHasMore] = useState(false);
  const [patientLedgerPaymentHasMore, setPatientLedgerPaymentHasMore] = useState(false);
  const [patientLedgerLoading, setPatientLedgerLoading] = useState(false);
  const patientLedgerPageSize = 100;
  const [debtorPatients, setDebtorPatients] = useState<import('../types').Patient[]>([]);
  const [debtorPage, setDebtorPage] = useState(1);
  const [debtorTotal, setDebtorTotal] = useState(0);
  const [debtorHasMore, setDebtorHasMore] = useState(false);
  const [debtorLoading, setDebtorLoading] = useState(false);
  const [debtorError, setDebtorError] = useState('');
  const [totalPatientDebt, setTotalPatientDebt] = useState<number | null>(null);
  const [insuranceAccountingSummary, setInsuranceAccountingSummary] = useState({
    totalReceived: 0, totalOutstanding: 0, activeOutstanding: 0, closedOutstanding: 0,
    receiptTotalsByClaim: [] as Array<{ claimId: string; received: number }>,
  });
  const [insuranceAccountingSummaryLoading, setInsuranceAccountingSummaryLoading] = useState(false);
  const [insuranceAccountingSummaryError, setInsuranceAccountingSummaryError] = useState('');
  const [accountingReceiptRows, setAccountingReceiptRows] = useState<import('../types').InsuranceReceiptRecord[]>([]);
  const [accountingReceiptPage, setAccountingReceiptPage] = useState(1);
  const [accountingReceiptTotal, setAccountingReceiptTotal] = useState(0);
  const [accountingReceiptHasMore, setAccountingReceiptHasMore] = useState(false);
  const [accountingReceiptLoading, setAccountingReceiptLoading] = useState(false);
  const [accountingReceiptError, setAccountingReceiptError] = useState('');
  const accountingReceiptPageSize = 100;
  const debtorPageSize = 100;
  const [payrollDoctorTreatmentRows, setPayrollDoctorTreatmentRows] = useState<import('../types').TreatmentRecord[]>([]);
  const [payrollDoctorTreatmentPage, setPayrollDoctorTreatmentPage] = useState(1);
  const [payrollDoctorTreatmentTotal, setPayrollDoctorTreatmentTotal] = useState(0);
  const [payrollDoctorTreatmentHasMore, setPayrollDoctorTreatmentHasMore] = useState(false);
  const [payrollDoctorMonthlyTotals, setPayrollDoctorMonthlyTotals] = useState<Array<{
    month: string; freeBase: number; freeDiscount: number; franchiseBase: number; franchiseDiscount: number;
    insuranceServiceBase: number; insuranceServiceDiscount: number; insuranceReceiptBase: number; insuranceWriteOff: number;
  }>>([]);
  const [payrollEmployeePaymentRows, setPayrollEmployeePaymentRows] = useState<import('../types').PaymentRecord[]>([]);
  const [payrollEmployeePaymentPage, setPayrollEmployeePaymentPage] = useState(1);
  const [payrollEmployeePaymentTotal, setPayrollEmployeePaymentTotal] = useState(0);
  const [payrollEmployeePaymentHasMore, setPayrollEmployeePaymentHasMore] = useState(false);
  const [payrollEmployeeMonthlyTotals, setPayrollEmployeeMonthlyTotals] = useState<Array<{
    employeeId: string; month: string; recordCount: number; discountTotal: number; salaryDeductionTotal: number;
  }>>([]);
  const [payrollSourceLoading, setPayrollSourceLoading] = useState(false);
  const [payrollSourceError, setPayrollSourceError] = useState(false);
  const payrollSourcePageSize = 100;
  const [claimLinkedTreatmentRows, setClaimLinkedTreatmentRows] = useState<import('../types').TreatmentRecord[]>([]);
  const [isExportingAccounting, setIsExportingAccounting] = useState(false);

  const collectPages = async <T,>(
    fetchPage: (offset: number) => Promise<{ records: T[]; hasMore: boolean }>,
  ): Promise<T[]> => {
    const rows: T[] = [];
    let offset = 0;
    let hasMore = true;
    while (hasMore) {
      const page = await fetchPage(offset);
      rows.push(...page.records);
      offset += page.records.length;
      hasMore = page.hasMore;
      if (page.records.length === 0) break;
    }
    return rows;
  };

  useEffect(() => {
    let active = true;
    getLatestPayments().then(rows => { if (active) setLatestAccountPayments(rows); })
      .catch(error => { console.error('Could not load recent accounting payments:', error); if (active) setLatestAccountPayments([]); });
    getPaymentSummary().then(summary => { if (active) setPaymentSummary(summary); })
      .catch(error => { console.error('Could not load payment summary:', error); if (active) setPaymentSummary({ recordCount: 0, netRevenue: 0 }); });
    return () => { active = false; };
  }, [getLatestPayments, getPaymentSummary]);

  useEffect(() => {
    setPatientLedgerTreatmentPage(1);
    setPatientLedgerPaymentPage(1);
  }, [activePatient?.fileNumber]);

  useEffect(() => {
    const fileNumber = activePatient?.fileNumber;
    if (!fileNumber || activeTab !== 'patient_account') {
      setPatientLedgerTreatments([]);
      setPatientLedgerPayments([]);
      setPatientLedgerTreatmentTotal(0);
      setPatientLedgerPaymentTotal(0);
      setPatientLedgerTreatmentHasMore(false);
      setPatientLedgerPaymentHasMore(false);
      setPatientLedgerLoading(false);
      return;
    }
    let active = true;
    setPatientLedgerLoading(true);
    Promise.all([
      getPatientTreatments(fileNumber, {
        limit: patientLedgerPageSize,
        offset: (patientLedgerTreatmentPage - 1) * patientLedgerPageSize,
      }),
      getPatientPayments(fileNumber, {
        limit: patientLedgerPageSize,
        offset: (patientLedgerPaymentPage - 1) * patientLedgerPageSize,
      }),
    ]).then(([treatmentPage, paymentPage]) => {
      if (!active) return;
      setPatientLedgerTreatments(treatmentPage.records);
      setPatientLedgerPayments(paymentPage.records);
      setPatientLedgerTreatmentTotal(treatmentPage.total);
      setPatientLedgerPaymentTotal(paymentPage.total);
      setPatientLedgerTreatmentHasMore(treatmentPage.hasMore);
      setPatientLedgerPaymentHasMore(paymentPage.hasMore);
    }).catch(error => {
      console.error('Could not load patient accounting ledger page:', error);
      if (active) {
        setPatientLedgerTreatments([]);
        setPatientLedgerPayments([]);
        setPatientLedgerTreatmentTotal(0);
        setPatientLedgerPaymentTotal(0);
        setPatientLedgerTreatmentHasMore(false);
        setPatientLedgerPaymentHasMore(false);
      }
    }).finally(() => {
      if (active) setPatientLedgerLoading(false);
    });
    return () => { active = false; };
  }, [
    activePatient?.fileNumber, activeTab, patientLedgerTreatmentPage, patientLedgerPaymentPage,
    getPatientTreatments, getPatientPayments,
  ]);

  useEffect(() => {
    setPayrollDoctorTreatmentPage(1);
    setPayrollEmployeePaymentPage(1);
  }, [selectedPayrollStaffId, commissionMonth]);

  useEffect(() => {
    const selectedStaff = staffList.find(person => person.id === selectedPayrollStaffId);
    if (!selectedStaff || activeTab !== 'settlements') {
      setPayrollDoctorTreatmentRows([]);
      setPayrollDoctorTreatmentTotal(0);
      setPayrollDoctorTreatmentHasMore(false);
      setPayrollDoctorMonthlyTotals([]);
      setPayrollEmployeePaymentRows([]);
      setPayrollEmployeePaymentTotal(0);
      setPayrollEmployeePaymentHasMore(false);
      setPayrollEmployeeMonthlyTotals([]);
      setPayrollSourceLoading(false);
      setPayrollSourceError(false);
      return;
    }
    let active = true;
    setPayrollSourceLoading(true);
    setPayrollSourceError(false);
    const monthStart = commissionMonth + '/01';
    const monthEnd = commissionMonth + '/31';
    const start = toEnglishDigits(selectedStaff.startDateJalali || '').slice(0, 10);
    const dateStart = /^\d{4}\/\d{2}\/\d{2}$/.test(start) ? start : monthStart;
    const isDoctor = selectedStaff.role === 'doctor';
    const tasks = Promise.all([
      isDoctor
        ? getDoctorPayrollMonthlyTotals(selectedStaff.id, { dateStart, dateEnd: monthEnd })
        : Promise.resolve([] as Array<{
            month: string; freeBase: number; freeDiscount: number; franchiseBase: number; franchiseDiscount: number;
            insuranceServiceBase: number; insuranceServiceDiscount: number; insuranceReceiptBase: number; insuranceWriteOff: number;
          }>),
      isDoctor
        ? queryTreatments({
            doctorId: selectedStaff.id, dateStart: monthStart, dateEnd: monthEnd,
            limit: payrollSourcePageSize, offset: (payrollDoctorTreatmentPage - 1) * payrollSourcePageSize,
          })
        : Promise.resolve({ records: [] as import('../types').TreatmentRecord[], total: 0, hasMore: false }),
      !isDoctor
        ? getEmployeeDiscountTotals({ monthStart: dateStart, monthEnd })
        : Promise.resolve([] as Array<{
            employeeId: string; month: string; recordCount: number; discountTotal: number; salaryDeductionTotal: number;
          }>),
      !isDoctor
        ? queryPayments({
            discountEmployeeId: selectedStaff.id, discountCategory: 'employee',
            dateStart: monthStart, dateEnd: monthEnd,
            limit: payrollSourcePageSize, offset: (payrollEmployeePaymentPage - 1) * payrollSourcePageSize,
          })
        : Promise.resolve({ records: [] as import('../types').PaymentRecord[], total: 0, hasMore: false }),
    ]);
    tasks.then(([doctorTotals, doctorTreatmentPage, employeeTotals, employeePaymentPage]) => {
      if (!active) return;
      setPayrollDoctorMonthlyTotals(doctorTotals);
      setPayrollDoctorTreatmentRows(doctorTreatmentPage.records);
      setPayrollDoctorTreatmentTotal(doctorTreatmentPage.total);
      setPayrollDoctorTreatmentHasMore(doctorTreatmentPage.hasMore);
      setPayrollEmployeeMonthlyTotals(employeeTotals);
      setPayrollEmployeePaymentRows(employeePaymentPage.records);
      setPayrollEmployeePaymentTotal(employeePaymentPage.total);
      setPayrollEmployeePaymentHasMore(employeePaymentPage.hasMore);
      setPayrollSourceLoading(false);
    }).catch(error => {
      console.error('Could not load selected staff payroll summaries:', error);
      if (active) {
        setPayrollDoctorMonthlyTotals([]);
        setPayrollDoctorTreatmentRows([]);
        setPayrollDoctorTreatmentTotal(0);
        setPayrollDoctorTreatmentHasMore(false);
        setPayrollEmployeeMonthlyTotals([]);
        setPayrollEmployeePaymentRows([]);
        setPayrollEmployeePaymentTotal(0);
        setPayrollEmployeePaymentHasMore(false);
        setPayrollSourceLoading(false);
        setPayrollSourceError(true);
      }
    });
    return () => { active = false; };
  }, [
    activeTab, selectedPayrollStaffId, commissionMonth, staffList,
    payrollDoctorTreatmentPage, payrollEmployeePaymentPage,
    getDoctorPayrollMonthlyTotals, getEmployeeDiscountTotals, queryTreatments, queryPayments,
  ]);

  useEffect(() => {
    if (activeTab !== 'claims' || !claims.length || !canViewInsuranceClaims) {
      setClaimLinkedTreatmentRows([]);
      return;
    }
    let active = true;
    (async () => {
      const rows: import('../types').TreatmentRecord[] = [];
      const claimIds = claims.map(claim => claim.id);
      for (let offset = 0; offset < claimIds.length && active; offset += 500) {
        rows.push(...await getClaimTreatments(claimIds.slice(offset, offset + 500)));
      }
      if (active) setClaimLinkedTreatmentRows(rows);
    })().catch(error => {
      console.error('Could not load claim-linked treatment records:', error);
      if (active) setClaimLinkedTreatmentRows([]);
    });
    return () => { active = false; };
  }, [activeTab, claims, canViewInsuranceClaims, getClaimTreatments]);


  const [doctorPayrollDrafts, setDoctorPayrollDrafts] = useState<Record<string, string>>({});
  const [doctorPayrollMethods, setDoctorPayrollMethods] = useState<Record<string, string>>({});
  const [doctorPayrollPurposes, setDoctorPayrollPurposes] = useState<Record<string, string>>({});
  const [doctorAdjustmentDrafts, setDoctorAdjustmentDrafts] = useState<Record<string,{kind:'fine'|'bonus';amount:string;reason:string}>>({});
  const [doctorSettingsDrafts, setDoctorSettingsDrafts] = useState<Record<string, { free: string; franchise: string; insurance: string; basis: 'receipts' | 'services'; freeSchedule: 'monthly'|'quarterly'; franchiseSchedule: 'monthly'|'quarterly'; insuranceSchedule: 'monthly'|'quarterly' }>>({});
  const [staffPayrollDrafts, setStaffPayrollDrafts] = useState<Record<string,string>>({});
  const [staffPayrollMethods, setStaffPayrollMethods] = useState<Record<string,string>>({});
  const [staffPayrollPurposes, setStaffPayrollPurposes] = useState<Record<string,string>>({});
  const [patientLookupError, setPatientLookupError] = useState('');

  // New Expense form state
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [expenseTitle, setExpenseTitle] = useState('');
  const [expenseCategory, setExpenseCategory] = useState('');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseMethod, setExpenseMethod] = useState('');
  const [expenseDesc, setExpenseDesc] = useState('');

  const expenseCategoryOptions = getOptionsFor('expenseCategory');
  const paymentMethodOptions = getOptionsFor('paymentMethod');
  const commissionPaymentMethods = paymentMethodOptions.map((option) => option.label);
  const canExportAccounting = hasPermission(currentUser, 'export_accounting') && canViewAccountingSummary;
  const canPrintPayments = hasPermission(currentUser, 'print_documents') && hasPermission(currentUser, 'print_payments') &&
    (hasPermission(currentUser, 'view_payments') || canViewAccountingSummary);
  const canPrintExpenses = hasPermission(currentUser, 'print_documents') && hasPermission(currentUser, 'print_expenses') && canViewExpenses;
  const canSettleDoctorCommissions = hasPermission(currentUser, 'settle_doctors');
  const canManageStaffPayroll = hasPermission(currentUser, 'create_payroll_payments');
  const canManageDoctorPayrollSettings = hasPermission(currentUser, 'edit_payroll');
  const canManagePayrollAdjustments = hasPermission(currentUser, 'manage_payroll_adjustments');

  // KPI Calculations
  const totalRevenue = paymentSummary.netRevenue + insuranceAccountingSummary.totalReceived;
  const totalExpenses = expenseSummary.totalAmount;
  const netProfit = totalRevenue - totalExpenses;
  const receiptTotalsByClaim = new Map(
    insuranceAccountingSummary.receiptTotalsByClaim.map(row => [row.claimId, row.received])
  );
  const getClaimOutstandingFromSummary = (claim: import('../types').InsuranceClaim) => {
    if (claim.submissionStatus !== 'submitted' ||
        !Number.isSafeInteger(claim.acceptedAmount) || claim.acceptedAmount < 0 ||
        !Number.isSafeInteger(claim.rejectedAmount) || claim.rejectedAmount < 0) return 0;
    const rejectedReceivable = claim.managerDecision === 'transfer_to_patient' || claim.managerDecision === 'discount'
      ? 0 : claim.rejectedAmount;
    const due = claim.acceptedAmount + rejectedReceivable;
    if (!Number.isSafeInteger(due) || due < 0) return 0;
    return Math.max(0, due - (receiptTotalsByClaim.get(claim.id) || 0));
  };
  useEffect(() => {
    if (!canViewFinancialBalance) {
      setTotalPatientDebt(null);
      return;
    }
    let active = true;
    setTotalPatientDebt(null);
    const today = toEnglishDigits(getCurrentJalaliDate());
    const month = today.slice(0, 7);
    getDashboardFinancialSummary({
      todayJalali: today,
      monthStart: month + '/01',
      monthEnd: month + '/31',
    }).then(summary => {
      if (active) setTotalPatientDebt(summary.todayDebt);
    }).catch(error => {
      console.error('Could not load the SQL patient debt summary:', error);
      if (active) setTotalPatientDebt(null);
    });
    return () => { active = false; };
  }, [canViewFinancialBalance, getDashboardFinancialSummary]);

  useEffect(() => {
    if (activeTab !== 'debtors' || !canViewFinancialBalance) {
      setDebtorPatients([]);
      setDebtorTotal(0);
      setDebtorHasMore(false);
      setDebtorLoading(false);
      setDebtorError('');
      return;
    }
    let active = true;
    setDebtorLoading(true);
    setDebtorError('');
    queryReportDebtors({
      limit: debtorPageSize,
      offset: (debtorPage - 1) * debtorPageSize,
    }).then(page => {
      if (!active) return;
      setDebtorPatients(page.records);
      setDebtorTotal(page.total);
      setDebtorHasMore(page.hasMore);
    }).catch(error => {
      console.error('Could not load accounting debtor page:', error);
      if (active) {
        setDebtorPatients([]);
        setDebtorTotal(0);
        setDebtorHasMore(false);
        setDebtorError(error instanceof Error ? error.message : 'دریافت فهرست بدهکاران ناموفق بود.');
      }
    }).finally(() => {
      if (active) setDebtorLoading(false);
    });
    return () => { active = false; };
  }, [activeTab, canViewFinancialBalance, debtorPage, queryReportDebtors]);
  const totalInsuranceReceivable = insuranceAccountingSummary.totalOutstanding;
  const activeInsuranceReceivable = insuranceAccountingSummary.activeOutstanding;
  const closedInsuranceReceivable = insuranceAccountingSummary.closedOutstanding;

  // Doctors
  const doctors = staffList.filter((s) => s.role === 'doctor');

  // Patient lookup handler (Section 12.1)
  const handlePatientLookup = async () => {
    if (!canViewPatientAccount) {
      setPatientLookupError('برای مشاهده گردش حساب بیمار، مجوز «مشاهده مانده مالی» لازم است.');
      return;
    }
    setPatientLookupError('');
    if (!patientLookupQuery.trim()) {
      setActivePatient(null);
      setActiveTab('summary');
      setPatientLookupError('لطفاً شماره پرونده یا کد ملی را وارد کنید.');
      return;
    }
    try {
      const result = await queryPatients({ query: patientLookupQuery.trim(), limit: 2, offset: 0 });
      if (result.total === 1 && result.records.length === 1) {
        setActivePatient(result.records[0]);
        setActiveTab('patient_account');
      } else {
        setActivePatient(null);
        setActiveTab('summary');
        setPatientLookupError(result.total > 1
          ? 'چند پرونده با این عبارت پیدا شد. لطفاً شماره پرونده یا کد ملی کامل را وارد کنید.'
          : 'بیماری با مشخصات واردشده یافت نشد.');
      }
    } catch (error) {
      setActivePatient(null);
      setActiveTab('summary');
      setPatientLookupError(error instanceof Error ? error.message : 'جستجوی پرونده بیمار ناموفق بود.');
    }
  };

  const handleClearPatient = () => {
    setActivePatient(null);
    setPatientLookupQuery('');
    setPatientLookupError('');
    setActiveTab('summary');
  };

  const handleAddExpenseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseRialInput(expenseAmount);
    if (!amount || amount <= 0) {
      alert('لطفاً مبلغ هزینه را وارد کنید.');
      return;
    }
    if (!expenseCategory || !expenseMethod) {
      alert('انتخاب سرفصل و روش پرداخت هزینه الزامی است.');
      return;
    }
    const recordedExpense = addExpense({
      dateJalali: getCurrentJalaliDate(),
      category: expenseCategory,
      amount,
      method: expenseMethod,
      description: expenseDesc || expenseTitle,
    });
    if (!recordedExpense) {
      alert('ثبت هزینه انجام نشد؛ مبلغ، اطلاعات هزینه و وضعیت روز کاری را بررسی کنید.');
      return;
    }
    alert('هزینه با موفقیت در سرفصل حسابداری ثبت گردید.');
    setIsExpenseModalOpen(false);
    setExpenseTitle('');
    setExpenseAmount('');
    setExpenseCategory('');
    setExpenseDesc('');
  };

  const handleExportAccounting = async () => {
    setIsExportingAccounting(true);
    let exportPayments: import('../types').PaymentRecord[] = [];
    let exportInsuranceReceipts: import('../types').InsuranceReceiptRecord[] = [];
    let exportExpenseRows: import('../types').ExpenseRecord[] = [];
    let exportPatientBalances: import('../types').Patient[] = [];
    try {
      exportPayments = await collectPages(offset => queryPayments({ limit: 200, offset }));
      if (canViewExpenses) {
        exportExpenseRows = await collectPages(offset => queryExpenses({ limit: 200, offset, sort: 'asc' }));
      }
      exportInsuranceReceipts = await collectPages(offset => queryInsuranceReceipts({ limit: 200, offset, sort: 'asc' }));
      if (canViewFinancialBalance) {
        exportPatientBalances = await collectPages(offset => queryPatients({ includeInactive: false, limit: 100, offset }));
        exportPatientBalances = exportPatientBalances.filter(patient => patient.balance !== 0);
      }
    } catch (error) {
      console.error('Could not load payment records for accounting export:', error);
      alert('دریافت کامل پرداخت‌ها برای خروجی انجام نشد. لطفاً دوباره تلاش کنید.');
      setIsExportingAccounting(false);
      return;
    }
    const cell = (value: unknown) => '"' + (value == null ? '' : String(value)).replace(/"/g, '""') + '"';
    const rows: unknown[][] = [
      ['نوع سند', 'شماره/شناسه', 'تاریخ', 'شماره پرونده', 'نام بیمار/طرف حساب', 'شرح', 'مبلغ (ریال)', 'روش پرداخت', 'ثبت‌کننده'],
      ...exportPayments.map(payment => ['دریافت', payment.receiptNumber, payment.dateJalali, payment.fileNumber, payment.patientName, payment.notes || '', payment.netAmount, payment.paymentMethod, payment.createdBy]),
      ...exportExpenseRows.map(expense => ['هزینه', expense.id, expense.dateJalali, '', '', expense.category + ' · ' + expense.description, expense.amount, expense.method, expense.createdBy]),
      ...exportInsuranceReceipts.map(receipt => ['دریافت بیمه', receipt.id, receipt.dateJalali, receipt.fileNumber, receipt.patientName, receipt.insurerName, receipt.amount, receipt.method, receipt.createdBy]),
      ...exportPatientBalances.map(patient => [
        'مانده بیمار', patient.fileNumber, '', patient.fileNumber, patient.firstName + ' ' + patient.lastName,
        patient.balance > 0 ? 'بدهکار' : 'بستانکار', patient.balance, '', '',
      ]),
      ...claims.map(claim => ['مطالبه بیمه', claim.id, claim.submissionDateJalali || '', claim.fileNumber, claim.patientName,
        claim.serviceName + ' · ' + claim.status, claim.expectedInsuranceAmount ?? claim.claimedAmount, '', '']),
    ];
    if (rows.length === 1) {
      alert('اطلاعات قابل خروجی در بخش‌های مجاز این حساب وجود ندارد.');
      return;
    }
    const csv = '\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'clinic-accounting-' + getCurrentJalaliDate().replaceAll('/', '') + '.csv';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setIsExportingAccounting(false);
  };

  const todayInstallmentDate = normalizeJalaliDateKey(getCurrentJalaliDate());
  const activeInstallmentPlans = installmentPlans.filter((plan) => plan.status === 'active');
  const getPlanOutstanding = (plan: typeof installmentPlans[number]) => plan.installments.reduce(
    (sum, item) => sum + Math.max(0, item.amount - item.paidAmount), 0
  );
  const totalInstallmentOutstanding = activeInstallmentPlans.reduce((sum, plan) => sum + getPlanOutstanding(plan), 0);
  const totalActiveInstallmentPrincipal = activeInstallmentPlans.reduce((sum, plan) => sum + plan.totalAmount, 0);
  const overdueInstallments = activeInstallmentPlans.flatMap((plan) => {
    const patient = getPatientByFileNumber(plan.fileNumber);
    return plan.installments
      .filter((item) => normalizeJalaliDateKey(item.dueDateJalali) < todayInstallmentDate && item.amount > item.paidAmount)
      .map((item) => ({
        ...item,
        planId: plan.id,
        planNumber: plan.planNumber,
        fileNumber: plan.fileNumber,
        patientName: plan.patientName,
        organizationName: patient?.organizationName?.trim() || 'بدون سازمان',
        remaining: Math.max(0, item.amount - item.paidAmount),
      }));
  }).sort((a, b) => normalizeJalaliDateKey(a.dueDateJalali).localeCompare(normalizeJalaliDateKey(b.dueDateJalali)));
  const totalOverdueInstallmentAmount = overdueInstallments.reduce((sum, item) => sum + item.remaining, 0);
  const organizationInstallmentStats = (() => {
    const groups = new Map<string, { organizationName: string; planCount: number; patientFiles: Set<number>; outstanding: number; overdueCount: number; overdueAmount: number }>();
    activeInstallmentPlans.forEach((plan) => {
      const patient = getPatientByFileNumber(plan.fileNumber);
      const organizationName = patient?.organizationName?.trim() || 'بدون سازمان';
      const current = groups.get(organizationName) || { organizationName, planCount: 0, patientFiles: new Set<number>(), outstanding: 0, overdueCount: 0, overdueAmount: 0 };
      current.planCount += 1;
      current.patientFiles.add(plan.fileNumber);
      current.outstanding += getPlanOutstanding(plan);
      plan.installments.forEach((item) => {
        if (normalizeJalaliDateKey(item.dueDateJalali) < todayInstallmentDate && item.amount > item.paidAmount) {
          current.overdueCount += 1;
          current.overdueAmount += Math.max(0, item.amount - item.paidAmount);
        }
      });
      groups.set(organizationName, current);
    });
    return [...groups.values()].map(({ patientFiles, ...item }) => ({ ...item, patientCount: patientFiles.size }))
      .sort((a, b) => b.outstanding - a.outstanding);
  })();


  return (
    <div className="space-y-4">
      {/* Top Header & Patient Lookup (Section 12.1) */}
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-[#F4F3F8]">حسابداری و مدیریت مالی مطب</h2>
          <p className="text-xs text-[#B9B8C8]">
            صندوق، گزارش درآمد و هزینه‌ها، فهرست بدهکاران و تسویه کارانه درصدی پزشکان
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canExportAccounting && <button type="button" onClick={handleExportAccounting} className="h-10 px-3 rounded-xl border border-[#3D4050] bg-[#2B2D39] text-[#D8D7E1] hover:bg-[#343644] text-xs font-bold flex items-center gap-1.5">
            <Download size={14} /> خروجی حسابداری
          </button>}
          {canViewPatientAccount && <>
            <input
              type="text"
              value={patientLookupQuery}
              onChange={(e) => { setPatientLookupQuery(e.target.value); setActivePatient(null); setActiveTab('summary'); setPatientLookupError(''); }}
              onKeyDown={(e) => e.key === 'Enter' && handlePatientLookup()}
              placeholder="شماره پرونده یا کد ملی بیمار..."
              className="w-full sm:w-[240px] h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
            />
            <button
              type="button"
              onClick={handlePatientLookup}
              className="h-10 px-4 bg-[#59A7F5] hover:bg-[#4B96E2] text-white text-xs font-semibold rounded-xl shrink-0 cursor-pointer"
            >
              جستجوی حساب بیمار
            </button>
          </>}
        </div>
      </div>

      {patientLookupError && (
        <div className="p-3 rounded-xl bg-[#EF5B6B]/15 border border-[#EF5B6B]/40 text-[#EF5B6B] text-xs">
          {patientLookupError}
        </div>
      )}

      {/* Patient Summary if loaded (Rule 12.3) */}
      {activePatient && canViewPatientAccount && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4 flex items-center justify-between">
          <div className="flex items-center gap-3 text-xs">
            <span className="font-bold text-[#F4F3F8] text-sm">{activePatient.firstName} {activePatient.lastName}</span>
            <span className="text-[#85869A]">پرونده {toPersianDigits(activePatient.fileNumber)}</span>
            <span className={`font-semibold tabular-nums ${activePatient.balance > 0 ? 'text-[#EF5B6B]' : 'text-[#2EC4A6]'}`}>
              مانده حساب: {formatRial(activePatient.balance)} ریال
            </span>
          </div>
          <button
            onClick={handleClearPatient}
            className="text-xs text-[#B9B8C8] hover:text-[#F4F3F8] bg-[#2B2D39] px-3 py-1.5 rounded-lg border border-[#3D4050] flex items-center gap-1"
          >
            <RotateCcw size={12} />
            <span>تغییر پرونده / بازگشت به نمای کل</span>
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex items-center gap-2 border-b border-[#30323E] pb-2 text-xs font-medium">
        {canViewAccountingSummary && <button
          onClick={() => setActiveTab('summary')}
          className={`px-4 py-2 rounded-xl transition-colors ${
            activeTab === 'summary' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          خلاصه شاخص‌های مالی
        </button>}

        {activePatient && canViewPatientAccount && (
          <button
            onClick={() => setActiveTab('patient_account')}
            className={`px-4 py-2 rounded-xl transition-colors ${
              activeTab === 'patient_account' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
            }`}
          >
            تراکنش‌های پرونده {activePatient.firstName}
          </button>
        )}

        {canOpenExpenses && <button
          onClick={() => setActiveTab('expenses')}
          className={`px-4 py-2 rounded-xl transition-colors ${
            activeTab === 'expenses' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          {canViewExpenses ? `هزینه‌های مطب (${toPersianDigits(expenseTotal)})` : 'ثبت هزینه'}
        </button>}

        {canViewFinancialBalance && <button
          onClick={() => { setDebtorPage(1); setActiveTab('debtors'); }}
          className={`px-4 py-2 rounded-xl transition-colors ${
            activeTab === 'debtors' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          فهرست بدهکاران ({toPersianDigits(debtorTotal)})
        </button>}

        {canViewPayroll && <button
          onClick={() => setActiveTab('settlements')}
          className={`px-4 py-2 rounded-xl transition-colors ${
            activeTab === 'settlements' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          حقوق و دستمزد
        </button>}

        {canViewInsuranceClaims && <button
          onClick={() => setActiveTab('claims')}
          className={`px-4 py-2 rounded-xl transition-colors ${
            activeTab === 'claims' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          مطالبات شرکت‌های بیمه
        </button>}

        {canSeeInstallmentDashboard && (
          <button
            onClick={() => setActiveTab('installments')}
            className={`px-4 py-2 rounded-xl transition-colors ${
              activeTab === 'installments' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
            }`}
          >
            طرح‌ها و اقساط
          </button>
        )}
      </div>

      {/* TAB 1: SUMMARY */}
      {activeTab === 'summary' && canViewAccountingSummary && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
            <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4">
              <span className="text-xs text-[#85869A]">مجموع دریافتی کل مطب</span>
              <div className="text-xl font-bold text-[#2EC4A6] mt-1 tabular-nums">
                {insuranceAccountingSummaryLoading ? 'در حال محاسبه...' : insuranceAccountingSummaryError ? 'خطا در دریافت وصول بیمه' : formatRial(totalRevenue) + ' ریال'}
              </div>
            </div>

            <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4">
              <span className="text-xs text-[#85869A]">مجموع هزینه‌های جاری</span>
              <div className="text-xl font-bold text-[#EF5B6B] mt-1 tabular-nums">
                {expenseSummaryLoading ? 'در حال محاسبه...' : expenseSummaryError ? 'خطا در دریافت' : formatRial(totalExpenses) + ' ریال'}
              </div>
            </div>

            <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4">
              <span className="text-xs text-[#85869A]">سود خالص عملیاتی</span>
              <div className="text-xl font-bold text-[#59A7F5] mt-1 tabular-nums">
                {insuranceAccountingSummaryLoading || expenseSummaryLoading ? 'در حال محاسبه...' : insuranceAccountingSummaryError || expenseSummaryError ? 'محاسبه ناموفق' : formatRial(netProfit) + ' ریال'}
              </div>
            </div>

            {canViewFinancialBalance && <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4">
              <span className="text-xs text-[#85869A]">طلب از بیماران (بدهکاران)</span>
              <div className="text-xl font-bold text-[#F5B544] mt-1 tabular-nums">
                {totalPatientDebt === null ? 'در حال دریافت...' : formatRial(totalPatientDebt) + ' ریال'}
              </div>
            </div>}
          </div>

          <div className="print-surface accounting-journal-print-surface bg-[#242631] border border-[#3D4050] rounded-2xl p-5">
            <div className="flex items-center justify-between pb-3 border-b border-[#30323E] mb-3">
              <h3 className="text-sm font-bold text-[#F4F3F8]">آخرین فیش‌های دریافتی صندوق و پوز</h3>
              {canPrintPayments && <button type="button" onClick={() => printElement('.accounting-journal-print-surface')} className="no-print text-xs text-[#B9B8C8] hover:text-[#F4F3F8] flex items-center gap-1">
                <Printer size={13} />
                <span>چاپ دفتر روزنامه</span>
              </button>}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead>
                  <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                    <th className="py-2.5">رسید</th>
                    <th className="py-2.5">بیمار</th>
                    <th className="py-2.5">تاریخ</th>
                    <th className="py-2.5">روش و درگاه</th>
                    <th className="py-2.5">مبلغ (ریال)</th>
                    <th className="py-2.5">ثبت‌کننده</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#30323E]/50">
                  {latestAccountPayments.map((p) => (
                    <tr key={p.id} className="hover:bg-[#2B2D39]/40">
                      <td className="py-3 font-semibold text-[#59A7F5] tabular-nums">{toPersianDigits(p.receiptNumber)}</td>
                      <td className="py-3 font-semibold text-[#F4F3F8]">{p.patientName}</td>
                      <td className="py-3 tabular-nums">{toPersianDigits(p.dateJalali)}</td>
                      <td className="py-3 text-[#B9B8C8]">{p.paymentMethod}</td>
                      <td className="py-3 text-[#2EC4A6] font-bold tabular-nums">{formatRial(p.netAmount)}</td>
                      <td className="py-3 text-[#85869A]">{p.createdBy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PATIENT ACCOUNT TRANSACTIONS (Rule 12.1) */}
      {activeTab === 'patient_account' && activePatient && canViewPatientAccount && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <h3 className="text-sm font-bold text-[#F4F3F8]">
              گردش حساب پرونده {activePatient.firstName} {activePatient.lastName} ({toPersianDigits(activePatient.fileNumber)})
            </h3>
            <span className="text-xs text-[#2EC4A6] font-bold">
              مانده جاری: {formatRial(activePatient.balance)} ریال
            </span>
          </div>

          <div className="overflow-x-auto text-xs" aria-busy={patientLedgerLoading}>
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                  <th className="py-2.5">تاریخ</th>
                  <th className="py-2.5">شرح عملیات</th>
                  <th className="py-2.5">بدهکار (هزینه درمان)</th>
                  <th className="py-2.5">بستانکار (پرداختی)</th>
                  <th className="py-2.5">پزشک معالج</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {patientLedgerTreatments
                  .filter((t) => t.serviceRole !== 'insurance_claim')
                  .map((t) => (
                    <tr key={t.id} className="hover:bg-[#2B2D39]/40">
                      <td className="py-2.5 tabular-nums">{toPersianDigits(t.dateJalali)}</td>
                      <td className="py-2.5 font-medium text-[#F4F3F8]">{t.serviceName} (دندان <ToothNumberDisplay toothNumber={t.toothNumber} notation={currentUser?.toothNumberDisplay || 'fdi'} />)</td>
                      <td className="py-2.5 text-[#EF5B6B] font-bold tabular-nums">{formatRial(t.netPayable)} ریال</td>
                      <td className="py-2.5 text-[#85869A]">—</td>
                      <td className="py-2.5 text-[#B9B8C8]">{t.doctorName}</td>
                    </tr>
                  ))}
                {patientLedgerPayments
                  .map((p) => (
                    <tr key={p.id} className="hover:bg-[#2B2D39]/40">
                      <td className="py-2.5 tabular-nums">{toPersianDigits(p.dateJalali)}</td>
                      <td className="py-2.5 font-medium text-[#2EC4A6]">پرداخت وجه ({p.paymentMethod}) - رسید {toPersianDigits(p.receiptNumber)}</td>
                      <td className="py-2.5 text-[#85869A]">—</td>
                      <td className="py-2.5 text-[#2EC4A6] font-bold tabular-nums">{formatRial(p.netAmount)} ریال</td>
                      <td className="py-2.5 text-[#B9B8C8]">—</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#30323E] pt-3 text-xs">
            <div className="text-[#85869A] space-y-1">
              <p>درمان: {toPersianDigits(patientLedgerTreatments.length)} از {toPersianDigits(patientLedgerTreatmentTotal)} · صفحه {toPersianDigits(patientLedgerTreatmentPage)}</p>
              <p>پرداخت: {toPersianDigits(patientLedgerPayments.length)} از {toPersianDigits(patientLedgerPaymentTotal)} · صفحه {toPersianDigits(patientLedgerPaymentPage)}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" disabled={patientLedgerTreatmentPage <= 1 || patientLedgerLoading}
                onClick={() => setPatientLedgerTreatmentPage(page => Math.max(1, page - 1))}
                className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">درمان قبلی</button>
              <button type="button" disabled={!patientLedgerTreatmentHasMore || patientLedgerLoading}
                onClick={() => setPatientLedgerTreatmentPage(page => page + 1)}
                className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">درمان بعدی</button>
              <button type="button" disabled={patientLedgerPaymentPage <= 1 || patientLedgerLoading}
                onClick={() => setPatientLedgerPaymentPage(page => Math.max(1, page - 1))}
                className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">پرداخت قبلی</button>
              <button type="button" disabled={!patientLedgerPaymentHasMore || patientLedgerLoading}
                onClick={() => setPatientLedgerPaymentPage(page => page + 1)}
                className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">
                {patientLedgerLoading ? 'در حال دریافت...' : 'پرداخت بعدی'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: EXPENSES */}
      {activeTab === 'expenses' && canOpenExpenses && (
        <div className="print-surface accounting-expenses-print-surface bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <h3 className="text-sm font-bold text-[#F4F3F8]">ثبت و فهرست هزینه‌های مطب</h3>
            <div className="no-print flex items-center gap-2">
            {canPrintExpenses && <button type="button" onClick={() => printElement('.accounting-expenses-print-surface')} className="h-9 rounded-xl border border-[#3D4050] bg-[#2B2D39] px-3 text-xs font-semibold text-[#D8D7E1] flex items-center gap-1.5">
              <Printer size={13} /> چاپ هزینه‌ها
            </button>}
            {canCreateExpenses && <button
              type="button"
              onClick={() => setIsExpenseModalOpen(true)}
              className="h-9 px-4 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] text-white text-xs font-bold flex items-center gap-1.5"
            >
              <Plus size={15} />
              <span>ثبت هزینه جدید</span>
            </button>}
            </div>
          </div>

          {canViewExpenses ? (
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-right">
                <thead>
                  <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                    <th className="py-2.5">تاریخ</th>
                    <th className="py-2.5">سرفصل و دسته هزینه</th>
                  <th className="py-2.5">شرح و جزئیات</th>
                  <th className="py-2.5">روش پرداخت</th>
                  <th className="py-2.5">مبلغ (ریال)</th>
                  <th className="py-2.5">ثبت‌کننده</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {expenseRows.map((e) => (
                  <tr key={e.id} className="hover:bg-[#2B2D39]/40">
                    <td className="py-3 tabular-nums">{toPersianDigits(e.dateJalali)}</td>
                    <td className="py-3 font-semibold text-[#59A7F5]">{e.category}</td>
                    <td className="py-3 text-[#F4F3F8]">{e.description}</td>
                    <td className="py-3 text-[#B9B8C8]">{e.method}</td>
                    <td className="py-3 font-bold text-[#EF5B6B] tabular-nums">{formatRial(e.amount)} ریال</td>
                    <td className="py-3 text-[#85869A]">{e.createdBy}</td>
                  </tr>
                ))}
                {expenseRows.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-[#85869A]">
                  {expenseLoading ? 'در حال دریافت هزینه‌ها...' : expenseError || 'هزینه‌ای ثبت نشده است.'}
                </td></tr>}
              </tbody>
            </table>
            </div>
          ) : <p className="rounded-xl border border-dashed border-[#3D4050] p-4 text-xs leading-6 text-[#85869A]">این حساب فقط مجوز ثبت هزینه دارد؛ فهرست و سوابق هزینه‌های قبلی برای آن قابل مشاهده نیست.</p>}
          {canViewExpenses && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#30323E] pt-3 text-xs text-[#85869A]">
            <span>{toPersianDigits(expenseRows.length)} مورد از {toPersianDigits(expenseTotal)} هزینه · صفحه {toPersianDigits(expensePage)}
              {expenseSummaryLoading ? ' · در حال محاسبه جمع کل' : expenseSummaryError ? ' · خطا در خلاصه کل' : ''}
            </span>
            <div className="flex items-center gap-2">
              <button type="button" disabled={expensePage <= 1 || expenseLoading}
                onClick={() => setExpensePage(page => Math.max(1, page - 1))}
                className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">قبلی</button>
              <button type="button" disabled={!expenseHasMore || expenseLoading}
                onClick={() => setExpensePage(page => page + 1)}
                className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">
                {expenseLoading ? 'در حال دریافت...' : 'بعدی'}
              </button>
            </div>
          </div>}
        </div>
      )}

      {/* TAB 4: DEBTORS */}
      {activeTab === 'debtors' && canViewFinancialBalance && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <h3 className="text-sm font-bold text-[#F4F3F8]">فهرست بیماران دارای بدهی معوق</h3>
            <span className="text-xs text-[#EF5B6B] font-bold">
              مجموع مطالبات از بیماران: {totalPatientDebt === null ? 'در حال دریافت...' : formatRial(totalPatientDebt) + ' ریال'}
            </span>
          </div>

          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                  <th className="py-2.5">شماره پرونده</th>
                  <th className="py-2.5">نام و نام خانوادگی بیمار</th>
                  <th className="py-2.5">تلفن همراه</th>
                  <th className="py-2.5">پزشک معالج</th>
                  <th className="py-2.5">آخرین مراجعه</th>
                  <th className="py-2.5">مبلغ بدهی (ریال)</th>
                  <th className="py-2.5 text-center">اقدام</th>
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
                    <td className="py-3 font-bold text-[#EF5B6B] tabular-nums">{formatRial(p.balance)} ریال</td>
                    <td className="py-3 text-center">
                      <button
                        onClick={() => {
                          setActivePatient(p);
                          setActiveTab('patient_account');
                        }}
                        className="px-2.5 py-1 rounded-md bg-[#59A7F5] hover:bg-[#4B96E2] text-white text-[11px] font-semibold"
                      >
                        مشاهده و تسویه
                      </button>
                    </td>
                  </tr>
                ))}
                {debtorPatients.length === 0 && <tr><td colSpan={7} className="py-6 text-center text-[#85869A]">{debtorLoading ? 'در حال دریافت فهرست بدهکاران...' : debtorError || 'پرونده بدهکار پیدا نشد.'}</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-[#30323E] pt-3 text-xs">
            <span className="text-[#85869A]">{toPersianDigits(debtorPatients.length)} پرونده در این صفحه از {toPersianDigits(debtorTotal)} · صفحه {toPersianDigits(debtorPage)}{debtorLoading ? ' · در حال دریافت...' : ''}</span>
            <div className="flex items-center gap-2">
              <button type="button" disabled={debtorPage <= 1 || debtorLoading} onClick={() => setDebtorPage(page => Math.max(1, page - 1))} className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">قبلی</button>
              <button type="button" disabled={!debtorHasMore || debtorLoading} onClick={() => setDebtorPage(page => page + 1)} className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">بعدی</button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: UNIFIED PAYROLL */}
      {activeTab === 'settlements' && canViewPayroll && (
        <div className="space-y-4">
          <section className="rounded-2xl border border-[#3D4050] bg-[#242631] p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#F4F3F8]">حقوق و دستمزد</h3>
            <label className="text-xs text-[#B9B8C8]">ماه فیش شمسی<input value={commissionMonth} onChange={(e)=>setCommissionMonth(e.target.value.replace(/[۰-۹]/g,(d)=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))))} className="mr-2 h-9 w-32 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-[#F4F3F8]" dir="ltr" /></label>
            <p className="text-xs text-[#85869A]">تاریخ پرداخت خودکار از تاریخ روز سیستم ثبت می‌شود. برای هر فرد فقط آخرین ماه دارای پرداخت یا ماه بلافاصله بعد از آن مجاز است؛ پس از شروع ماه بعد، برگشت به ماه‌های قبل ممکن نیست. چند پرداخت در یک ماه همگی در همان فیش می‌مانند.</p>
            {!selectedPayrollStaffId && <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">{staffList.map((person)=><button key={person.id} type="button" onClick={()=>{setSelectedPayrollStaffId(person.id);setPayrollSubTab(person.status==='active'?'calculation':'slips');}} className="group rounded-2xl border border-[#3D4050] bg-[#2B2D39] p-4 text-right hover:border-[#59A7F5] hover:bg-[#303342] transition-all"><span className="flex items-center justify-between"><b className="text-sm text-[#F4F3F8]">{person.fullName}</b><span className="flex items-center gap-1.5"><span className="text-[10px] rounded-full bg-[#59A7F5]/15 text-[#59A7F5] px-2 py-1">{person.role==='doctor'?'پزشک':'پرسنل'}</span>{person.status!=='active'&&<span className="text-[10px] rounded-full bg-[#85869A]/15 text-[#B9B8C8] px-2 py-1">غیرفعال</span>}</span></span><span className="block mt-2 text-xs text-[#85869A]">کد ملی: {toPersianDigits(person.nationalId||'—')}</span><span className="block mt-3 text-xs font-bold text-[#2EC4A6]">{person.status==='active'?'ورود به پرونده حقوقی':'مشاهده سوابق حقوقی'} ←</span></button>)}</div>}
            {selectedPayrollStaffId && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#3D4050] bg-[#2B2D39] p-3"><div><b className="text-sm text-[#F4F3F8]">{staffList.find((p)=>p.id===selectedPayrollStaffId)?.fullName}</b><p className="text-[11px] text-[#85869A]">پرونده اختصاصی حقوق و دستمزد</p></div><div className="flex gap-2"><button type="button" onClick={()=>setPayrollSubTab('calculation')} className={`rounded-lg px-3 py-2 text-xs ${payrollSubTab==='calculation'?'bg-[#8B5CF6] text-white':'bg-[#343644] text-[#B9B8C8]'}`}>محاسبه حقوق</button><button type="button" onClick={()=>setPayrollSubTab('slips')} className={`rounded-lg px-3 py-2 text-xs ${payrollSubTab==='slips'?'bg-[#8B5CF6] text-white':'bg-[#343644] text-[#B9B8C8]'}`}>فیش‌های حقوقی</button><button type="button" onClick={()=>setSelectedPayrollStaffId(null)} className="rounded-lg px-3 py-2 text-xs bg-[#343644] text-[#B9B8C8]">بازگشت به فهرست</button></div></div>}
            {doctors.filter((doctor)=>doctor.id===selectedPayrollStaffId && payrollSubTab==='calculation').map((doctor)=>{
              const currentRates=doctor.doctorCommissionRates||{free:doctor.doctorCommissionRate??DEFAULT_DOCTOR_COMMISSION_RATE,franchise:doctor.doctorCommissionRate??DEFAULT_DOCTOR_COMMISSION_RATE,insurance:doctor.doctorCommissionRate??DEFAULT_DOCTOR_COMMISSION_RATE};
              const historicalSettings=[...(doctor.doctorCommissionRateHistory||[])].filter((entry)=>entry.effectiveFrom<=commissionMonth).sort((left,right)=>left.effectiveFrom.localeCompare(right.effectiveFrom)).at(-1);
              const baseRates=historicalSettings?.rates||currentRates;
              const settings=doctorSettingsDrafts[doctor.id]||{free:String(baseRates.free),franchise:String(baseRates.franchise),insurance:String(baseRates.insurance),basis:historicalSettings?.insuranceBasis||doctor.insuranceCommissionBasis||'receipts',freeSchedule:historicalSettings?.schedules.free||doctor.doctorCommissionSchedules?.free||'monthly',franchiseSchedule:historicalSettings?.schedules.franchise||doctor.doctorCommissionSchedules?.franchise||'monthly',insuranceSchedule:historicalSettings?.schedules.insurance||doctor.doctorCommissionSchedules?.insurance||'quarterly'};
              const [year,mon]=commissionMonth.split('/').map(Number);const quarter=year+'-Q'+Math.ceil(mon/3);
              const emptyPayrollMonth={freeBase:0,freeDiscount:0,franchiseBase:0,franchiseDiscount:0,insuranceServiceBase:0,insuranceServiceDiscount:0,insuranceReceiptBase:0,insuranceWriteOff:0};
              const payrollMonths=new Map(payrollDoctorMonthlyTotals.map(item=>[item.month,item]));
              const currentPayrollMonth=payrollMonths.get(commissionMonth)||emptyPayrollMonth;
              const monthRows=payrollDoctorTreatmentRows.filter((t)=>t.doctorId===doctor.id&&t.serviceRole!=='insurance_claim'&&isJalaliMonth(t.dateJalali,commissionMonth));
              const freeRows=monthRows.filter((t)=>!t.insurerId&&!t.franchiseAmount&&!t.insuranceShare);
              const franchiseRows=monthRows.filter((t)=>(t.franchiseAmount||0)>0);
              const insuranceRows=monthRows.filter((t)=>(t.insuranceShare||0)>0);
              const freeBase=currentPayrollMonth.freeBase;
              const franchiseBase=currentPayrollMonth.franchiseBase;
              const insuranceBase=settings.basis==='receipts'?currentPayrollMonth.insuranceReceiptBase:currentPayrollMonth.insuranceServiceBase;
              const monthOrdinal=(key:string)=>{const [y,m]=key.split('/').map(Number);return y*12+m-1;};
              const monthFromOrdinal=(ordinal:number)=>Math.floor(ordinal/12)+'/'+String(ordinal%12+1).padStart(2,'0');
              const relevantMonths=[doctor.startDateJalali,...payrollDoctorMonthlyTotals.map((item)=>item.month+'/01')].map((value)=>toEnglishDigits(value).slice(0,7)).filter((value)=>/^\d{4}\/(0[1-9]|1[0-2])$/.test(value));
              const firstOrdinal=relevantMonths.length?Math.min(...relevantMonths.map(monthOrdinal)):monthOrdinal(commissionMonth);
              const lastOrdinal=monthOrdinal(commissionMonth);
              const accruedToDate={free:0,franchise:0,insurance:0};
              for(let ordinal=firstOrdinal;ordinal<=lastOrdinal;ordinal++){
                const key=monthFromOrdinal(ordinal);
                const history=[...(doctor.doctorCommissionRateHistory||[])].filter((entry)=>entry.effectiveFrom<=key).sort((left,right)=>left.effectiveFrom.localeCompare(right.effectiveFrom)).at(-1);
                const monthRates=key===commissionMonth?{free:Number(settings.free),franchise:Number(settings.franchise),insurance:Number(settings.insurance)}:history?.rates||currentRates;
                const basis=key===commissionMonth?settings.basis:history?.insuranceBasis||doctor.insuranceCommissionBasis||'receipts';
                const monthlyTotals=payrollMonths.get(key)||emptyPayrollMonth;
                const freeBaseMonth=monthlyTotals.freeBase;
                const franchiseBaseMonth=monthlyTotals.franchiseBase;
                const insuranceBaseMonth=basis==='receipts'?monthlyTotals.insuranceReceiptBase:monthlyTotals.insuranceServiceBase;
                const insuranceDiscountMonth=monthlyTotals.insuranceServiceDiscount;
                const insuranceWriteOffMonth=basis==='receipts'?monthlyTotals.insuranceWriteOff:0;
                accruedToDate.free+=Math.max(0,Math.round(freeBaseMonth*monthRates.free/100)-monthlyTotals.freeDiscount);
                accruedToDate.franchise+=Math.max(0,Math.round(franchiseBaseMonth*monthRates.franchise/100)-monthlyTotals.franchiseDiscount);
                accruedToDate.insurance+=Math.round(insuranceBaseMonth*monthRates.insurance/100)-insuranceDiscountMonth-insuranceWriteOffMonth;
                const monthlyAdjustments=(doctor.payrollAdjustments||[]).filter((item)=>toEnglishDigits(item.dateJalali).startsWith(key));
                const additions=monthlyAdjustments.filter((item)=>item.direction==='addition').reduce((sum,item)=>sum+item.amount,0);
                const deductions=monthlyAdjustments.filter((item)=>item.direction==='deduction'&&item.deductFromSalary).reduce((sum,item)=>sum+item.amount,0);
                accruedToDate.free=Math.max(0,accruedToDate.free+additions-deductions);
              }
              const paid=doctorPayrollPayments.filter((p)=>p.doctorId===doctor.id&&p.periodKey===commissionMonth);
              const paymentsToDate=doctorPayrollPayments.filter((p)=>p.doctorId===doctor.id&&p.periodKey<=commissionMonth);
              const legacyPaidToDate=doctorCommissionPayments.filter((p)=>p.doctorId===doctor.id);
              const paidBucket=(bucket:'free'|'franchise'|'insurance')=>paid.reduce((s,p)=>s+p.allocations.filter((x)=>x.bucket===bucket).reduce((v,x)=>v+x.amount,0),0);
              const paidBucketToDate=(bucket:'free'|'franchise'|'insurance')=>paymentsToDate.reduce((s,p)=>s+p.allocations.filter((x)=>x.bucket===bucket).reduce((v,x)=>v+x.amount,0),0)+legacyPaidToDate.filter((p)=>bucket==='free'?p.periodType==='patient_month':bucket==='insurance'?p.periodType==='insurance_quarter':false).filter((p)=>p.periodType==='patient_month'?p.periodKey<=commissionMonth:(()=>{const [y,q]=p.periodKey.split('-Q').map(Number);return y+'/'+String(q*3).padStart(2,'0')<=commissionMonth;})()).reduce((s,p)=>s+p.amount,0);
              const due={free:Math.max(0,accruedToDate.free-paidBucketToDate('free')),franchise:Math.max(0,accruedToDate.franchise-paidBucketToDate('franchise')),insurance:Math.max(0,accruedToDate.insurance-paidBucketToDate('insurance'))};
              const currentDiscounts={free:currentPayrollMonth.freeDiscount,franchise:currentPayrollMonth.franchiseDiscount,insurance:currentPayrollMonth.insuranceServiceDiscount};
              const currentInsuranceWriteOff=settings.basis==='receipts'?currentPayrollMonth.insuranceWriteOff:0;
              const currentAdjustments=(doctor.payrollAdjustments||[]).filter((item)=>toEnglishDigits(item.dateJalali).startsWith(commissionMonth));
              const currentAdjustmentNet=currentAdjustments.filter((item)=>item.direction==='addition').reduce((sum,item)=>sum+item.amount,0)-currentAdjustments.filter((item)=>item.direction==='deduction'&&item.deductFromSalary).reduce((sum,item)=>sum+item.amount,0);
              const currentAccrued={free:Math.max(0,Math.round(freeBase*Number(settings.free)/100)-currentDiscounts.free+currentAdjustmentNet),franchise:Math.max(0,Math.round(franchiseBase*Number(settings.franchise)/100)-currentDiscounts.franchise),insurance:Math.max(0,Math.round(insuranceBase*Number(settings.insurance)/100)-currentDiscounts.insurance-currentInsuranceWriteOff)};
              const carry={free:Math.max(0,due.free-Math.max(0,currentAccrued.free-paidBucket('free'))),franchise:Math.max(0,due.franchise-Math.max(0,currentAccrued.franchise-paidBucket('franchise'))),insurance:Math.max(0,due.insurance-Math.max(0,currentAccrued.insurance-paidBucket('insurance')))};
              const draft=(bucket:'free'|'franchise'|'insurance')=>doctorPayrollDrafts[doctor.id+':'+bucket]||'';
              const saveSettings=()=>{const next={free:Number(settings.free),franchise:Number(settings.franchise),insurance:Number(settings.insurance)};if(Object.values(next).some((v)=>!Number.isInteger(v)||v<0||v>100)){alert('درصدها باید بین صفر تا صد باشند.');return;}if(!updateStaff(doctor.id,{doctorCommissionRates:next,doctorCommissionRate:next.free,insuranceCommissionBasis:settings.basis,doctorCommissionSchedules:{free:settings.freeSchedule,franchise:settings.franchiseSchedule,insurance:settings.insuranceSchedule}})){alert('ذخیره درصدها انجام نشد.');}};
              const savePayment=()=>{if(payrollSourceLoading||payrollSourceError){alert(payrollSourceError?'دریافت اطلاعات محاسبه کارانه ناموفق بود؛ ثبت پرداخت تا رفع خطا متوقف شد.':'اطلاعات کارانه هنوز در حال دریافت است.');return;}const allocations=(['free','franchise','insurance'] as const).map((bucket)=>({bucket,amount:parseRialInput(draft(bucket))})).filter((x)=>x.amount>0);if(!allocations.length||allocations.some((x)=>x.amount>due[x.bucket])){alert('مبلغ هر سهم باید مثبت و حداکثر برابر مانده همان سهم باشد.');return;}const method=doctorPayrollMethods[doctor.id]||commissionPaymentMethods[0]||'';const purpose=(doctorPayrollPurposes[doctor.id]||'').trim();if(!purpose||!method){alert('روش پرداخت و شرح پرداخت الزامی است.');return;}if(!addDoctorPayrollPayment(doctor.id,commissionMonth,allocations,method,purpose)){alert('پرداخت ثبت نشد؛ ترتیب ماه‌ها، مجوز و روز کاری را بررسی کنید.');return;}setDoctorPayrollDrafts((p)=>({...p,[doctor.id+':free']:'',[doctor.id+':franchise']:'',[doctor.id+':insurance']:''}));setDoctorPayrollPurposes((p)=>({...p,[doctor.id]:''}));};
              return <article key={doctor.id} className="rounded-xl border border-[#3D4050] bg-[#2B2D39] p-4 space-y-3">
                <h4 className="font-bold text-[#F4F3F8]">{doctor.fullName}</h4>
                {payrollSourceError && <p role="alert" className="rounded-lg border border-[#EF5B6B]/40 bg-[#EF5B6B]/10 p-3 text-xs text-[#F4B3BA]">دریافت خلاصه ماهانه کارانه یا ریز اطلاعات ناموفق بود؛ تا دریافت مجدد اطلاعات، ثبت پرداخت غیرفعال است.</p>}
                {payrollSourceLoading && <p className="text-xs text-[#85869A]">در حال دریافت خلاصه ماهانه و صفحه جزئیات...</p>}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">{(['free','franchise','insurance'] as const).map((bucket)=><label key={bucket} className="text-xs text-[#B9B8C8]">{bucket==='free'?'درصد خدمات آزاد':bucket==='franchise'?'درصد فرانشیز':'درصد سهم بیمه'}<input type="number" min="0" max="100" disabled={!canManageDoctorPayrollSettings} value={settings[bucket]} onChange={(e)=>setDoctorSettingsDrafts((p)=>({...p,[doctor.id]:{...settings,[bucket]:e.target.value}}))} className="mt-1 h-9 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-[#F4F3F8]" /></label>)}</div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">{(['freeSchedule','franchiseSchedule','insuranceSchedule'] as const).map((key)=><label key={key} className="text-xs text-[#B9B8C8]">{key==='freeSchedule'?'دوره خدمات آزاد':key==='franchiseSchedule'?'دوره فرانشیز':'دوره سهم بیمه'}<select disabled={!canManageDoctorPayrollSettings} value={settings[key]} onChange={(e)=>setDoctorSettingsDrafts((p)=>({...p,[doctor.id]:{...settings,[key]:e.target.value as 'monthly'|'quarterly'}}))} className="mt-1 h-9 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-[#F4F3F8]"><option value="monthly">ماهانه</option><option value="quarterly">هر سه ماه</option></select></label>)}</div>
                <label className="text-xs text-[#B9B8C8]">مبنای کارانه بیمه<select disabled={!canManageDoctorPayrollSettings} value={settings.basis} onChange={(e)=>setDoctorSettingsDrafts((p)=>({...p,[doctor.id]:{...settings,basis:e.target.value as 'receipts'|'services'}}))} className="mr-2 h-9 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-[#F4F3F8]"><option value="receipts">بر اساس وصول واقعی بیمه</option><option value="services">بر اساس خدمات انجام‌شده</option></select></label>
                {canManageDoctorPayrollSettings&&<button type="button" onClick={saveSettings} className="h-9 rounded-lg bg-[#59A7F5] px-4 text-xs font-bold text-white">ذخیره درصدها</button>}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">{(['free','franchise','insurance'] as const).map((bucket)=><div key={bucket} className="rounded-lg bg-[#171821] p-3"><span className="text-[#85869A]">{bucket==='free'?'خدمات آزاد':bucket==='franchise'?'فرانشیز':'سهم بیمه'}</span><b className="block text-[#F4F3F8]">{formatRial(bucket==='free'?freeBase:bucket==='franchise'?franchiseBase:insuranceBase)} ریال</b><small className="block text-[#F5B544]">تخفیف کامل این سهم: {formatRial(currentDiscounts[bucket])} ریال</small><small className="block text-[#2EC4A6]">کارانه ماه پس از تخفیف: {formatRial(currentAccrued[bucket])} ریال</small><span className="block text-[#2EC4A6]">مانده کل: {formatRial(due[bucket])} ریال</span><small className="block text-[#F5B544]">انتقالی از قبل: {formatRial(carry[bucket])} ریال</small><small className="block text-[#85869A]">پرداخت این ماه: {formatRial(paidBucket(bucket))} ریال</small></div>)}</div>
                {canSettleDoctorCommissions&&<div className="space-y-2 rounded-lg border border-[#3D4050] p-3"><h5 className="text-xs font-bold text-[#F4F3F8]">ثبت پرداخت · تاریخ سیستمی {toPersianDigits(getCurrentJalaliDate())}</h5><div className="grid grid-cols-1 md:grid-cols-3 gap-2">{(['free','franchise','insurance'] as const).map((bucket)=><input key={bucket} value={draft(bucket)} onChange={(e)=>setDoctorPayrollDrafts((p)=>({...p,[doctor.id+':'+bucket]:formatCurrencyWithCommas(e.target.value)}))} placeholder={(bucket==='free'?'مبلغ آزاد':bucket==='franchise'?'مبلغ فرانشیز':'مبلغ بیمه')+' (ریال)'} className="h-9 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8]" />)}</div><div className="grid grid-cols-1 md:grid-cols-3 gap-2"><select value={doctorPayrollMethods[doctor.id]||commissionPaymentMethods[0]||''} onChange={(e)=>setDoctorPayrollMethods((p)=>({...p,[doctor.id]:e.target.value}))} className="h-9 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8]">{commissionPaymentMethods.map((m)=><option key={m} value={m}>{m}</option>)}</select><input value={doctorPayrollPurposes[doctor.id]||''} onChange={(e)=>setDoctorPayrollPurposes((p)=>({...p,[doctor.id]:e.target.value}))} placeholder="شرح پرداخت / بابت چه چیزی؟" className="h-9 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8] md:col-span-2" /></div><button type="button" onClick={savePayment} disabled={payrollSourceLoading||payrollSourceError} className="h-9 rounded-lg bg-[#2EC4A6] px-4 text-xs font-bold text-[#171821] disabled:opacity-40">ثبت پرداخت</button></div>}
                <div className="overflow-x-auto"><table className="w-full text-right text-xs"><thead><tr className="border-b border-[#3D4050] text-[#85869A]"><th className="py-2">تاریخ خدمت</th><th>بیمار</th><th>خدمت</th><th>نوع سهم</th><th>مبلغ مبنا</th><th>تخفیف</th></tr></thead><tbody>{[...freeRows.map((t)=>({...t,payBucket:'خدمات آزاد',base:t.grossAmount||t.patientShare||0})),...franchiseRows.map((t)=>({...t,payBucket:'فرانشیز',base:t.franchiseAmount||0})),...insuranceRows.filter((t)=>(t.insuranceShare||0)>0).map((t)=>({...t,payBucket:'سهم بیمه',base:t.insuranceShare||0}))].map((t)=><tr key={t.id} className="border-b border-[#30323E]"><td className="py-2">{toPersianDigits(t.dateJalali)}</td><td>{t.patientName}</td><td>{t.serviceName}</td><td>{t.payBucket}</td><td>{formatRial(t.base)}</td><td>{formatRial(t.discount||0)}</td></tr>)}</tbody></table></div>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#3D4050] pt-2 text-[11px] text-[#85869A]">
                  <span>جزئیات این ماه: {toPersianDigits(payrollDoctorTreatmentRows.length)} از {toPersianDigits(payrollDoctorTreatmentTotal)} · صفحه {toPersianDigits(payrollDoctorTreatmentPage)}</span>
                  <div className="flex items-center gap-2">
                    <button type="button" disabled={payrollDoctorTreatmentPage<=1}
                      onClick={()=>setPayrollDoctorTreatmentPage(page=>Math.max(1,page-1))}
                      className="rounded-lg bg-[#343644] px-2.5 py-1.5 disabled:opacity-40">قبلی</button>
                    <button type="button" disabled={!payrollDoctorTreatmentHasMore}
                      onClick={()=>setPayrollDoctorTreatmentPage(page=>page+1)}
                      className="rounded-lg bg-[#343644] px-2.5 py-1.5 disabled:opacity-40">بعدی</button>
                  </div>
                </div>
                {canManagePayrollAdjustments && <div className="space-y-2 rounded-lg border border-[#3D4050] p-3"><h5 className="text-xs font-bold text-[#F4F3F8]">جریمه و تشویقی پزشک</h5><div className="grid grid-cols-1 md:grid-cols-3 gap-2"><select value={doctorAdjustmentDrafts[doctor.id]?.kind||'fine'} onChange={(e)=>setDoctorAdjustmentDrafts((p)=>({...p,[doctor.id]:{kind:e.target.value as 'fine'|'bonus',amount:p[doctor.id]?.amount||'',reason:p[doctor.id]?.reason||''}}))} className="h-9 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8]"><option value="fine">جریمه</option><option value="bonus">تشویقی</option></select><input value={doctorAdjustmentDrafts[doctor.id]?.amount||''} onChange={(e)=>setDoctorAdjustmentDrafts((p)=>({...p,[doctor.id]:{kind:p[doctor.id]?.kind||'fine',amount:formatCurrencyWithCommas(e.target.value),reason:p[doctor.id]?.reason||''}}))} placeholder="مبلغ (ریال)" className="h-9 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8]"/><input value={doctorAdjustmentDrafts[doctor.id]?.reason||''} onChange={(e)=>setDoctorAdjustmentDrafts((p)=>({...p,[doctor.id]:{kind:p[doctor.id]?.kind||'fine',amount:p[doctor.id]?.amount||'',reason:e.target.value}}))} placeholder="دلیل" className="h-9 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8]"/></div>{canManagePayrollAdjustments&&<button type="button" onClick={()=>{const draft=doctorAdjustmentDrafts[doctor.id]||{kind:'fine' as const,amount:'',reason:''};const amount=parseRialInput(draft.amount);if(amount<=0||!draft.reason.trim()){alert('مبلغ و دلیل جریمه یا تشویقی الزامی است.');return;}if(!addPayrollAdjustment(doctor.id,{category:draft.kind,direction:draft.kind==='fine'?'deduction':'addition',dateJalali:getCurrentJalaliDate(),amount,reason:draft.reason.trim(),deductFromSalary:true})){alert('ثبت قلم حقوقی انجام نشد.');return;}setDoctorAdjustmentDrafts((p)=>({...p,[doctor.id]:{kind:'fine',amount:'',reason:''}}));}} className="h-9 rounded-lg bg-[#59A7F5] px-3 text-xs font-bold text-white">ثبت جریمه / تشویقی</button>}
                <div className="text-xs text-[#B9B8C8]">{(doctor.payrollAdjustments||[]).filter((item)=>toEnglishDigits(item.dateJalali).startsWith(commissionMonth)).map((item)=><p key={item.id}>{toPersianDigits(item.dateJalali)} · {item.direction==='addition'?'تشویقی':'جریمه'} · {item.reason} · {formatRial(item.amount)} ریال</p>)}</div></div>}
                <div className="overflow-x-auto"><table className="w-full text-right text-xs"><thead><tr className="border-b border-[#3D4050] text-[#85869A]"><th className="py-2">تاریخ</th><th>سهم‌ها و مبالغ</th><th>روش</th><th>شرح</th></tr></thead><tbody>{paid.map((p)=><tr key={p.id} className="border-b border-[#30323E]"><td className="py-2">{toPersianDigits(p.paidAtJalali)}</td><td>{p.allocations.map((x)=>(x.bucket==='free'?'آزاد':x.bucket==='franchise'?'فرانشیز':'بیمه')+' '+formatRial(x.amount)).join(' · ')}</td><td>{p.method}</td><td>{p.purpose}</td></tr>)}</tbody></table></div>
              </article>;
            })}
            {doctors.length===0&&<p className="text-center text-xs text-[#85869A]">پزشکی ثبت نشده است.</p>}
            {selectedPayrollStaffId && payrollSubTab==='slips' && (()=>{const person=staffList.find((item)=>item.id===selectedPayrollStaffId);if(!person)return null;const isDoctor=person.role==='doctor';const doctorSlips=[...doctorPayrollPayments.filter((item)=>item.doctorId===person.id).map((item)=>({...item,totalAmount:item.allocations.reduce((sum,allocation)=>sum+allocation.amount,0)})),...doctorCommissionPayments.filter((item)=>item.doctorId===person.id).map((item)=>({...item,totalAmount:item.amount,purpose:item.note||'کارانه ثبت‌شده در نسخه قبلی',method:item.method||'—'}))].sort((x,y)=>y.periodKey.localeCompare(x.periodKey));const staffSlips=person.payrollPayments||[];return <div className="rounded-xl border border-[#3D4050] bg-[#2B2D39] p-4 space-y-3"><h4 className="text-sm font-bold text-[#F4F3F8]">فیش‌های حقوقی {person.fullName}</h4><div className="overflow-x-auto"><table className="w-full text-right text-xs"><thead><tr className="border-b border-[#3D4050] text-[#85869A]"><th className="py-2">ماه فیش</th><th>تاریخ پرداخت</th><th>مبلغ پرداخت</th><th>روش</th><th>شرح</th></tr></thead><tbody>{isDoctor?doctorSlips.map((slip)=><tr key={slip.id} className="border-b border-[#3D4050]"><td className="py-3">{toPersianDigits(slip.periodKey)}</td><td>{toPersianDigits(slip.paidAtJalali)}</td><td>{formatRial(slip.totalAmount)} ریال</td><td>{slip.method}</td><td>{slip.purpose}</td></tr>):staffSlips.map((slip)=><tr key={slip.id} className="border-b border-[#3D4050]"><td className="py-3">{toPersianDigits(slip.periodKey)}</td><td>{toPersianDigits(slip.paidAtJalali)}</td><td>{formatRial(slip.amount)} ریال</td><td>{slip.method}</td><td>{slip.note||'—'}</td></tr>)}</tbody></table></div>{(isDoctor?doctorSlips.length:staffSlips.length)===0&&<p className="py-4 text-center text-xs text-[#85869A]">هنوز فیش یا پرداختی برای این فرد ثبت نشده است.</p>}</div>;})()}
            {['01','04','07','10'].includes(commissionMonth.slice(5,7)) && <p className="rounded-lg border border-[#F5B544]/20 p-3 text-xs text-[#F5B544]">یادآوری ابتدای فصل: مانده سهم بیمه پزشکان را بررسی کنید؛ تسویه اجباری نیست.</p>}
          </section>

          <section className="rounded-2xl border border-[#3D4050] bg-[#242631] p-5 space-y-3">
            <h4 className="text-sm font-bold text-[#F4F3F8]">حقوق سایر کارکنان</h4>
            <p className="text-xs text-[#85869A]">محاسبه حقوق ثابت، شیفتی، ساعتی و ثابت به‌همراه اضافه‌کاری؛ پرداخت‌های هر ماه در فیش همان ماه ثبت می‌شوند.</p>
            {staffList.filter((person)=>person.id===selectedPayrollStaffId&&person.role!=='doctor'&&person.status==='active'&&payrollSubTab==='calculation').map((person)=>{
              const work=shifts.filter((shift)=>shift.staffId===person.id&&shift.presence==='present'&&toEnglishDigits(shift.dateJalali).startsWith(commissionMonth));
              const units=work.reduce((sum,shift)=>sum+shift.shiftUnits,0);
              const hours=work.reduce((sum,shift)=>{const parse=(value:string)=>{const [h,m]=toEnglishDigits(value).split(':').map(Number);return Number.isFinite(h)&&Number.isFinite(m)?h*60+m:0;};return sum+Math.max(0,parse(shift.endTime)-parse(shift.startTime))/60;},0);
              const overtime=work.reduce((sum,shift)=>sum+Math.max(0,shift.overtimeHours||0),0);
              const base=person.payModel==='fixed'?person.baseRate:person.payModel==='fixed_overtime'?person.baseRate+Math.round(overtime*(person.overtimeRate||0)):person.payModel==='hourly'?Math.round((hours+overtime)*person.baseRate):units*person.baseRate;
              const adjustments=(person.payrollAdjustments||[]).filter((item)=>toEnglishDigits(item.dateJalali).startsWith(commissionMonth));
              const additions=adjustments.filter((item)=>item.direction==='addition').reduce((sum,item)=>sum+item.amount,0);
              const deductions=adjustments.filter((item)=>item.direction==='deduction'&&item.deductFromSalary).reduce((sum,item)=>sum+item.amount,0);
              const employeeMonthTotals=payrollEmployeeMonthlyTotals.filter(item=>item.employeeId===person.id);
              const employeeCurrentMonth=employeeMonthTotals.find(item=>item.month===commissionMonth);
              const employeeDiscounts=employeeCurrentMonth?.salaryDeductionTotal||0;
              const net=Math.max(0,base+additions-deductions-employeeDiscounts);
              const startKey=toEnglishDigits(person.startDateJalali).slice(0,7);
              const monthOrdinal=(key:string)=>{const [y,m]=key.split('/').map(Number);return y*12+m-1;};
              const monthFromOrdinal=(ordinal:number)=>Math.floor(ordinal/12)+'/'+String(ordinal%12+1).padStart(2,'0');
              const startOrdinal=/^\d{4}\/(0[1-9]|1[0-2])$/.test(startKey)?monthOrdinal(startKey):monthOrdinal(commissionMonth);
              const endOrdinal=monthOrdinal(commissionMonth);
              let earnedToDate=0;
              for(let ordinal=startOrdinal;ordinal<=endOrdinal;ordinal++){
                const key=monthFromOrdinal(ordinal);
                const monthlyShifts=shifts.filter((shift)=>shift.staffId===person.id&&shift.presence==='present'&&toEnglishDigits(shift.dateJalali).startsWith(key));
                const monthlyUnits=monthlyShifts.reduce((sum,shift)=>sum+shift.shiftUnits,0);
                const monthlyHours=monthlyShifts.reduce((sum,shift)=>{const parse=(value:string)=>{const [h,m]=toEnglishDigits(value).split(':').map(Number);return Number.isFinite(h)&&Number.isFinite(m)?h*60+m:0;};return sum+Math.max(0,parse(shift.endTime)-parse(shift.startTime))/60;},0);
                const monthlyOvertime=monthlyShifts.reduce((sum,shift)=>sum+Math.max(0,shift.overtimeHours||0),0);
                const monthlyBase=person.payModel==='fixed'?person.baseRate:person.payModel==='fixed_overtime'?person.baseRate+Math.round(monthlyOvertime*(person.overtimeRate||0)):person.payModel==='hourly'?Math.round((monthlyHours+monthlyOvertime)*person.baseRate):monthlyUnits*person.baseRate;
                const monthlyAdjustments=(person.payrollAdjustments||[]).filter((item)=>toEnglishDigits(item.dateJalali).startsWith(key));
                const monthlyAdditions=monthlyAdjustments.filter((item)=>item.direction==='addition').reduce((sum,item)=>sum+item.amount,0);
                const monthlyDeductions=monthlyAdjustments.filter((item)=>item.direction==='deduction'&&item.deductFromSalary).reduce((sum,item)=>sum+item.amount,0);
                const monthlyDiscounts=employeeMonthTotals.find(item=>item.month===key)?.salaryDeductionTotal||0;
                earnedToDate+=Math.max(0,monthlyBase+monthlyAdditions-monthlyDeductions-monthlyDiscounts);
              }
              const allPaid=(person.payrollPayments||[]).filter((item)=>item.periodKey<=commissionMonth).reduce((sum,item)=>sum+item.amount,0);
              const paid=(person.payrollPayments||[]).filter((item)=>item.periodKey===commissionMonth).reduce((sum,item)=>sum+item.amount,0);
              const remaining=Math.max(0,earnedToDate-allPaid);
              const carryForward=Math.max(0,earnedToDate-net-allPaid+paid);
              const pay=()=>{if(payrollSourceLoading||payrollSourceError){alert(payrollSourceError?'دریافت خلاصه کسورات حقوق ناموفق بود؛ ثبت پرداخت تا رفع خطا متوقف شد.':'خلاصه کسورات حقوق هنوز در حال دریافت است.');return;}const amount=parseRialInput(staffPayrollDrafts[person.id]||'');const method=staffPayrollMethods[person.id]||commissionPaymentMethods[0]||'';const purpose=(staffPayrollPurposes[person.id]||'پرداخت حقوق').trim();if(amount<=0||amount>remaining||!method||!purpose){alert('مبلغ باید مثبت و حداکثر برابر مانده حقوق باشد و روش و شرح پرداخت انتخاب شود.');return;}if(!addStaffPayrollPayment(person.id,commissionMonth,amount,method,purpose)){alert('ثبت پرداخت حقوق انجام نشد؛ ترتیب ماه‌ها و مجوز را بررسی کنید.');return;}setStaffPayrollDrafts((p)=>({...p,[person.id]:''}));setStaffPayrollPurposes((p)=>({...p,[person.id]:''}));};
              return <div key={person.id} className="rounded-xl border border-[#3D4050] bg-[#2B2D39] p-3 space-y-2"><div className="flex flex-wrap justify-between gap-2"><b className="text-sm text-[#F4F3F8]">{person.fullName}</b><span className="text-xs text-[#85869A]">حقوق ماه: {formatRial(net)} · پرداخت این ماه: {formatRial(paid)} · مانده انتقالی: {formatRial(carryForward)} · مانده کل: {formatRial(remaining)} ریال</span></div><div className="text-[11px] text-[#85869A]">شیفت: {toPersianDigits(units)} · ساعت کار: {toPersianDigits(hours.toFixed(1))} · اضافه‌کاری: {toPersianDigits(overtime)} · اقلام افزایشی: {formatRial(additions)} · کسورات: {formatRial(deductions)}</div>{canManageStaffPayroll&&<div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-2"><input value={staffPayrollDrafts[person.id]||''} onChange={(e)=>setStaffPayrollDrafts((p)=>({...p,[person.id]:formatCurrencyWithCommas(e.target.value)}))} placeholder="مبلغ پرداخت (ریال)" className="h-9 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8]"/><select value={staffPayrollMethods[person.id]||commissionPaymentMethods[0]||''} onChange={(e)=>setStaffPayrollMethods((p)=>({...p,[person.id]:e.target.value}))} className="h-9 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8]">{commissionPaymentMethods.map((method)=><option key={method} value={method}>{method}</option>)}</select><input value={staffPayrollPurposes[person.id]||''} onChange={(e)=>setStaffPayrollPurposes((p)=>({...p,[person.id]:e.target.value}))} placeholder="شرح پرداخت" className="h-9 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8]"/><button type="button" onClick={pay} disabled={remaining<=0||payrollSourceLoading||payrollSourceError} className="h-9 rounded-lg bg-[#2EC4A6] px-3 text-xs font-bold text-[#171821] disabled:opacity-40">ثبت پرداخت</button></div>}<div className="text-[11px] text-[#B9B8C8]">{(person.payrollPayments||[]).filter((item)=>item.periodKey===commissionMonth).map((item)=>toPersianDigits(item.paidAtJalali)+' · '+formatRial(item.amount)+' ریال · '+item.method+' · '+(item.note||'')).join(' | ')||'پرداختی برای این ماه ثبت نشده است.'}</div><div className="border-t border-[#3D4050] pt-2 text-[11px] text-[#B9B8C8]">{adjustments.map((item)=><p key={item.id}>{toPersianDigits(item.dateJalali)} · {item.category==='fine'?'جریمه':item.category==='bonus'?'تشویقی':item.category==='personal_service'?'خدمت شخصی':item.category==='family_service'?'خدمت خانواده':'سایر'} · {item.reason} · {formatRial(item.amount)} ریال</p>)}{payrollEmployeePaymentRows.filter((payment)=>payment.discountCategory==='employee'&&toEnglishDigits(payment.dateJalali).startsWith(commissionMonth)).map((payment)=><p key={payment.id}>{toPersianDigits(payment.dateJalali)} · تخفیف {payment.patientName} · {payment.discountReason||'تخفیف کارکنان'} · {formatRial(payment.discount)} ریال</p>)}{payrollEmployeePaymentTotal>payrollSourcePageSize&&<div className="flex items-center justify-between gap-2 pt-2"><span>جزئیات تخفیف: {toPersianDigits(payrollEmployeePaymentRows.length)} از {toPersianDigits(payrollEmployeePaymentTotal)} · صفحه {toPersianDigits(payrollEmployeePaymentPage)}</span><div className="flex items-center gap-2"><button type="button" disabled={payrollEmployeePaymentPage<=1} onClick={()=>setPayrollEmployeePaymentPage(page=>Math.max(1,page-1))} className="rounded-lg bg-[#343644] px-2.5 py-1.5 text-[#D2D3DE] disabled:opacity-40">قبلی</button><button type="button" disabled={!payrollEmployeePaymentHasMore} onClick={()=>setPayrollEmployeePaymentPage(page=>page+1)} className="rounded-lg bg-[#343644] px-2.5 py-1.5 text-[#D2D3DE] disabled:opacity-40">بعدی</button></div></div>}</div></div>;
            })}
          </section>
          <section className="rounded-2xl border border-[#3D4050] bg-[#242631] p-5"><h4 className="mb-3 text-sm font-bold text-[#F4F3F8]">دفتر پرداخت پزشکان</h4><div className="overflow-x-auto"><table className="w-full min-w-[700px] text-right text-xs"><thead><tr className="border-b border-[#30323E] text-[#85869A]"><th className="py-2">پزشک</th><th>ماه فیش</th><th>تاریخ واقعی</th><th>مبلغ</th><th>روش</th><th>شرح</th></tr></thead><tbody>{doctorPayrollPayments.map((p)=><tr key={p.id} className="border-b border-[#30323E]"><td>{p.doctorName}</td><td>{toPersianDigits(p.periodKey)}</td><td>{toPersianDigits(p.paidAtJalali)}</td><td>{formatRial(p.allocations.reduce((s,x)=>s+x.amount,0))}</td><td>{p.method}</td><td>{p.purpose}</td></tr>)}{doctorCommissionPayments.map((p)=><tr key={'legacy-'+p.id} className="border-b border-[#30323E] text-[#85869A]"><td>{p.doctorName}</td><td>{p.periodType==='patient_month'?toPersianDigits(p.periodKey):'فصلی · '+toPersianDigits(p.periodKey)}</td><td>{toPersianDigits(p.paidAtJalali.split(' - ')[0]||p.paidAtJalali)}</td><td>{formatRial(p.amount)}</td><td>{p.method||'—'}</td><td>{p.note||'سوابق پرداخت قدیمی'}</td></tr>)}</tbody></table></div></section>
        </div>
      )}
      {/* TAB: INSTALLMENT PLANS AND OVERDUE INSTALLMENTS */}
      {activeTab === 'installments' && canSeeInstallmentDashboard && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4">
              <span className="text-xs text-[#85869A]">تعداد طرح‌های فعال</span>
              <div className="text-xl font-bold text-[#F4F3F8] mt-1">{toPersianDigits(activeInstallmentPlans.length)}</div>
            </div>
            <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4">
              <span className="text-xs text-[#85869A]">مجموع مبلغ طرح‌های فعال</span>
              <div className="text-lg font-bold text-[#F4F3F8] mt-1">{formatRial(totalActiveInstallmentPrincipal)} ریال</div>
            </div>
            <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4">
              <span className="text-xs text-[#85869A]">مانده کل اقساط</span>
              <div className="text-lg font-bold text-[#59A7F5] mt-1">{formatRial(totalInstallmentOutstanding)} ریال</div>
            </div>
            <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4">
              <span className="text-xs text-[#85869A]">اقساط سررسیدگذشته پرداخت‌نشده</span>
              <div className="text-lg font-bold text-[#EF5B6B] mt-1">{toPersianDigits(overdueInstallments.length)} مورد</div>
              <div className="text-xs text-[#EF5B6B] mt-1">{formatRial(totalOverdueInstallmentAmount)} ریال</div>
            </div>
          </div>

          <section className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-[#F4F3F8]">فهرست تمام طرح‌های اقساط</h3>
              <span className="text-xs text-[#85869A]">{toPersianDigits(installmentPlans.length)} طرح، شامل طرح‌های تکمیل‌شده و لغوشده</span>
            </div>
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-right min-w-[900px]">
                <thead><tr className="text-[#85869A] border-b border-[#30323E]">
                  <th className="py-2.5">شماره طرح</th><th>بیمار / پرونده</th><th>سازمان</th><th>مبلغ طرح</th><th>مانده اقساط</th><th>تعداد اقساط</th><th>وضعیت</th><th>تاریخ ایجاد</th><th>عملیات</th>
                </tr></thead>
                <tbody className="divide-y divide-[#30323E]/50">
                  {installmentPlans.map((plan) => {
                    const patient = getPatientByFileNumber(plan.fileNumber);
                    const outstanding = getPlanOutstanding(plan);
                    const statusLabel = plan.status === 'active' ? 'فعال' : plan.status === 'completed' ? 'تکمیل‌شده' : 'لغوشده';
                    return (
                      <tr key={plan.id} className="hover:bg-[#2B2D39]/40">
                        <td className="py-3 font-bold text-[#59A7F5]">{toPersianDigits(plan.planNumber)}</td>
                        <td className="py-3 text-[#F4F3F8]">{plan.patientName} <span className="text-[#85869A]">({toPersianDigits(plan.fileNumber)})</span></td>
                        <td className="py-3 text-[#B9B8C8]">{patient?.organizationName || '—'}</td>
                        <td className="py-3 tabular-nums">{formatRial(plan.totalAmount)} ریال</td>
                        <td className="py-3 tabular-nums font-bold text-[#59A7F5]">{formatRial(outstanding)} ریال</td>
                        <td className="py-3">{toPersianDigits(plan.installments.length)}</td>
                        <td className="py-3"><span className={plan.status === 'active' ? 'text-[#2EC4A6]' : plan.status === 'completed' ? 'text-[#59A7F5]' : 'text-[#85869A]'}>{statusLabel}</span></td>
                        <td className="py-3 text-[#85869A]">{toPersianDigits(plan.createdAtJalali)}</td>
                        <td className="py-3">
                          {plan.status === 'active' && currentUser?.role === 'manager' && (
                            <button
                              onClick={() => {
                                if (!window.confirm(`طرح شماره ${toPersianDigits(plan.planNumber)} لغو شود؟ فقط مانده پرداخت‌نشده به بدهی بیمار برمی‌گردد و پرداخت‌های قبلی حفظ می‌شوند.`)) return;
                                if (!voidInstallmentPlan(plan.id)) alert('لغو طرح انجام نشد؛ وضعیت طرح و مانده پرونده را بررسی کنید.');
                              }}
                              className="px-2.5 py-1 rounded-md bg-[#EF5B6B]/15 text-[#EF5B6B] hover:bg-[#EF5B6B]/25"
                            >
                              لغو طرح
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {installmentPlans.length === 0 && <tr><td colSpan={9} className="py-6 text-center text-[#85869A]">هنوز طرح اقساطی ثبت نشده است.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>

          <section className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#F4F3F8]">اقساط سررسیدگذشته و پرداخت‌نشده</h3>
              <span className="text-xs font-bold text-[#EF5B6B]">{formatRial(totalOverdueInstallmentAmount)} ریال مانده معوق</span>
            </div>
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-right min-w-[760px]">
                <thead><tr className="text-[#85869A] border-b border-[#30323E]">
                  <th className="py-2.5">سررسید</th><th>شماره طرح</th><th>بیمار / پرونده</th><th>سازمان</th><th>شماره قسط</th><th>مبلغ قسط</th><th>پرداخت‌شده</th><th>مانده معوق</th>
                </tr></thead>
                <tbody className="divide-y divide-[#30323E]/50">
                  {overdueInstallments.map((item) => (
                    <tr key={item.id} className="hover:bg-[#2B2D39]/40">
                      <td className="py-3 text-[#EF5B6B]">{toPersianDigits(item.dueDateJalali)}</td>
                      <td>{toPersianDigits(item.planNumber)}</td>
                      <td className="text-[#F4F3F8]">{item.patientName} ({toPersianDigits(item.fileNumber)})</td>
                      <td>{item.organizationName}</td>
                      <td>{toPersianDigits(item.installmentIndex)}</td>
                      <td>{formatRial(item.amount)} ریال</td>
                      <td>{formatRial(item.paidAmount)} ریال</td>
                      <td className="font-bold text-[#EF5B6B]">{formatRial(item.remaining)} ریال</td>
                    </tr>
                  ))}
                  {overdueInstallments.length === 0 && <tr><td colSpan={8} className="py-6 text-center text-[#85869A]">قسط سررسیدگذشته پرداخت‌نشده‌ای وجود ندارد.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>

          <section className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#F4F3F8]">آمار طرح‌ها به تفکیک سازمان</h3>
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-right min-w-[650px]">
                <thead><tr className="text-[#85869A] border-b border-[#30323E]">
                  <th className="py-2.5">سازمان</th><th>تعداد طرح فعال</th><th>تعداد بیماران</th><th>مانده کل اقساط</th><th>تعداد اقساط معوق</th><th>مبلغ معوق</th>
                </tr></thead>
                <tbody className="divide-y divide-[#30323E]/50">
                  {organizationInstallmentStats.map((item) => (
                    <tr key={item.organizationName}>
                      <td className="py-3 font-semibold text-[#F4F3F8]">{item.organizationName}</td>
                      <td>{toPersianDigits(item.planCount)}</td>
                      <td>{toPersianDigits(item.patientCount)}</td>
                      <td className="font-bold text-[#59A7F5]">{formatRial(item.outstanding)} ریال</td>
                      <td>{toPersianDigits(item.overdueCount)}</td>
                      <td className="font-bold text-[#EF5B6B]">{formatRial(item.overdueAmount)} ریال</td>
                    </tr>
                  ))}
                  {organizationInstallmentStats.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-[#85869A]">آماری برای سازمان‌ها ثبت نشده است.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 6: INSURANCE CLAIMS */}
      {activeTab === 'claims' && canViewInsuranceClaims && (
        <div className="space-y-4">
          <section className="rounded-2xl border border-[#3D4050] bg-[#242631] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div><h3 className="text-sm font-bold text-[#F4F3F8]">دفتر جامع مطالبات بیمه</h3><p className="mt-1 text-xs text-[#85869A]">تمام پرونده‌های باز و بسته‌شده، حتی پرونده‌های دارای کسری، در این بخش نگهداری می‌شوند.</p></div>
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="rounded-xl bg-[#59A7F5]/10 px-3 py-2 font-bold text-[#59A7F5]">مطالبات فعال: {insuranceAccountingSummaryLoading ? '...' : insuranceAccountingSummaryError ? 'خطا' : formatRial(activeInsuranceReceivable) + ' ریال'}</span>
                <span className="rounded-xl bg-[#F5B544]/10 px-3 py-2 font-bold text-[#F5B544]">مختومه با مانده: {insuranceAccountingSummaryLoading ? '...' : insuranceAccountingSummaryError ? 'خطا' : formatRial(closedInsuranceReceivable) + ' ریال'}</span>
                <span className="rounded-xl bg-[#85869A]/10 px-3 py-2 font-bold text-[#B9B8C8]">کل مانده بیمه: {insuranceAccountingSummaryLoading ? '...' : insuranceAccountingSummaryError ? 'خطا' : formatRial(totalInsuranceReceivable) + ' ریال'}</span>
              </div>
            </div>
            <div className="overflow-x-auto text-xs"><table className="w-full min-w-[1250px] text-right">
              <thead><tr className="border-b border-[#30323E] text-[#85869A]"><th className="py-3">تاریخ درمان</th><th>تاریخ ارسال</th><th>بیمه</th><th>بیمار / پرونده</th><th>خدمت</th><th>مبلغ کل</th><th>مبلغ قابل پرداخت</th><th>مبلغ تأییدشده</th><th>کسری</th><th>مبلغ وصول‌شده</th><th>مانده بیمه</th><th>وضعیت پرونده</th></tr></thead>
              <tbody className="divide-y divide-[#30323E]/60">
                {[...claims].sort((a,b)=>toEnglishDigits(b.submissionDateJalali || b.letterOfIntroDateJalali || '').localeCompare(toEnglishDigits(a.submissionDateJalali || a.letterOfIntroDateJalali || ''))).map((claim)=>{
                  const receiptSummaryReady = !insuranceAccountingSummaryLoading && !insuranceAccountingSummaryError;
                  const received = receiptSummaryReady ? receiptTotalsByClaim.get(claim.id) || 0 : null;
                  const outstanding = receiptSummaryReady ? getClaimOutstandingFromSummary(claim) : null;
                  const treatment=claimLinkedTreatmentRows.find((item)=>item.id===claim.treatmentId);
                  const claimStatus=!receiptSummaryReady
                    ? insuranceAccountingSummaryLoading ? 'در حال محاسبه' : 'خطا در دریافت'
                    : claim.isClosed
                      ? ((outstanding || 0)>0?'مختومه با مانده وصول‌نشده':'مختومه و تسویه‌شده')
                      : claim.submissionStatus!=='submitted'?'ارسال‌نشده'
                        : claim.acceptedAmount+claim.rejectedAmount===0?'در انتظار رسیدگی'
                          : outstanding===0?'تسویه‌شده':'طلب تأییدشده/در انتظار وصول';
                  return <tr key={claim.id} className="hover:bg-[#2B2D39]/40">
                    <td className="py-3 tabular-nums text-[#B9B8C8]">{toPersianDigits(treatment?.dateJalali || '—')}</td><td className="tabular-nums text-[#B9B8C8]">{toPersianDigits(claim.submissionDateJalali || '—')}</td><td className="font-semibold text-[#F4F3F8]">{claim.insurerName}</td><td>{claim.patientName} <span className="text-[#85869A]">({toPersianDigits(claim.fileNumber)})</span></td><td>{claim.serviceName}</td>
                    <td className="font-semibold tabular-nums">{formatRial(claim.claimedAmount)} ریال</td><td className="font-bold text-[#59A7F5] tabular-nums">{formatRial(claim.expectedInsuranceAmount ?? claim.claimedAmount)} ریال</td><td className="font-bold text-[#2EC4A6] tabular-nums">{formatRial(claim.acceptedAmount)} ریال</td><td className="font-bold text-[#EF5B6B] tabular-nums">{formatRial(claim.rejectedAmount)} ریال</td><td className="font-semibold text-[#2EC4A6] tabular-nums">{receiptSummaryReady ? formatRial(received || 0) + ' ریال' : '—'}</td><td className="font-bold text-[#F5B544] tabular-nums">{receiptSummaryReady ? formatRial(outstanding || 0) + ' ریال' : '—'}</td>
                    <td><span className={!receiptSummaryReady?'rounded-md bg-[#85869A]/15 px-2 py-1 text-[#B9B8C8]':claim.isClosed?'rounded-md bg-[#85869A]/15 px-2 py-1 text-[#B9B8C8]':outstanding===0?'rounded-md bg-[#2EC4A6]/15 px-2 py-1 text-[#2EC4A6]':'rounded-md bg-[#59A7F5]/15 px-2 py-1 text-[#59A7F5]'}>{claimStatus}</span></td>
                  </tr>;
                })}
                {claims.length===0&&<tr><td colSpan={12} className="py-8 text-center text-[#85869A]">هنوز مطالبه‌ای ثبت نشده است.</td></tr>}
              </tbody>
            </table></div>
          </section>
          <section className="rounded-2xl border border-[#3D4050] bg-[#242631] p-5 space-y-3">
            <h4 className="text-sm font-bold text-[#F4F3F8]">ریز وصول‌های بیمه</h4>
            <div className="overflow-x-auto text-xs"><table className="w-full min-w-[850px] text-right"><thead><tr className="border-b border-[#30323E] text-[#85869A]"><th className="py-2.5">تاریخ وصول</th><th>شناسه مطالبه</th><th>بیمه</th><th>بیمار / پرونده</th><th>خدمت</th><th>مبلغ وصول</th><th>روش</th><th>شماره پیگیری</th><th>ثبت‌کننده</th></tr></thead><tbody className="divide-y divide-[#30323E]/50">
              {accountingReceiptRows.map((receipt)=>{const claim=claims.find((item)=>item.id===receipt.claimId);return <tr key={receipt.id}><td className="py-2.5">{toPersianDigits(receipt.dateJalali)}</td><td className="font-mono text-[#59A7F5]">{receipt.claimId}</td><td>{receipt.insurerName}</td><td>{receipt.patientName} ({toPersianDigits(receipt.fileNumber)})</td><td>{claim?.serviceName || '—'}</td><td className="font-bold text-[#2EC4A6]">{formatRial(receipt.amount)} ریال</td><td>{receipt.method}</td><td>{receipt.trackingNumber||'—'}</td><td>{receipt.createdBy}</td></tr>;})}
              {accountingReceiptRows.length===0&&<tr><td colSpan={9} className="py-6 text-center text-[#85869A]">{accountingReceiptLoading ? 'در حال دریافت وصولی‌ها...' : accountingReceiptError || 'هنوز وصولی بیمه ثبت نشده است.'}</td></tr>}
            </tbody></table></div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#30323E] pt-3 text-xs text-[#85869A]">
              <span>{toPersianDigits(accountingReceiptRows.length)} مورد از {toPersianDigits(accountingReceiptTotal)} وصول بیمه · صفحه {toPersianDigits(accountingReceiptPage)}</span>
              <div className="flex items-center gap-2">
                <button type="button" disabled={accountingReceiptPage <= 1 || accountingReceiptLoading}
                  onClick={() => setAccountingReceiptPage(page => Math.max(1, page - 1))}
                  className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">قبلی</button>
                <button type="button" disabled={!accountingReceiptHasMore || accountingReceiptLoading}
                  onClick={() => setAccountingReceiptPage(page => page + 1)}
                  className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">
                  {accountingReceiptLoading ? 'در حال دریافت...' : 'بعدی'}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* NEW EXPENSE MODAL */}
      {isExpenseModalOpen && canCreateExpenses && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#242631] border border-[#3D4050] rounded-3xl p-6 shadow-2xl relative text-right text-xs space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
              <h3 className="text-sm font-bold text-[#F4F3F8]">ثبت هزینه جدید در سرفصل مطب</h3>
              <button onClick={() => setIsExpenseModalOpen(false)} className="text-[#85869A] hover:text-[#F4F3F8]">
                ✕
              </button>
            </div>

            <form onSubmit={handleAddExpenseSubmit} className="space-y-4">
              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">سرفصل و دسته هزینه *</label>
                <select
                  value={expenseCategory}
                  onChange={(e) => setExpenseCategory(e.target.value)}
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  required
                >
                  <option value="">-- انتخاب سرفصل هزینه --</option>
                  {expenseCategoryOptions.map((opt) => (
                    <option key={opt.id} value={opt.label}>{opt.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">مبلغ هزینه (ریال) *</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={expenseAmount}
                  onChange={(e) => setExpenseAmount(formatCurrencyWithCommas(e.target.value))}
                  placeholder="مبلغ به ریال"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  required
                />
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">روش پرداخت هزینه</label>
                <select
                  value={expenseMethod}
                  onChange={(e) => setExpenseMethod(e.target.value)}
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                >
                  <option value="">-- انتخاب روش پرداخت --</option>
                  {paymentMethodOptions.map((opt) => (
                    <option key={opt.id} value={opt.label}>{opt.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[#B9B8C8] mb-1 font-medium">شرح کامل هزینه / فاکتور</label>
                <input
                  type="text"
                  value={expenseDesc}
                  onChange={(e) => setExpenseDesc(e.target.value)}
                  placeholder="مثلاً: خرید کامپوزیت توکویاما از پخش صبا"
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                />
              </div>

              <div className="pt-3 border-t border-[#30323E] flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setIsExpenseModalOpen(false)}
                  className="h-10 px-4 rounded-xl bg-[#343644] text-[#B9B8C8]"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  className="h-10 px-5 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] text-white font-bold"
                >
                  ثبت سند هزینه
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
