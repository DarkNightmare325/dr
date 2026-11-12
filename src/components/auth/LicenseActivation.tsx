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
      <div className="w-screen h-screen flex flex-col bg-[#171821] text-[#F4F3F8]" dir="rtl">
        <WindowFrame />
        <div className="flex-1 grid place-items-center text-sm text-[#B8BAC8]">در حال بررسی مجوز نرم‌افزار…</div>
      </div>
    );
  }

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
      <div className="w-screen h-screen flex flex-col bg-[#171821] text-[#F4F3F8] overflow-hidden font-['Vazirmatn_Variable',system-ui,sans-serif]" dir="rtl">
        <WindowFrame />
        <main className="flex-1 overflow-auto flex items-center justify-center p-5">
          <section className="w-full max-w-2xl rounded-3xl border border-[#3D4050] bg-[#242631] p-7 sm:p-9 shadow-2xl space-y-5">
            <div className="space-y-2">
              <p className="text-xs font-bold text-[#F0B45B]">بازیابی امنیت دستگاه</p>
              <h1 className="text-2xl font-black">قفل امنیتی نرم‌افزار فعال شده است</h1>
              <p className="text-sm leading-7 text-[#B8BAC8]">{securityStatus?.message || 'برای بازگشایی، درخواست پشتیبانی زیر را ارسال کنید و فایل مجوز بازگشایی را دریافت کنید.'}</p>
            </div>
            {request && (
              <div className="space-y-2">
                <label className="block text-sm font-bold">درخواست پشتیبانی مخصوص این دستگاه</label>
                <pre className="max-h-48 overflow-auto rounded-xl border border-[#3D4050] bg-[#171821] p-4 text-left text-xs leading-6 text-[#D7D8E0]" dir="ltr">{JSON.stringify(request, null, 2)}</pre>
                <button type="button" onClick={() => navigator.clipboard?.writeText(JSON.stringify(request, null, 2))} className="rounded-xl border border-[#55596B] px-4 py-2 text-xs hover:bg-[#303341]">کپی درخواست پشتیبانی</button>
                {request.backupStatus?.created === false && <p className="text-xs leading-6 text-[#F0B45B]">وضعیت پشتیبان: هنوز نسخه پشتیبان خودکار ایجاد نشده است ({request.backupStatus.reason || 'علت نامشخص'}).</p>}
              </div>
            )}
            <form onSubmit={unlock} className="space-y-3">
              <label htmlFor="support-unlock-token" className="block text-sm font-bold">محتوای فایل مجوز بازگشایی پشتیبانی</label>
              <textarea id="support-unlock-token" value={tokenText} onChange={(event) => setTokenText(event.target.value)} rows={7} spellCheck={false} placeholder="محتوای کامل فایل JSON بازگشایی را اینجا وارد کنید…" className="w-full rounded-xl border border-[#3D4050] bg-[#171821] p-4 text-left text-xs leading-6 text-white outline-none focus:border-[#8B5CF6]" dir="ltr" />
              {error && <p role="alert" className="rounded-xl border border-[#EF5B6B]/40 bg-[#EF5B6B]/10 p-3 text-sm text-[#F4B3BA]">{error}</p>}
              <button type="submit" disabled={busy || !tokenText.trim() || !request} className="w-full rounded-xl bg-[#7652C8] px-5 py-3 text-sm font-bold text-white disabled:opacity-50 hover:bg-[#8662D8]">{busy ? 'در حال بررسی مجوز…' : 'بازگشایی قفل امنیتی'}</button>
            </form>
            <p className="text-xs leading-6 text-[#85899A]">این مجوز فقط قفل امنیتی دستگاه را باز می‌کند و جایگزین لایسنس مالک نرم‌افزار نیست. پس از بازگشایی، در صورت نیاز صفحه فعال‌سازی لایسنس نمایش داده می‌شود.</p>
          </section>
        </main>
      </div>
    );
  }

  if (status.licensed) return <>{children}</>;

  return (
    <div className="w-screen h-screen flex flex-col bg-[#171821] text-[#F4F3F8] overflow-hidden font-['Vazirmatn_Variable',system-ui,sans-serif]" dir="rtl">
      <WindowFrame />
      <main className="flex-1 overflow-auto flex items-center justify-center p-5">
        <section className="w-full max-w-2xl rounded-3xl border border-[#3D4050] bg-[#242631] p-7 sm:p-9 shadow-2xl space-y-6">
          <div className="space-y-2">
            <p className="text-xs font-bold text-[#A78BFA]">سامانه مجوز مالک نرم‌افزار</p>
            <h1 className="text-2xl font-black">فعال‌سازی مدیریت مطب دکتر سعادت</h1>
            <p className="text-sm leading-7 text-[#B8BAC8]">این نسخه هنوز برای این دستگاه فعال نشده است. درخواست دستگاه را برای مالک نرم‌افزار ارسال کنید تا فایل مجوز مخصوص همین دستگاه صادر شود.</p>
          </div>
          {status.request && (
            <div className="space-y-2">
              <label className="text-sm font-bold">فایل درخواست فعال‌سازی</label>
              <pre className="max-h-40 overflow-auto rounded-xl border border-[#3D4050] bg-[#171821] p-4 text-left text-xs leading-6 text-[#D7D8E0]" dir="ltr">{JSON.stringify({ licenseRequest: status.request }, null, 2)}</pre>
              <button type="button" onClick={() => navigator.clipboard?.writeText(JSON.stringify({ licenseRequest: status.request }, null, 2))} className="rounded-xl border border-[#55596B] px-4 py-2 text-xs hover:bg-[#303341]">کپی درخواست</button>
            </div>
          )}
          <form onSubmit={activate} className="space-y-3">
            <label htmlFor="owner-license-token" className="block text-sm font-bold">محتوای فایل مجوز صادرشده</label>
            <textarea id="owner-license-token" value={tokenText} onChange={(event) => setTokenText(event.target.value)} rows={7} spellCheck={false} placeholder="محتوای کامل فایل JSON مجوز را اینجا وارد کنید…" className="w-full rounded-xl border border-[#3D4050] bg-[#171821] p-4 text-left text-xs leading-6 text-white outline-none focus:border-[#8B5CF6]" dir="ltr" />
            {error && <p role="alert" className="rounded-xl border border-[#EF5B6B]/40 bg-[#EF5B6B]/10 p-3 text-sm text-[#F4B3BA]">{error}</p>}
            <button type="submit" disabled={busy || !tokenText.trim()} className="w-full rounded-xl bg-[#7652C8] px-5 py-3 text-sm font-bold text-white disabled:opacity-50 hover:bg-[#8662D8]">{busy ? 'در حال بررسی مجوز…' : 'فعال‌سازی نرم‌افزار'}</button>
          </form>
          <p className="text-xs leading-6 text-[#85899A]">فعال‌سازی فقط با امضای دیجیتال مالک نرم‌افزار انجام می‌شود. نصب‌کننده به‌تنهایی مجوز استفاده ایجاد نمی‌کند و اطلاعات مطب تا زمان فعال‌سازی در دسترس برنامه قرار نمی‌گیرد.</p>
        </section>
      </main>
    </div>
  );
};
