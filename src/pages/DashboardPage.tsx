/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import packageJson from '../../package.json';
import {
  Calendar as CalendarIcon,
  CreditCard,
  Wallet,
  Package,
  Zap,
  TrendingUp,
  ShieldCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Edit2,
  Trash2,
  UserPlus,
  CalendarPlus,
  ArrowLeft,
} from 'lucide-react';
import { useClinic } from '../context/ClinicContext';
import { hasPermission } from '../utils/authorization';
import {
  generateJalaliMonthDays,
  toPersianDigits,
  formatRial,
  JALALI_WEEKDAY_NAMES,
  JALALI_MONTH_NAMES,
  getCurrentJalaliDate,
  getDaysInJalaliMonth,
} from '../utils/jalali';

export const DashboardPage: React.FC = () => {
  const {
    queryAppointments,
    queryTreatments,
    getAppointmentCountsByDate,
    getDashboardFinancialSummary,
    inventory,
    auditLogs,
    setActiveModule,
    cancelAppointment,
    currentUser,
    clinicIdentity,
  } = useClinic();

  const latestBackup = auditLogs.find((entry) => entry.action === 'تهیه فایل بکاپ رمزنگاری‌شده');
  const canViewAccounting = hasPermission(currentUser, 'view_accounting');
  const canViewPatientBalances = hasPermission(currentUser, 'view_financial_balance');

  const todayJalali = getCurrentJalaliDate();
  const todayParts = todayJalali.replace(/[۰-۹]/g, (w) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(w).toString()).split('/').map(Number);
  const todayKey = todayParts.map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('/');
  const [currentYear, setCurrentYear] = useState(todayParts[0]);
  const [currentMonth, setCurrentMonth] = useState(todayParts[1]);
  const [selectedDay, setSelectedDay] = useState(todayParts[2]);
  const [appointmentsByDate, setAppointmentsByDate] = useState<Record<string, number>>({});
  const [todayAppointments, setTodayAppointments] = useState<import('../types').Appointment[]>([]);
  const [todayAppointmentsTotal, setTodayAppointmentsTotal] = useState(0);
  const [todayTreatmentsTotal, setTodayTreatmentsTotal] = useState(0);
  const [selectedDayAppointments, setSelectedDayAppointments] = useState<import('../types').Appointment[]>([]);
  const [appointmentRefresh, setAppointmentRefresh] = useState(0);
  const [financialYear, setFinancialYear] = useState(todayParts[0]);
  const [financialMonth, setFinancialMonth] = useState(todayParts[1]);
  const monthPrefix = String(financialYear) + '/' + String(financialMonth).padStart(2, '0') + '/';

  const [dashboardSummary, setDashboardSummary] = useState({
    todayIncome: 0,
    todayDebt: 0,
    monthIncomeTotal: 0,
    monthExpenseTotal: 0,
    monthNetTotal: 0,
    monthPeriodFinancials: [
      { startDay: 1, endDay: 7, income: 0, expense: 0 },
      { startDay: 8, endDay: 14, income: 0, expense: 0 },
      { startDay: 15, endDay: 21, income: 0, expense: 0 },
      { startDay: 22, endDay: 31, income: 0, expense: 0 },
    ],
  });

  useEffect(() => {
    let active = true;
    getDashboardFinancialSummary({
      todayJalali: todayKey,
      monthStart: monthPrefix + '01',
      monthEnd: monthPrefix + '31',
    }).then(summary => {
      if (active) setDashboardSummary(summary);
    }).catch(error => {
      console.error('Could not load dashboard financial summary:', error);
      if (active) setDashboardSummary({
        todayIncome: 0,
        todayDebt: 0,
        monthIncomeTotal: 0,
        monthExpenseTotal: 0,
        monthNetTotal: 0,
        monthPeriodFinancials: [
          { startDay: 1, endDay: 7, income: 0, expense: 0 },
          { startDay: 8, endDay: 14, income: 0, expense: 0 },
          { startDay: 15, endDay: 21, income: 0, expense: 0 },
          { startDay: 22, endDay: 31, income: 0, expense: 0 },
        ],
      });
    });
    return () => { active = false; };
  }, [todayKey, monthPrefix, getDashboardFinancialSummary]);


  const selectedDateKey = String(currentYear) + '/' + String(currentMonth).padStart(2, '0') + '/' + String(selectedDay).padStart(2, '0');

  useEffect(() => {
    let active = true;
    const dateStart = String(currentYear) + '/' + String(currentMonth).padStart(2, '0') + '/01';
    const dateEnd = String(currentYear) + '/' + String(currentMonth).padStart(2, '0') + '/' +
      String(getDaysInJalaliMonth(currentYear, currentMonth)).padStart(2, '0');
    getAppointmentCountsByDate({ dateStart, dateEnd }).then(rows => {
      if (!active) return;
      const counts: Record<string, number> = {};
      rows.forEach(row => {
        const key = row.dateJalali.replace(/[۰-۹]/g, digit => '۰۱۲۳۴۵۶۷۸۹'.indexOf(digit).toString());
        counts[key] = (counts[key] || 0) + row.count;
      });
      setAppointmentsByDate(counts);
    }).catch(error => {
      console.error('Could not load dashboard appointment calendar counts:', error);
      if (active) setAppointmentsByDate({});
    });
    return () => { active = false; };
  }, [currentYear, currentMonth, getAppointmentCountsByDate]);

  useEffect(() => {
    let active = true;
    queryAppointments({ dateStart: todayKey, dateEnd: todayKey, limit: 100, offset: 0 })
      .then(page => {
        if (!active) return;
        setTodayAppointments(page.records);
        setTodayAppointmentsTotal(page.total);
      })
      .catch(error => {
        console.error('Could not load dashboard today appointments:', error);
        if (active) {
          setTodayAppointments([]);
          setTodayAppointmentsTotal(0);
        }
      });
    return () => { active = false; };
  }, [todayKey, appointmentRefresh, queryAppointments]);

  useEffect(() => {
    let active = true;
    queryTreatments({ dateStart: todayKey, dateEnd: todayKey, limit: 1, offset: 0 })
      .then(page => { if (active) setTodayTreatmentsTotal(page.total); })
      .catch(error => {
        console.error('Could not load dashboard today treatment count:', error);
        if (active) setTodayTreatmentsTotal(0);
      });
    return () => { active = false; };
  }, [todayKey, queryTreatments]);

  useEffect(() => {
    let active = true;
    queryAppointments({ dateStart: selectedDateKey, dateEnd: selectedDateKey, limit: 100, offset: 0 })
      .then(page => { if (active) setSelectedDayAppointments(page.records); })
      .catch(error => {
        console.error('Could not load selected dashboard day appointments:', error);
        if (active) setSelectedDayAppointments([]);
      });
    return () => { active = false; };
  }, [selectedDateKey, appointmentRefresh, queryAppointments]);

  // Jalali Calendar Days matrix
  const calendarDays = generateJalaliMonthDays(currentYear, currentMonth, appointmentsByDate);

  // Live Tehran-local metrics replace the demo values previously shown here.
  const todayIncome = dashboardSummary.todayIncome;
  const todayDebt = dashboardSummary.todayDebt;
  const activeInventory = inventory.filter((item) => item.isActive !== false);
  const lowStockItems = activeInventory.filter((item) => item.status === 'low' || item.status === 'depleted');
  const activeInventoryItems = activeInventory.filter((item) => item.status !== 'depleted').length;

  const monthIncomeTotal = dashboardSummary.monthIncomeTotal;
  const monthExpenseTotal = dashboardSummary.monthExpenseTotal;
  const monthNetTotal = dashboardSummary.monthNetTotal;
  const monthPeriodFinancials = dashboardSummary.monthPeriodFinancials.map((period, periodIndex) => ({
    ...period,
    label: periodIndex === 3 ? 'بازه چهارم (۲۲ تا پایان ماه)' :
      `بازه ${['اول', 'دوم', 'سوم'][periodIndex]} (${toPersianDigits(period.startDay)} تا ${toPersianDigits(period.endDay)})`,
  }));
  const periodMaxValue = Math.max(1, ...monthPeriodFinancials.flatMap((period) => [period.income, period.expense]));

  // Next/prev month
  const handlePrevMonth = () => {
    setSelectedDay(1);
    if (currentMonth === 1) {
      setCurrentMonth(12);
      setCurrentYear((y) => y - 1);
    } else {
      setCurrentMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    setSelectedDay(1);
    if (currentMonth === 12) {
      setCurrentMonth(1);
      setCurrentYear((y) => y + 1);
    } else {
      setCurrentMonth((m) => m + 1);
    }
  };

  return (
    <div className="space-y-4 pb-4">
      {/* ===================== ROW 1: 5 KPI CARDS ===================== */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3.5">
        {/* Card 1: Today's Appointments */}
        <div
          onClick={() => setActiveModule('appointments')}
          className="bg-[#242631] hover:bg-[#2B2D39] border border-[#3D4050] rounded-2xl p-4 flex items-center gap-3.5 cursor-pointer transition-colors"
        >
          <div className="w-12 h-12 rounded-full bg-[#59A7F5]/15 border border-[#59A7F5]/30 flex items-center justify-center text-[#59A7F5] shrink-0">
            <CalendarIcon size={22} />
          </div>
          <div>
            <span className="text-xs text-[#B9B8C8] font-medium">نوبت‌های امروز</span>
            <div className="text-xl font-bold text-[#F4F3F8] mt-0.5 tabular-nums">
              {toPersianDigits(todayAppointmentsTotal)} نوبت
            </div>
          </div>
        </div>

        {/* Card 2: Today's Treatments */}
        <div
          onClick={() => setActiveModule('treatments')}
          className="bg-[#242631] hover:bg-[#2B2D39] border border-[#3D4050] rounded-2xl p-4 flex items-center gap-3.5 cursor-pointer transition-colors"
        >
          <div className="w-12 h-12 rounded-full bg-[#59A7F5]/15 border border-[#59A7F5]/30 flex items-center justify-center text-[#9CCBFA] shrink-0">
            <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2C7.5 2 4 4.5 4 8c0 3 1.5 6 2.5 9 1 3 2 5 3.5 5 1.5 0 1.5-3 2-5 .5 2 .5 5 2 5 1.5 0 2.5-2 3.5-5 1-3 2.5-6 2.5-9 0-3.5-3.5-6-8-6z" />
              <path d="M9 7c1 1 2 1 3 0" />
            </svg>
          </div>
          <div>
            <span className="text-xs text-[#B9B8C8] font-medium">درمان‌های امروز</span>
            <div className="text-xl font-bold text-[#F4F3F8] mt-0.5 tabular-nums">
              {toPersianDigits(todayTreatmentsTotal)} مورد
            </div>
          </div>
        </div>

        {canViewAccounting && (
          <>
        {/* Card 3: Today's Income */}
        <div
          onClick={() => setActiveModule('payments')}
          className="bg-[#242631] hover:bg-[#2B2D39] border border-[#3D4050] rounded-2xl p-4 flex items-center gap-3.5 cursor-pointer transition-colors"
        >
          <div className="w-12 h-12 rounded-full bg-[#59A7F5]/15 border border-[#59A7F5]/30 flex items-center justify-center text-[#59A7F5] shrink-0">
            <CreditCard size={22} />
          </div>
          <div>
            <span className="text-xs text-[#59A7F5] font-medium">درآمد امروز</span>
            <div className="text-lg font-bold text-[#F4F3F8] mt-0.5 tabular-nums">
              {formatRial(todayIncome)} <span className="text-xs font-normal text-[#B9B8C8]">ریال</span>
            </div>
          </div>
        </div>

          </>
        )}

        {canViewPatientBalances && (
          <>
        {/* Card 4: Patients Debt */}
        <div
          onClick={() => setActiveModule('patients')}
          className="bg-[#242631] hover:bg-[#2B2D39] border border-[#3D4050] rounded-2xl p-4 flex items-center gap-3.5 cursor-pointer transition-colors"
        >
          <div className="w-12 h-12 rounded-full bg-[#2EC4A6]/15 border border-[#2EC4A6]/30 flex items-center justify-center text-[#2EC4A6] shrink-0">
            <Wallet size={22} />
          </div>
          <div>
            <span className="text-xs text-[#B9B8C8] font-medium">بدهی بیماران</span>
            <div className="text-lg font-bold text-[#F4F3F8] mt-0.5 tabular-nums">
              {formatRial(todayDebt)} <span className="text-xs font-normal text-[#B9B8C8]">ریال</span>
            </div>
          </div>
        </div>

          </>
        )}

        {/* Card 5: Inventory Stock */}
        <div
          onClick={() => setActiveModule('inventory')}
          className="bg-[#242631] hover:bg-[#2B2D39] border border-[#3D4050] rounded-2xl p-4 flex items-center gap-3.5 cursor-pointer transition-colors"
        >
          <div className="w-12 h-12 rounded-full bg-[#59A7F5]/15 border border-[#59A7F5]/30 flex items-center justify-center text-[#9CCBFA] shrink-0">
            <Package size={22} />
          </div>
          <div>
            <span className="text-xs text-[#B9B8C8] font-medium">موجودی انبار</span>
            <div className="text-base font-bold text-[#F4F3F8] mt-0.5 tabular-nums">
              {toPersianDigits(activeInventoryItems)} قلم <span className="text-xs text-[#F5B544] font-medium">({toPersianDigits(lowStockItems.length)} مورد نیازمند تأمین)</span>
            </div>
          </div>
        </div>
      </div>

      {/* ===================== ROW 2: CALENDAR (38%) + APPOINTMENTS (62%) ===================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        {/* Right in RTL: Today's Appointments (62% => ~7 cols) */}
        <div className="lg:col-span-7 bg-[#242631] border border-[#3D4050] rounded-2xl p-5 flex flex-col justify-between">
          <div>
            {/* Header */}
            <div className="flex items-center justify-between pb-3.5 border-b border-[#30323E] mb-3">
              <div className="flex items-center gap-2.5">
                <CalendarIcon size={18} className="text-[#59A7F5]" />
                <h3 className="text-sm font-bold text-[#F4F3F8]">نوبت‌های {toPersianDigits(selectedDateKey)}</h3>
              </div>
              <button
                onClick={() => setActiveModule('appointments')}
                className="text-xs text-[#9CCBFA] hover:text-[#9CCBFA] font-medium flex items-center gap-1 transition-colors"
              >
                <span>مشاهده همه</span>
                <ArrowLeft size={13} />
              </button>
            </div>

            {/* Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead>
                  <tr className="text-[#B9B8C8] border-b border-[#30323E]/80 pb-2">
                    <th className="py-2.5 font-medium">ساعت</th>
                    <th className="py-2.5 font-medium">نام بیمار</th>
                    <th className="py-2.5 font-medium">پزشک</th>
                    <th className="py-2.5 font-medium">وضعیت</th>
                    <th className="py-2.5 font-medium text-center">عملیات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#30323E]/50">
                  {selectedDayAppointments.slice(0, 8).map((apt) => {
                    const statusConfig = {
                      done: { label: 'انجام شد', color: 'text-[#2EC4A6]', dot: 'bg-[#2EC4A6]' },
                      visiting: { label: 'در حال مراجعه', color: 'text-[#59A7F5]', dot: 'bg-[#59A7F5]' },
                      registered: { label: 'ثبت شده', color: 'text-[#F5B544]', dot: 'bg-[#F5B544]' },
                      waiting: { label: 'در انتظار', color: 'text-[#B9B8C8]', dot: 'bg-[#B9B8C8]' },
                      cancelled: { label: 'لغو شده', color: 'text-[#EF5B6B]', dot: 'bg-[#EF5B6B]' },
                    }[apt.status] || {
                      label: apt.status || 'نامشخص',
                      color: 'text-[#B9B8C8]',
                      dot: 'bg-[#B9B8C8]',
                    };

                    return (
                      <tr key={apt.id} className="hover:bg-[#2B2D39]/60 transition-colors group">
                        <td className="py-3 font-medium text-[#F4F3F8] tabular-nums">{toPersianDigits(apt.time)}</td>
                        <td className="py-3 font-semibold text-[#F4F3F8]">{apt.patientName}</td>
                        <td className="py-3 text-[#B9B8C8]">{apt.doctorName}</td>
                        <td className="py-3">
                          <div className="flex items-center gap-1.5">
                            <span className={`w-2 h-2 rounded-full ${statusConfig.dot}`} />
                            <span className={`text-[11px] font-medium ${statusConfig.color}`}>
                              {statusConfig.label}
                            </span>
                          </div>
                        </td>
                        <td className="py-3">
                          <div className="flex items-center justify-center gap-2">
                            <button
                              onClick={() => setActiveModule('appointments')}
                              className="text-[#B9B8C8] hover:text-[#59A7F5] transition-colors"
                              title="مشاهده جزئیات"
                            >
                              <Eye size={15} />
                            </button>
                            <button
                              onClick={() => setActiveModule('appointments')}
                              className="text-[#B9B8C8] hover:text-[#F5B544] transition-colors"
                              title="ویرایش"
                            >
                              <Edit2 size={14} />
                            </button>
                            <button
                              onClick={() => {
                                if (confirm(`آیا از لغو نوبت ${apt.patientName} مطمئن هستید؟`)) {
                                  cancelAppointment(apt.id, 'لغو توسط منشی در داشبورد');
                                  setAppointmentRefresh(value => value + 1);
                                }
                              }}
                              className="text-[#B9B8C8] hover:text-[#EF5B6B] transition-colors"
                              title="لغو نوبت"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Left in RTL: Jalali Calendar (38% => ~5 cols) */}
        <div className="lg:col-span-5 bg-[#242631] border border-[#3D4050] rounded-2xl p-5 flex flex-col justify-between">
          <div>
            {/* Calendar Month Header */}
            <div className="flex items-center justify-between pb-3.5 border-b border-[#30323E] mb-3">
              <div className="flex items-center gap-2">
                <div className="w-3.5 h-3.5 rounded bg-[#59A7F5]/30 flex items-center justify-center text-[#9CCBFA]">
                  <CalendarIcon size={12} />
                </div>
                <span className="text-sm font-bold text-[#F4F3F8]">{JALALI_MONTH_NAMES[currentMonth - 1]} {toPersianDigits(currentYear)}</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={handleNextMonth}
                  className="w-7 h-7 rounded-lg bg-[#2B2D39] hover:bg-[#343644] text-[#B9B8C8] flex items-center justify-center transition-colors"
                  title="ماه بعد"
                >
                  <ChevronRight size={14} />
                </button>
                <button
                  onClick={handlePrevMonth}
                  className="w-7 h-7 rounded-lg bg-[#2B2D39] hover:bg-[#343644] text-[#B9B8C8] flex items-center justify-center transition-colors"
                  title="ماه قبل"
                >
                  <ChevronLeft size={14} />
                </button>
              </div>
            </div>

            {/* Weekdays */}
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-[#B9B8C8] mb-2">
              {JALALI_WEEKDAY_NAMES.map((w, idx) => (
                <div key={idx} className={idx === 6 ? 'text-[#EF5B6B]' : ''}>
                  {w}
                </div>
              ))}
            </div>

            {/* Calendar Days Matrix */}
            <div className="grid grid-cols-7 gap-1 text-center text-xs">
              {calendarDays.map((day, idx) => {
                const isSelected = day.dayNumber === selectedDay && day.isCurrentMonth;
                const isFri = day.isHoliday;

                return (
                  <button
                    key={idx}
                    onClick={() => day.isCurrentMonth && setSelectedDay(day.dayNumber)}
                    disabled={!day.isCurrentMonth}
                    className={`h-8 rounded-lg flex items-center justify-center font-medium transition-all relative ${
                      !day.isCurrentMonth
                        ? 'opacity-20 cursor-default'
                        : isSelected
                        ? 'bg-[#59A7F5] text-white font-bold shadow-md shadow-[#59A7F5]/40'
                        : day.isToday
                        ? 'border border-[#59A7F5] text-[#F4F3F8]'
                        : isFri
                        ? 'text-[#EF5B6B] hover:bg-[#2B2D39]'
                        : 'text-[#F4F3F8] hover:bg-[#2B2D39]'
                    }`}
                  >
                    <span>{toPersianDigits(day.dayNumber)}</span>
                    {day.appointmentsCount > 0 && day.isCurrentMonth && <span className="absolute bottom-0.5 w-1 h-1 rounded-full bg-[#59A7F5]" title={toPersianDigits(day.appointmentsCount) + ' نوبت'} />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Calendar Legend matching screenshot */}
          <div className="flex items-center justify-center gap-5 pt-3 border-t border-[#30323E] text-[11px] text-[#B9B8C8] mt-3">
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#59A7F5]" />
              <span>روز کاری</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#59A7F5]" />
              <span>مناسبت</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-[#EF5B6B]" />
              <span>تعطیل</span>
            </div>
          </div>
        </div>
      </div>

      {/* ===================== ROW 3: QUICK ACTIONS + FINANCIAL SUMMARY + SYSTEM STATUS ===================== */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
        {/* Quick Actions (Zap) */}
        <div className="md:col-span-3 bg-[#242631] border border-[#3D4050] rounded-2xl p-4 flex flex-col justify-between">
          <div className="flex items-center gap-2 pb-3 border-b border-[#30323E] mb-3">
            <Zap size={16} className="text-[#59A7F5]" />
            <h3 className="text-xs font-bold text-[#F4F3F8]">عملیات سریع</h3>
          </div>

          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <button
              onClick={() => setActiveModule('patients')}
              className="p-2.5 rounded-xl bg-[#2B2D39] hover:bg-[#343644] border border-[#3D4050] text-[#F4F3F8] flex flex-col items-center justify-center gap-1.5 transition-colors"
            >
              <div className="w-8 h-8 rounded-lg bg-[#343644] text-[#59A7F5] flex items-center justify-center">
                <UserPlus size={16} />
              </div>
              <span className="text-[11px] font-medium">پرونده جدید</span>
            </button>

            <button
              onClick={() => setActiveModule('appointments')}
              className="p-2.5 rounded-xl bg-[#2B2D39] hover:bg-[#343644] border border-[#3D4050] text-[#F4F3F8] flex flex-col items-center justify-center gap-1.5 transition-colors"
            >
              <div className="w-8 h-8 rounded-lg bg-[#59A7F5]/15 text-[#59A7F5] flex items-center justify-center">
                <CalendarPlus size={16} />
              </div>
              <span className="text-[11px] font-medium">ثبت نوبت</span>
            </button>

            <button
              onClick={() => setActiveModule('treatments')}
              className="p-2.5 rounded-xl bg-[#2B2D39] hover:bg-[#343644] border border-[#3D4050] text-[#F4F3F8] flex flex-col items-center justify-center gap-1.5 transition-colors"
            >
              <div className="w-8 h-8 rounded-lg bg-[#59A7F5]/15 text-[#59A7F5] flex items-center justify-center">
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M12 2C7.5 2 4 4.5 4 8c0 3 1.5 6 2.5 9 1 3 2 5 3.5 5 1.5 0 1.5-3 2-5 .5 2 .5 5 2 5 1.5 0 2.5-2 3.5-5 1-3 2.5-6 2.5-9 0-3.5-3.5-6-8-6z" />
                </svg>
              </div>
              <span className="text-[11px] font-medium">ثبت درمان</span>
            </button>

            <button
              onClick={() => setActiveModule('payments')}
              className="p-2.5 rounded-xl bg-[#2B2D39] hover:bg-[#343644] border border-[#3D4050] text-[#F4F3F8] flex flex-col items-center justify-center gap-1.5 transition-colors"
            >
              <div className="w-8 h-8 rounded-lg bg-[#2EC4A6]/15 text-[#2EC4A6] flex items-center justify-center">
                <CreditCard size={16} />
              </div>
              <span className="text-[11px] font-medium">پرداخت</span>
            </button>

            <button
              onClick={() => setActiveModule('accounting')}
              className="p-2.5 rounded-xl bg-[#2B2D39] hover:bg-[#343644] border border-[#3D4050] text-[#F4F3F8] flex flex-col items-center justify-center gap-1.5 transition-colors"
            >
              <div className="w-8 h-8 rounded-lg bg-[#F5B544]/15 text-[#F5B544] flex items-center justify-center">
                <Wallet size={16} />
              </div>
              <span className="text-[11px] font-medium">ثبت هزینه</span>
            </button>

            <button
              onClick={() => setActiveModule('reports')}
              className="p-2.5 rounded-xl bg-[#2B2D39] hover:bg-[#343644] border border-[#3D4050] text-[#F4F3F8] flex flex-col items-center justify-center gap-1.5 transition-colors"
            >
              <div className="w-8 h-8 rounded-lg bg-[#59A7F5]/15 text-[#9CCBFA] flex items-center justify-center">
                <TrendingUp size={16} />
              </div>
              <span className="text-[11px] font-medium">گزارش روزانه</span>
            </button>
          </div>
        </div>

        {canViewAccounting && (
          <>
        {/* Center: Financial Month Summary Chart (Area/Line) */}
        <div className="md:col-span-6 bg-[#242631] border border-[#3D4050] rounded-2xl p-4 flex flex-col justify-between">
          <div className="pb-3 border-b border-[#30323E] mb-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <TrendingUp size={16} className="text-[#59A7F5]" />
                <h3 className="text-sm font-bold text-[#F4F3F8]">خلاصه مالی ماه انتخاب‌شده</h3>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs text-[#B9B8C8]" htmlFor="dashboard-financial-month">ماه</label>
                <select id="dashboard-financial-month" value={financialMonth} onChange={(event) => setFinancialMonth(Number(event.target.value))} className="h-10 min-w-[112px] rounded-lg border border-[#414653] bg-[#2B2D39] px-3 text-xs font-semibold text-[#FFFFFF] outline-none transition focus:border-[#59A7F5] focus:ring-2 focus:ring-[#59A7F5]/20">
                  {JALALI_MONTH_NAMES.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}
                </select>
                <label className="text-xs text-[#B9B8C8]" htmlFor="dashboard-financial-year">سال</label>
                <select id="dashboard-financial-year" value={financialYear} onChange={(event) => setFinancialYear(Number(event.target.value))} className="h-10 min-w-[88px] rounded-lg border border-[#414653] bg-[#2B2D39] px-3 text-xs font-semibold text-[#FFFFFF] outline-none transition focus:border-[#59A7F5] focus:ring-2 focus:ring-[#59A7F5]/20">
                  {Array.from({ length: Math.max(1, todayParts[0] - 1390 + 2) }, (_, index) => 1390 + index).map((year) => <option key={year} value={year}>{toPersianDigits(year)}</option>)}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="rounded-xl border border-[#2EC4A6]/25 bg-[#2EC4A6]/[0.06] px-3 py-2">
                <span className="block text-[11px] text-[#2EC4A6]">درآمد ثبت‌شده</span>
                <strong className="mt-1 block text-sm text-[#F4F3F8] tabular-nums">{formatRial(monthIncomeTotal)} <small className="text-[11px] font-normal text-[#B9B8C8]">ریال</small></strong>
              </div>
              <div className="rounded-xl border border-[#EF5B6B]/25 bg-[#EF5B6B]/[0.06] px-3 py-2">
                <span className="block text-[11px] text-[#EF8B96]">هزینه ثبت‌شده</span>
                <strong className="mt-1 block text-sm text-[#F4F3F8] tabular-nums">{formatRial(monthExpenseTotal)} <small className="text-[11px] font-normal text-[#B9B8C8]">ریال</small></strong>
              </div>
              <div className="rounded-xl border border-[#59A7F5]/25 bg-[#59A7F5]/[0.06] px-3 py-2">
                <span className="block text-[11px] text-[#59A7F5]">خالص ماه</span>
                <strong className="mt-1 block text-sm text-[#F4F3F8] tabular-nums">{formatRial(monthNetTotal)} <small className="text-[11px] font-normal text-[#B9B8C8]">ریال</small></strong>
              </div>
            </div>
          </div>

          {/* Actual monthly cash flow by four reporting periods; values are calculated from the clinic's saved transactions. */}
          <div className="relative h-48 w-full pt-2">
            <div className="h-full grid grid-cols-4 gap-2 items-end px-1">
              {monthPeriodFinancials.map((period, periodIndex) => (
                <div key={periodIndex} className="h-full flex flex-col justify-end items-center gap-2">
                  <div className="w-full flex items-end justify-center gap-1.5 h-[138px]">
                    <div className="w-5 rounded-t-md bg-[#2EC4A6]/80 min-h-[2px]" style={{ height: (Math.max(2, (period.income / periodMaxValue) * 100)) + '%' }} title={'دریافتی: ' + formatRial(period.income) + ' ریال'} />
                    <div className="w-5 rounded-t-md bg-[#EF5B6B]/80 min-h-[2px]" style={{ height: (Math.max(2, (period.expense / periodMaxValue) * 100)) + '%' }} title={'هزینه: ' + formatRial(period.expense) + ' ریال'} />
                  </div>
                  <span className="text-[11px] text-[#B9B8C8]">{period.label}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-center gap-4 text-[11px] text-[#B9B8C8] pt-2">
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-[#2EC4A6]" />دریافتی ثبت‌شده</span>
            <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm bg-[#EF5B6B]" />هزینه ثبت‌شده</span>
          </div>
        </div>

          </>
        )}

        {/* Left: System Status & Security */}
        <div className="md:col-span-3 bg-[#242631] border border-[#3D4050] rounded-2xl p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 pb-3 border-b border-[#30323E] mb-3">
              <ShieldCheck size={16} className="text-[#2EC4A6]" />
              <h3 className="text-xs font-bold text-[#F4F3F8]">وضعیت سیستم</h3>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between text-[#B9B8C8]">
                <div className="flex items-center gap-1.5">
                  <CheckCircle2 size={13} className="text-[#2EC4A6]" />
                  <span>آخرین بکاپ:</span>
                </div>
                <span className="font-semibold text-[#F4F3F8] tabular-nums">{latestBackup ? toPersianDigits(latestBackup.timestampJalali) : 'هنوز تهیه نشده'}</span>
              </div>

              <div className="flex items-center justify-between text-[#B9B8C8]">
                <div className="flex items-center gap-1.5">
                  <CheckCircle2 size={13} className="text-[#2EC4A6]" />
                  <span>وضعیت امنیت:</span>
                </div>
                <span className="font-semibold text-[#2EC4A6]">پشتیبان رمزنگاری‌شده؛ تهیه دستی</span>
              </div>

              <div className="flex items-center justify-between text-[#B9B8C8]">
                <div className="flex items-center gap-1.5">
                  <span className="w-3.5 h-3.5 rounded bg-[#343644] text-[#59A7F5] flex items-center justify-center text-[11px] font-bold">i</span>
                  <span>نسخه نرم‌افزار:</span>
                </div>
                <span className="font-mono text-[11px] text-[#F4F3F8]">{packageJson.version}</span>
              </div>
            </div>
          </div>

          {/* Clinic logo replaces the decorative dental illustration. */}
          <div className="relative py-3 flex items-center justify-center">
            <div className="w-24 h-24 rounded-2xl border border-[#59A7F5]/25 bg-[#343644]/20 p-3 flex items-center justify-center overflow-hidden">
              {clinicIdentity.logoDataUrl
                ? <img src={clinicIdentity.logoDataUrl} alt="لوگوی مطب" className="w-full h-full object-contain" />
                : <span className="text-3xl font-bold text-[#9CCBFA]">{clinicIdentity.name.trim().slice(0, 1) || 'م'}</span>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
