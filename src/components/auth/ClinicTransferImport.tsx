import React, { useState } from 'react';
import { ArrowDownToLine, AlertTriangle } from 'lucide-react';
import { useClinic } from '../../context/ClinicContext';

export const ClinicTransferImport: React.FC = () => {
  const { importClinicTransferPackage } = useClinic();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [completed, setCompleted] = useState(false);

  const handleImport = async () => {
    setError('');
    setMessage('');
    if (!code.trim()) {
      setError('کد بازیابی اختصاصی مطب را وارد کنید.');
      return;
    }
    setBusy(true);
    try {
      const result = await importClinicTransferPackage(code);
      if (result.success) {
        setMessage(result.message || 'انتقال اطلاعات مطب انجام شد.');
        setCompleted(true);
      }
      else if (!result.canceled) setError(result.message || 'انتقال دیتابیس انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-6 w-full rounded-2xl border border-[#2EC4A6]/25 bg-[#1B2428] p-5 text-right space-y-3" dir="rtl">
      <div className="flex items-center gap-2 text-[#2EC4A6]">
        <ArrowDownToLine size={20} />
        <h3 className="font-bold text-sm text-white">انتقال اطلاعات مطب از رایانه قبلی</h3>
      </div>
      <p className="text-xs leading-6 text-[#C4D0D0]">
        کد بازیابی مطب را وارد کنید و پوشه بسته انتقال ذخیره‌شده روی حافظه جداگانه را انتخاب کنید.
        فایل بسته حاوی رمز خام نیست؛ برنامه همان کلید دیتابیس قبلی را پس از تأیید بازیابی می‌کند.
      </p>
      <div className="flex items-start gap-2 rounded-xl border border-amber-400/20 bg-amber-400/5 p-3 text-[11px] leading-6 text-amber-100">
        <AlertTriangle size={16} className="mt-1 shrink-0" />
        <span>پیش از ادامه، مجوز DR را روی این ویندوز فعال کنید. تا زمان تأیید هش، رمزگشایی SQLCipher و سلامت SQLite، دیتابیس محلی جایگزین نمی‌شود.</span>
      </div>
      <input value={code} onChange={event => setCode(event.target.value)}
        autoComplete="off" spellCheck={false} dir="ltr" placeholder="DR-...."
        className="h-11 w-full rounded-xl border border-[#3D5552] bg-[#121A1C] px-3 text-center font-mono text-sm tracking-wider text-white"/>
      {!completed ? (
        <button type="button" onClick={handleImport} disabled={busy || !code.trim()}
          className="h-11 w-full rounded-xl bg-[#218A79] text-sm font-bold text-white disabled:opacity-50">
          {busy ? 'در حال بررسی هش و بازیابی دیتابیس…' : 'انتخاب پوشه بسته انتقال و بازیابی مطب'}
        </button>
      ) : (
        <button type="button" onClick={() => window.location.reload()}
          className="h-11 w-full rounded-xl bg-[#218A79] text-sm font-bold text-white">
          راه‌اندازی دوباره و ورود به مطب
        </button>
      )}
      {error && <p role="alert" className="text-xs leading-6 text-[#F28D98]">{error}</p>}
      {message && <p role="status" className="text-xs leading-6 text-[#75D6BF]">{message}</p>}
    </section>
  );
};
