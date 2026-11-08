import { Appointment } from '../types';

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

/** Returns an active appointment that overlaps the requested doctor's time slot. */
export function findAppointmentConflict(
  appointments: readonly Appointment[],
  candidate: Pick<Appointment, 'doctorId' | 'dateJalali' | 'time' | 'durationMinutes'> & { status?: Appointment['status'] },
  excludeAppointmentId?: string,
): Appointment | undefined {
  if (candidate.status === 'cancelled') return undefined;
  const candidateStart = timeToMinutes(candidate.time);
  if (candidateStart === null) return undefined;
  const candidateDuration = Number.isFinite(candidate.durationMinutes) && candidate.durationMinutes > 0
    ? candidate.durationMinutes
    : 30;
  const candidateEnd = candidateStart + candidateDuration;
  const candidateDate = toLatinDigits(candidate.dateJalali);

  return appointments.find((appointment) => {
    if (appointment.id === excludeAppointmentId || appointment.status === 'cancelled') return false;
    if (appointment.doctorId !== candidate.doctorId || toLatinDigits(appointment.dateJalali) !== candidateDate) return false;
    const existingStart = timeToMinutes(appointment.time);
    if (existingStart === null) return false;
    const existingDuration = Number.isFinite(appointment.durationMinutes) && appointment.durationMinutes > 0
      ? appointment.durationMinutes
      : 30;
    const existingEnd = existingStart + existingDuration;
    return candidateStart < existingEnd && existingStart < candidateEnd;
  });
}
