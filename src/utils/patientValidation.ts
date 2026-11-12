import { isValidIranianNationalId, toEnglishDigits } from './jalali';

type PatientIdentifier = {
  id: string;
  nationalId?: string;
};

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
