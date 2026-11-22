import React, { useEffect, useState } from 'react';
import { WindowFrame } from '../layout/WindowFrame';

type SupportRequest = {
  version: number;
  challengeId: string;
  deviceFingerprint: string;
  reason: string;
  createdAt: string;
  backupStatus?: { created: boolean; reason: string | null; fileCount: number | null } | null;
};
type LicenseStatus = {
  licensed: boolean;
  securityLocked?: boolean;
  request?: { version: number; product: string; deviceFingerprint: string; requestId: string } | null;
  message?: string | null;
  customerName?: string | null;
};
type SecurityStatus = {
  locked: boolean;
  lockReason?: string | null;
  attemptsRemaining: number;
  supportRequest: SupportRequest | null;
  message?: string | null;
};

export const LicenseActivation: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const bridge = (window as any).clinicLicense;
  const authBridge = (window as any).clinicAuth;
  const [status, setStatus] = useState<LicenseStatus | null>(null);
  const [securityStatus, setSecurityStatus] = useState<SecurityStatus | null>(null);
  const [tokenText, setTokenText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copyStatus, setCopyStatus] = useState('');

  useEffect(() => {
    if (!bridge?.status) return;
    let active = true;
    bridge.status()
      .then((value: LicenseStatus) => {
        if (!active) return;
        setStatus(value);
        if (value.securityLocked && authBridge?.securityStatus) {
          try { setSecurityStatus(authBridge.securityStatus()); }
          catch (reason) { setError(reason instanceof Error ? reason.message : 'خواندن وضعیت امنیتی دستگاه ناموفق بود.'); }
        }
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'بررسی مجوز نرم‌افزار ناموفق بود.');
      });
    return () => { active = false; };
  }, []);

  // Browser preview/development without the Electron bridge remains usable.
  if (!bridge?.status) return <>{children}</>;
  if (!status) {
    return (
      <div className="app-auth-screen w-screen h-screen flex flex-col bg-[#171821] text-[#F4F3F8]" dir="rtl">
        <WindowFrame />
        <div className="flex-1 grid place-items-center text-sm text-[#B8BAC8]">در حال بررسی مجوز نرم‌افزار…</div>
      </div>
    );
  }

  const copyRequest = async (value: unknown, label: string) => {
    const serialized = JSON.stringify(value, null, 2);
    setCopyStatus('');
    try {
      try {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable');
        await navigator.clipboard.writeText(serialized);
      } catch {
        const fallback = document.createElement('textarea');
        fallback.value = serialized;
        fallback.setAttribute('readonly', '');
        fallback.style.position = 'fixed';
        fallback.style.opacity = '0';
        fallback.style.pointerEvents = 'none';
        document.body.appendChild(fallback);
        let copied = false;
        try {
          fallback.focus();
          fallback.select();
          copied = document.execCommand('copy');
        } finally {
          fallback.remove();
        }
        if (!copied) throw new Error('کپی خودکار انجام نشد؛ از دکمه ذخیره فایل استفاده کنید.');
      }
      setCopyStatus(label + ' با موفقیت کپی شد.');
    } catch (reason) {
      setCopyStatus(reason instanceof Error ? reason.message : 'کپی انجام نشد؛ درخواست را به‌صورت فایل ذخیره کنید.');
    }
  };

  const downloadRequest = (value: unknown, filename: string) => {
    const blob = new Blob([JSON.stringify(value, null, 2) + '\n'], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    setCopyStatus('درخواست برای ذخیره در پوشه دریافت‌ها آماده شد.');
  };

  const parseToken = (): unknown => {
    try { return JSON.parse(tokenText); }
    catch { throw new Error('ساختار فایل JSON معتبر نیست. محتوای کامل فایل را وارد کنید.'); }
  };

  const unlock = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    let token: unknown;
    try { token = parseToken(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'ساختار مجوز معتبر نیست.'); return; }
    setBusy(true);
    try {
      await authBridge.unlockDevice(token);
      window.location.reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'بازگشایی قفل امنیتی ناموفق بود.');
      try { setSecurityStatus(authBridge.securityStatus()); } catch {}
    } finally {
      setBusy(false);
    }
  };

  const activate = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    let token: unknown;
    try { token = parseToken(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'ساختار فایل مجوز معتبر نیست.'); return; }
    setBusy(true);
    try {
      await bridge.activate(token);
      const next = await bridge.status();
      setStatus(next);
      if (next.licensed) window.location.reload();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'فعال‌سازی مجوز ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  if (status.securityLocked) {
    const request = securityStatus?.supportRequest;
    return (
      <div className="app-auth-screen relative w-screen h-screen flex flex-col bg-[#10131D] text-[#F4F3F8] overflow-hidden font-['Vazirmatn_Variable',system-ui,sans-serif]" dir="rtl">
        <WindowFrame />
        <main className="relative flex-1 overflow-auto flex items-center justify-center p-5 sm:p-8"><div className="pointer-events-none absolute -top-28 -left-24 h-80 w-80 rounded-full bg-violet-500/10 blur-3xl" />
          <section className="relative w-full max-w-3xl rounded-[28px] border border-white/10 bg-[#202431] p-6 sm:p-9 shadow-[0_28px_90px_rgba(0,0,0,.42)] space-y-6">
            <div className="space-y-2">
              <p className="inline-flex rounded-full border border-amber-300/20 bg-amber-300/10 px-3 py-1 text-xs font-bold text-amber-200">مرحله بازیابی امنیت دستگاه</p>
              <h1 className="text-2xl sm:text-3xl font-black tracking-tight">بازگشایی امن دستگاه</h1>
              <p className="text-sm leading-7 text-[#B8BAC8]">{securityStatus?.message || 'برای بازگشایی، درخواست پشتیبانی زیر را ارسال کنید و فایل مجوز بازگشایی را دریافت کنید.'}</p>
            </div>
            {request && (
              <div className="space-y-2">
                <label className="block text-sm font-bold">درخواست پشتیبانی مخصوص این دستگاه</label>
                <pre className="max-h-44 overflow-auto rounded-2xl border border-white/10 bg-[#141824] p-4 text-left text-xs leading-6 text-[#D7D8E0] select-text" dir="ltr">{JSON.stringify(request, null, 2)}</pre>
                <button type="button" onClick={() => void copyRequest(request, 'درخواست پشتیبانی')} className="rounded-xl border border-white/15 bg-white/[0.03] px-4 py-2.5 text-xs font-semibold hover:bg-white/[0.08]">کپی درخواست پشتیبانی</button>
                <button type="button" onClick={() => downloadRequest(request, 'saadat-support-request.json')} className="rounded-xl border border-white/15 bg-white/[0.03] px-4 py-2.5 text-xs font-semibold hover:bg-white/[0.08]">ذخیره فایل JSON</button>
                {request.backupStatus?.created === false && <p className="text-xs leading-6 text-[#F0B45B]">وضعیت پشتیبان: هنوز نسخه پشتیبان خودکار ایجاد نشده است ({request.backupStatus.reason || 'علت نامشخص'}).</p>}
              </div>
            )}
            <form onSubmit={unlock} className="space-y-3 rounded-2xl border border-white/10 bg-[#191D29] p-4 sm:p-5">
              <label htmlFor="support-unlock-token" className="block text-sm font-bold">محتوای فایل مجوز بازگشایی پشتیبانی</label>
              <textarea id="support-unlock-token" value={tokenText} onChange={(event) => setTokenText(event.target.value)} rows={7} spellCheck={false} placeholder="محتوای کامل فایل JSON بازگشایی را اینجا وارد کنید…" className="w-full rounded-xl border border-[#3D4050] bg-[#171821] p-4 text-left text-xs leading-6 text-white outline-none focus:border-[#8B5CF6]" dir="ltr" />
              {error && <p role="alert" className="rounded-xl border border-[#EF5B6B]/40 bg-[#EF5B6B]/10 p-3 text-sm text-[#F4B3BA]">{error}</p>}
              <button type="submit" disabled={busy || !tokenText.trim() || !request} className="w-full rounded-xl bg-gradient-to-l from-[#7652C8] to-[#9B7AE8] px-5 py-3.5 text-sm font-black text-white shadow-lg shadow-violet-950/30 disabled:opacity-50 hover:brightness-110">{busy ? 'در حال بررسی مجوز…' : 'بازگشایی قفل امنیتی'}</button>
            </form>
            {copyStatus && <p role="status" className="text-xs leading-6 text-[#C8D3E8]">{copyStatus}</p>}
            <p className="text-xs leading-6 text-[#85899A]">این مجوز فقط قفل امنیتی دستگاه را باز می‌کند و جایگزین لایسنس مالک نرم‌افزار نیست. پس از بازگشایی، در صورت نیاز صفحه فعال‌سازی لایسنس نمایش داده می‌شود.</p>
          </section>
        </main>
      </div>
    );
  }

  if (status.licensed) return <>{children}</>;

  return (
    <div className="app-auth-screen relative w-screen h-screen flex flex-col bg-[#10131D] text-[#F4F3F8] overflow-hidden font-['Vazirmatn_Variable',system-ui,sans-serif]" dir="rtl">
      <WindowFrame />
      <main className="relative flex-1 overflow-auto flex items-center justify-center p-5 sm:p-8"><div className="pointer-events-none absolute -top-28 -left-24 h-80 w-80 rounded-full bg-violet-500/10 blur-3xl" />
        <section className="relative w-full max-w-3xl rounded-[28px] border border-white/10 bg-[#202431] p-6 sm:p-9 shadow-[0_28px_90px_rgba(0,0,0,.42)] space-y-6">
          <div className="space-y-2">
            <p className="inline-flex rounded-full border border-violet-300/20 bg-violet-300/10 px-3 py-1 text-xs font-bold text-violet-200">مرحله فعال‌سازی مجوز مالک</p>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight">فعال‌سازی مدیریت مطب دکتر سعادت</h1>
            <p className="text-sm leading-7 text-[#B8BAC8]">این نسخه هنوز برای این دستگاه فعال نشده است. درخواست دستگاه را برای مالک نرم‌افزار ارسال کنید تا فایل مجوز مخصوص همین دستگاه صادر شود.</p>
          </div>
          {status.request && (
            <div className="space-y-2">
              <label className="text-sm font-bold">فایل درخواست فعال‌سازی</label>
              <pre className="max-h-44 overflow-auto rounded-2xl border border-white/10 bg-[#141824] p-4 text-left text-xs leading-6 text-[#D7D8E0] select-text" dir="ltr">{JSON.stringify({ licenseRequest: status.request }, null, 2)}</pre>
              <button type="button" onClick={() => void copyRequest({ licenseRequest: status.request }, 'درخواست فعال‌سازی')} className="rounded-xl border border-white/15 bg-white/[0.03] px-4 py-2.5 text-xs font-semibold hover:bg-white/[0.08]">کپی درخواست</button>
              <button type="button" onClick={() => downloadRequest({ licenseRequest: status.request }, 'saadat-license-request.json')} className="rounded-xl border border-white/15 bg-white/[0.03] px-4 py-2.5 text-xs font-semibold hover:bg-white/[0.08]">ذخیره فایل JSON</button>
            </div>
          )}
          <form onSubmit={activate} className="space-y-3 rounded-2xl border border-white/10 bg-[#191D29] p-4 sm:p-5">
            <label htmlFor="owner-license-token" className="block text-sm font-bold">محتوای فایل مجوز صادرشده</label>
            <textarea id="owner-license-token" value={tokenText} onChange={(event) => setTokenText(event.target.value)} rows={7} spellCheck={false} placeholder="محتوای کامل فایل JSON مجوز را اینجا وارد کنید…" className="w-full rounded-xl border border-[#3D4050] bg-[#171821] p-4 text-left text-xs leading-6 text-white outline-none focus:border-[#8B5CF6]" dir="ltr" />
            {error && <p role="alert" className="rounded-xl border border-[#EF5B6B]/40 bg-[#EF5B6B]/10 p-3 text-sm text-[#F4B3BA]">{error}</p>}
            <button type="submit" disabled={busy || !tokenText.trim()} className="w-full rounded-xl bg-gradient-to-l from-[#7652C8] to-[#9B7AE8] px-5 py-3.5 text-sm font-black text-white shadow-lg shadow-violet-950/30 disabled:opacity-50 hover:brightness-110">{busy ? 'در حال بررسی مجوز…' : 'فعال‌سازی نرم‌افزار'}</button>
          </form>
          {copyStatus && <p role="status" className="text-xs leading-6 text-[#C8D3E8]">{copyStatus}</p>}
          <p className="text-xs leading-6 text-[#85899A]">فعال‌سازی فقط با امضای دیجیتال مالک نرم‌افزار انجام می‌شود. نصب‌کننده به‌تنهایی مجوز استفاده ایجاد نمی‌کند و اطلاعات مطب تا زمان فعال‌سازی در دسترس برنامه قرار نمی‌گیرد.</p>
        </section>
      </main>
    </div>
  );
};
