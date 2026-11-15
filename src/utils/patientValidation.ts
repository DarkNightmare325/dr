import { isValidIranianNationalId, toEnglishDigits } from './jalali';
import { isValidJalaliDate } from './financialValidation';

type PatientIdentifier = {
  id: string;
  nationalId?: string;
};

type PatientRequiredFields = {
  firstName: string;
  lastName: string;
  birthDateJalali?: string;
  gender: string;
  phone?: string;
  mobile: string;
  address?: string;
  primaryDoctorId: string;
};

export function validatePatientRequiredFields(patient: PatientRequiredFields): string | null {
  if (!patient.firstName?.trim()) return 'نام الزامی است.';
  if (!patient.lastName?.trim()) return 'نام خانوادگی الزامی است.';
  if (!isValidJalaliDate(patient.birthDateJalali || '')) return 'تاریخ تولد شمسی معتبر و الزامی است.';
  if (!['مرد', 'زن'].includes(patient.gender)) return 'انتخاب جنسیت الزامی است.';
  if (!patient.phone?.trim()) return 'شماره تلفن ثابت الزامی است.';
  if (!patient.mobile?.trim()) return 'شماره تلفن همراه الزامی است.';
  if (!patient.address?.trim()) return 'آدرس محل سکونت الزامی است.';
  if (!patient.primaryDoctorId?.trim()) return 'انتخاب پزشک معالج الزامی است.';
  return null;
}

type PatientNationalIdOptions = {
  existingPatientId?: string;
  existingNationalId?: string;
  canViewNationalId: boolean;
  patients: PatientIdentifier[];
};

/**
 * Validate the national ID only when the current user can actually see it.
 * For an existing record without that permission, the renderer receives a
 * redacted value and Main Process preserves the stored identifier on update.
 */
export function validatePatientNationalId(
  value: string,
  options: PatientNationalIdOptions,
): string | null {
  if (options.existingPatientId && !options.canViewNationalId) return null;

  const normalized = toEnglishDigits(value.trim());
  if (!normalized) return 'کد ملی ۱۰ رقمی الزامی است';
  if (!/^\d{10}$/.test(normalized)) return 'کد ملی باید دقیقاً ۱۰ رقم باشد';

  const previous = options.existingPatientId
    ? toEnglishDigits(options.existingNationalId || '')
    : '';
  if (normalized !== previous && !isValidIranianNationalId(normalized)) {
    return 'کد ملی واردشده معتبر نیست';
  }

  const duplicate = options.patients.some(patient =>
    patient.id !== options.existingPatientId &&
    toEnglishDigits(patient.nationalId || '') === normalized
  );
  if (options.canViewNationalId && duplicate) {
    return 'این کد ملی قبلاً برای بیمار دیگری ثبت شده است';
  }

  return null;
}
