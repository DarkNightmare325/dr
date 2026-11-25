/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { printElement } from '../../utils/printing';
import { X, CheckCircle, AlertOctagon, Printer, RotateCcw } from 'lucide-react';
import { useClinic } from '../../context/ClinicContext';
import { formatRial, getCurrentJalaliDate, toPersianDigits } from '../../utils/jalali';
import { isWorkDayOpenForDate } from '../../utils/workDay';
import { hasPermission } from '../../utils/authorization';

interface WorkDayModalProps {
  onClose: () => void;
}

export const WorkDayModal: React.FC<WorkDayModalProps> = ({ onClose }) => {
  const { workDay, closeWorkDay, reopenWorkDay, currentUser, appointments, treatments, payments, expenses, inventoryTransactions } = useClinic();
  const [reopenReasonInput, setReopenReasonInput] = useState('');
  const [showReopenInput, setShowReopenInput] = useState(false);
  const canCloseCurrentDay = hasPermission(currentUser, 'close_workday') && hasPermission(currentUser, 'view_accounting');
  const canReopenCurrentDay = currentUser?.role === 'manager' || hasPermission(currentUser, 'reopen_workday');
  const canPrintDailyReport = hasPermission(currentUser, 'print_documents') && hasPermission(currentUser, 'print_reports') && hasPermission(currentUser, 'view_accounting');

  // Compute live day numbers
  const today = getCurrentJalaliDate();
  const currentWorkDayOpen = isWorkDayOpenForDate(workDay, today);
  const reportDate = currentWorkDayOpen ? today : workDay.dateJalali;
  const [dailySummary, setDailySummary] = useState<{
    appointmentsCount: number; treatmentsCount: number; paymentCount: number;
    cashCollected: number; posCollected: number; paymentRevenue: number;
    insuranceCollected: number; expensesTotal: number; inventoryChanges: number;
  } | null>(null);
  useEffect(() => {
    try {
      const summary = window.clinicStorage?.getDailyActivitySummarySync
        ? window.clinicStorage.getDailyActivitySummarySync(toPersianDigits(reportDate).replace(/[۰-۹]/g, digit => '۰۱۲۳۴۵۶۷۸۹'.indexOf(digit).toString()))
        : null;
      setDailySummary(summary);
    } catch (error) {
      console.error('Could not load SQL daily activity summary:', error);
      setDailySummary(null);
    }
  }, [reportDate]);

  const todayApts = dailySummary?.appointmentsCount ?? appointments.filter((a) => a.dateJalali === reportDate).length;
  const todayTreatments = dailySummary?.treatmentsCount ?? treatments.filter((t) => t.dateJalali === reportDate).length;
  const todayPayments = dailySummary?.paymentCount ?? payments.filter((p) => p.dateJalali === reportDate).length;
  const todayExpenses = dailySummary?.expensesTotal ?? expenses.filter((e) => e.dateJalali === reportDate).reduce((sum, item) => sum + item.amount, 0);
  const todayStockTx = dailySummary?.inventoryChanges ?? inventoryTransactions.filter((tx) => tx.dateJalali === reportDate).length;

  const grossRevenue = dailySummary?.paymentRevenue ?? payments.filter((p) => p.dateJalali === reportDate).reduce((sum, item) => sum + item.netAmount, 0);
  const cashCollected = dailySummary?.cashCollected ?? payments.filter((p) => p.dateJalali === reportDate).reduce((sum, item) => sum + item.cashAmount, 0);
  const posCollected = dailySummary?.posCollected ?? payments.filter((p) => p.dateJalali === reportDate).reduce((sum, item) => sum + item.cardAmount, 0);
  const totalExpenses = typeof todayExpenses === 'number'
    ? (dailySummary ? todayExpenses : todayExpenses)
    : 0;
  const netDailyProfit = grossRevenue - totalExpenses;

  const handleCloseDay = () => {
    if (!canCloseCurrentDay) return;
    const success = closeWorkDay();
    if (!success) {
      alert('مجوز بستن روز کاری برای این حساب فعال نیست.');
      return;
    }
    alert('گزارش روز کاری ثبت و روز بسته شد.');
    onClose();
  };

  const handleReopen = () => {
    if (!canReopenCurrentDay || !reopenReasonInput.trim()) {
      alert('لطفاً دلیل بازگشایی مجدد روز کاری را ذکر کنید.');
      return;
    }
    const success = reopenWorkDay(reopenReasonInput);
    if (!success) {
      alert('مجوز بستن روز کاری و ثبت دلیل برای بازگشایی لازم است.');
      return;
    }
    alert('روز کاری مجدداً بازگشایی شد.');
    setShowReopenInput(false);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="print-surface workday-print-surface w-full max-w-2xl bg-[#242631] border border-[#3D4050] rounded-3xl p-6 shadow-2xl relative text-right animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-[#30323E] mb-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#352746] text-[#8B5CF6] flex items-center justify-center">
              <CheckCircle size={22} />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#F4F3F8]">
                {currentWorkDayOpen ? `گزارش و بستن روز کاری (${reportDate})` : `وضعیت روز کاری بسته شده (${reportDate})`}
              </h3>
              <p className="text-xs text-[#B9B8C8]">
                خلاصه تراکنش‌ها، پذیرش، درمان‌ها، دریافتی صندوق و پوز مطب
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="no-print w-8 h-8 rounded-lg bg-[#2B2D39] text-[#85869A] hover:text-[#F4F3F8] flex items-center justify-center"
          >
            <X size={18} />
          </button>
        </div>

        {/* Status Indicator */}
        <div className="mb-6 p-3.5 rounded-2xl bg-[#2B2D39] border border-[#3D4050] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span
              className={`w-3 h-3 rounded-full ${
                currentWorkDayOpen ? 'bg-[#2EC4A6] animate-pulse' : 'bg-[#EF5B6B]'
              }`}
            />
            <span className="text-sm font-semibold text-[#F4F3F8]">
              {currentWorkDayOpen ? `روز کاری ${reportDate}: در حال ثبت و فعالیت` : 'روز کاری بسته شده است'}
            </span>
          </div>
          <span className="text-xs text-[#85869A]">
            ساعت شروع: {workDay.openedAtJalali}
          </span>
        </div>

        {/* Stats Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
          <div className="p-3.5 rounded-xl bg-[#171821] border border-[#30323E]">
            <span className="text-xs text-[#85869A]">تعداد نوبت‌ها</span>
            <div className="text-lg font-bold text-[#F4F3F8] mt-1 tabular-nums">
              {toPersianDigits(todayApts)} نوبت
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#171821] border border-[#30323E]">
            <span className="text-xs text-[#85869A]">درمان‌های انجام شده</span>
            <div className="text-lg font-bold text-[#9B70FA] mt-1 tabular-nums">
              {toPersianDigits(todayTreatments)} مورد
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#171821] border border-[#30323E]">
            <span className="text-xs text-[#85869A]">درآمد ناخالص امروز</span>
            <div className="text-lg font-bold text-[#2EC4A6] mt-1 tabular-nums">
              {formatRial(grossRevenue)} ریال
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#171821] border border-[#30323E]">
            <span className="text-xs text-[#85869A]">مجموع هزینه‌ها</span>
            <div className="text-lg font-bold text-[#EF5B6B] mt-1 tabular-nums">
              {formatRial(totalExpenses)} ریال
            </div>
          </div>
        </div>

        {/* Cash vs POS Breakdown */}
        <div className="p-4 rounded-2xl bg-[#171821] border border-[#30323E] mb-6 space-y-2.5 text-xs">
          <div className="flex justify-between items-center text-[#B9B8C8]">
            <span>دریافتی کارتخوان (پوز بانک سامان و ملت):</span>
            <span className="font-semibold text-[#F4F3F8] tabular-nums">{formatRial(posCollected)} ریال</span>
          </div>
          <div className="flex justify-between items-center text-[#B9B8C8]">
            <span>موجودی نقد اضافه شده به صندوق:</span>
            <span className="font-semibold text-[#F4F3F8] tabular-nums">{formatRial(cashCollected)} ریال</span>
          </div>
          <div className="flex justify-between items-center text-[#B9B8C8]">
            <span>تراکنش‌های کاردکس انبار:</span>
            <span className="font-semibold text-[#F4F3F8] tabular-nums">{toPersianDigits(todayStockTx)} ردیف</span>
          </div>
          <div className="pt-2 border-t border-[#30323E] flex justify-between items-center text-sm font-bold text-[#2EC4A6]">
            <span>سود خالص عملکرد روز:</span>
            <span className="tabular-nums">{formatRial(netDailyProfit)} ریال</span>
          </div>
        </div>

        {/* Reopen Section if closed */}
        {!currentWorkDayOpen && canReopenCurrentDay && (
          <div className="no-print mb-6 p-4 rounded-2xl bg-[#EF5B6B]/10 border border-[#EF5B6B]/30">
            <div className="flex items-center gap-2 text-xs font-bold text-[#EF5B6B] mb-2">
              <AlertOctagon size={16} />
              <span>روز کاری توسط {workDay.closedBy || 'مدیر'} در ساعت {workDay.closedAtJalali} بسته شده است.</span>
            </div>
            {showReopenInput ? (
              <div className="space-y-3 mt-3">
                <input
                  type="text"
                  value={reopenReasonInput}
                  onChange={(e) => setReopenReasonInput(e.target.value)}
                  placeholder="دلیل بازگشایی مجدد روز کاری (مثلاً اصلاح فاکتور یا ثبت درمان جا افتاده)..."
                  className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8] placeholder-[#85869A] focus:outline-none focus:border-[#8B5CF6]"
                />
                <div className="flex justify-end gap-2">
                  <button
                    onClick={() => setShowReopenInput(false)}
                    className="px-3 py-1.5 rounded-lg bg-[#2B2D39] text-[#B9B8C8] text-xs"
                  >
                    انصراف
                  </button>
                  <button
                    onClick={handleReopen}
                    className="px-4 py-1.5 rounded-lg bg-[#EF5B6B] hover:bg-[#EF5B6B]/80 text-white text-xs font-semibold"
                  >
                    تأیید بازگشایی روز کاری
                  </button>
                </div>
              </div>
            ) : (
              <button
                onClick={() => setShowReopenInput(true)}
                className="mt-2 text-xs text-[#F4F3F8] bg-[#2B2D39] hover:bg-[#343644] px-3 py-1.5 rounded-lg border border-[#3D4050] flex items-center gap-2"
              >
                <RotateCcw size={14} className="text-[#F5B544]" />
                <span>درخواست بازگشایی مجدد روز کاری (ویژه مدیر)</span>
              </button>
            )}
          </div>
        )}

        {/* Actions */}
        <div className="no-print flex items-center justify-between pt-2">
          {canPrintDailyReport && <button
            onClick={() => printElement('.workday-print-surface')}
            className="h-10 px-4 rounded-xl bg-[#343644] hover:bg-[#3D4050] text-[#F4F3F8] text-xs font-medium flex items-center gap-2"
          >
            <Printer size={15} />
            <span>چاپ گزارش روز کاری</span>
          </button>}

          {currentWorkDayOpen && canCloseCurrentDay ? (
            <button
              onClick={handleCloseDay}
              className="h-10 px-5 rounded-xl bg-[#EF5B6B] hover:bg-[#EF5B6B]/80 active:bg-[#EF5B6B]/90 text-white text-xs font-bold shadow-md shadow-[#EF5B6B]/20"
            >
              بستن رسمی روز کاری و قفل اسناد
            </button>
          ) : (
            <button
              onClick={onClose}
              className="h-10 px-5 rounded-xl bg-[#8B5CF6] text-white text-xs font-bold"
            >
              بستن پنجره
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
