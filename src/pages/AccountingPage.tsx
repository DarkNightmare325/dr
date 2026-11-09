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
import { formatToman, toPersianDigits, getCurrentJalaliDate, parseCurrencyNumber } from '../utils/jalali';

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
    getOptionsFor,
    currentUser,
  } = useClinic();

  const [activeTab, setActiveTab] = useState<'summary' | 'patient_account' | 'expenses' | 'debtors' | 'settlements' | 'claims'>('summary');
  const [patientLookupQuery, setPatientLookupQuery] = useState('');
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

  // KPI Calculations
  const totalRevenue = payments.reduce((s, p) => s + p.netAmount, 0);
  const totalExpenses = expenses.reduce((s, e) => s + e.amount, 0);
  const netProfit = totalRevenue - totalExpenses;
  const totalPatientDebt = patients.filter((p) => p.balance > 0).reduce((s, p) => s + p.balance, 0);
  const totalInsuranceReceivable = claims.filter((c) => c.status === 'submitted' || c.status === 'accepted').reduce((s, c) => s + (c.acceptedAmount || c.claimedAmount), 0);

  // Doctors
  const doctors = staffList.filter((s) => s.role === 'doctor');

  // Patient lookup handler (Section 12.1)
  const handlePatientLookup = () => {
    setPatientLookupError('');
    if (!patientLookupQuery.trim()) {
      setPatientLookupError('لطفاً شماره پرونده یا کد ملی را وارد کنید.');
      return;
    }
    const res = searchPatient(patientLookupQuery);
    if (res.found && res.patient) {
      setActivePatient(res.patient);
      setActiveTab('patient_account');
    } else {
      setPatientLookupError(res.error || 'بیماری یافت نشد.');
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
    const amount = parseCurrencyNumber(expenseAmount);
    if (!amount || amount <= 0) {
      alert('لطفاً مبلغ هزینه را وارد کنید.');
      return;
    }
    const recordedExpense = addExpense({
      dateJalali: getCurrentJalaliDate(),
      category: expenseCategory || 'سایر هزینه‌های پیش‌بینی نشده',
      amount,
      method: expenseMethod || 'کارتخوان مطب',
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

  return (
    <div className="space-y-4">
      {/* Top Header & Patient Lookup (Section 12.1) */}
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-[#F4F3F8]">حسابداری و مدیریت مالی مطب</h2>
          <p className="text-xs text-[#B9B8C8]">
            صندوق، گزارش درآمد و هزینه‌ها، فهرست بدهکاران و ریالسویه کارانه درصدی پزشکان
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={patientLookupQuery}
            onChange={(e) => setPatientLookupQuery(e.target.value)}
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
            <span className="text-[#85869A]">پرونده #{toPersianDigits(activePatient.fileNumber)}</span>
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
            ریالراکنش‌های پرونده {activePatient.firstName}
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
          ریالسویه کارانه پزشکان
        </button>

        <button
          onClick={() => setActiveTab('claims')}
          className={`px-4 py-2 rounded-xl transition-colors ${
            activeTab === 'claims' ? 'bg-[#352746] text-[#8B5CF6] font-bold' : 'text-[#B9B8C8] hover:bg-[#2B2D39]'
          }`}
        >
          مطالبات شرکت‌های بیمه
        </button>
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
                    <th className="py-2.5">رسید #</th>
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
                      <td className="py-3 font-semibold text-[#8B5CF6] tabular-nums">#{toPersianDigits(p.receiptNumber)}</td>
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
              گردش حساب پرونده {activePatient.firstName} {activePatient.lastName} (#{toPersianDigits(activePatient.fileNumber)})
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
                  .filter((t) => t.fileNumber === activePatient.fileNumber)
                  .map((t) => (
                    <tr key={t.id} className="hover:bg-[#2B2D39]/40">
                      <td className="py-2.5 tabular-nums">{toPersianDigits(t.dateJalali)}</td>
                      <td className="py-2.5 font-medium text-[#F4F3F8]">{t.serviceName} (دندان #{toPersianDigits(t.toothNumber)})</td>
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
                      <td className="py-2.5 font-medium text-[#2EC4A6]">پرداخت وجه ({p.paymentMethod}) - رسید #{toPersianDigits(p.receiptNumber)}</td>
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
                    <td className="py-3 font-semibold text-[#8B5CF6] tabular-nums">#{toPersianDigits(p.fileNumber)}</td>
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
                        مشاهده و ریالسویه
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: DOCTOR COMMISSION SETTLEMENT */}
      {activeTab === 'settlements' && (
        <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-5 space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-[#30323E]">
            <div>
              <h3 className="text-sm font-bold text-[#F4F3F8]">محاسبه کارانه و ریالسویه درصدی پزشکان</h3>
              <p className="text-xs text-[#85869A] mt-0.5">
                مبنای ریالسویه: سهم دریافتی بیمار ماهانه + سهم بیمه فصلی
              </p>
            </div>
            <button onClick={() => window.print()} className="text-xs text-[#B9B8C8] hover:text-[#F4F3F8] flex items-center gap-1">
              <Printer size={13} />
              <span>چاپ فیش ریالسویه</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {doctors.map((doc) => {
              const docTreatments = treatments.filter((t) => t.doctorId === doc.id);
              const totalGross = docTreatments.reduce((s, t) => s + t.grossAmount, 0);
              const totalNet = docTreatments.reduce((s, t) => s + t.netPayable, 0);
              const rate = doc.doctorCommissionRate || 40;
              const doctorShare = Math.round((totalNet * rate) / 100);
              const clinicShare = totalNet - doctorShare;

              return (
                <div key={doc.id} className="p-4 rounded-xl bg-[#2B2D39] border border-[#3D4050] space-y-3 text-xs">
                  <div className="flex items-center justify-between pb-2 border-b border-[#30323E]">
                    <div>
                      <h4 className="font-bold text-sm text-[#F4F3F8]">{doc.fullName}</h4>
                      <p className="text-[11px] text-[#8B5CF6] mt-0.5">درصد ریالوافق شده کارانه: {toPersianDigits(rate)}٪</p>
                    </div>
                    <span className="px-2 py-0.5 rounded-md bg-[#2EC4A6]/20 text-[#2EC4A6] text-[10px] font-bold">
                      چرخه: ماهانه
                    </span>
                  </div>

                  <div className="space-y-1.5 text-[#B9B8C8]">
                    <div className="flex justify-between">
                      <span>تعداد درمان‌های انجام شده:</span>
                      <span className="font-bold text-[#F4F3F8] tabular-nums">{toPersianDigits(docTreatments.length)} مورد</span>
                    </div>
                    <div className="flex justify-between">
                      <span>کل کارکرد ناخالص:</span>
                      <span className="tabular-nums font-semibold text-[#F4F3F8]">{formatToman(totalGross)} ریال</span>
                    </div>
                    <div className="flex justify-between">
                      <span>خالص دریافتی (پس از کسر ریالخفیف):</span>
                      <span className="tabular-nums font-semibold text-[#F4F3F8]">{formatToman(totalNet)} ریال</span>
                    </div>
                    <div className="flex justify-between pt-2 border-t border-[#30323E] text-[#2EC4A6] font-bold text-sm">
                      <span>سهم قابل پرداخت به پزشک:</span>
                      <span className="tabular-nums">{formatToman(doctorShare)} ریال</span>
                    </div>
                    <div className="flex justify-between text-[#85869A] text-[11px]">
                      <span>سهم مانده کلینیک:</span>
                      <span className="tabular-nums">{formatToman(clinicShare)} ریال</span>
                    </div>
                  </div>

                  <button
                    onClick={() => alert(`تسویه حساب ${doc.fullName} به مبلغ ${formatToman(doctorShare)} ریال ثبت شد.`)}
                    className="w-full mt-2 h-9 rounded-xl bg-[#8B5CF6] hover:bg-[#9B70FA] text-white font-bold"
                  >
                    صدور سند ریالسویه پزشک
                  </button>
                </div>
              );
            })}
          </div>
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
                  <th className="py-2.5">مبلغ ادعایی</th>
                  <th className="py-2.5">مبلغ ریالأیید شده</th>
                  <th className="py-2.5">وضعیت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#30323E]/50">
                {claims.map((c) => (
                  <tr key={c.id} className="hover:bg-[#2B2D39]/40">
                    <td className="py-3 font-semibold text-[#8B5CF6] tabular-nums">#{toPersianDigits(c.fileNumber)}</td>
                    <td className="py-3 font-bold text-[#F4F3F8]">{c.patientName}</td>
                    <td className="py-3 text-[#B9B8C8]">{c.insurerName}</td>
                    <td className="py-3 text-[#F4F3F8]">{c.serviceName}</td>
                    <td className="py-3 font-bold text-[#59A7F5] tabular-nums">{formatToman(c.claimedAmount)} ریال</td>
                    <td className="py-3 font-bold text-[#2EC4A6] tabular-nums">{formatToman(c.acceptedAmount)} ریال</td>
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
                  type="number"
                  value={expenseAmount}
                  onChange={(e) => setExpenseAmount(e.target.value)}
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
                  placeholder="مثلاً: خرید کامپوزیت ریالوکویاما از پخش صبا"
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
