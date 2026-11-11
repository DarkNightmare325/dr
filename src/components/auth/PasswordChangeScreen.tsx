import React, { useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { useClinic } from '../../context/ClinicContext';

export const PasswordChangeScreen: React.FC = () => {
  const { currentUser, changeOwnPassword } = useClinic();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      const result = await changeOwnPassword(currentPassword, newPassword, confirmPassword);
      if (!result.success) setError(result.message);
    } catch {
      setError('تغییر رمز انجام نشد. دوباره تلاش کنید.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-full flex items-center justify-center bg-[#171821] p-6">
      <div className="w-full max-w-[460px] rounded-3xl border border-[#3D4050] bg-[#242631] p-8 shadow-2xl">
        <div className="mb-6 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#8B5CF6]/40 bg-[#352746] text-[#B79AFF]">
          <ShieldCheck size={28} />
        </div>
        <h1 className="text-xl font-bold text-[#F4F3F8]">تعیین رمز عبور اختصاصی</h1>
        <p className="mt-2 text-sm leading-7 text-[#B9B8C8]">
          سلام {currentUser?.fullName}، این حساب هنوز از رمز اولیه استفاده می‌کند. برای محافظت از اطلاعات مطب، پیش از ادامه یک رمز اختصاصی انتخاب کنید.
        </p>
        {error && <div role="alert" className="mt-5 rounded-xl border border-[#EF5B6B]/40 bg-[#EF5B6B]/10 p-3 text-sm text-[#EF8B96]">{error}</div>}
        <form onSubmit={submit} className="mt-6 space-y-4">
          <label className="block text-xs font-semibold text-[#B9B8C8]">رمز فعلی
            <input autoComplete="current-password" type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="mt-2 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-4 text-sm text-white outline-none focus:border-[#8B5CF6]" dir="ltr" />
          </label>
          <label className="block text-xs font-semibold text-[#B9B8C8]">رمز جدید (حداقل ۱۲ نویسه)
            <input autoComplete="new-password" type="password" minLength={12} maxLength={128} required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="mt-2 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-4 text-sm text-white outline-none focus:border-[#8B5CF6]" dir="ltr" />
          </label>
          <label className="block text-xs font-semibold text-[#B9B8C8]">تکرار رمز جدید
            <input autoComplete="new-password" type="password" minLength={12} maxLength={128} required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className="mt-2 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-4 text-sm text-white outline-none focus:border-[#8B5CF6]" dir="ltr" />
          </label>
          <div className="rounded-xl bg-[#1E202A] p-3 text-xs leading-6 text-[#A7A8B8]">
            رمز جدید فقط به صورت هش‌شده ذخیره می‌شود. رمز خود را با دیگران به اشتراک نگذارید.
          </div>
          <button type="submit" disabled={saving} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] text-sm font-bold text-white transition-colors hover:bg-[#9B70FA] disabled:cursor-wait disabled:opacity-60">
            <KeyRound size={16} />{saving ? 'در حال ذخیره…' : 'ثبت رمز جدید و ادامه'}
          </button>
        </form>
      </div>
    </div>
  );
};
