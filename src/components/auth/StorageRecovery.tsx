import React, { useRef, useState } from 'react';
import { ClinicTransferImport } from './ClinicTransferImport';
import { AlertTriangle, DatabaseBackup, ShieldCheck } from 'lucide-react';
import { useClinic } from '../../context/ClinicContext';

export const StorageRecovery: React.FC = () => {
  const { restoreBackup, storageWarning, storageRecoveryMessage, authBootstrapMessage } = useClinic();
  const fileRef = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState('');
  const [managerUsername, setManagerUsername] = useState('');
  const [managerPassword, setManagerPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [backupContent, setBackupContent] = useState('');
  const [backupFileName, setBackupFileName] = useState('');

  const handleFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(''); setBackupContent(''); setBackupFileName('');
    if (file.size > 140 * 1024 * 1024) { setError('حجم فایل پشتیبان نمی‌تواند بیشتر از ۱۴۰ مگابایت باشد.'); event.target.value=''; return; }
    const reader = new FileReader();
    reader.onerror = () => { setError('خواندن فایل پشتیبان انجام نشد.'); event.target.value=''; };
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      if (!content) { setError('محتوای فایل پشتیبان خالی است.'); event.target.value=''; return; }
      setBackupContent(content); setBackupFileName(file.name); setError('');
    };
    reader.readAsText(file);
  };
  const handleRestore = async () => {
    if (!backupContent) { setError('ابتدا فایل پشتیبان را انتخاب کنید.'); return; }
    setBusy(true); setError('');
    try {
      const restored = await restoreBackup(backupContent, password || undefined, managerUsername.trim() && managerPassword ? { username: managerUsername, password: managerPassword } : undefined);
      if (!restored) { setError('بازیابی انجام نشد؛ فایل معتبر نیست یا رمز پشتیبان اشتباه است.'); return; }
      setPassword(''); setManagerPassword(''); setBackupContent(''); setBackupFileName('');
      alert('بازیابی اطلاعات با موفقیت انجام شد. اکنون با حساب کاربری موجود وارد شوید.');
    } catch { setError('بازیابی نسخه پشتیبان با خطا مواجه شد.'); }
    finally { setBusy(false); }
  };

  return (
    <div className="app-auth-screen min-h-full flex items-center justify-center p-5 bg-[#171821]">
      <div className="w-full max-w-xl rounded-3xl border border-[#EF5B6B]/30 bg-[#242631] p-7 sm:p-9 shadow-2xl space-y-5" dir="rtl">
        <div className="flex items-center gap-3">
          <div className="h-12 w-12 rounded-2xl bg-[#EF5B6B]/10 text-[#EF8B96] flex items-center justify-center"><AlertTriangle size={24} /></div>
          <div>
            <p className="text-xs text-[#EF8B96] font-bold">حالت بازیابی اطلاعات</p>
            <h1 className="text-xl font-black text-[#F4F3F8]">ذخیره‌سازی مطب نیازمند بازیابی است</h1>
          </div>
        </div>
        <p className="text-sm leading-7 text-[#D0CFDA]">{authBootstrapMessage || 'برنامه هنگام بررسی سلامت یا خواندن اطلاعات، خطایی جدی تشخیص داده و برای جلوگیری از تغییر ناامن داده‌ها متوقف شده است.'}</p>
        {storageRecoveryMessage && <p className="rounded-xl border border-[#EF5B6B]/25 bg-black/10 p-3 text-xs leading-6 text-[#F1BEC3]">جزئیات خطا: {storageRecoveryMessage}</p>}
        {storageWarning && <p className="rounded-xl border border-[#EF5B6B]/30 bg-[#EF5B6B]/10 p-3 text-xs text-[#EF8B96]">بخش دارای خطا: {storageWarning}</p>}
        <label className="block text-xs text-[#B9B8C8]">رمز فایل پشتیبان رمزنگاری‌شده
          <input type="password" autoComplete="off" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="در بازیابی خرابی، فقط فایل رمزنگاری‌شده پذیرفته می‌شود" className="mt-2 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-sm text-white" dir="ltr" />
        </label>
        <label className="block text-xs text-[#B9B8C8]">نام کاربری مدیر موجود در نسخه پشتیبان
          <input type="text" autoComplete="username" value={managerUsername} onChange={(event) => setManagerUsername(event.target.value)} placeholder="نام کاربری مدیر" className="mt-2 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-sm text-white" dir="ltr" />
        </label>
        <label className="block text-xs text-[#B9B8C8]">رمز حساب مدیر موجود در نسخه پشتیبان
          <input type="password" autoComplete="current-password" value={managerPassword} onChange={(event) => setManagerPassword(event.target.value)} placeholder="برای تأیید مالکیت نسخه پشتیبان" className="mt-2 h-11 w-full rounded-xl border border-[#3D4050] bg-[#343644] px-3 text-sm text-white" dir="ltr" />
        </label>
        <input ref={fileRef} type="file" accept=".json,application/json" onChange={handleFile} className="hidden" />
        {backupFileName && <p className="rounded-xl border border-[#2EC4A6]/30 bg-[#2EC4A6]/10 p-3 text-xs text-[#2EC4A6]">فایل انتخاب‌شده: {backupFileName}</p>}
        <div className="space-y-2"><button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="w-full h-12 rounded-xl bg-[#343644] hover:bg-[#3D4050] text-white font-bold disabled:opacity-50 flex items-center justify-center gap-2"><DatabaseBackup size={18} />انتخاب فایل پشتیبان</button><button type="button" disabled={busy || !backupContent} onClick={handleRestore} className="w-full h-12 rounded-xl bg-[#8B5CF6] hover:bg-[#9B70FA] text-white font-bold disabled:opacity-50 flex items-center justify-center gap-2">{busy ? 'در حال بازیابی اطلاعات…' : 'وارد کردن رمز و شروع بازیابی'}</button></div>
        <div className="flex items-start gap-2 text-[11px] leading-6 text-[#AFAEBB]">
          <ShieldCheck size={16} className="shrink-0 mt-1 text-[#2EC4A6]" />
          <span>فایل پشتیبان پس از بررسی و رمزگشایی، به‌صورت یکپارچه جایگزین مخزن فعلی می‌شود. در صورت خطا، اطلاعات جاری تغییر نمی‌کند.</span>
        </div>
        {error && <p role="alert" className="rounded-xl border border-[#EF5B6B]/40 bg-[#EF5B6B]/10 p-3 text-xs text-[#EF8B96]">{error}</p>}
      </div>
      <ClinicTransferImport />
    </div>
  );
};
