import React, { useId, useMemo, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import type { TariffItem } from '../../types';
import { formatToman } from '../../utils/jalali';

interface TariffSearchPickerProps {
  options: TariffItem[];
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
  allowClear?: boolean;
  clearLabel?: string;
  priceForOption?: (option: TariffItem) => number | null | undefined;
  descriptionForOption?: (option: TariffItem) => string;
  disabled?: boolean;
}

const normalizeSearch = (value: string) => value
  .normalize('NFKC')
  .replace(/[يى]/g, 'ی')
  .replace(/ك/g, 'ک')
  .replace(/[\u064B-\u065F\u0670ـ]/g, '')
  .toLocaleLowerCase('fa')
  .replace(/\s+/g, ' ')
  .trim();

export const TariffSearchPicker: React.FC<TariffSearchPickerProps> = ({
  options,
  value,
  onChange,
  placeholder,
  ariaLabel,
  allowClear = false,
  clearLabel = 'پاک کردن انتخاب',
  priceForOption,
  descriptionForOption,
  disabled = false,
}) => {
  const listboxId = useId();
  const [query, setQuery] = useState('');
  // Show the complete list immediately. A query narrows the list without opening another dialog.
  const [isOpen, setIsOpen] = useState(true);
  const selected = options.find(option => option.id === value);
  const filteredOptions = useMemo(() => {
    const tokens = normalizeSearch(query).split(' ').filter(Boolean);
    if (!tokens.length) return options;
    return options.filter(option => {
      const haystack = normalizeSearch([option.serviceName, option.serviceCode, option.version].join(' '));
      return tokens.every(token => haystack.includes(token));
    });
  }, [options, query]);

  const selectOption = (nextValue: string) => {
    onChange(nextValue);
    setQuery('');
    setIsOpen(true);
  };

  return (
    <div className="w-full min-w-0 space-y-2">
      {selected && (
        <div className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-[#59A7F5]/30 bg-[#59A7F5]/10 px-3 py-2">
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-[#F4F3F8]">{selected.serviceName}</div>
            <div className="mt-0.5 text-[10px] text-[#B9B8C8]" dir="ltr">
              {selected.serviceCode} · {selected.version}
            </div>
          </div>
          <button type="button" disabled={disabled} onClick={() => selectOption('')}
            className="shrink-0 rounded-lg px-2 py-1 text-[11px] font-semibold text-[#8FC5FA] transition hover:bg-[#59A7F5]/15 disabled:opacity-50">
            تغییر / حذف
          </button>
        </div>
      )}
      <div className="relative">
        <Search size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[#AEB8CC]" />
        <input
          type="search"
          value={query}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-controls={listboxId}
          aria-expanded={isOpen}
          autoComplete="off"
          onFocus={() => setIsOpen(true)}
          onChange={event => { setQuery(event.target.value); setIsOpen(true); }}
          placeholder={placeholder}
          className="h-10 w-full rounded-xl border border-[#3D4050] bg-[#343644] py-2 pr-9 pl-10 text-xs text-[#F4F3F8] outline-none transition placeholder:text-[#9698A8] focus:border-[#59A7F5] focus:ring-2 focus:ring-[#59A7F5]/20 disabled:cursor-not-allowed disabled:opacity-50"
        />
        {query && (
          <button type="button" aria-label="پاک کردن متن جستجو" onClick={() => { setQuery(''); setIsOpen(true); }}
            className="absolute left-10 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#B9B8C8] hover:bg-white/5">
            <X size={13} />
          </button>
        )}
        <button type="button" aria-label={isOpen ? 'بستن فهرست خدمات' : 'نمایش همه خدمات'}
          aria-expanded={isOpen} onClick={() => setIsOpen(current => !current)}
          className="absolute left-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#B9B8C8] hover:bg-white/5">
          <ChevronDown size={15} className={isOpen ? 'rotate-180 transition-transform' : 'transition-transform'} />
        </button>
      </div>
      {isOpen && (
        <div id={listboxId} role="listbox" aria-label={ariaLabel}
          className="max-h-60 overflow-y-auto overscroll-contain rounded-xl border border-[#3D4050] bg-[#242631] shadow-inner">
          <div className="sticky top-0 z-[1] flex items-center justify-between border-b border-[#3D4050] bg-[#242631] px-3 py-2 text-[10px] text-[#AEB8CC]">
            <span>{query.trim() ? 'نتایج جستجو' : 'همه خدمات قابل انتخاب'}</span>
            <span>{filteredOptions.length.toLocaleString('fa-IR')} مورد</span>
          </div>
          {allowClear && (
            <button type="button" role="option" aria-selected={!value} onClick={() => selectOption('')}
              className={"flex w-full items-center gap-2 border-b border-[#3D4050]/60 px-3 py-2.5 text-right text-xs transition hover:bg-[#343644] " + (!value ? 'bg-[#59A7F5]/10 text-[#8FC5FA]' : 'text-[#B9B8C8]' )}>
              {!value && <Check size={13} />}
              <span>{clearLabel}</span>
            </button>
          )}
          {filteredOptions.map(option => {
            const active = option.id === value;
            const amount = priceForOption?.(option);
            const description = descriptionForOption?.(option);
            return (
              <button key={option.id} type="button" role="option" aria-selected={active}
                onClick={() => selectOption(option.id)}
                className={"flex w-full items-center justify-between gap-3 border-b border-[#3D4050]/45 px-3 py-2.5 text-right transition last:border-b-0 hover:bg-[#343644] " + (active ? 'bg-[#59A7F5]/10' : '')}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-[#F4F3F8]">{option.serviceName}</span>
                  <span className="mt-0.5 block text-[10px] text-[#AEB8CC]">
                    <bdi dir="ltr">{option.serviceCode}</bdi>
                    {description ? ' · ' + description : ''}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {amount !== null && amount !== undefined && amount > 0 && (
                    <span className="whitespace-nowrap text-[10px] tabular-nums text-[#A8D4FF]">{formatToman(amount)} ریال</span>
                  )}
                  {active && <Check size={14} className="text-[#59A7F5]" />}
                </span>
              </button>
            );
          })}
          {filteredOptions.length === 0 && (
            <div className="px-3 py-6 text-center text-xs text-[#B9B8C8]">خدمتی با این عبارت پیدا نشد. بخشی از نام یا کد را کوتاه‌تر وارد کنید.</div>
          )}
        </div>
      )}
    </div>
  );
};
