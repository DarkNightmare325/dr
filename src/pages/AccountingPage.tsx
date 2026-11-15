/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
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
  Calendar,
} from 'lucide-react';
import { useClinic } from '../context/ClinicContext';
import { formatToman, toPersianDigits, getCurrentJalaliDate, parseCurrencyNumber, formatCurrencyWithCommas } from '../utils/jalali';
import { normalizeJalaliDateKey } from '../utils/financialValidation';
import { calculateCommissionAccrual, DEFAULT_DOCTOR_COMMISSION_RATE, getClaimInsuranceOutstanding, getInsuranceCommissionBase, getPatientCommissionBase, isJalaliMonth, isJalaliQuarter, sumSafeIntegerAmounts } from '../utils/financialCalculations';
import { canViewAllInstallments } from '../utils/authorization';

export const AccountingPage: React.FC = () => {
  const {
    activePatient,
    setActivePatient,
    searchPatient,
    payments,
    expenses,
    addExpense,
    patients,
    staffList,
    treatments,
    claims,
    insuranceReceipts,
    doctorCommissionPayments,
    addDoctorCommissionPayment,
    installmentPlans,
    voidInstallmentPlan,
    getOptionsFor,
    currentUser,
  } = useClinic();

  const [activeTab, setActiveTab] = useState<'summary' | 'patient_account' | 'expenses' | 'debtors' | 'settlements' | 'claims' | 'installments'>('summary');
  const [patientLookupQuery, setPatientLookupQuery] = useState('');
  const [commissionMonth, setCommissionMonth] = useState(() => getCurrentJalaliDate().replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).slice(0, 7));
  const [commissionQuarter, setCommissionQuarter] = useState(() => {
    const [year, month] = getCurrentJalaliDate().replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).split('/').map(Number);
    return year + '-Q' + Math.ceil(month / 3);
  });
  const [commissionDrafts, setCommissionDrafts] = useState<Record<string, string>>({});
  const [commissionMethodDrafts, setCommissionMethodDrafts] = useState<Record<string, string>>({});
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
  const canSettleDoctorCommissions = currentUser?.role === 'manager' || Boolean(currentUser?.permissions?.includes('settle_doctors'));

  // KPI Calculations
  const totalRevenue = payments.reduce((s, p) => s + p.netAmount, 0) + insuranceReceipts.reduce((sum, receipt) => sum + receipt.amount, 0);
  const paidDoctorCommissions = doctorCommissionPayments.reduce((sum, payment) => sum + payment.amount, 0);
  const totalExpenses = expenses.reduce((s, e) => s + e.amount, 0);
  const netProfit = totalRevenue - totalExpenses;
  const totalPatientDebt = patients.filter((p) => p.isActive && p.balance > 0).reduce((s, p) => s + p.balance, 0);
  const totalInsuranceReceivable = claims.reduce((sum, claim) => sum + getClaimInsuranceOutstanding(claim, insuranceReceipts), 0);

  // Doctors
  const doctors = staffList.filter((s) => s.role === 'doctor');

  // Patient lookup handler (Section 12.1)
  const handlePatientLookup = () => {
    setPatientLookupError('');
    if (!patientLookupQuery.trim()) {
      setActivePatient(null);
      setActiveTab('summary');
      setPatientLookupError('لطفاً شماره پرونده یا کد ملی را وارد کنید.');
      return;
    }
    const res = searchPatient(patientLookupQuery);
    if (res.found && res.patient) {
      setActivePatient(res.patient);
      setActiveTab('patient_account');
    } else {
      setActivePatient(null);
      setActiveTab('summary');
      setPatientLookupError(res.error || 'بیماری یافت نشد.');
    }
  };

  const handleClearPatient = () => {
    setActivePatient(null);
    setPatientLookupQuery('');
    setPatientLookupError('');
    setActiveTab('summary');
  };

  const handlePayDoctorCommission = (doctorId: string, periodType: 'patient_month' | 'insurance_quarter', periodKey: string, remaining: number) => {
    if (!canSettleDoctorCommissions) {
      alert('مجوز ثبت پرداخت کارانه برای این حساب فعال نیست.');
      return;
    }
    const draftKey = doctorId + ':' + periodType + ':' + periodKey;
    const amount = parseCurrencyNumber(commissionDrafts[draftKey] || '');
    const method = commissionMethodDrafts[draftKey] || commissionPaymentMethods[0];
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > remaining) {
      alert('مبلغ پرداخت باید مثبت و حداکثر برابر مانده قابل‌تسویه باشد.');
      return;
    }
    if (!commissionPaymentMethods.length || !method || !commissionPaymentMethods.includes(method)) {
      alert('ابتدا یک روش پرداخت فعال را از تنظیمات انتخاب کنید.');
      return;
    }
    const saved = addDoctorCommissionPayment(doctorId, periodType, periodKey, amount, method);
    if (!saved) {
      alert('ثبت پرداخت انجام نشد؛ مانده کارانه، مجوز دسترسی و باز بودن روز کاری را بررسی کنید.');
      return;
    }
    setCommissionDrafts((previous) => ({ ...previous, [draftKey]: '' }));
    alert('پرداخت کارانه ثبت شد و در هزینه‌های حسابداری و سوابق تسویه قرار گرفت.');
  };

  const handleAddExpenseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseCurrencyNumber(expenseAmount);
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

  // Debtor patients
  const debtorPatients = patients.filter((p) => p.balance > 0);

  const canSeeInstallmentDashboard = canViewAllInstallments(currentUser);
  const todayInstallmentDate = normalizeJalaliDateKey(getCurrentJalaliDate());
  const activeInstallmentPlans = installmentPlans.filter((plan) => plan.status === 'active');
  const getPlanOutstanding = (plan: typeof installmentPlans[number]) => plan.installments.reduce(
    (sum, item) => sum + Math.max(0, item.amount - item.paidAmount), 0
  );
  const totalInstallmentOutstanding = activeInstallmentPlans.reduce((sum, plan) => sum + getPlanOutstanding(plan), 0);
  const totalActiveInstallmentPrincipal = activeInstallmentPlans.reduce((sum, plan) => sum + plan.totalAmount, 0);
  const overdueInstallments = activeInstallmentPlans.flatMap((plan) => {
    const patient = patients.find((item) => item.fileNumber === plan.fileNumber);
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
      const patient = patients.find((item) => item.fileNumber === plan.fileNumber);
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

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={patientLookupQuery}
            onChange={(e) => { setPatientLookupQuery(e.target.value); setActivePatient(null); setActiveTab('summary'); setPatientLookupError(''); }}
            onKeyDown={(e) => e.key === 'Enter' && handlePatientLookup()}
            placeholder="شماره پرونده یا کد ملی بیمار..."
            className="w-full sm:w-[240px] h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
          />
          <button
            onClick={handlePatientLookup}
            className="h-10 px-4 bg-[#8B5CF6] hover:bg-[#9B70FA] text-white text-xs font-semibold rounded-xl shrink-0 cursor-pointer"
          >
            جستجوی حساب بیمار
          </button>
        </div>
      </div>

      {patientLookupError && (
        <div className="p-3 rounded-xl bg-[#EF5B6B]/15 border border-[#EF5B6B]/40 text-[#EF5B6B] text-xs">
          {patientLookupError}
        </div>
      )}

      {/* Patient Summary if loaded (Rule 12.3) */}
      {activePatient && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4 flex items-center justify-between">
          <div className="flex items-center gap-3 text-xs">
            <span className="font-bold text-[#F4F3F8] text-sm">{activePatient.firstName} {activePatient.lastName}</span>
            <span className="text-[#85869A]">پرونده {toPersianDigits(activePatient.fileNumber)}</span>
            <span className={`font-semibold tabular-nums ${activePatient.balance > 0 ? 'text-[#EF5B6B]' : 'text-[#2EC4A6]'}`}>
              مانده حساب: {formatToman(activePatient.balance)} ریال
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
        <button
          onClick={() => setActiveTab('summary')}
          className={`px-4 py-2 rounded-xl transition-colors ${
            activeTab === 'summary' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          خلاصه شاخص‌های مالی
        </button>

        {activePatient && (
          <button
            onClick={() => setActiveTab('patient_account')}
            className={`px-4 py-2 rounded-xl transition-colors ${
              activeTab === 'patient_account' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
            }`}
          >
            تراکنش‌های پرونده {activePatient.firstName}
          </button>
        )}

        <button
          onClick={() => setActiveTab('expenses')}
          className={`px-4 py-2 rounded-xl transition-colors ${
            activeTab === 'expenses' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          هزینه‌های مطب ({toPersianDigits(expenses.length)})
        </button>

        <button
          onClick={() => setActiveTab('debtors')}
          className={`px-4 py-2 rounded-xl transition-colors ${
            activeTab === 'debtors' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          فهرست بدهکاران ({toPersianDigits(debtorPatients.length)})
        </button>

        <button
          onClick={() => setActiveTab('settlements')}
          className={`px-4 py-2 rounded-xl transition-colors ${
            activeTab === 'settlements' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          تسویه کارانه پزشکان
        </button>

        <button
          onClick={() => setActiveTab('claims')}
          className={`px-4 py-2 rounded-xl transition-colors ${
            activeTab === 'claims' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          مطالبات شرکت‌های بیمه
        </button>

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
      {activeTab === 'summary' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
            <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4">
              <span className="text-xs text-[#85869A]">مجموع دریافتی کل مطب</span>
              <div className="text-xl font-bold text-[#2EC4A6] mt-1 tabular-nums">
                {formatToman(totalRevenue)} ریال
              </div>
            </div>

            <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4">
              <span className="text-xs text-[#85869A]">مجموع هزینه‌های جاری</span>
              <div className="text-xl font-bold text-[#EF5B6B] mt-1 tabular-nums">
                {formatToman(totalExpenses)} ریال
              </div>
            </div>

            <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4">
              <span className="text-xs text-[#85869A]">سود خالص عملیاتی</span>
              <div className="text-xl font-bold text-[#8B5CF6] mt-1 tabular-nums">
                {formatToman(netProfit)} ریال
              </div>
            </div>

            <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4">
              <span className="text-xs text-[#85869A]">طلب از بیماران (بدهکاران)</span>
              <div className="text-xl font-bold text-[#F5B544] mt-1 tabular-nums">
                {formatToman(totalPatientDebt)} ریال
              </div>
            </div>
          </div>

          <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5">
            <div className="flex items-center justify-between pb-3 border-b border-[#30323E] mb-3">
              <h3 className="text-sm font-bold text-[#F4F3F8]">آخرین فیش‌های دریافتی صندوق و پوز</h3>
              <button onClick={() => window.print()} className="text-xs text-[#B9B8C8] hover:text-[#F4F3F8] flex items-center gap-1">
                <Printer size={13} />
                <span>چاپ دفتر روزنامه</span>
              </button>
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
                  {payments.slice(0, 5).map((p) => (
                    <tr key={p.id} className="hover:bg-[#2B2D39]/40">
                      <td className="py-3 font-semibold text-[#8B5CF6] tabular-nums">{toPersianDigits(p.receiptNumber)}</td>
                      <td className="py-3 font-semibold text-[#F4F3F8]">{p.patientName}</td>
                      <td className="py-3 tabular-nums">{toPersianDigits(p.dateJalali)}</td>
                      <td className="py-3 text-[#B9B8C8]">{p.paymentMethod}</td>
                      <td className="py-3 text-[#2EC4A6] font-bold tabular-nums">{formatToman(p.netAmount)}</td>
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
      {activeTab === 'patient_account' && activePatient && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <h3 className="text-sm font-bold text-[#F4F3F8]">
              گردش حساب پرونده {activePatient.firstName} {activePatient.lastName} ({toPersianDigits(activePatient.fileNumber)})
            </h3>
            <span className="text-xs text-[#2EC4A6] font-bold">
              مانده جاری: {formatToman(activePatient.balance)} ریال
            </span>
          </div>

          <div className="overflow-x-auto text-xs">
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
                {treatments
                  .filter((t) => t.fileNumber === activePatient.fileNumber && t.serviceRole !== 'insurance_claim')
                  .map((t) => (
                    <tr key={t.id} className="hover:bg-[#2B2D39]/40">
                      <td className="py-2.5 tabular-nums">{toPersianDigits(t.dateJalali)}</td>
                      <td className="py-2.5 font-medium text-[#F4F3F8]">{t.serviceName} (دندان {toPersianDigits(t.toothNumber)})</td>
                      <td className="py-2.5 text-[#EF5B6B] font-bold tabular-nums">{formatToman(t.netPayable)} ریال</td>
                      <td className="py-2.5 text-[#85869A]">—</td>
                      <td className="py-2.5 text-[#B9B8C8]">{t.doctorName}</td>
                    </tr>
                  ))}
                {payments
                  .filter((p) => p.fileNumber === activePatient.fileNumber)
                  .map((p) => (
                    <tr key={p.id} className="hover:bg-[#2B2D39]/40">
                      <td className="py-2.5 tabular-nums">{toPersianDigits(p.dateJalali)}</td>
                      <td className="py-2.5 font-medium text-[#2EC4A6]">پرداخت وجه ({p.paymentMethod}) - رسید {toPersianDigits(p.receiptNumber)}</td>
                      <td className="py-2.5 text-[#85869A]">—</td>
                      <td className="py-2.5 text-[#2EC4A6] font-bold tabular-nums">{formatToman(p.netAmount)} ریال</td>
                      <td className="py-2.5 text-[#B9B8C8]">—</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: EXPENSES */}
      {activeTab === 'expenses' && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <h3 className="text-sm font-bold text-[#F4F3F8]">ثبت و فهرست هزینه‌های مطب</h3>
            <button
              onClick={() => setIsExpenseModalOpen(true)}
              className="h-9 px-4 rounded-xl bg-[#8B5CF6] hover:bg-[#9B70FA] text-white text-xs font-bold flex items-center gap-1.5"
            >
              <Plus size={15} />
              <span>ثبت هزینه جدید</span>
            </button>
          </div>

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
                {expenses.map((e) => (
                  <tr key={e.id} className="hover:bg-[#2B2D39]/40">
                    <td className="py-3 tabular-nums">{toPersianDigits(e.dateJalali)}</td>
                    <td className="py-3 font-semibold text-[#8B5CF6]">{e.category}</td>
                    <td className="py-3 text-[#F4F3F8]">{e.description}</td>
                    <td className="py-3 text-[#B9B8C8]">{e.method}</td>
                    <td className="py-3 font-bold text-[#EF5B6B] tabular-nums">{formatToman(e.amount)} ریال</td>
                    <td className="py-3 text-[#85869A]">{e.createdBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: DEBTORS */}
      {activeTab === 'debtors' && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <h3 className="text-sm font-bold text-[#F4F3F8]">فهرست بیماران دارای بدهی معوق</h3>
            <span className="text-xs text-[#EF5B6B] font-bold">
              مجموع مطالبات از بیماران: {formatToman(totalPatientDebt)} ریال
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
                    <td className="py-3 font-semibold text-[#8B5CF6] tabular-nums">{toPersianDigits(p.fileNumber)}</td>
                    <td className="py-3 font-bold text-[#F4F3F8]">{p.firstName} {p.lastName}</td>
                    <td className="py-3 font-mono tabular-nums text-[#B9B8C8]">{toPersianDigits(p.mobile)}</td>
                    <td className="py-3 text-[#B9B8C8]">{p.primaryDoctorName}</td>
                    <td className="py-3 tabular-nums text-[#85869A]">{toPersianDigits(p.lastVisitJalali)}</td>
                    <td className="py-3 font-bold text-[#EF5B6B] tabular-nums">{formatToman(p.balance)} ریال</td>
                    <td className="py-3 text-center">
                      <button
                        onClick={() => {
                          setActivePatient(p);
                          setActiveTab('patient_account');
                        }}
                        className="px-2.5 py-1 rounded-md bg-[#8B5CF6] hover:bg-[#9B70FA] text-white text-[11px] font-semibold"
                      >
                        مشاهده و تسویه
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: UNIFIED DOCTOR COMMISSION AND SETTLEMENT */}
      {activeTab === 'settlements' && (
        <div className="space-y-4">
          <section className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#F4F3F8]">کارانه و تسویه پزشکان</h3>
                <p className="text-xs text-[#85869A] mt-1">محاسبه سهم پزشک، مشاهده پرداخت‌های قبلی و ثبت تسویه مرحله‌ای در همین بخش انجام می‌شود.</p>
              </div>
              <div className="flex flex-wrap gap-3 text-xs">
                <span className="text-[#B9B8C8]">کل پرداخت‌های ثبت‌شده: <b className="text-[#2EC4A6]">{formatToman(paidDoctorCommissions)} ریال</b></span>
                <span className="text-[#85869A]">تعداد اسناد: {toPersianDigits(doctorCommissionPayments.length)}</span>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <label className="text-xs text-[#B9B8C8]">ماه فرانشیز بیمار و درمان رایگان
                <input value={commissionMonth} onChange={(e) => setCommissionMonth(e.target.value.replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))))} placeholder="1405/08" className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8]" dir="ltr" />
              </label>
              <label className="text-xs text-[#B9B8C8]">فصل وصول سهم بیمه
                <select value={commissionQuarter} onChange={(e) => setCommissionQuarter(e.target.value)} className="mt-1 h-10 w-full rounded-lg border border-[#3D4050] bg-[#343644] px-3 text-[#F4F3F8]">
                  {Array.from({ length: 16 }, (_, index) => {
                    const currentYear = Number(getCurrentJalaliDate().replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).slice(0, 4));
                    const year = currentYear - 2 + Math.floor(index / 4);
                    const quarter = index % 4 + 1;
                    return <option key={year + '-Q' + quarter} value={year + '-Q' + quarter}>{toPersianDigits(year)} · {['بهار', 'تابستان', 'پاییز', 'زمستان'][quarter - 1]}</option>;
                  })}
                </select>
              </label>
            </div>
            {!canSettleDoctorCommissions && (
              <p className="rounded-lg border border-[#F5B544]/30 bg-[#F5B544]/10 px-3 py-2 text-xs text-[#F5B544]">این حساب فقط امکان مشاهده محاسبات و سوابق را دارد؛ برای ثبت پرداخت، مجوز «تسویه‌حساب و کارانه پزشکان» لازم است.</p>
            )}
          </section>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            {([
              { type: 'patient_month' as const, title: 'کارانه ماهانه فرانشیز و درمان رایگان', key: commissionMonth, baseLabel: 'مبنای سهم بیمار / درمان رایگان' },
              { type: 'insurance_quarter' as const, title: 'کارانه فصلی سهم بیمه', key: commissionQuarter, baseLabel: 'مبلغ وصول‌شده از بیمه' },
            ]).map((period) => {
              const validPeriod = period.type === 'patient_month'
                ? /^\\d{4}\\/(0[1-9]|1[0-2])$/.test(period.key)
                : /^\\d{4}-Q[1-4]$/.test(period.key);
              return (
                <section key={period.type} className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4 space-y-3">
                  <h4 className="text-sm font-bold text-[#F4F3F8]">{period.title}</h4>
                  {!validPeriod && <p className="text-xs text-[#EF5B6B]">دوره انتخاب‌شده معتبر نیست؛ ماه را با قالب ۱۴۰۵/۰۸ و فصل را از فهرست انتخاب کنید.</p>}
                  {doctors.map((doctor) => {
                    const periodActivityCount = period.type === 'patient_month'
                      ? treatments.filter((treatment) => treatment.doctorId === doctor.id && treatment.serviceRole !== 'insurance_claim' && isJalaliMonth(treatment.dateJalali, period.key)).length
                      : insuranceReceipts.filter((receipt) => receipt.doctorId === doctor.id && isJalaliQuarter(receipt.dateJalali, period.key)).length;
                    const base = period.type === 'patient_month'
                      ? getPatientCommissionBase(treatments, doctor.id, period.key)
                      : getInsuranceCommissionBase(insuranceReceipts, doctor.id, period.key);
                    const commissionRate = doctor.doctorCommissionRate ?? DEFAULT_DOCTOR_COMMISSION_RATE;
                    const doctorDiscountValues = period.type === 'patient_month'
                      ? payments.filter((payment) => payment.discount > 0 && (payment.discountCategory === 'doctor' || !payment.discountCategory) && payment.discountDoctorId === doctor.id && isJalaliMonth(payment.dateJalali, period.key)).map((payment) => payment.discount)
                      : [];
                    const doctorDiscountResult = sumSafeIntegerAmounts(doctorDiscountValues);
                    const doctorDiscountTotal = doctorDiscountResult ?? 0;
                    const accrued = doctorDiscountResult === null ? 0 : Math.max(0, calculateCommissionAccrual(base, commissionRate) - doctorDiscountTotal);
                    const paidResult = sumSafeIntegerAmounts(doctorCommissionPayments.filter((payment) => payment.doctorId === doctor.id && payment.periodType === period.type && payment.periodKey === period.key).map((payment) => payment.amount));
                    const paid = paidResult ?? 0;
                    const remaining = Math.max(0, accrued - paid);
                    const draftKey = doctor.id + ':' + period.type + ':' + period.key;
                    return (
                      <div key={doctor.id} className="rounded-xl border border-[#3D4050] bg-[#2B2D39] p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#F4F3F8]">{doctor.fullName}{doctor.status === 'inactive' ? ' (غیرفعال)' : ''}</span>
                          <span className="text-[10px] text-[#85869A]">{toPersianDigits(periodActivityCount)} {period.type === 'patient_month' ? 'درمان' : 'وصول بیمه'}</span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-[10px]">
                          <div><span className="text-[#85869A] block">{period.baseLabel}</span><b className="text-[#B9B8C8]">{formatToman(base)} ریال</b></div>
                          <div><span className="text-[#85869A] block">سهم پزشک ({toPersianDigits(commissionRate)}٪)</span><b className="text-[#2EC4A6]">{formatToman(accrued)} ریال</b>{doctorDiscountTotal > 0 && <small className="block text-[#F5B544]">کسر تخفیف سهم پزشک: {formatToman(doctorDiscountTotal)} ریال</small>}</div>
                          <div><span className="text-[#85869A] block">پرداخت‌شده / مانده</span><b className="text-[#F5B544]">{formatToman(paid)} / {formatToman(remaining)} ریال</b></div>
                        </div>
                        {doctorDiscountResult === null || paidResult === null
                          ? <p className="text-xs text-[#EF5B6B]">به دلیل نامعتبر بودن مبالغ ثبت‌شده، محاسبه یا تسویه این دوره متوقف شده است.</p>
                          : canSettleDoctorCommissions && validPeriod && remaining > 0 && (
                            <div className="flex flex-wrap gap-2">
                              <input value={commissionDrafts[draftKey] || ''} onChange={(e) => setCommissionDrafts((previous) => ({ ...previous, [draftKey]: formatCurrencyWithCommas(e.target.value) }))} placeholder="مبلغ پرداختی (ریال)" className="h-9 min-w-0 flex-1 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8]" />
                              <select value={commissionMethodDrafts[draftKey] || commissionPaymentMethods[0] || ''} disabled={!commissionPaymentMethods.length} onChange={(e) => setCommissionMethodDrafts((previous) => ({ ...previous, [draftKey]: e.target.value }))} aria-label="روش پرداخت کارانه" className="h-9 rounded-lg border border-[#3D4050] bg-[#343644] px-2 text-xs text-[#F4F3F8] disabled:opacity-50">
                                {!commissionPaymentMethods.length && <option value="">روش پرداخت تعریف نشده است</option>}
                                {commissionPaymentMethods.map((method) => <option key={method} value={method}>{method}</option>)}
                              </select>
                              <button type="button" disabled={!commissionPaymentMethods.length} onClick={() => handlePayDoctorCommission(doctor.id, period.type, period.key, remaining)} className="h-9 rounded-lg bg-[#2EC4A6] px-3 text-xs font-bold text-[#171821] disabled:opacity-40">ثبت پرداخت</button>
                            </div>
                          )}
                      </div>
                    );
                  })}
                  {doctors.length === 0 && <p className="py-8 text-center text-xs text-[#85869A]">پزشکی در فهرست پرسنل ثبت نشده است.</p>}
                </section>
              );
            })}
          </div>

          <section className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-3">
            <h4 className="text-sm font-bold text-[#F4F3F8]">دفتر سوابق پرداخت و تسویه پزشکان</h4>
            <div className="overflow-x-auto text-xs">
              <table className="w-full min-w-[800px] text-right">
                <thead><tr className="text-[#85869A] border-b border-[#30323E]">
                  <th className="py-2.5">پزشک</th><th>دوره</th><th>مبلغ پرداخت (ریال)</th><th>روش پرداخت</th><th>تاریخ</th><th>ثبت‌کننده</th><th>توضیح</th>
                </tr></thead>
                <tbody className="divide-y divide-[#30323E]/50">
                  {doctorCommissionPayments.map((payment) => (
                    <tr key={payment.id}>
                      <td className="py-3 font-bold text-[#F4F3F8]">{payment.doctorName}</td>
                      <td className="py-3 text-[#B9B8C8]">
                        {payment.periodType === 'patient_month'
                          ? 'ماهانه · ' + toPersianDigits(payment.periodKey)
                          : (() => {
                              const [year, quarterText] = payment.periodKey.split('-Q');
                              const season = ['بهار', 'تابستان', 'پاییز', 'زمستان'][Number(quarterText) - 1];
                              return season ? 'فصلی · ' + toPersianDigits(year) + ' · ' + season : 'فصلی · ' + toPersianDigits(payment.periodKey);
                            })()}
                      </td>
                      <td className="py-3 font-bold text-[#2EC4A6]">{formatToman(payment.amount)} ریال</td>
                      <td className="py-3">{payment.method || '—'}</td>
                      <td className="py-3">{toPersianDigits(payment.paidAtJalali)}</td>
                      <td className="py-3">{payment.paidBy}</td>
                      <td className="py-3 text-[#85869A]">{payment.note || '—'}</td>
                    </tr>
                  ))}
                  {doctorCommissionPayments.length === 0 && <tr><td colSpan={7} className="py-10 text-center text-[#85869A]">هنوز پرداخت کارانه‌ای ثبت نشده است.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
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
              <div className="text-lg font-bold text-[#F4F3F8] mt-1">{formatToman(totalActiveInstallmentPrincipal)} ریال</div>
            </div>
            <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4">
              <span className="text-xs text-[#85869A]">مانده کل اقساط</span>
              <div className="text-lg font-bold text-[#59A7F5] mt-1">{formatToman(totalInstallmentOutstanding)} ریال</div>
            </div>
            <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-4">
              <span className="text-xs text-[#85869A]">اقساط سررسیدگذشته پرداخت‌نشده</span>
              <div className="text-lg font-bold text-[#EF5B6B] mt-1">{toPersianDigits(overdueInstallments.length)} مورد</div>
              <div className="text-xs text-[#EF5B6B] mt-1">{formatToman(totalOverdueInstallmentAmount)} ریال</div>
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
                    const patient = patients.find((item) => item.fileNumber === plan.fileNumber);
                    const outstanding = getPlanOutstanding(plan);
                    const statusLabel = plan.status === 'active' ? 'فعال' : plan.status === 'completed' ? 'تکمیل‌شده' : 'لغوشده';
                    return (
                      <tr key={plan.id} className="hover:bg-[#2B2D39]/40">
                        <td className="py-3 font-bold text-[#8B5CF6]">{toPersianDigits(plan.planNumber)}</td>
                        <td className="py-3 text-[#F4F3F8]">{plan.patientName} <span className="text-[#85869A]">({toPersianDigits(plan.fileNumber)})</span></td>
                        <td className="py-3 text-[#B9B8C8]">{patient?.organizationName || '—'}</td>
                        <td className="py-3 tabular-nums">{formatToman(plan.totalAmount)} ریال</td>
                        <td className="py-3 tabular-nums font-bold text-[#59A7F5]">{formatToman(outstanding)} ریال</td>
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
              <span className="text-xs font-bold text-[#EF5B6B]">{formatToman(totalOverdueInstallmentAmount)} ریال مانده معوق</span>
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
                      <td>{formatToman(item.amount)} ریال</td>
                      <td>{formatToman(item.paidAmount)} ریال</td>
                      <td className="font-bold text-[#EF5B6B]">{formatToman(item.remaining)} ریال</td>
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
                      <td className="font-bold text-[#59A7F5]">{formatToman(item.outstanding)} ریال</td>
                      <td>{toPersianDigits(item.overdueCount)}</td>
                      <td className="font-bold text-[#EF5B6B]">{formatToman(item.overdueAmount)} ریال</td>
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
      {activeTab === 'claims' && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <h3 className="text-sm font-bold text-[#F4F3F8]">اسناد و مطالبات ارسالی به بیمه‌های طرف قرارداد</h3>
            <span className="text-xs text-[#59A7F5] font-bold">
              مجموع مطالبات باز: {formatToman(totalInsuranceReceivable)} ریال
            </span>
          </div>

          <div className="overflow-x-auto text-xs">
            <table className="w-full text-right">
              <thead>
                <tr className="text-[#85869A] border-b border-[#30323E] pb-2">
                  <th className="py-2.5">پرونده</th>
                  <th className="py-2.5">نام بیمار</th>
                  <th className="py-2.5">شرکت بیمه</th>
                  <th className="py-2.5">شرح خدمت</th>
                  <th className="py-2.5">مبلغ سند / سهم خالص بیمه</th>
                  <th className="py-2.5">مبلغ تأیید شده</th>
                  <th className="py-2.5">وصول‌شده</th>
                  <th className="py-2.5">مانده مطالبه</th>
                  <th className="py-2.5">وضعیت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {claims.filter((c) => getClaimInsuranceOutstanding(c, insuranceReceipts) > 0).map((c) => (
                  <tr key={c.id} className="hover:bg-[#2B2D39]/40">
                    <td className="py-3 font-semibold text-[#8B5CF6] tabular-nums">{toPersianDigits(c.fileNumber)}</td>
                    <td className="py-3 font-bold text-[#F4F3F8]">{c.patientName}</td>
                    <td className="py-3 text-[#B9B8C8]">{c.insurerName}</td>
                    <td className="py-3 text-[#F4F3F8]">{c.serviceName}</td>
                    <td className="py-3 font-bold text-[#59A7F5] tabular-nums"><div>{formatToman(c.claimedAmount)} ریال</div><div className="text-[10px] font-normal text-[#85869A]">سهم خالص بیمه: {formatToman(c.expectedInsuranceAmount ?? c.claimedAmount)} ریال</div></td>
                    <td className="py-3 font-bold text-[#2EC4A6] tabular-nums">{formatToman(c.acceptedAmount)} ریال</td>
                    <td className="py-3 tabular-nums">{formatToman(insuranceReceipts.filter((receipt) => receipt.claimId === c.id).reduce((sum, receipt) => sum + receipt.amount, 0))} ریال</td>
                    <td className="py-3 font-bold text-[#59A7F5] tabular-nums">{formatToman(getClaimInsuranceOutstanding(c, insuranceReceipts))} ریال</td>
                    <td className="py-3">
                      <span className={`px-2 py-0.5 rounded-md font-semibold text-[10px] ${
                        c.status === 'accepted' ? 'bg-[#2EC4A6]/20 text-[#2EC4A6]' : 'bg-[#59A7F5]/20 text-[#59A7F5]'
                      }`}>
                        {c.status === 'accepted' ? 'تأیید شده' : 'ارسال شده'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* NEW EXPENSE MODAL */}
      {isExpenseModalOpen && (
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
                  placeholder="مبلغ به ت"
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
                  className="h-10 px-5 rounded-xl bg-[#8B5CF6] hover:bg-[#9B70FA] text-white font-bold"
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
