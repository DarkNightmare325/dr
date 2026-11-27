import React, { useEffect, useState } from 'react';
import { ShieldCheck, Copy, LogOut, AlertTriangle } from 'lucide-react';
import { useClinic } from '../../context/ClinicContext';

export const ClinicRecoveryEnrollment: React.FC = () => {
  const { getPendingRecoveryCode, exportRecoveryFile, confirmRecoveryCode, logout } = useClinic();
  const [code, setCode] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [offlineFileSaved, setOfflineFileSaved] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    let active = true;
    getPendingRecoveryCode().then(value => {
      if (active) {
        setCode(value.code);
        setOfflineFileSaved(value.exported);
      }
    }).catch(reason => {
      if (active) setError(reason instanceof Error ? reason.message : 'کد بازیابی قابل دریافت نیست.');
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setSuccess('کد در کلیپ‌بورد کپی شد؛ آن را در محل امن و خارج از این رایانه نگهداری کنید.');
    } catch {
      setError('کپی خودکار در دسترس نیست؛ کد را از فیلد بالا به‌صورت دستی یادداشت کنید.');
    }
  };

  const handleExport = async () => {
    setError('');
    setSuccess('');
    setExportBusy(true);
    try {
      const result = await exportRecoveryFile();
      if (result.success) {
        setOfflineFileSaved(true);
        setSuccess('فایل بازیابی ذخیره و دوباره بررسی شد. آن را در حافظه‌ای جدا از رایانه مطب نگهداری کنید.');
      } else if (!result.canceled) {
        setError(result.message || 'ذخیره فایل بازیابی ناموفق بود.');
      }
    } finally {
      setExportBusy(false);
    }
  };

  const handleConfirm = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setSuccess('');
    if (!offlineFileSaved) {
      setError('پیش از تأیید، فایل بازیابی رمزگذاری‌شده را در محل امن خارج از این رایانه ذخیره کنید.');
      return;
    }
    if (!code || confirmation.trim().toUpperCase() !== code.toUpperCase()) {
      setError('برای تأیید، کد را دقیقاً همان‌طور که نمایش داده شده وارد کنید.');
      return;
    }
    setBusy(true);
    try {
      const result = await confirmRecoveryCode(confirmation);
      if (!result.success) setError(result.message);
      else setSuccess(result.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app-auth-screen min-h-full flex items-center justify-center p-5 bg-[#10131D]" dir="rtl">
      <div className="w-full max-w-2xl rounded-3xl border border-[#8B5CF6]/30 bg-[#202431] p-7 sm:p-9 shadow-2xl space-y-5">
        <div className="flex items-center gap-3">
          <div className="h-12 w-12 rounded-2xl bg-[#2EC4A6]/10 text-[#2EC4A6] flex items-center justify-center"><ShieldCheck size={24}/></div>
          <div>
            <p className="text-xs text-[#A78BFA] font-bold">Clinic Recovery System</p>
            <h1 className="text-xl font-black text-[#F4F3F8]">ثبت یا تعویض کد بازیابی اختصاصی مطب</h1>
          </div>
        </div>
        <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm leading-7 text-amber-100 flex gap-3">
          <AlertTriangle size={20} className="shrink-0 mt-1"/>
          <p>این کد برای بازیابی رمز مدیر استفاده می‌شود. آن را خارج از رایانه مطب، در محل امن نگهداری کنید. کد در دیتابیس به‌صورت متن ساده ذخیره نمی‌شود. هنگام تعویض، کد قبلی تا تأیید فایل آفلاین و کد جدید معتبر می‌ماند و پس از تأیید، برای دیتابیس فعال باطل می‌شود. بسته‌های USB قدیمی از راه دور قابل باطل‌کردن نیستند؛ آن‌ها را با بسته جدید جایگزین کنید.</p>
        </div>
        {loading && <p className="text-sm text-[#B9B8C8]">در حال دریافت کد محافظت‌شده…</p>}
        {code && <>
          <label className="block text-xs font-semibold text-[#B9B8C8]">کد بازیابی اختصاصی این مطب</label>
          <div className="flex gap-2">
            <input readOnly value={code} dir="ltr" onFocus={event => event.currentTarget.select()}
              className="h-14 min-w-0 flex-1 rounded-xl border border-[#8B5CF6]/40 bg-[#171821] px-3 text-center font-mono text-base sm:text-lg font-bold tracking-widest text-white"/>
            <button type="button" onClick={copyCode} className="rounded-xl bg-[#343644] px-4 text-white" title="کپی کد"><Copy size={18}/></button>
          </div>
          <div className="space-y-2">
            <button type="button" onClick={handleExport} disabled={exportBusy}
              className="h-11 w-full rounded-xl border border-[#8B5CF6]/50 bg-[#343644] text-sm font-bold text-white disabled:opacity-50">
              {exportBusy ? 'در حال ذخیره فایل…' : offlineFileSaved ? 'ذخیره دوباره فایل بازیابی آفلاین' : 'ذخیره فایل بازیابی آفلاین'}
            </button>
            <p className="text-[11px] leading-6 text-[#B9B8C8]">
              {offlineFileSaved ? 'فایل آفلاین تأیید شده است؛ آن را جدا از رایانه نگهداری کنید.' : 'فایل شامل کلید رمزگذاری‌شده است و خودِ کد را دربر ندارد.'}
            </p>
          </div>
          <form onSubmit={handleConfirm} className="space-y-3">
            <label className="block text-xs font-semibold text-[#B9B8C8]">برای تأیید ذخیره کد، آن را دوباره وارد کنید</label>
            <input required value={confirmation} onChange={event => setConfirmation(event.target.value)} autoComplete="off"
              placeholder="کد بازیابی را وارد کنید" dir="ltr"
              className="h-12 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-center font-mono text-sm text-white"/>
            <button type="submit" disabled={busy || !confirmation.trim()}
              className="h-12 w-full rounded-xl bg-[#8B5CF6] font-bold text-white disabled:opacity-50">
              {busy ? 'در حال تأیید…' : 'کد را ذخیره کرده‌ام و تأیید می‌کنم'}
            </button>
          </form>
        </>}
        {error && <p role="alert" className="rounded-xl border border-[#EF5B6B]/40 bg-[#EF5B6B]/10 p-3 text-xs leading-6 text-[#EF8B96]">{error}</p>}
        {success && <p role="status" className="rounded-xl border border-[#2EC4A6]/30 bg-[#2EC4A6]/10 p-3 text-xs leading-6 text-[#2EC4A6]">{success}</p>}
        <div className="flex justify-between items-center text-xs text-[#AFAEBB]">
          <span>تا زمان تأیید کد، ورود به بخش‌های مطب مسدود است.</span>
          <button type="button" onClick={logout} className="flex items-center gap-2 text-[#F4B3BA] hover:text-white"><LogOut size={15}/> خروج</button>
        </div>
      </div>
    </div>
  );
};
