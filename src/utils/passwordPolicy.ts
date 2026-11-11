/** Basic password-change rules shared by the UI and tests. */
export const MIN_PASSWORD_LENGTH = 12;

export function validatePasswordChange(currentPassword: string, newPassword: string, confirmPassword: string): string | null {
  if (!currentPassword) return 'ابتدا رمز عبور فعلی را وارد کنید.';
  if (newPassword.length < MIN_PASSWORD_LENGTH) return 'رمز جدید باید حداقل ۱۲ نویسه داشته باشد.';
  if (newPassword.length > 128) return 'رمز جدید بیش از حد طولانی است.';
  if (newPassword === currentPassword) return 'رمز جدید باید با رمز فعلی متفاوت باشد.';
  if (newPassword !== confirmPassword) return 'تکرار رمز جدید با آن مطابقت ندارد.';
  return null;
}
