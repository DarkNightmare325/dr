import React, { useId, useMemo, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import type { TariffItem } from '../../types';
import { formatRial } from '../../utils/jalali';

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

export const filterTariffOptions = (options: TariffItem[], query: string): TariffItem[] => {
  const normalizedQuery = normalizeSearch(query);
  if (!normalizedQuery) return options;
  const tokens = normalizedQuery.split(' ').filter(Boolean);
  return options.filter(option => {
    const haystack = normalizeSearch([option.serviceName, option.serviceCode, option.version].join(' '));
    return tokens.every(token => haystack.includes(token));
  });
};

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
  const [isFocused, setIsFocused] = useState(false);
  const normalizedQuery = normalizeSearch(query);
  const isOpen = isFocused;
  const selected = options.find(option => option.id === value);

  const filteredOptions = useMemo(() => filterTariffOptions(options, query), [options, query]);

  const selectOption = (nextValue: string) => {
    onChange(nextValue);
    setQuery('');
  };

  return (
    <div className="w-full min-w-0 space-y-2">
      {selected && (
        <div
          className="flex min-w-0 items-center justify-between gap-3 rounded-xl border px-3 py-2"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface-2)' }}
        >
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>{selected.serviceName}</div>
            <div className="mt-0.5 text-[10px]" style={{ color: 'var(--text-secondary)' }} dir="ltr">
              {selected.serviceCode} · {selected.version}
            </div>
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={() => selectOption('')}
            className="shrink-0 rounded-lg px-2 py-1 text-[11px] font-semibold transition hover:bg-[var(--surface-3)] disabled:opacity-50"
            style={{ color: 'var(--primary-text)' }}
          >
            تغییر / حذف
          </button>
        </div>
      )}
      <div className="relative">
        <Search size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-secondary)' }} />
        <input
          type="search"
          role="combobox"
          aria-autocomplete="list"
          value={query}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-controls={listboxId}
          aria-expanded={isOpen}
          autoComplete="off"
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Escape') { setQuery(''); setIsFocused(false); }
          }}
          placeholder={placeholder}
          className="h-10 w-full rounded-xl border py-2 pr-9 pl-10 text-xs outline-none transition placeholder:text-[var(--text-muted)] focus:border-[var(--primary)] focus:ring-2 disabled:cursor-not-allowed disabled:opacity-50"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text-primary)' }}
        />
        {query && (
          <button
            type="button"
            aria-label="پاک کردن متن جستجو"
            onClick={() => setQuery('')}
            className="absolute left-2 top-1/2 -translate-y-1/2 rounded-md p-1 transition hover:bg-[var(--surface-3)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <X size={13} />
          </button>
        )}
        {isOpen && (
          <div
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            onMouseDown={event => event.preventDefault()}
            className="absolute inset-x-0 top-full z-[70] mt-1 max-h-56 overflow-y-auto overscroll-contain rounded-xl border shadow-2xl"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface-1)', color: 'var(--text-primary)' }}
          >
            <div
              className="sticky top-0 z-[1] flex items-center justify-between border-b px-3 py-2 text-[10px]"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--surface-2)', color: 'var(--text-secondary)' }}
            >
              <span>{normalizedQuery ? 'نتایج جستجو' : 'همه خدمات'}</span>
              <span>{filteredOptions.length.toLocaleString('fa-IR')} مورد</span>
            </div>
            {allowClear && (
              <button
                type="button"
                role="option"
                aria-selected={!value}
                onClick={() => selectOption('')}
                className="flex w-full items-center gap-2 border-b px-3 py-2.5 text-right text-xs transition hover:bg-[var(--surface-2)]"
                style={{ borderColor: 'var(--border-subtle)', color: !value ? 'var(--primary-text)' : 'var(--text-secondary)', backgroundColor: !value ? 'var(--primary-soft)' : 'transparent' }}
              >
                {!value && <Check size={13} />}
                <span>{clearLabel}</span>
              </button>
            )}
            {filteredOptions.map(option => {
              const active = option.id === value;
              const amount = priceForOption?.(option);
              const description = descriptionForOption?.(option);
              return (
                <button
                  key={option.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => selectOption(option.id)}
                  className="flex w-full items-center justify-between gap-3 border-b px-3 py-2.5 text-right transition last:border-b-0 hover:bg-[var(--surface-2)]"
                  style={{ borderColor: 'var(--border-subtle)', backgroundColor: active ? 'var(--primary-soft)' : 'transparent' }}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium" style={{ color: 'var(--text-primary)' }}>{option.serviceName}</span>
                    <span className="mt-0.5 block text-[10px]" style={{ color: 'var(--text-secondary)' }}>
                      <bdi dir="ltr">{option.serviceCode}</bdi>
                      {description ? ' · ' + description : ''}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {amount !== null && amount !== undefined && amount > 0 && (
                      <span className="whitespace-nowrap text-[10px] tabular-nums" style={{ color: 'var(--primary-text)' }}>
                        {formatRial(amount)} ریال
                      </span>
                    )}
                    {active && <Check size={14} style={{ color: 'var(--primary)' }} />}
                  </span>
                </button>
              );
            })}
            {filteredOptions.length === 0 && (
              <div className="px-3 py-6 text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
                {normalizedQuery ? 'خدمتی با این عبارت پیدا نشد. بخشی از نام یا کد را کوتاه‌تر وارد کنید.' : 'خدمتی در این تعرفه ثبت نشده است.'}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
