/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { Calendar, Clock, Bell, User as UserIcon, LogOut, ShieldCheck, ChevronDown, CheckCircle2, AlertTriangle, KeyRound } from 'lucide-react';
import { useClinic } from '../../context/ClinicContext';
import { hasPermission } from '../../utils/authorization';
import type { Appointment } from '../../types';
import { toPersianDigits, toEnglishDigits, getCurrentJalaliDate, formatRial } from '../../utils/jalali';

interface HeaderProps {
  onOpenWorkDayModal: () => void;
}

export const Header: React.FC<HeaderProps> = ({ onOpenWorkDayModal }) => {
  const { clinicIdentity, currentUser, logout, workDay, inventory, appointments, installmentPlans, queryAppointments, setActiveModule, updateOwnToothNumberDisplay } = useClinic();
  const [showNotifications, setShowNotifications] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [todayAppointmentRows, setTodayAppointmentRows] = useState<Appointment[]>([]);

  // Real-time clock formatted nicely in Persian
  const [currentTime, setCurrentTime] = useState('');
  const [currentDate, setCurrentDate] = useState('');

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      const h = String(now.getHours()).padStart(2, '0');
      const m = String(now.getMinutes()).padStart(2, '0');
      setCurrentTime(toPersianDigits(`${h}:${m}`));
      setCurrentDate(new Intl.DateTimeFormat('fa-IR', {
        timeZone: 'Asia/Tehran', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
      }).format(now));
    };
    updateTime();
    const interval = setInterval(updateTime, 10000);
    return () => clearInterval(interval);
  }, []);

  // Load only today's appointment rows; the encrypted database remains the source of truth.
  const todayKey = toEnglishDigits(getCurrentJalaliDate());
  useEffect(() => {
    let active = true;
    queryAppointments({
      dateStart: todayKey,
      dateEnd: todayKey,
      excludeNonActionable: true,
      limit: 100,
      offset: 0,
    }).then(page => {
      if (active) setTodayAppointmentRows(page.records);
    }).catch(error => {
      console.error('Could not load today's header appointments:', error);
      if (active) setTodayAppointmentRows([]);
    });
    return () => { active = false; };
  }, [todayKey, queryAppointments]);

  // Keep newly-created/edited local rows visible while the DB query is refreshing.
  const lowStockItems = inventory.filter((i) => i.status === 'low' || i.status === 'depleted');
  const localTodayAppointments = appointments.filter(item =>
    toEnglishDigits(item.dateJalali) === todayKey && item.status !== 'cancelled' && item.status !== 'done'
  );
  const todaysAppointments = [...new Map(
    [...todayAppointmentRows, ...localTodayAppointments].map(item => [item.id, item])
  ).values()]
    .filter(item => item.status !== 'cancelled' && item.status !== 'done')
    .sort((a, b) => toEnglishDigits(a.time).localeCompare(toEnglishDigits(b.time)));
  const overdueInstallments = installmentPlans.flatMap((plan) => plan.status === 'active'
    ? plan.installments.filter((item) => item.status !== 'paid' && item.amount > item.paidAmount && toEnglishDigits(item.dueDateJalali) < todayKey)
      .map((item) => ({ id: item.id, patientName: plan.patientName, fileNumber: plan.fileNumber, dueDate: item.dueDateJalali, remaining: item.amount - item.paidAmount }))
    : []);
  const alertCount = lowStockItems.length + todaysAppointments.length + overdueInstallments.length;

  return (
    <header className="app-header h-[72px] bg-[#20212B] border-b border-[#30323E] flex items-center justify-between px-6 select-none z-40 relative">
      {/* Right Zone: Logo & Clinic Brand */}
      <div className="flex items-center gap-3">
        <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#59A7F5]/30 to-[#263B52] border border-[#59A7F5]/50 flex items-center justify-center text-[#F4F3F8] shadow-sm shadow-[#59A7F5]/20 overflow-hidden">
          {clinicIdentity.logoDataUrl ? (
            <img src={clinicIdentity.logoDataUrl} alt="لوگوی مطب" className="w-full h-full object-contain bg-[#20212B]" />
          ) : (
            <svg className="w-6 h-6 text-[#4B96E2]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2C7.5 2 4 4.5 4 8c0 3 1.5 6 2.5 9 1 3 2 5 3.5 5 1.5 0 1.5-3 2-5 .5 2 .5 5 2 5 1.5 0 2.5-2 3.5-5 1-3 2.5-6 2.5-9 0-3.5-3.5-6-8-6z" />
              <path d="M9 7c1 1 2 1 3 0" />
            </svg>
          )}
        </div>
        <div>
          <h1 className="text-lg font-bold text-[#F4F3F8] tracking-tight">{clinicIdentity.name}</h1>
          <p className="text-xs text-[#B9B8C8]">{clinicIdentity.subtitle}</p>
        </div>
      </div>

      {/* Center Zone: Jalali Date & Time Clock */}
      <div className="hidden md:flex items-center gap-8 text-sm text-[#F4F3F8]">
        <div className="flex items-center gap-2 bg-[#242631] px-4 py-1.5 rounded-lg border border-[#30323E]">
          <Calendar size={16} className="text-[#59A7F5]" />
          <span className="font-medium text-[#F4F3F8]">{currentDate}</span>
        </div>
        <div className="flex items-center gap-2 bg-[#242631] px-4 py-1.5 rounded-lg border border-[#30323E]">
          <Clock size={16} className="text-[#59A7F5]" />
          <span className="font-medium text-[#F4F3F8] tabular-nums">ساعت: {currentTime}</span>
        </div>
      </div>

      {/* Left Zone: Notifications & User Profile */}
      <div className="flex items-center gap-4">
        {/* Notifications */}
        <div className="relative">
          <button
            onClick={() => {
              setShowNotifications(!showNotifications);
              setShowUserMenu(false);
            }}
            className="w-10 h-10 rounded-xl bg-[#242631] border border-[#3D4050] hover:bg-[#2B2D39] text-[#B9B8C8] hover:text-[#F4F3F8] flex items-center justify-center transition-colors relative"
            title="اعلان‌ها و هشدارها"
          >
            <Bell size={18} />
            {alertCount > 0 && (
              <span className="absolute -top-1 -right-1 bg-[#EF5B6B] text-white text-[11px] font-bold w-5 h-5 rounded-full flex items-center justify-center border-2 border-[#20212B] tabular-nums">
                {toPersianDigits(alertCount)}
              </span>
            )}
          </button>

          {/* Notifications Dropdown */}
          {showNotifications && (
            <div className="absolute left-0 mt-2 w-[min(26rem,calc(100vw-2rem))] bg-[#242631] border border-[#3D4050] rounded-2xl shadow-2xl p-4 z-50 animate-in fade-in slide-in-from-top-2 duration-150">
              <div className="flex items-center justify-between pb-3 border-b border-[#30323E] mb-3">
                <span className="text-sm font-semibold text-[#F4F3F8]">اعلان‌ها و هشدارهای سیستم</span>
                <span className="text-xs bg-[#EF5B6B]/20 text-[#EF5B6B] px-2 py-0.5 rounded-md">
                  {toPersianDigits(alertCount)} هشدار
                </span>
              </div>
              <div className="space-y-3 max-h-[min(70vh,30rem)] overflow-y-auto pr-0.5">
                {lowStockItems.length > 0 && <section className="space-y-2">
                  <h4 className="text-[11px] font-bold text-[#F5B544]">انبار · نیازمند رسیدگی ({toPersianDigits(lowStockItems.length)})</h4>
                  {lowStockItems.map((item) => (
                    <button type="button" key={item.id} onClick={() => { setShowNotifications(false); setActiveModule('inventory'); }} className="w-full text-right p-3 rounded-xl bg-[#2B2D39] border border-[#3D4050] hover:border-[#F5B544]/50 flex items-start gap-2.5">
                      <AlertTriangle size={16} className="text-[#F5B544] shrink-0 mt-0.5" />
                      <span><span className="block text-xs font-semibold text-[#F4F3F8]">کسری موجودی · {item.name}</span><span className="block text-[11px] text-[#B9B8C8] mt-0.5">{toPersianDigits(item.quantity)} {item.unit} باقی‌مانده</span></span>
                    </button>
                  ))}
                </section>}
                {overdueInstallments.length > 0 && <section className="space-y-2">
                  <h4 className="text-[11px] font-bold text-[#EF8B96]">اقساط · سررسید گذشته ({toPersianDigits(overdueInstallments.length)})</h4>
                  {overdueInstallments.map((item) => (
                    <button type="button" key={item.id} onClick={() => { setShowNotifications(false); setActiveModule('payments'); }} className="w-full text-right p-3 rounded-xl bg-[#2B2D39] border border-[#3D4050] hover:border-[#EF5B6B]/50 flex items-start gap-2.5">
                      <AlertTriangle size={16} className="text-[#EF8B96] shrink-0 mt-0.5" />
                      <span><span className="block text-xs font-semibold text-[#F4F3F8]">{item.patientName} · پرونده {toPersianDigits(item.fileNumber)}</span><span className="block text-[11px] text-[#B9B8C8] mt-0.5">سررسید {toPersianDigits(item.dueDate)} · مانده {formatRial(item.remaining)} ریال</span></span>
                    </button>
                  ))}
                </section>}
                {todaysAppointments.length > 0 && <section className="space-y-2">
                  <h4 className="text-[11px] font-bold text-[#59A7F5]">نوبت‌های امروز ({toPersianDigits(todaysAppointments.length)})</h4>
                  {todaysAppointments.map((item) => (
                    <button type="button" key={item.id} onClick={() => { setShowNotifications(false); setActiveModule('appointments'); }} className="w-full text-right p-3 rounded-xl bg-[#2B2D39] border border-[#3D4050] hover:border-[#59A7F5]/50 flex items-start gap-2.5">
                      <Clock size={16} className="text-[#4B96E2] shrink-0 mt-0.5" />
                      <span><span className="block text-xs font-semibold text-[#F4F3F8]">{item.patientName}</span><span className="block text-[11px] text-[#B9B8C8] mt-0.5">ساعت {toPersianDigits(item.time)} · {item.doctorName}</span></span>
                    </button>
                  ))}
                </section>}
                {alertCount === 0 && <div className="rounded-xl border border-[#3D4050] bg-[#2B2D39] p-5 text-center"><CheckCircle2 size={22} className="mx-auto mb-2 text-[#2EC4A6]" /><p className="text-xs font-semibold text-[#F4F3F8]">اعلان فعالی وجود ندارد</p><p className="mt-1 text-[11px] text-[#85869A]">موجودی، نوبت‌های امروز و سررسید اقساط بررسی شدند.</p></div>}
              </div>
            </div>
          )}
        </div>

        {/* User Profile Pill */}
        <div className="relative">
          <button
            onClick={() => {
              setShowUserMenu(!showUserMenu);
              setShowNotifications(false);
            }}
            className="flex items-center gap-3 bg-[#242631] hover:bg-[#2B2D39] border border-[#3D4050] py-1.5 px-3 rounded-xl transition-colors text-right"
          >
            <div className="w-8 h-8 rounded-full bg-[#2B2D39] border border-[#59A7F5]/40 flex items-center justify-center text-sm">
              {currentUser?.avatar || <UserIcon size={16} className="text-[#59A7F5]" />}
            </div>
            <div className="hidden sm:block">
              <div className="text-xs font-semibold text-[#F4F3F8] flex items-center gap-1.5">
                <span>کاربر: {currentUser?.fullName || 'ناشناس'}</span>
                <ChevronDown size={12} className="text-[#85869A]" />
              </div>
              <span className="text-[11px] text-[#85869A]">{currentUser?.roleTitle || ''}</span>
            </div>
          </button>

          {/* User Menu Dropdown */}
          {showUserMenu && (
            <div className="absolute left-0 mt-2 w-64 bg-[#242631] border border-[#3D4050] rounded-xl shadow-2xl p-2 z-50">
              <div className="px-3 py-2 border-b border-[#30323E] mb-1">
                <p className="text-xs font-semibold text-[#F4F3F8]">{currentUser?.fullName}</p>
                <p className="text-[11px] text-[#B9B8C8]">{currentUser?.roleTitle}</p>
              </div>
              {hasPermission(currentUser, 'change_tooth_number_display') && (
                <div className="px-3 py-2 border-b border-[#30323E] mb-1 space-y-2">
                  <label htmlFor="tooth-number-display" className="block text-[11px] font-semibold text-[#B9B8C8]">شیوه نمایش شماره دندان</label>
                  <select id="tooth-number-display" value={currentUser?.toothNumberDisplay || 'fdi'} onChange={(event) => updateOwnToothNumberDisplay(event.target.value as 'fdi' | 'palmer')} className="w-full h-9 rounded-lg bg-[#2B2D39] border border-[#3D4050] px-2 text-xs text-[#F4F3F8] outline-none focus:border-[#59A7F5]">
                    <option value="fdi">FDI · ۲۲، ۱۴، ۳۶</option>
                    <option value="palmer">پالمر · شماره با علامت ربع فک</option>
                  </select>
                </div>
              )}
              <button
                onClick={() => {
                  setShowUserMenu(false);
                  setActiveModule('change-password');
                }}
                className="w-full text-right px-3 py-2 text-xs rounded-lg text-[#B9B8C8] hover:text-[#F4F3F8] hover:bg-[#2B2D39] flex items-center gap-2"
              >
                <KeyRound size={14} className="text-[#59A7F5]" />
                <span>تغییر رمز عبور</span>
              </button>
              <button
                onClick={() => {
                  setShowUserMenu(false);
                  onOpenWorkDayModal();
                }}
                className="w-full text-right px-3 py-2 text-xs rounded-lg text-[#B9B8C8] hover:text-[#F4F3F8] hover:bg-[#2B2D39] flex items-center gap-2"
              >
                <ShieldCheck size={14} className="text-[#2EC4A6]" />
                <span>وضعیت روز کاری ({workDay.isOpen ? 'باز' : 'بسته'})</span>
              </button>
              <button
                onClick={() => {
                  setShowUserMenu(false);
                  logout();
                }}
                className="w-full text-right px-3 py-2 text-xs rounded-lg text-[#EF5B6B] hover:bg-[#EF5B6B]/10 flex items-center gap-2 mt-1 border-t border-[#30323E]"
              >
                <LogOut size={14} />
                <span>خروج از حساب کاربری</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
