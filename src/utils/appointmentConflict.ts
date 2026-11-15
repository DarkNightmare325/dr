import { jalaliToGregorian, toEnglishDigits } from './jalali';
import { Appointment, AppointmentStatus } from '../types';

function toLatinDigits(value: string): string {
  return value
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
}

function timeToMinutes(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(toLatinDigits(value).trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/** Validate persisted Jalali date, time and duration before a slot is accepted. */
export function validateAppointmentSlot(candidate: Pick<Appointment, 'dateJalali' | 'time' | 'durationMinutes'>): string | null {
  const date = toEnglishDigits(candidate.dateJalali || '').trim();
  const [year, month, day] = date.split('/').map(Number);
  try { jalaliToGregorian(year, month, day); }
  catch { return 'تاریخ شمسی نوبت معتبر نیست.'; }
  const start = timeToMinutes(candidate.time);
  if (start === null) return 'ساعت نوبت معتبر نیست.';
  if (!Number.isSafeInteger(candidate.durationMinutes) || candidate.durationMinutes < 1 || candidate.durationMinutes > 480) {
    return 'مدت نوبت باید بین ۱ دقیقه تا ۸ ساعت باشد.';
  }
  if (start + candidate.durationMinutes > 24 * 60) return 'مدت نوبت نباید از نیمه‌شب عبور کند.';
  return null;
}

/** Returns an active appointment that overlaps the requested doctor's time slot. */
export function findAppointmentConflict(
  appointments: readonly Appointment[],
  candidate: Pick<Appointment, 'doctorId' | 'dateJalali' | 'time' | 'durationMinutes'> & Partial<Pick<Appointment, 'fileNumber' | 'status'>> ,
  excludeAppointmentId?: string,
): Appointment | undefined {
  if (candidate.status === 'cancelled') return undefined;
  const candidateStart = timeToMinutes(candidate.time);
  if (candidateStart === null) return undefined;
  const candidateDuration = Number.isFinite(candidate.durationMinutes) && candidate.durationMinutes > 0
    ? candidate.durationMinutes
    : 1;
  const candidateEnd = candidateStart + candidateDuration;
  const candidateDate = toLatinDigits(candidate.dateJalali);

  return appointments.find((appointment) => {
    if (appointment.id === excludeAppointmentId || appointment.isDeleted || appointment.status === 'cancelled') return false;
    if (toLatinDigits(appointment.dateJalali) !== candidateDate) return false;
    const sameDoctor = appointment.doctorId === candidate.doctorId;
    const samePatient = candidate.fileNumber !== undefined && appointment.fileNumber === candidate.fileNumber;
    if (!sameDoctor && !samePatient) return false;
    const existingStart = timeToMinutes(appointment.time);
    if (existingStart === null) return false;
    const existingDuration = Number.isFinite(appointment.durationMinutes) && appointment.durationMinutes > 0
      ? appointment.durationMinutes
      : 1;
    const existingEnd = existingStart + existingDuration;
    return candidateStart < existingEnd && existingStart < candidateEnd;
  });
}

const ALLOWED_APPOINTMENT_STATUS_TRANSITIONS: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  registered: ['waiting', 'visiting', 'done'],
  waiting: ['visiting', 'done'],
  visiting: ['done'],
  done: [],
  cancelled: [],
};

/** Completed and cancelled appointments are terminal; cancellation uses its reasoned workflow. */
export function canTransitionAppointmentStatus(current: AppointmentStatus, next: AppointmentStatus): boolean {
  return current === next || ALLOWED_APPOINTMENT_STATUS_TRANSITIONS[current].includes(next);
}


/** Default appointment lists show active items; completed/cancelled history remains explicitly filterable. */
export function matchesAppointmentStatusFilter(status: AppointmentStatus, filter: string): boolean {
  if (!filter) return status !== 'cancelled' && status !== 'done';
  if (filter === 'all') return true;
  return status === filter;
}


export type AppointmentCancellationResult =
  | { success: true; appointment: Appointment; reason: string }
  | { success: false; code: 'invalid-reason' | 'not-cancellable' };

/** Prepare a reasoned soft-cancellation while preserving the appointment record and its history. */
export function prepareAppointmentCancellation(
  appointments: readonly Appointment[],
  appointmentId: string,
  reason: string,
): AppointmentCancellationResult {
  const normalizedReason = typeof reason === 'string' ? reason.trim().slice(0, 500) : '';
  if (!normalizedReason) return { success: false, code: 'invalid-reason' };
  const appointment = appointments.find((item) => item.id === appointmentId);
  if (!appointment || appointment.status === 'cancelled' || appointment.status === 'done') {
    return { success: false, code: 'not-cancellable' };
  }
  return {
    success: true,
    reason: normalizedReason,
    appointment: { ...appointment, status: 'cancelled', cancelReason: normalizedReason },
  };
}
