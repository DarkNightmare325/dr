/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Eye, EyeOff, Lock, User as UserIcon, ShieldAlert, ArrowLeft } from 'lucide-react';
import { useClinic } from '../../context/ClinicContext';

export const LoginScreen: React.FC = () => {
  const { login, recoverManagerPassword, recoveryEnrollmentRequired, exportManagerRecoverySupportRequest,
    recoverManagerPasswordWithSupport, clinicIdentity, securityStatus } = useClinic();
  const [unlockToken, setUnlockToken] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [showRecoveryForm, setShowRecoveryForm] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newManagerPassword, setNewManagerPassword] = useState('');
  const [confirmManagerPassword, setConfirmManagerPassword] = useState('');
  const [recoveryMessage, setRecoveryMessage] = useState('');
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [showSupportRecovery, setShowSupportRecovery] = useState(false);
  const [supportRequestExported, setSupportRequestExported] = useState(false);

  const handleSupportRequestExport = async () => {
    setErrorMessage(''); setRecoveryMessage('');
    const result = await exportManagerRecoverySupportRequest();
    if (result.success) {
      setSupportRequestExported(true);
      setRecoveryMessage('درخواست پشتیبانی ذخیره شد. آن را برای پشتیبانی مجاز ارسال کنید؛ پس از بررسی مالکیت مطب، فایل مجوز یک‌بارمصرف برای همین دستگاه صادر می‌شود.');
    } else if (!result.canceled) setErrorMessage(result.message || 'ساخت درخواست پشتیبانی ناموفق بود.');
  };

  const handleSupportManagerRecovery = async () => {
    setErrorMessage(''); setRecoveryMessage('');
    if (newManagerPassword.length < 5 || newManagerPassword.length > 128 ||
        newManagerPassword !== confirmManagerPassword) {
      setErrorMessage('رمز جدید باید بین ۵ تا ۱۲۸ نویسه باشد و تکرار آن دقیقاً مطابقت داشته باشد.');
      return;
    }
    setRecoveryBusy(true);
    try {
      const result = await recoverManagerPasswordWithSupport({
        username, newPassword: newManagerPassword, confirmPassword: confirmManagerPassword,
      });
      if (!result.success) setErrorMessage(result.message);
      else {
        setRecoveryMessage(result.message); setShowSupportRecovery(false); setSupportRequestExported(false);
        setNewManagerPassword(''); setConfirmManagerPassword(''); setPassword('');
      }
    } finally { setRecoveryBusy(false); }
  };

  const handleManagerRecovery = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage('');
    setRecoveryMessage('');
    if (newManagerPassword.length < 5 || newManagerPassword.length > 128 ||
        newManagerPassword !== confirmManagerPassword) {
      setErrorMessage('رمز جدید باید بین ۵ تا ۱۲۸ نویسه باشد و تکرار آن دقیقاً مطابقت داشته باشد.');
      return;
    }
    setRecoveryBusy(true);
    try {
      const result = await recoverManagerPassword({
        username,
        recoveryCode,
        newPassword: newManagerPassword,
        confirmPassword: confirmManagerPassword,
      });
      if (!result.success) setErrorMessage(result.message);
      else {
        setRecoveryMessage(result.message);
        setShowRecoveryForm(false);
        setRecoveryCode('');
        setNewManagerPassword('');
        setConfirmManagerPassword('');
        setPassword('');
      }
    } finally {
      setRecoveryBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (securityStatus?.locked) return;
    if (!username.trim()) {
      setErrorMessage('لطفاً نام کاربری را وارد کنید.');
      return;
    }
    const success = await login(username, password);
    if (!success) {
      setErrorMessage('نام کاربری یا کلمه عبور اشتباه است.');
    }
  };

  const handleSupportUnlock = async () => {
    setErrorMessage('');
    try {
      const token = JSON.parse(unlockToken);
      const result = await window.clinicAuth?.unlockDevice(token);
      if (!result?.ok) throw new Error('مجوز بازگشایی ثبت نشد.');
      window.location.reload();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'مجوز بازگشایی معتبر نیست.');
    }
  };

  return (
    <div className="app-auth-screen w-full h-full min-h-[600px] flex items-center justify-center bg-[#171821] p-6 select-none relative overflow-hidden">
      {/* Subtle ambient background glow */}
      <div className="absolute w-[500px] h-[500px] rounded-full bg-[#8B5CF6]/5 blur-[120px] pointer-events-none" />

      {/* Login Card */}
      <div className="w-full max-w-[440px] bg-[#242631] border border-[#3D4050] rounded-3xl p-8 shadow-2xl relative z-10 animate-in fade-in zoom-in-95 duration-200">
        {/* Clinic Brand */}
        <div className="text-center mb-8">
          <div className="w-20 h-20 rounded-2xl bg-[#242631] border border-[#8B5CF6]/50 mx-auto flex items-center justify-center text-[#9B70FA] shadow-lg shadow-[#8B5CF6]/20 mb-3 overflow-hidden">
            {clinicIdentity.logoDataUrl ? (
              <img src={clinicIdentity.logoDataUrl} alt="لوگوی مطب" className="w-full h-full object-contain p-1 bg-[#242631]" />
            ) : (
              <svg className="w-9 h-9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 2C7.5 2 4 4.5 4 8c0 3 1.5 6 2.5 9 1 3 2 5 3.5 5 1.5 0 1.5-3 2-5 .5 2 .5 5 2 5 1.5 0 2.5-2 3.5-5 1-3 2.5-6 2.5-9 0-3.5-3.5-6-8-6z" />
                <path d="M9 7c1 1 2 1 3 0" />
              </svg>
            )}
          </div>
          <h2 className="text-xl font-bold text-[#F4F3F8]">{clinicIdentity.name}</h2>
          <p className="text-xs text-[#B9B8C8] mt-1">{clinicIdentity.subtitle}</p>
        </div>

        {securityStatus?.locked && (
          <div className="space-y-4">
            <div role="alert" className="rounded-xl border border-[#EF5B6B]/50 bg-[#EF5B6B]/10 p-4 text-sm text-[#F4B3BA] space-y-2">
              <p className="font-bold">نرم‌افزار قفل امنیتی شده است</p>
              <p>{securityStatus.message || 'برای فعال‌سازی مجدد با پشتیبان نرم‌افزار تماس بگیرید.'}</p>
              <p className="text-xs">در این وضعیت هیچ حساب کاربری یا رمز عبوری امکان ورود ندارد.</p>
            </div>
            {securityStatus.supportRequest && (
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[#B9B8C8]">کد درخواست پشتیبانی</label>
                <textarea readOnly value={JSON.stringify(securityStatus.supportRequest, null, 2)}
                  className="w-full min-h-[130px] rounded-xl border border-[#3D4050] bg-[#171821] p-3 text-[10px] text-[#D2D0DD] font-mono"
                  dir="ltr" />
                <p className="text-[10px] text-[#85869A]">این کد را برای پشتیبان نرم‌افزار ارسال کنید تا مجوز مخصوص همین دستگاه صادر شود.</p>
                {securityStatus.supportRequest.backupStatus && (
                  <p className={securityStatus.supportRequest.backupStatus.created ? 'text-[11px] text-[#2EC4A6]' : 'text-[11px] text-[#EF8B96]'}>
                    وضعیت پشتیبان: {securityStatus.supportRequest.backupStatus.created
                      ? `نسخه رمزنگاری‌شده ایجاد شد (تعداد فایل: ${securityStatus.supportRequest.backupStatus.fileCount ?? 'نامشخص'})`
                      : securityStatus.supportRequest.backupStatus.reason === 'no-clinic-data'
                        ? 'اطلاعاتی برای پشتیبان‌گیری وجود نداشت.'
                        : 'تهیه نسخه پشتیبان موفق نبود؛ اطلاعات اصلی حذف نشده‌اند.'}
                  </p>
                )}
              </div>
            )}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#B9B8C8]">مجوز امضاشده پشتیبان</label>
              <textarea value={unlockToken} onChange={event => setUnlockToken(event.target.value)}
                placeholder="محتوای فایل مجوز دریافتی از پشتیبان را اینجا وارد کنید"
                className="w-full min-h-[90px] rounded-xl border border-[#3D4050] bg-[#343644] p-3 text-xs text-[#F4F3F8] font-mono"
                dir="ltr" />
              <button type="button" onClick={handleSupportUnlock} disabled={!unlockToken.trim()}
                className="w-full h-11 rounded-xl bg-[#8B5CF6] hover:bg-[#9B70FA] disabled:opacity-40 text-white font-semibold text-sm">
                ثبت مجوز و بررسی دستگاه
              </button>
            </div>
          </div>
        )}

        {recoveryMessage && <p role="status" className="mb-4 rounded-xl border border-[#2EC4A6]/30 bg-[#2EC4A6]/10 p-3 text-xs leading-6 text-[#2EC4A6]">{recoveryMessage}</p>}

        {/* Error message */}
        {errorMessage && (
          <div className="mb-5 p-3 rounded-xl bg-[#EF5B6B]/15 border border-[#EF5B6B]/40 text-[#EF5B6B] text-xs flex items-center gap-2">
            <ShieldAlert size={16} className="shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Login Form */}
        {!securityStatus?.locked && <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#B9B8C8] mb-1.5 text-right">
              نام کاربری
            </label>
            <div className="relative">
              <input
                type="text"
                autoComplete="username"
                maxLength={32}
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  setErrorMessage('');
                }}
                placeholder="نام کاربری خود را وارد کنید"
                className="w-full h-11 bg-[#343644] border border-[#3D4050] rounded-xl px-4 text-sm text-right text-[#F4F3F8] placeholder-[#85869A] focus:outline-none focus:border-[#8B5CF6] focus:ring-2 focus:ring-[#8B5CF6]/20 transition-colors"
                dir="rtl"
              />
              <UserIcon size={16} className="absolute left-3 top-3 text-[#85869A]" />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#B9B8C8] mb-1.5 text-right">
              کلمه عبور
            </label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                maxLength={128}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setErrorMessage('');
                }}
                placeholder="کلمه عبور"
                className="w-full h-11 bg-[#343644] border border-[#3D4050] rounded-xl px-4 text-sm text-right text-[#F4F3F8] placeholder-[#85869A] focus:outline-none focus:border-[#8B5CF6] focus:ring-2 focus:ring-[#8B5CF6]/20 transition-colors"
                dir="rtl"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute left-3 top-3 text-[#85869A] hover:text-[#F4F3F8]"
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            className="w-full h-11 mt-2 bg-[#8B5CF6] hover:bg-[#9B70FA] active:bg-[#7442D8] text-white rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-all shadow-md shadow-[#8B5CF6]/30 cursor-pointer"
          >
            <span>ورود به سیستم مطب</span>
            <ArrowLeft size={16} />
          </button>
        </form>}

        {!securityStatus?.locked && recoveryEnrollmentRequired === false && (
          <div className="mt-5">
            {!showRecoveryForm
              ? <button type="button" onClick={() => { setShowRecoveryForm(true); setErrorMessage(''); }}
                  className="w-full text-xs font-semibold text-[#A78BFA] hover:text-white">رمز مدیر را فراموش کرده‌اید؟ بازیابی امن</button>
              : <form onSubmit={handleManagerRecovery} className="mt-4 space-y-3 rounded-xl border border-[#8B5CF6]/30 bg-[#171821] p-4">
                  <h3 className="text-sm font-bold text-white">بازیابی رمز مدیر مطب</h3>
                  <p className="text-[11px] leading-6 text-[#B9B8C8]">کد اختصاصی بازیابی را وارد کنید. پیش از تغییر رمز، سلامت دیتابیس بررسی و نسخه پشتیبان رمزگذاری‌شده از دیتابیس و کلید فعلی تهیه می‌شود.</p>
                  <label className="block text-xs text-[#B9B8C8]">کد بازیابی اختصاصی
                    <input required value={recoveryCode} onChange={event => setRecoveryCode(event.target.value)}
                      autoComplete="off" dir="ltr" placeholder="DR-...." className="mt-1 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-left text-sm text-white"/>
                  </label>
                  <label className="block text-xs text-[#B9B8C8]">رمز جدید مدیر
                    <input required type="password" minLength={5} maxLength={128} value={newManagerPassword}
                      onChange={event => setNewManagerPassword(event.target.value)} autoComplete="new-password"
                      dir="ltr" className="mt-1 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-left text-sm text-white"/>
                  </label>
                  <label className="block text-xs text-[#B9B8C8]">تکرار رمز جدید
                    <input required type="password" minLength={5} maxLength={128} value={confirmManagerPassword}
                      onChange={event => setConfirmManagerPassword(event.target.value)} autoComplete="new-password"
                      dir="ltr" className="mt-1 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-left text-sm text-white"/>
                  </label>
                  <button type="submit" disabled={recoveryBusy || !username.trim() || !recoveryCode.trim()}
                    className="h-11 w-full rounded-xl bg-[#8B5CF6] text-sm font-bold text-white disabled:opacity-50">
                    {recoveryBusy ? 'در حال بررسی و تهیه نسخه پشتیبان…' : 'بررسی کد و بازنشانی امن رمز'}
                  </button>
                  <button type="button" onClick={() => { setShowRecoveryForm(false); setRecoveryCode(''); setNewManagerPassword(''); setConfirmManagerPassword(''); setErrorMessage(''); }}
                    className="w-full text-xs text-[#AFAEBB]">انصراف</button>
                </form>}
          </div>
        )}
        {!securityStatus?.locked && (
          <div className="mt-5 border-t border-[#3D4050] pt-4">
            {!showSupportRecovery
              ? <button type="button" onClick={() => { setShowSupportRecovery(true); setErrorMessage(''); }}
                  className="w-full text-xs font-semibold text-[#B9B8C8] hover:text-white">کد بازیابی ندارید؟ دریافت مجوز یک‌بارمصرف از پشتیبانی</button>
              : <div className="space-y-3 rounded-xl border border-amber-400/25 bg-[#171821] p-4">
                  <h3 className="text-sm font-bold text-white">بازیابی با مجوز اختصاصی پشتیبانی</h3>
                  <p className="text-[11px] leading-6 text-[#B9B8C8]">این مسیر فقط زمانی کار می‌کند که همین ویندوز هنوز بتواند کلید دیتابیس را باز کند. درخواست به شناسه مطب و همین دستگاه متصل است؛ هیچ رمز مادر مشترکی وجود ندارد.</p>
                  <button type="button" onClick={handleSupportRequestExport} disabled={recoveryBusy}
                    className="h-11 w-full rounded-xl border border-[#8B5CF6]/50 bg-[#343644] text-xs font-bold text-white disabled:opacity-50">
                    {supportRequestExported ? 'ساخت درخواست تازه برای پشتیبانی' : 'ساخت و ذخیره درخواست پشتیبانی'}
                  </button>
                  {supportRequestExported && <>
                    <label className="block text-xs text-[#B9B8C8]">رمز جدید مدیر
                      <input required type="password" minLength={5} maxLength={128} value={newManagerPassword}
                        onChange={event => setNewManagerPassword(event.target.value)} autoComplete="new-password"
                        dir="ltr" className="mt-1 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-left text-sm text-white"/>
                    </label>
                    <label className="block text-xs text-[#B9B8C8]">تکرار رمز جدید
                      <input required type="password" minLength={5} maxLength={128} value={confirmManagerPassword}
                        onChange={event => setConfirmManagerPassword(event.target.value)} autoComplete="new-password"
                        dir="ltr" className="mt-1 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-left text-sm text-white"/>
                    </label>
                    <button type="button" onClick={handleSupportManagerRecovery}
                      disabled={recoveryBusy || !newManagerPassword || !confirmManagerPassword}
                      className="h-11 w-full rounded-xl bg-[#8B5CF6] text-xs font-bold text-white disabled:opacity-50">
                      {recoveryBusy ? 'در حال بررسی مجوز…' : 'انتخاب مجوز پشتیبانی و بازنشانی امن رمز'}
                    </button>
                  </>}
                  <button type="button" onClick={() => { setShowSupportRecovery(false); setSupportRequestExported(false); setErrorMessage(''); }}
                    className="w-full text-xs text-[#AFAEBB]">انصراف</button>
                </div>}
          </div>
        )}
        {!securityStatus?.locked && recoveryEnrollmentRequired === true && (
          <p className="mt-3 text-center text-[11px] leading-6 text-[#AFAEBB]">کد بازیابی هنوز ثبت نشده است. تا تکمیل آن، هیچ‌گاه دیتابیس یا فایل‌های برنامه را حذف نکنید.</p>
        )}

      </div>
    </div>
  );
};
