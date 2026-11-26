/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { printElement } from '../utils/printing';
import {
  Calendar as CalendarIcon,
  CalendarPlus,
  Printer,
  ChevronLeft,
  ChevronRight,
  Eye,
  Edit2,
  Trash2,
  Clock,
  User,
  AlertTriangle,
  X,
  Check,
} from 'lucide-react';
import { useClinic } from '../context/ClinicContext';
import { hasPermission } from '../utils/authorization';
import { Appointment, AppointmentStatus, Patient } from '../types';
import {
  generateJalaliMonthDays,
  toEnglishDigits,
  toPersianDigits,
  formatRial,
  JALALI_WEEKDAY_NAMES,
  JALALI_MONTH_NAMES,
  getCurrentJalaliDate,
  getDaysInJalaliMonth,
  getOfficialHoliday,
  parseRialInput,
} from '../utils/jalali';

export const AppointmentsPage: React.FC = () => {
  const {
    queryAppointments,
    getAppointmentCountsByDate,
    addAppointment,
    updateAppointment,
    cancelAppointment,
    deleteAppointment,
    staffList,
    queryPatients,
    getOptionsFor,
    currentUser,
  } = useClinic();

  const canEditAppointments = hasPermission(currentUser, 'edit_appointments');
  const canCancelAppointments = hasPermission(currentUser, 'cancel_appointments');
  const canDeleteAppointments = hasPermission(currentUser, 'delete_appointments');
  const canPrintAppointments = hasPermission(currentUser, 'print_documents') && hasPermission(currentUser, 'print_appointments') && hasPermission(currentUser, 'view_appointments');

  const todayJalali = getCurrentJalaliDate();
  const todayParts = todayJalali.replace(/[۰-۹]/g, (w) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(w).toString()).split('/').map(Number);
  const [currentYear, setCurrentYear] = useState(todayParts[0]);
  const [currentMonth, setCurrentMonth] = useState(todayParts[1]);
  const todayDateKey = todayParts.map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('/');
  const [selectedDate, setSelectedDate] = useState(todayDateKey);

  // Filters
  const [doctorFilter, setDoctorFilter] = useState('');

  // Modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingAptId, setEditingAptId] = useState<string | null>(null);

  // New/Edit Appointment Form (starts blank - Rule 12.1)
  const [formData, setFormData] = useState({
    fileNumber: '',
    patientName: '',
    patientPhone: '',
    doctorId: '',
    doctorName: '',
    dateJalali: '',
    time: '',
    durationMinutes: 1,
    reason: '',
    amount: '',
    status: 'registered' as AppointmentStatus,
    followUp: '',
  });

  const [formError, setFormError] = useState('');
  const [patientLookup, setPatientLookup] = useState('');
  const [patientLookupResults, setPatientLookupResults] = useState<Patient[]>([]);
  const [patientLookupTotal, setPatientLookupTotal] = useState(0);
  const [patientLookupPage, setPatientLookupPage] = useState(1);
  const [patientLookupHasMore, setPatientLookupHasMore] = useState(false);
  const [patientLookupLoading, setPatientLookupLoading] = useState(false);
  const [patientLookupError, setPatientLookupError] = useState('');
  const patientLookupPageSize = 25;
  const [printingAppointment, setPrintingAppointment] = useState<Appointment | null>(null);
  const [reasonDrafts, setReasonDrafts] = useState<Record<string, string>>({});
  const [appointmentsByDate, setAppointmentsByDate] = useState<Record<string, number>>({});
  const [filteredAppointments, setFilteredAppointments] = useState<Appointment[]>([]);
  const [filteredAppointmentsTotal, setFilteredAppointmentsTotal] = useState(0);
  const [filteredAppointmentsHasMore, setFilteredAppointmentsHasMore] = useState(false);
  const [appointmentsLoading, setAppointmentsLoading] = useState(false);
  const [appointmentPage, setAppointmentPage] = useState(1);
  const appointmentPageSize = 100;
  const [appointmentRefresh, setAppointmentRefresh] = useState(0);
  const [futureAppointmentRows, setFutureAppointmentRows] = useState<Appointment[]>([]);
  const [futureAppointmentTotal, setFutureAppointmentTotal] = useState(0);
  const [futureAppointmentsLoading, setFutureAppointmentsLoading] = useState(false);

  const doctors = staffList.filter((s) => s.role === 'doctor' && s.status === 'active');
  const defaultDoctorId = doctors[0]?.id || '';
  useEffect(() => {
    if (!doctorFilter && defaultDoctorId) setDoctorFilter(defaultDoctorId);
  }, [doctorFilter, defaultDoctorId]);
  useEffect(() => {
    if (!printingAppointment) return;
    const printTimer = window.setTimeout(() => printElement('.appointment-card-print-surface'), 120);
    const clearAfterPrint = () => setPrintingAppointment(null);
    window.addEventListener('afterprint', clearAfterPrint);
    return () => { window.clearTimeout(printTimer); window.removeEventListener('afterprint', clearAfterPrint); };
  }, [printingAppointment]);
  const followUpOptions = getOptionsFor('followUp');
  const appointmentTargetDateKey = toEnglishDigits(formData.dateJalali || selectedDate);

  useEffect(() => {
    setAppointmentPage(1);
  }, [selectedDate, doctorFilter]);

  useEffect(() => {
    if (!doctorFilter) {
      setFilteredAppointments([]);
      setFilteredAppointmentsTotal(0);
      setFilteredAppointmentsHasMore(false);
      setAppointmentsLoading(false);
      return;
    }
    let active = true;
    setAppointmentsLoading(true);
    queryAppointments({
      dateStart: selectedDate,
      dateEnd: selectedDate,
      doctorId: doctorFilter,
      limit: appointmentPageSize,
      offset: (appointmentPage - 1) * appointmentPageSize,
    }).then(page => {
      if (!active) return;
      setFilteredAppointments(page.records.sort((left, right) =>
        toEnglishDigits(left.time).localeCompare(toEnglishDigits(right.time))
      ));
      setFilteredAppointmentsTotal(page.total);
      setFilteredAppointmentsHasMore(page.hasMore);
    }).catch(error => {
      console.error('Could not load selected appointment day:', error);
      if (active) {
        setFilteredAppointments([]);
        setFilteredAppointmentsTotal(0);
        setFilteredAppointmentsHasMore(false);
      }
    }).finally(() => {
      if (active) setAppointmentsLoading(false);
    });
    return () => { active = false; };
  }, [selectedDate, doctorFilter, appointmentPage, appointmentRefresh, queryAppointments]);

  useEffect(() => {
    let active = true;
    const monthKey = String(currentYear) + '/' + String(currentMonth).padStart(2, '0');
    const dateStart = monthKey + '/01';
    const dateEnd = monthKey + '/' + String(getDaysInJalaliMonth(currentYear, currentMonth)).padStart(2, '0');
    getAppointmentCountsByDate({ dateStart, dateEnd }).then(rows => {
      if (!active) return;
      const counts: Record<string, number> = {};
      rows.forEach(row => {
        const key = toEnglishDigits(row.dateJalali).replace(/-/g, '/');
        counts[key] = (counts[key] || 0) + row.count;
      });
      setAppointmentsByDate(counts);
    }).catch(error => {
      console.error('Could not load appointment calendar counts:', error);
      if (active) setAppointmentsByDate({});
    });
    return () => { active = false; };
  }, [currentYear, currentMonth, getAppointmentCountsByDate]);

  useEffect(() => {
    const fileNumber = Number(toEnglishDigits(formData.fileNumber));
    const dateStart = appointmentTargetDateKey;
    if (!Number.isSafeInteger(fileNumber) || fileNumber <= 0 || !/^\d{4}\/\d{2}\/\d{2}$/.test(dateStart)) {
      setFutureAppointmentRows([]);
      setFutureAppointmentTotal(0);
      setFutureAppointmentsLoading(false);
      return;
    }
    let active = true;
    setFutureAppointmentsLoading(true);
    queryAppointments({
      dateStart,
      dateEnd: '9999/12/29',
      fileNumber,
      excludeNonActionable: true,
      limit: 100,
      offset: 0,
    }).then(page => {
      if (!active) return;
      const future = page.records.filter(appointment =>
        appointment.status !== 'cancelled' && appointment.status !== 'done' &&
        !(editingAptId && appointment.id === editingAptId)
      ).sort((left, right) =>
        toEnglishDigits(left.dateJalali).localeCompare(toEnglishDigits(right.dateJalali)) ||
        toEnglishDigits(left.time).localeCompare(toEnglishDigits(right.time))
      );
      setFutureAppointmentRows(future);
      setFutureAppointmentTotal(page.total);
    }).catch(error => {
      console.error('Could not load future patient appointments:', error);
      if (active) {
        setFutureAppointmentRows([]);
        setFutureAppointmentTotal(0);
      }
    }).finally(() => {
      if (active) setFutureAppointmentsLoading(false);
    });
    return () => { active = false; };
  }, [formData.fileNumber, appointmentTargetDateKey, editingAptId, appointmentRefresh, queryAppointments]);

  const calendarDays = generateJalaliMonthDays(currentYear, currentMonth, appointmentsByDate);
  const selectedDateParts = selectedDate.split('/').map(Number);
  const selectedDateOccasion = selectedDateParts.length === 3 ? getOfficialHoliday(selectedDateParts[0], selectedDateParts[1], selectedDateParts[2]) : undefined;



  const selectAppointmentPatient = (patient: Patient) => {
    setFormData((previous) => ({
      ...previous,
      fileNumber: String(patient.fileNumber),
      patientName: `${patient.firstName} ${patient.lastName}`,
      patientPhone: [patient.phone, patient.mobile].filter(Boolean).join(' -  '),
    }));
    setPatientLookup('');
    setPatientLookupResults([]);
    setPatientLookupError('');
    setFormError('');
  };

  const handlePatientLookup = async (pageNumber = 1) => {
    const query = patientLookup.trim();
    if (!query) {
      setPatientLookupResults([]);
      setPatientLookupTotal(0);
      setPatientLookupHasMore(false);
      setPatientLookupError('شماره پرونده، کد ملی یا نام بیمار را وارد کنید.');
      return;
    }
    setPatientLookupLoading(true);
    setPatientLookupError('');
    try {
      const result = await queryPatients({
        query, includeInactive: false, limit: patientLookupPageSize,
        offset: (pageNumber - 1) * patientLookupPageSize,
      });
      setPatientLookupResults(result.records.filter(patient => patient.isActive));
      setPatientLookupTotal(result.total);
      setPatientLookupHasMore(result.hasMore);
      setPatientLookupPage(pageNumber);
      if (result.total === 1 && result.records.length === 1) {
        selectAppointmentPatient(result.records[0]);
      } else if (result.total > 1) {
        setPatientLookupError('چند پرونده پیدا شد؛ بیمار درست را از فهرست انتخاب کنید.');
      } else {
        setPatientLookupError('پرونده فعال و قابل انتخابی پیدا نشد.');
      }
    } catch (error) {
      setPatientLookupResults([]);
      setPatientLookupTotal(0);
      setPatientLookupHasMore(false);
      setPatientLookupError(error instanceof Error ? error.message : 'جستجوی بیمار ناموفق بود.');
    } finally {
      setPatientLookupLoading(false);
    }
  };

  const handleOpenAddModal = () => {
    if (!hasPermission(currentUser, 'create_appointments')) return;
    setEditingAptId(null);
    setFormData({
      fileNumber: '',
      patientName: '',
      patientPhone: '',
      doctorId: doctorFilter || defaultDoctorId,
      doctorName: '',
      dateJalali: selectedDate,
      time: '',
      durationMinutes: 1,
      reason: '',
      amount: '',
      status: 'registered',
      followUp: '',
    });
    setFormError('');
    setPatientLookup('');
    setPatientLookupResults([]);
    setPatientLookupError('');
    setIsModalOpen(true);
  };

  const handleEditModal = (apt: Appointment) => {
    setEditingAptId(apt.id);
    setFormData({
      fileNumber: apt.fileNumber ? apt.fileNumber.toString() : '',
      patientName: apt.patientName,
      patientPhone: apt.patientPhone,
      doctorId: apt.doctorId,
      doctorName: apt.doctorName,
      dateJalali: apt.dateJalali,
      time: apt.time,
      durationMinutes: apt.durationMinutes,
      reason: apt.reason,
      amount: apt.amount ? apt.amount.toString() : '',
      status: apt.status,
      followUp: apt.followUp || '',
    });
    setFormError('');
    setPatientLookup('');
    setPatientLookupResults([]);
    setPatientLookupError('');
    setIsModalOpen(true);
  };

  const handleSaveAppointment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.patientName.trim()) {
      setFormError('نام بیمار الزامی است.');
      return;
    }
    if (!formData.doctorId) {
      setFormError('انتخاب پزشک معالج الزامی است.');
      return;
    }
    if (!formData.dateJalali || !formData.time) {
      setFormError('تاریخ و ساعت نوبت الزامی است.');
      return;
    }

    const normalizedDate = toEnglishDigits(formData.dateJalali.trim());
    const [year, month, day] = normalizedDate.split('/').map(Number);
    if (
      !Number.isInteger(year) || year < 1 ||
      !Number.isInteger(month) || month < 1 || month > 12 ||
      !Number.isInteger(day) || day < 1 || day > getDaysInJalaliMonth(year, month)
    ) {
      setFormError('تاریخ شمسی واردشده معتبر نیست.');
      return;
    }

    const normalizedTime = toEnglishDigits(formData.time.trim());
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(normalizedTime)) {
      setFormError('ساعت نوبت را به شکل ساعت:دقیقه وارد کنید.');
      return;
    }

    const fileNumberValue = formData.fileNumber.trim()
      ? Number(toEnglishDigits(formData.fileNumber.trim()))
      : undefined;
    if (fileNumberValue !== undefined && (!Number.isSafeInteger(fileNumberValue) || fileNumberValue <= 0)) {
      setFormError('شماره پرونده باید یک عدد صحیح مثبت باشد.');
      return;
    }

    const amountValue = formData.amount.trim()
      ? parseRialInput(formData.amount)
      : undefined;
    if (amountValue !== undefined && (!Number.isSafeInteger(amountValue) || amountValue < 0)) {
      setFormError('مبلغ نوبت باید یک عدد صحیح معتبر و غیرمنفی باشد.');
      return;
    }

    const durationMinutes = Number(formData.durationMinutes);
    if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 480) {
      setFormError('مدت نوبت باید بین ۱ دقیقه تا ۸ ساعت باشد.');
      return;
    }

    const [appointmentHour, appointmentMinute] = normalizedTime.split(':').map(Number);
    if (appointmentHour * 60 + appointmentMinute + durationMinutes > 24 * 60) {
      setFormError('مدت نوبت نباید از نیمه‌شب عبور کند؛ ساعت یا مدت نوبت را اصلاح کنید.');
      return;
    }

    const docObj = doctors.find((d) => d.id === formData.doctorId);
    if (!docObj) {
      setFormError('لطفاً یک پزشک فعال را انتخاب کنید.');
      return;
    }
    const docName = docObj.fullName;

    if (editingAptId) {
      const result = updateAppointment(editingAptId, {
        fileNumber: formData.fileNumber ? fileNumberValue : undefined,
        patientName: formData.patientName,
        patientPhone: formData.patientPhone,
        doctorId: formData.doctorId,
        doctorName: docName,
        dateJalali: normalizedDate,
        time: normalizedTime,
        durationMinutes,
        reason: formData.reason,
        amount: amountValue,
        status: formData.status,
        followUp: formData.followUp,
      });
      if (!result.success) {
        setFormError(result.conflictMessage || 'ویرایش نوبت انجام نشد.');
        return;
      }
      setAppointmentRefresh(value => value + 1);
      setIsModalOpen(false);
    } else {
      const result = addAppointment({
        fileNumber: formData.fileNumber ? fileNumberValue : undefined,
        patientName: formData.patientName,
        patientPhone: formData.patientPhone,
        doctorId: formData.doctorId,
        doctorName: docName,
        dateJalali: normalizedDate,
        time: normalizedTime,
        durationMinutes,
        reason: formData.reason,
        amount: amountValue,
        status: formData.status,
        followUp: formData.followUp,
      });

      if (!result.success) {
        setFormError(result.conflictMessage || 'خطا در ثبت نوبت');
        return;
      }

      setAppointmentRefresh(value => value + 1);
      setIsModalOpen(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Header & Filters */}
      <div className="bg-[#242631] border border-[#3D4050] rounded-2xl p-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#F4F3F8]">نوبت‌دهی و تقویم هوشمند</h2>
          <p className="text-xs text-[#B9B8C8]">
            مدیریت وقت‌های ویزیت، کنترل تداخل زمانی و ثبت پیگیری‌های درمان
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {canPrintAppointments && <button
            onClick={() => printElement('.appointment-list-print-surface')}
            className="h-10 px-4 rounded-xl bg-[#343644] hover:bg-[#3D4050] text-[#B9B8C8] hover:text-[#F4F3F8] text-xs font-medium flex items-center gap-2 border border-[#3D4050] transition-colors"
          >
            <Printer size={15} />
            <span>چاپ لیست</span>
          </button>}

          {hasPermission(currentUser, 'create_appointments') && <button
            onClick={handleOpenAddModal}
            className="h-10 px-5 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] active:bg-[#367DC3] text-white text-xs font-bold flex items-center gap-2 shadow-md shadow-[#59A7F5]/20 transition-all cursor-pointer"
          >
            <CalendarPlus size={16} />
            <span>ثبت نوبت جدید</span>
          </button>}
        </div>
      </div>

      {/* Doctor and calendar selectors */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Doctor selection */}
        <div className="lg:col-span-5 bg-[#242631] border border-[#3D4050] rounded-2xl p-5 flex flex-col justify-center gap-4">
          <div className="flex items-center gap-2">
            <User size={18} className="text-[#59A7F5]" />
            <div>
              <h3 className="text-sm font-bold text-[#F4F3F8]">انتخاب پزشک</h3>
              <p className="text-[11px] text-[#85869A] mt-1">نوبت‌های پزشک انتخاب‌شده در تاریخ مشخص‌شده نمایش داده می‌شوند</p>
            </div>
          </div>
          <select
            aria-label="انتخاب پزشک برای نمایش نوبت‌ها"
            value={doctorFilter}
            onChange={(event) => setDoctorFilter(event.target.value)}
            className="w-full h-12 bg-[#343644] border border-[#3D4050] rounded-xl px-4 text-sm text-[#F4F3F8] focus:border-[#59A7F5] outline-none"
          >
            {doctors.map((doctor) => (
              <option key={doctor.id} value={doctor.id}>{doctor.fullName}</option>
            ))}
          </select>
          <div className="flex items-center justify-between rounded-xl bg-[#2B2D39] border border-[#3D4050]/70 px-3 py-2.5">
            <span className="text-xs text-[#B9B8C8]">نوبت‌های این روز</span>
            <strong className="text-sm text-[#59A7F5] tabular-nums">{toPersianDigits(filteredAppointments.length)}</strong>
          </div>
        </div>

        {/* LEFT in RTL: Jalali Calendar (38% => ~5 cols) */}
        <div className="lg:col-span-7 bg-[#242631] border border-[#3D4050] rounded-2xl p-3 flex flex-col justify-between">
          <div>
            {/* Header */}
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#30323E] mb-3"><div className="flex items-center gap-2 shrink-0"><CalendarIcon size={17} className="text-[#59A7F5]"/><span className="text-xs font-bold text-[#F4F3F8]">تقویم</span></div><div className="flex items-center gap-2"><select aria-label="ماه تقویم" value={currentMonth} onChange={(event)=>{const month=Number(event.target.value);setCurrentMonth(month);setSelectedDate(`${currentYear}/${String(month).padStart(2,'0')}/01`);}} className="h-8 min-w-[100px] bg-[#343644] border border-[#3D4050] rounded-lg px-2 text-xs text-[#F4F3F8]">{JALALI_MONTH_NAMES.map((month,index)=><option key={month} value={index+1}>{month}</option>)}</select><select aria-label="سال تقویم" value={currentYear} onChange={(event)=>{const year=Number(event.target.value);setCurrentYear(year);setSelectedDate(`${year}/${String(currentMonth).padStart(2,'0')}/01`);}} className="h-8 min-w-[78px] bg-[#343644] border border-[#3D4050] rounded-lg px-2 text-xs text-[#F4F3F8]">{Array.from({length:21},(_,index)=>1395+index).map((year)=><option key={year} value={year}>{toPersianDigits(year)}</option>)}</select></div></div>

            {/* Weekdays */}
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-[#85869A] mb-2">
              {JALALI_WEEKDAY_NAMES.map((w, idx) => (
                <div key={idx} className={idx === 6 ? 'text-[#EF5B6B]' : ''}>{w}</div>
              ))}
            </div>

            {/* 7-column Calendar Grid */}
            <div className="grid grid-cols-7 gap-1 text-center text-[11px]">
              {calendarDays.map((day, idx) => {
                const isSelected = day.fullDateJalali === selectedDate;
                const isFri = day.isHoliday;

                return (
                  <button
                    key={idx}
                    onClick={() => {
                      if (day.isCurrentMonth) setSelectedDate(day.fullDateJalali);
                    }}
                    disabled={!day.isCurrentMonth}
                    title={day.occasionText || day.fullDateJalali}
                    className={`h-8 rounded-lg flex flex-col items-center justify-center font-medium transition-all relative ${
                      !day.isCurrentMonth
                        ? (isFri ? 'opacity-50 text-[#EF5B6B] cursor-default' : 'opacity-50 text-[#85869A] cursor-default')
                        : isSelected
                        ? 'bg-[#59A7F5] text-white font-bold shadow-lg shadow-[#59A7F5]/40'
                        : isFri
                        ? 'text-[#EF5B6B] hover:bg-[#2B2D39]'
                        : 'text-[#F4F3F8] hover:bg-[#2B2D39]'
                    }`}
                  >
                    <span>{toPersianDigits(day.dayNumber)}</span>
                    {day.appointmentsCount > 0 && (
                      <span className={`text-[9px] px-1 rounded-full tabular-nums ${
                        isSelected ? 'bg-white/20 text-white' : 'bg-[#2B2D39] text-[#59A7F5]'
                      }`}>
                        {toPersianDigits(day.appointmentsCount)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {selectedDateOccasion && <div className="mt-2 rounded-lg border border-[#EF5B6B]/30 bg-[#EF5B6B]/10 px-2.5 py-2 text-[10px] leading-5 text-[#EF8B96]">تعطیل رسمی: {selectedDateOccasion}</div>}
          {/* Quick Note */}
          <div className="pt-2 border-t border-[#30323E] text-[10px] text-[#85869A] flex items-center justify-between mt-2">
            <span>تاریخ انتخاب شده: <strong className="text-[#F4F3F8]">{toPersianDigits(selectedDate)}</strong></span>
            <span className="text-[#2EC4A6]">کنترل تداخل زمان نوبت فعال است</span>
          </div>
        </div>
      </div>

      {/* Selected day's appointments */}
      <div className="grid grid-cols-1 gap-4">
        {/* RIGHT in RTL: Daily Appointments Table (62% => ~7 cols) */}
        <div className={`lg:col-span-12 bg-[#242631] border border-[#3D4050] rounded-2xl p-5 flex flex-col justify-between ${printingAppointment ? '' : 'print-surface report-print-surface appointment-list-print-surface'}`}>
          <div>
            <div className="flex items-center justify-between pb-3.5 border-b border-[#30323E] mb-3">
              <div className="flex items-center gap-2">
                <Clock size={17} className="text-[#59A7F5]" />
                <h3 className="text-sm font-bold text-[#F4F3F8]">
                  نوبت‌های روز {toPersianDigits(selectedDate)}
                </h3>
              </div>
              <span className="text-xs text-[#B9B8C8] bg-[#2B2D39] px-2.5 py-0.5 rounded-lg border border-[#59A7F5]/30">
                {toPersianDigits(filteredAppointmentsTotal)} نوبت ثبت شده
              </span>
            </div>

            <div className="w-full overflow-x-auto">
              <table className="w-full min-w-0 table-fixed text-right text-[11px]">
                <colgroup>
                  <col style={{ width: '6%' }} /><col style={{ width: '7%' }} /><col style={{ width: '11%' }} /><col style={{ width: '13%' }} /><col style={{ width: '15%' }} /><col style={{ width: '10%' }} /><col style={{ width: '10%' }} /><col style={{ width: '9%' }} /><col style={{ width: '9%' }} /><col style={{ width: '10%' }} />
                </colgroup>
                <thead>
                  <tr className="text-[#85869A] border-b border-[#30323E]/80">
                    <th className="py-2 px-1 font-medium whitespace-nowrap overflow-hidden text-ellipsis">ساعت</th><th className="py-2 px-1 font-medium">شماره پرونده</th><th className="py-2 px-1 font-medium">نام و نام خانوادگی</th><th className="py-2 px-1 font-medium">شماره تماس</th><th className="py-2 px-1 font-medium">علت مراجعه</th><th className="py-2 px-1 font-medium">وضعیت</th><th className="py-2 px-1 font-medium">پیگیری</th><th className="py-2 px-1 font-medium">ثبت‌کننده</th><th className="py-2 px-1 font-medium">پیگیری‌کننده</th><th className="no-print py-2 px-1 font-medium text-center">عملیات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#30323E]/50">
                  {filteredAppointments.map((apt) => {
                    return (
                      <tr key={apt.id} className="h-12 hover:bg-[#2B2D39]/50 transition-colors">
                        <td className="py-2 px-1 font-bold text-[#59A7F5] tabular-nums whitespace-nowrap" dir="ltr"><span className="block truncate" title={apt.time || '—'}>{toPersianDigits(apt.time || '—')}</span></td>
                        <td className="py-2 px-1 font-semibold text-[#B9B8C8] tabular-nums"><div className="w-full truncate" title={apt.fileNumber ? toPersianDigits(apt.fileNumber) : '—'}>{apt.fileNumber ? toPersianDigits(apt.fileNumber) : '—'}</div></td>
                        <td className="py-2 px-1 font-semibold text-[#F4F3F8]"><div className="w-full truncate" title={apt.patientName}>{apt.patientName}</div></td>
                        <td className="py-2 px-1 font-mono text-[#B9B8C8]" dir="ltr"><div className="w-full truncate" title={apt.patientPhone || '—'}>{apt.patientPhone || '—'}</div></td>
                        <td className="py-2 px-1">
                          {canEditAppointments ? (
                            <input
                              aria-label={`علت مراجعه ${apt.patientName}`}
                              value={reasonDrafts[apt.id] ?? apt.reason ?? ''}
                              onChange={(event) => setReasonDrafts((previous) => ({ ...previous, [apt.id]: event.target.value }))}
                              onBlur={() => {
                                const nextReason = (reasonDrafts[apt.id] ?? apt.reason ?? '').trim();
                                if (nextReason !== (apt.reason || '')) {
                                  const result = updateAppointment(apt.id, { reason: nextReason });
                                  if (!result.success) alert(result.conflictMessage || 'ویرایش علت مراجعه ذخیره نشد.');
                                  else setAppointmentRefresh(value => value + 1);
                                }
                                setReasonDrafts((previous) => { const next = { ...previous }; delete next[apt.id]; return next; });
                              }}
                              title={reasonDrafts[apt.id] ?? apt.reason ?? ''}
                              className="h-7 w-full min-w-0 rounded-md border border-[#3D4050] bg-[#343644] px-1.5 text-[10px] text-[#F4F3F8] focus:border-[#59A7F5] text-ellipsis overflow-hidden"
                              placeholder="علت مراجعه"
                            />
                          ) : <span className="block truncate text-[10px] text-[#B9B8C8]" title={apt.reason || '—'}>{apt.reason || '—'}</span>}
                          <span className="hidden print-only text-black text-[9px]">{reasonDrafts[apt.id] ?? apt.reason ?? '—'}</span>
                        </td>
                        <td className="py-2 px-1">
                          {canEditAppointments ? (
                          <select
                            aria-label={`وضعیت نوبت ${apt.patientName}`}
                            value={apt.status}
                            disabled={apt.status === 'done' || apt.status === 'cancelled'}
                            onChange={(event) => {
                              const nextStatus = event.target.value as AppointmentStatus;
                              if (nextStatus === 'cancelled') {
                                const reason = window.prompt(`دلیل لغو نوبت ${apt.patientName} را وارد کنید:`);
                                if (reason === null) return;
                                if (!reason.trim()) { alert('برای لغو نوبت ثبت دلیل الزامی است.'); return; }
                                if (!cancelAppointment(apt.id, reason)) alert('لغو نوبت انجام نشد؛ مجوز و وضعیت نوبت را بررسی کنید.');
                                else setAppointmentRefresh(value => value + 1);
                                return;
                              }
                              const result = updateAppointment(apt.id, { status: nextStatus });
                              if (!result.success) alert(result.conflictMessage || 'تغییر وضعیت نوبت ذخیره نشد.');
                              else setAppointmentRefresh(value => value + 1);
                            }}
                            title={{ registered: 'ثبت شده', waiting: 'در انتظار نوبت', visiting: 'در حال مراجعه', done: 'انجام شد', cancelled: 'لغو شده' }[apt.status]}
                            className="h-7 w-full min-w-0 rounded-md border border-[#3D4050] bg-[#343644] px-1 text-[10px] text-[#F4F3F8] truncate overflow-hidden"
                          >
                            <option value="registered">ثبت شده</option>
                            <option value="waiting">در انتظار نوبت</option>
                            <option value="visiting">در حال مراجعه</option>
                            <option value="done">انجام شد</option>
                          </select>
                          ) : (
                            <span className="block truncate rounded-md bg-[#343644] px-1.5 py-1 text-[10px] text-[#B9B8C8]">
                              {{ registered: 'ثبت شده', waiting: 'در انتظار نوبت', visiting: 'در حال مراجعه', done: 'انجام شد', cancelled: 'لغو شده' }[apt.status]}
                            </span>
                          )}
                          <span className="hidden print-only text-black text-[9px]">{{ registered: 'ثبت شده', waiting: 'در انتظار نوبت', visiting: 'در حال مراجعه', done: 'انجام شد', cancelled: 'لغو شده' }[apt.status]}</span>
                        </td>
                        <td className="py-2 px-1">
                          {canEditAppointments ? (
                            <select
                              value={apt.followUp || ''}
                              disabled={apt.status === 'done' || apt.status === 'cancelled'}
                              onChange={(e) => {
                                const result = updateAppointment(apt.id, { followUp: e.target.value });
                                if (!result.success) alert(result.conflictMessage || 'تغییر پیگیری نوبت ذخیره نشد.');
                                else setAppointmentRefresh(value => value + 1);
                              }}
                              title={apt.followUp || 'بدون پیگیری'}
                              className="h-7 w-full min-w-0 bg-[#343644] border border-[#3D4050] rounded-md px-1 text-[10px] text-[#F4F3F8] focus:border-[#59A7F5] cursor-pointer truncate overflow-hidden"
                            >
                              <option value="">-- بدون پیگیری --</option>
                              {followUpOptions.map((opt) => (
                                <option key={opt.id} value={opt.label}>{opt.label}</option>
                              ))}
                            </select>
                          ) : <span className="block truncate text-[10px] text-[#B9B8C8]" title={apt.followUp || 'بدون پیگیری'}>{apt.followUp || '—'}</span>}
                          <span className="hidden print-only text-black text-[9px]">{apt.followUp || '—'}</span>
                        </td>
                        <td className="py-2 px-1 text-[10px] text-[#85869A]"><div className="w-full truncate" title={apt.createdBy || 'منشی'}>{apt.createdBy || 'منشی'}</div></td>
                        <td className="py-2 px-1 text-[10px] text-[#85869A]"><div className="w-full truncate" title={apt.followUpBy || '—'}>{apt.followUpBy || '—'}</div></td>
                        <td className="no-print py-2 px-1">
                          <div className="flex items-center justify-center gap-1">
                            {canEditAppointments && apt.status !== 'done' && apt.status !== 'cancelled' && (
                              <button
                                onClick={() => handleEditModal(apt)}
                                className="text-[#85869A] hover:text-[#F5B544] transition-colors cursor-pointer"
                                title="ویرایش نوبت"
                              >
                                <Edit2 size={14} />
                              </button>
                            )}
                            {canCancelAppointments && apt.status !== 'done' && apt.status !== 'cancelled' && (
                              <button
                                type="button"
                                aria-label={`لغو نوبت ${apt.patientName}`}
                                onClick={() => {
                                  const reason = window.prompt(`دلیل لغو نوبت ${apt.patientName} را وارد کنید:`);
                                  if (reason === null) return;
                                  if (!reason.trim()) { alert('برای لغو نوبت ثبت دلیل الزامی است.'); return; }
                                  if (!cancelAppointment(apt.id, reason)) alert('لغو نوبت انجام نشد؛ مجوز و وضعیت نوبت را بررسی کنید.');
                                else setAppointmentRefresh(value => value + 1);
                                }}
                                className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-[#85869A] hover:text-[#EF8B6B] hover:bg-[#EF8B6B]/10 transition-colors cursor-pointer"
                                title="لغو نوبت"
                              >
                                <X size={14} />
                              </button>
                            )}
                            {canPrintAppointments && <button
                              type="button"
                              aria-label={`چاپ نوبت ${apt.patientName}`}
                              onClick={() => setPrintingAppointment(apt)}
                              className="text-[#85869A] hover:text-[#2EC4A6] transition-colors cursor-pointer"
                              title="چاپ همین نوبت"
                            >
                              <Printer size={14} />
                            </button>}
                            {canDeleteAppointments && (
                              <button
                                type="button"
                                aria-label={`حذف نوبت از فهرست ${apt.patientName}`}
                                onClick={() => {
                                  const confirmed = window.confirm(`نوبت ${apt.patientName} در تاریخ ${apt.dateJalali} از فهرست نوبت‌ها مخفی شود؟ سابقه آن در پایگاه داده حفظ می‌شود.`);
                                  if (!confirmed) return;
                                  if (!deleteAppointment(apt.id)) alert('حذف نوبت انجام نشد؛ مجوز دسترسی را بررسی کنید.');
                                  else setAppointmentRefresh(value => value + 1);
                                }}
                                className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-[#85869A] hover:text-[#EF5B6B] hover:bg-[#EF5B6B]/10 transition-colors cursor-pointer"
                                 
                              >
                                <Trash2 size={15} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredAppointments.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-[#85869A]">
                        {appointmentsLoading ? 'در حال دریافت نوبت‌ها...' : 'برای این پزشک در روز انتخاب‌شده نوبتی ثبت نشده است.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-[#30323E] pt-3 text-xs">
              <span className="text-[#85869A]">
                {toPersianDigits(filteredAppointments.length)} ردیف از {toPersianDigits(filteredAppointmentsTotal)} · صفحه {toPersianDigits(appointmentPage)}
                {appointmentsLoading ? ' · در حال دریافت...' : ''}
              </span>
              <div className="flex items-center gap-2">
                <button type="button" disabled={appointmentPage <= 1 || appointmentsLoading}
                  onClick={() => setAppointmentPage(page => Math.max(1, page - 1))}
                  className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">قبلی</button>
                <button type="button" disabled={!filteredAppointmentsHasMore || appointmentsLoading}
                  onClick={() => setAppointmentPage(page => page + 1)}
                  className="rounded-lg bg-[#343644] px-3 py-2 text-[#D2D3DE] disabled:opacity-40">بعدی</button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {printingAppointment && (
        <div className="print-surface print-trigger-only appointment-card-print-surface">
          <div style={{ fontFamily: 'sans-serif', color: '#111', border: '1px solid #bbb', padding: 24, maxWidth: 560, margin: '0 auto' }}>
            <h2 style={{ fontSize: 20, fontWeight: 700, marginBottom: 20 }}>کارت نوبت مراجعه</h2>
            <p>بیمار: {printingAppointment.patientName}</p>
            <p>شماره پرونده: {printingAppointment.fileNumber ?? '—'}</p>
            <p>شماره تماس: {printingAppointment.patientPhone || '—'}</p>
            <p>تاریخ: {printingAppointment.dateJalali} - ساعت: {printingAppointment.time}</p>
            <p>پزشک: {printingAppointment.doctorName}</p>
            <p>علت مراجعه: {printingAppointment.reason || '—'}</p>
            <p>مدت: {printingAppointment.durationMinutes} دقیقه</p>
          </div>
        </div>
      )}

      {/* ===================== APPOINTMENT CREATE / EDIT MODAL (Section 4.4) ===================== */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-start sm:items-center justify-center overflow-y-auto p-3 sm:p-4">
          <div className="w-full max-w-[680px] max-h-[calc(100vh-1.5rem)] sm:max-h-[calc(100vh-2rem)] overflow-y-auto overscroll-contain bg-[#242631] border border-[#3D4050] rounded-3xl p-4 sm:p-6 shadow-2xl relative text-right animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-[#30323E] mb-5">
              <h3 className="text-base font-bold text-[#F4F3F8]">
                {editingAptId ? 'ویرایش نوبت ویزیت' : 'ثبت نوبت دندان‌پزشکی جدید'}
              </h3>
              <button
                onClick={() => setIsModalOpen(false)}
                className="w-8 h-8 rounded-lg bg-[#2B2D39] text-[#85869A] hover:text-[#F4F3F8] flex items-center justify-center"
              >
                <X size={18} />
              </button>
            </div>

            {formError && (
              <div className="mb-4 p-3 rounded-xl bg-[#EF5B6B]/15 border border-[#EF5B6B]/40 text-[#EF5B6B] text-xs flex items-center gap-2">
                <AlertTriangle size={16} className="shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSaveAppointment} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="md:col-span-2 space-y-2">
                  <label className="block text-[#B9B8C8] mb-1 font-medium">جستجوی بیمار با شماره پرونده، کد ملی یا نام</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={patientLookup}
                      onChange={(event) => {
                        setPatientLookup(event.target.value);
                        setPatientLookupResults([]);
                        setPatientLookupError('');
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          handlePatientLookup();
                        }
                      }}
                      placeholder="شماره پرونده، کد ملی یا نام و نام خانوادگی"
                      className="min-w-0 flex-1 h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                    />
                    <button
                      type="button"
                      onClick={() => { void handlePatientLookup(); }}
                      className="h-10 px-4 rounded-xl bg-[#343644] hover:bg-[#3D4050] border border-[#3D4050] text-[#F4F3F8] font-semibold"
                    >
                      جستجو
                    </button>
                  </div>
                  {formData.fileNumber && (
                    <p className="text-[11px] text-[#2EC4A6]">پرونده انتخاب‌شده: {toPersianDigits(formData.fileNumber)} — {formData.patientName}</p>
                  )}
                  {patientLookupError && <p role="status" className="text-[11px] text-[#F5B544]">{patientLookupError}</p>}
                  {patientLookupResults.length > 0 && (
                    <div className="rounded-xl border border-[#3D4050] bg-[#171821] p-2 space-y-1">
                      {patientLookupResults.map((patient) => (
                        <button
                          key={patient.id}
                          type="button"
                          onClick={() => selectAppointmentPatient(patient)}
                          className="w-full flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-right hover:bg-[#2B2D39] text-[#F4F3F8]"
                        >
                          <span className="font-semibold">{patient.firstName} {patient.lastName}</span>
                          <span className="text-[11px] text-[#A6A5B5]">پرونده {toPersianDigits(patient.fileNumber)} · {toPersianDigits(patient.mobile || '')}</span>
                        </button>
                      ))}
                      <div className="flex items-center justify-between gap-2 border-t border-[#30323E] pt-2 text-[10px] text-[#85869A]">
                        <span>{toPersianDigits(patientLookupResults.length)} مورد از {toPersianDigits(patientLookupTotal)} · صفحه {toPersianDigits(patientLookupPage)} {patientLookupLoading ? '· در حال دریافت...' : ''}</span>
                        <div className="flex items-center gap-1.5">
                          <button type="button" disabled={patientLookupPage <= 1 || patientLookupLoading}
                            onClick={() => handlePatientLookup(patientLookupPage - 1)}
                            className="rounded-lg bg-[#343644] px-2 py-1.5 text-[#D2D3DE] disabled:opacity-40">قبلی</button>
                          <button type="button" disabled={!patientLookupHasMore || patientLookupLoading}
                            onClick={() => handlePatientLookup(patientLookupPage + 1)}
                            className="rounded-lg bg-[#343644] px-2 py-1.5 text-[#D2D3DE] disabled:opacity-40">بعدی</button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">نام و نام خانوادگی بیمار *</label>
                  <input
                    type="text"
                    value={formData.patientName}
                    onChange={(e) => setFormData({ ...formData, patientName: e.target.value })}
                    placeholder="نام بیمار"
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  />
                </div>

                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">شماره تماس بیمار</label>
                  <input
                    type="text"
                    value={formData.patientPhone}
                    onChange={(e) => setFormData({ ...formData, patientPhone: e.target.value })}
                    placeholder="۰۹۱۲۰۰۰۰۰۰۰"
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                    dir="ltr"
                  />
                </div>

                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">پزشک معالج *</label>
                  <select
                    value={formData.doctorId}
                    onChange={(e) => setFormData({ ...formData, doctorId: e.target.value })}
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  >
                    <option value="">-- انتخاب دندان‌پزشک --</option>
                    {doctors.map((d) => (
                      <option key={d.id} value={d.id}>{d.fullName}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">تاریخ ویزیت (شمسی) *</label>
                  <input
                    type="text"
                    value={formData.dateJalali}
                    onChange={(e) => setFormData({ ...formData, dateJalali: e.target.value })}
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  />
                </div>

                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">ساعت شروع و مدت (دقیقه) *</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={formData.time}
                      onChange={(e) => setFormData({ ...formData, time: e.target.value })}
                      placeholder="۰۹:۳۰"
                      className="w-2/3 h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                    />
                    <input
                      type="number"
                      value={formData.durationMinutes}
                      onChange={(e) => setFormData({ ...formData, durationMinutes: parseInt(e.target.value, 10) || 1 })}
                      placeholder="۱"
                      className="w-1/3 h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-2 text-xs text-[#F4F3F8] text-center"
                    />
                  </div>
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[#B9B8C8] mb-1 font-medium">علت مراجعه یا خدمات درخواستی</label>
                  <input
                    type="text"
                    value={formData.reason}
                    onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
                    placeholder="مثال: عصب‌کشی مرحله اول، جرم‌گیری، کشیدن دندان..."
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  />
                </div>

                <div>
                  <label className="block text-[#B9B8C8] mb-1 font-medium">پیگیری‌های بعدی (فهرست قابل تنظیم)</label>
                  <select
                    value={formData.followUp}
                    onChange={(e) => setFormData({ ...formData, followUp: e.target.value })}
                    className="w-full h-10 bg-[#343644] border border-[#3D4050] rounded-xl px-3 text-xs text-[#F4F3F8]"
                  >
                    <option value="">-- بدون پیگیری یا انتخاب از لیست --</option>
                    {followUpOptions.map((opt) => (
                      <option key={opt.id} value={opt.label}>{opt.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* ===================== FUTURE APPOINTMENTS PANEL (Section 14.5) ===================== */}
              {(() => {
                const futureAppointments = futureAppointmentRows;

                if (futureAppointments.length === 0) return null;

                return (
                  <div className="p-3.5 rounded-2xl bg-[#171821] border border-[#F5B544]/40 space-y-2 mt-2">
                    <div className="flex items-center justify-between text-xs font-bold text-[#F5B544]">
                      <div className="flex items-center gap-1.5">
                        <Clock size={14} />
                        <span>نوبت‌های آینده این بیمار (قبل از ثبت جدید بررسی نمایید):</span>
                      </div>
                      <span className="text-[11px] bg-[#F5B544]/20 text-[#F5B544] px-2 py-0.5 rounded-full">
                        {futureAppointmentsLoading ? 'در حال دریافت...' : toPersianDigits(futureAppointmentTotal) + ' نوبت در سیستم'}
                      </span>
                    </div>

                    <div className="space-y-1.5 max-h-36 overflow-y-auto overscroll-contain pr-1">
                      {futureAppointments.map((fut) => (
                        <div key={fut.id} className="p-2 rounded-xl bg-[#242631] border border-[#30323E] flex items-center justify-between text-[11px]">
                          <div>
                            <span className="font-bold text-[#F4F3F8]">{toPersianDigits(fut.dateJalali)} ساعت {toPersianDigits(fut.time)}</span>
                            <span className="text-[#B9B8C8] mr-2">دکتر: {fut.doctorName}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[#85869A]">{fut.reason || 'ویزیت'}</span>
                            <span className="px-1.5 py-0.5 rounded text-[10px] bg-[#2B2D39] text-[#59A7F5] font-medium">
                              {fut.status === 'registered' ? 'ثبت شده' : fut.status === 'waiting' ? 'در انتظار' : fut.status}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              <div className="pt-4 border-t border-[#30323E] flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="h-10 px-5 rounded-xl bg-[#343644] text-[#B9B8C8] text-xs font-semibold cursor-pointer"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  className="h-10 px-6 rounded-xl bg-[#59A7F5] hover:bg-[#4B96E2] text-white text-xs font-bold cursor-pointer shadow-md shadow-[#59A7F5]/25"
                >
                  {editingAptId ? 'ذخیره تغییرات' : 'ثبت قطعی نوبت'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
