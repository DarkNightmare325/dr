/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Eye, EyeOff, Lock, User as UserIcon, ShieldAlert, ArrowLeft } from 'lucide-react';
import { useClinic } from '../../context/ClinicContext';

export const LoginScreen: React.FC = () => {
  const { login, clinicIdentity } = useClinic();
  const [username, setUsername] = useState('reception');
  const [password, setPassword] = useState('123456');
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim()) {
      setErrorMessage('لطفاً نام کاربری را وارد کنید.');
      return;
    }
    const success = login(username, password);
    if (!success) {
      setErrorMessage('نام کاربری یا کلمه عبور اشتباه است.');
    }
  };

  const handleQuickLogin = (userLogin: string) => {
    setUsername(userLogin);
    setPassword('123456');
    login(userLogin, '123456');
  };

  return (
    <div className="w-full h-full min-h-[600px] flex items-center justify-center bg-[#171821] p-6 select-none relative overflow-hidden">
      {/* Subtle ambient background glow */}
      <div className="absolute w-[500px] h-[500px] rounded-full bg-[#8B5CF6]/5 blur-[120px] pointer-events-none" />

      {/* Login Card */}
      <div className="w-full max-w-[440px] bg-[#242631] border border-[#3D4050] rounded-3xl p-8 shadow-2xl relative z-10 animate-in fade-in zoom-in-95 duration-200">
        {/* Clinic Brand */}
        <div className="text-center mb-8">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-[#8B5CF6]/30 to-[#352746] border border-[#8B5CF6]/50 mx-auto flex items-center justify-center text-[#9B70FA] shadow-lg shadow-[#8B5CF6]/20 mb-3">
            <svg className="w-9 h-9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2C7.5 2 4 4.5 4 8c0 3 1.5 6 2.5 9 1 3 2 5 3.5 5 1.5 0 1.5-3 2-5 .5 2 .5 5 2 5 1.5 0 2.5-2 3.5-5 1-3 2.5-6 2.5-9 0-3.5-3.5-6-8-6z" />
              <path d="M9 7c1 1 2 1 3 0" />
            </svg>
          </div>
          <h2 className="text-xl font-bold text-[#F4F3F8]">{clinicIdentity.name}</h2>
          <p className="text-xs text-[#B9B8C8] mt-1">{clinicIdentity.subtitle}</p>
          <div className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#352746] text-[#B79AFF] text-[11px] font-medium border border-[#8B5CF6]/30">
            <span>نسخه محلی آفلاین — Windows 11</span>
          </div>
        </div>

        {/* Error message */}
        {errorMessage && (
          <div className="mb-5 p-3 rounded-xl bg-[#EF5B6B]/15 border border-[#EF5B6B]/40 text-[#EF5B6B] text-xs flex items-center gap-2">
            <ShieldAlert size={16} className="shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Login Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#B9B8C8] mb-1.5 text-right">
              نام کاربری
            </label>
            <div className="relative">
              <input
                type="text"
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  setErrorMessage('');
                }}
                placeholder="نام کاربری خود را وارد کنید"
                className="w-full h-11 bg-[#343644] border border-[#3D4050] rounded-xl px-4 text-sm text-[#F4F3F8] placeholder-[#85869A] focus:outline-none focus:border-[#8B5CF6] focus:ring-2 focus:ring-[#8B5CF6]/20 transition-colors"
                dir="ltr"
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
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setErrorMessage('');
                }}
                placeholder="کلمه عبور"
                className="w-full h-11 bg-[#343644] border border-[#3D4050] rounded-xl px-4 text-sm text-[#F4F3F8] placeholder-[#85869A] focus:outline-none focus:border-[#8B5CF6] focus:ring-2 focus:ring-[#8B5CF6]/20 transition-colors"
                dir="ltr"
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
        </form>

        {/* Quick Demo Switcher Accounts */}
        <div className="mt-6 pt-5 border-t border-[#30323E]">
          <p className="text-[11px] font-medium text-[#85869A] mb-2.5 text-center">
            ورود سریع با نقش‌های کاربری از پیش تعریف شده:
          </p>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <button
              onClick={() => handleQuickLogin('reception')}
              className="p-2 rounded-xl bg-[#2B2D39] hover:bg-[#343644] border border-[#3D4050] text-right transition-colors"
            >
              <div className="font-semibold text-[#F4F3F8]">سارا احمدی</div>
              <div className="text-[10px] text-[#8B5CF6]">منشی (نوبت و پرونده)</div>
            </button>
            <button
              onClick={() => handleQuickLogin('admin')}
              className="p-2 rounded-xl bg-[#2B2D39] hover:bg-[#343644] border border-[#3D4050] text-right transition-colors"
            >
              <div className="font-semibold text-[#F4F3F8]">دکتر سعادت</div>
              <div className="text-[10px] text-[#2EC4A6]">مدیر کلینیک (دسترسی کامل)</div>
            </button>
            <button
              onClick={() => handleQuickLogin('doctor')}
              className="p-2 rounded-xl bg-[#2B2D39] hover:bg-[#343644] border border-[#3D4050] text-right transition-colors"
            >
              <div className="font-semibold text-[#F4F3F8]">دکتر رضایی</div>
              <div className="text-[10px] text-[#59A7F5]">دندان‌پزشک (ثبت درمان)</div>
            </button>
            <button
              onClick={() => handleQuickLogin('tech')}
              className="p-2 rounded-xl bg-[#2B2D39] hover:bg-[#343644] border border-[#3D4050] text-right transition-colors"
            >
              <div className="font-semibold text-[#F4F3F8]">مهندس بهرامی</div>
              <div className="text-[10px] text-[#F5B544]">مسئول فنی (قفل قابلیت‌ها)</div>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
