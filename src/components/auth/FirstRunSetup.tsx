import React, { useState } from 'react';
import { ClinicTransferImport } from './ClinicTransferImport';
import { ShieldCheck, Stethoscope } from 'lucide-react';
import { useClinic } from '../../context/ClinicContext';

export const FirstRunSetup: React.FC = () => {
  const { initializeFirstManager, storageWarning } = useClinic();
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    const normalizedUsername = username.trim().toLowerCase();
    if (!fullName.trim() || !/^[a-zA-Z0-9._-]{3,32}$/.test(normalizedUsername)) {
      setError('نام مدیر و نام کاربری معتبر وارد کنید. نام کاربری باید ۳ تا ۳۲ نویسه انگلیسی باشد.');
      return;
    }
    if (password.length < 5 || password.length > 128) {
      setError('برای امنیت حساب مدیر، رمز باید بین ۵ تا ۱۲۸ نویسه باشد.');
      return;
    }
    if (password !== confirmPassword) {
      setError('تکرار رمز با رمز اصلی یکسان نیست.');
      return;
    }
    setBusy(true);
    try {
      const result = await initializeFirstManager({ username: normalizedUsername, fullName: fullName.trim(), password });
      if (!result.success) {
        setError(result.message || 'ساخت حساب مدیر انجام نشد. وضعیت ذخیره‌سازی را بررسی کنید یا برنامه را دوباره اجرا کنید.');
      }
    } catch {
      setError('ساخت رمز امن ناموفق بود. دوباره تلاش کنید.');
    } finally {
      setBusy(false);
      setPassword('');
      setConfirmPassword('');
    }
  };

  return (
    <div className="app-auth-screen min-h-full flex items-center justify-center p-5 bg-[#10131D]">
      <form onSubmit={handleSubmit} className="w-full max-w-2xl rounded-[28px] border border-white/10 bg-[#202431] p-7 sm:p-10 shadow-[0_28px_90px_rgba(0,0,0,.42)] space-y-6">
        <div className="flex items-center gap-3">
          <div className="h-12 w-12 rounded-2xl bg-[#8B5CF6]/15 text-[#A78BFA] flex items-center justify-center"><Stethoscope size={25} /></div>
          <div>
            <p className="text-xs text-[#A78BFA] font-bold">راه‌اندازی اولیه نرم‌افزار مطب</p>
            <h1 className="text-2xl font-black tracking-tight text-[#F4F3F8]">ساخت حساب مدیر اصلی مطب</h1>
          </div>
        </div>
        <div className="rounded-2xl border border-emerald-300/15 bg-emerald-300/[0.06] p-4 flex gap-3">
          <ShieldCheck className="text-[#2EC4A6] shrink-0" size={20} />
          <p className="text-xs leading-6 text-[#C7C6D2]">این نخستین راه‌اندازی نرم‌افزار روی این دستگاه است. حساب مدیر اصلی را با نام کاربری و رمز دلخواه خود بسازید. این حساب همه دسترسی‌های مدیریتی مطب را خواهد داشت و رمز آن فقط به‌صورت هش‌شده ذخیره می‌شود.</p>
        </div>
        {storageWarning && <p role="alert" className="rounded-xl border border-[#EF5B6B]/40 bg-[#EF5B6B]/10 p-3 text-xs text-[#EF8B96]">ذخیره‌سازی امن در دسترس نیست؛ تا رفع خطا امکان راه‌اندازی وجود ندارد.</p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="text-xs text-[#B9B8C8]">نام و نام خانوادگی مدیر
            <input required maxLength={80} value={fullName} onChange={(event) => setFullName(event.target.value)} className="mt-2 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-sm text-white" />
          </label>
          <label className="text-xs text-[#B9B8C8]">نام کاربری
            <input required minLength={3} maxLength={32} pattern="[A-Za-z0-9._-]+" autoComplete="username" placeholder="نام کاربری دلخواه" value={username} onChange={(event) => setUsername(event.target.value)} dir="ltr" className="mt-2 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-sm text-white text-left" />
          </label>
          <label className="text-xs text-[#B9B8C8]">رمز عبور مدیر (حداقل ۵ نویسه)
            <input required type="password" minLength={5} maxLength={128} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} dir="ltr" className="mt-2 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-sm text-white text-left" />
          </label>
          <label className="text-xs text-[#B9B8C8]">تکرار رمز عبور
            <input required type="password" minLength={5} maxLength={128} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} dir="ltr" className="mt-2 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-sm text-white text-left" />
          </label>
        </div>
        {error && <p role="alert" className="rounded-xl border border-[#EF5B6B]/40 bg-[#EF5B6B]/10 p-3 text-xs text-[#EF8B96]">{error}</p>}
        <button type="submit" disabled={busy || Boolean(storageWarning)} className="w-full h-12 rounded-xl bg-[#8B5CF6] hover:bg-[#9B70FA] text-white font-bold disabled:opacity-50">{busy ? 'در حال ساخت حساب امن…' : 'ساخت حساب مدیر و ورود به نرم‌افزار'}</button>
      </form>
      <ClinicTransferImport />
    </div>
  );
};
