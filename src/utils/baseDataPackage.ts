import type { ConfigurableOption, InsuranceCompany, TariffItem } from '../types';
import { isValidJalaliDate } from './financialValidation';
import { toEnglishDigits } from './jalali';

export const BASE_DATA_PACKAGE_FORMAT = 'saadat-clinic-base-data';
export const BASE_DATA_PACKAGE_VERSION = 2;
const MAX_PACKAGE_BYTES = 30 * 1024 * 1024;
const OPTION_CATEGORIES = new Set(['education','maritalStatus','job','acquaintance','referrer','insuranceType','appointmentStatus','expenseCategory','itemCategory','paymentMethod','followUp','toothSurface']);

export interface BaseDataPackage {
  format: typeof BASE_DATA_PACKAGE_FORMAT;
  version: typeof BASE_DATA_PACKAGE_VERSION;
  currencyUnit: 'IRR';
  createdAt: string;
  contents: {
    insurers: Array<{ id: string; name: string; isActive: boolean }>;
    tariffs: TariffItem[];
    options: ConfigurableOption[];
  };
}
export interface BaseDataCollections {
  insurers: InsuranceCompany[];
  tariffs: TariffItem[];
  options: ConfigurableOption[];
}
export type BaseDataImportMode = 'merge' | 'replace';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const norm = (v: string) => v.normalize('NFKC').trim().toLocaleLowerCase('fa');

function tariffError(index: number, value: unknown, detail: string): Error {
  const record = isRecord(value) ? value : {};
  const code = typeof record.serviceCode === 'string' ? record.serviceCode.trim() : '';
  const name = typeof record.serviceName === 'string' ? record.serviceName.trim() : '';
  const identity = code || name ? ' (' + [code, name].filter(Boolean).join(' - ') + ')' : '';
  return new Error('تعرفه ردیف ' + (index + 1) + identity + ' نامعتبر است: ' + detail);
}

/**
 * Export a canonical package, not an unchecked copy of persisted runtime state.
 * The parser also performs the same normalization, which makes export/import
 * round-trips stable across older records that contain Persian date digits or
 * null/empty insurer references for free tariffs.
 */
export function createBaseDataPackage(data: BaseDataCollections): string {
  const raw = JSON.stringify({
    format: BASE_DATA_PACKAGE_FORMAT,
    version: BASE_DATA_PACKAGE_VERSION,
    currencyUnit: 'IRR',
    createdAt: new Date().toISOString(),
    contents: {
      // Contract number, validity and cap are clinic-specific and deliberately excluded.
      insurers: data.insurers.map(({ id, name, isActive }) => ({ id, name, isActive })),
      tariffs: data.tariffs.map(item => ({ ...item })),
      options: data.options.map(item => ({ ...item })),
    },
  });
  return JSON.stringify(parseBaseDataPackage(raw), null, 2);
}

export function parseBaseDataPackage(raw: string): BaseDataPackage {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > MAX_PACKAGE_BYTES) {
    throw new Error('حجم فایل بسته اطلاعات پایه معتبر نیست یا از ۳۰ مگابایت بیشتر است.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
  } catch {
    throw new Error('ساختار JSON بسته اطلاعات پایه معتبر نیست.');
  }

  if (!isRecord(parsed) || parsed.format !== BASE_DATA_PACKAGE_FORMAT ||
      (parsed.version !== 1 && parsed.version !== BASE_DATA_PACKAGE_VERSION) ||
      (parsed.version === BASE_DATA_PACKAGE_VERSION && parsed.currencyUnit !== 'IRR') ||
      !isRecord(parsed.contents) || !Array.isArray(parsed.contents.insurers) ||
      !Array.isArray(parsed.contents.tariffs) || !Array.isArray(parsed.contents.options)) {
    throw new Error('قالب یا نسخه یا واحد پول فایل اطلاعات پایه پشتیبانی نمی‌شود.');
  }

  // Version 1 packages predate the explicit currency marker. Their old
  // app-created tariff IDs and official seed IDs carry sufficient provenance
  // to normalize safely; unknown IDs are rejected instead of guessed.
  const packageTariffs = (parsed.contents.tariffs as unknown[]).map((value, index) => {
    if (parsed.version === BASE_DATA_PACKAGE_VERSION) return value;
    if (!isRecord(value) || typeof value.id !== 'string') {
      throw tariffError(index, value, 'شناسه تعرفه برای تشخیص واحد پول معتبر نیست.');
    }
    const fields = ['freePrice', 'contractPrice', 'insuranceShare', 'patientShare'] as const;
    if (value.id.startsWith('iran-1405-v1-')) return value;
    if (!value.id.startsWith('tar_')) {
      throw tariffError(index, value, 'واحد پول این تعرفه قدیمی از روی شناسه قابل تشخیص نیست؛ فایل وارد نشد.');
    }
    const normalized: Record<string, unknown> = { ...value };
    for (const field of fields) {
      if (!Number.isSafeInteger(value[field]) || Number(value[field]) < 0 ||
          !Number.isSafeInteger(Number(value[field]) * 10)) {
        throw tariffError(index, value, 'مبلغ قدیمی «' + field + '» قابل تبدیل امن به ریال نیست.');
      }
      normalized[field] = Number(value[field]) * 10;
    }
    return normalized;
  });

  const ids = new Set<string>();
  const names = new Set<string>();
  const insurers = (parsed.contents.insurers as unknown[]).map((value, index) => {
    if (!isRecord(value) || typeof value.id !== 'string' || !value.id.trim() ||
        typeof value.name !== 'string' || !value.name.trim() || typeof value.isActive !== 'boolean') {
      throw new Error('اطلاعات بیمه‌گر ردیف ' + (index + 1) + ' ناقص یا نامعتبر است.');
    }
    const id = value.id.trim();
    const name = value.name.trim();
    if (ids.has(id) || names.has(norm(name))) {
      throw new Error('شناسه یا نام بیمه‌گر در ردیف ' + (index + 1) + ' تکراری است.');
    }
    ids.add(id);
    names.add(norm(name));
    return { id, name, isActive: value.isActive };
  });

  const tariffKeys = new Set<string>();
  const tariffs = packageTariffs.map((value, index): TariffItem => {
    if (!isRecord(value)) {
      throw tariffError(index, value, 'ساختار رکورد تعرفه باید یک شیء باشد.');
    }

    const id = typeof value.id === 'string' ? value.id.trim() : '';
    const rawInsuranceId = value.insuranceId;
    if (rawInsuranceId !== undefined && rawInsuranceId !== null && typeof rawInsuranceId !== 'string') {
      throw tariffError(index, value, 'شناسه بیمه باید متن معتبر باشد.');
    }
    const insuranceId = typeof rawInsuranceId === 'string' ? rawInsuranceId.trim() || undefined : undefined;
    const hasInsurance = Boolean(insuranceId);
    const inferredType = hasInsurance ? 'insurance' : 'free';
    const tariffType = value.tariffType === undefined ? inferredType : value.tariffType;

    const serviceCode = typeof value.serviceCode === 'string' ? value.serviceCode.trim() : '';
    const serviceName = typeof value.serviceName === 'string' ? value.serviceName.trim() : '';
    const version = typeof value.version === 'string' ? value.version.trim() : '';
    const validFromJalali = typeof value.validFromJalali === 'string'
      ? toEnglishDigits(value.validFromJalali).trim()
      : '';

    if (!id) throw tariffError(index, value, 'شناسه تعرفه خالی یا نامعتبر است.');
    if (tariffType !== inferredType) {
      throw tariffError(index, value, hasInsurance
        ? 'نوع تعرفه با شناسه بیمه سازگار نیست؛ تعرفه بیمه باید به یک بیمه‌گر معتبر متصل باشد.'
        : 'تعرفه آزاد نباید شناسه بیمه داشته باشد و نوع آن باید آزاد باشد.');
    }
    if (hasInsurance && !ids.has(insuranceId as string)) {
      throw tariffError(index, value, 'بیمه‌گر مرجع با شناسه ' + insuranceId + ' در همین بسته وجود ندارد.');
    }
    if (!serviceCode) throw tariffError(index, value, 'کد خدمت خالی است.');
    if (!serviceName) throw tariffError(index, value, 'نام خدمت خالی است.');
    if (!version) throw tariffError(index, value, 'نسخه تعرفه خالی است.');
    if (!isValidJalaliDate(validFromJalali)) {
      throw tariffError(index, value, 'تاریخ شروع اعتبار شمسی معتبر نیست؛ قالب مورد انتظار سال/ماه/روز است.');
    }

    const amountFields = ['freePrice', 'contractPrice', 'insuranceShare', 'patientShare'] as const;
    for (const field of amountFields) {
      if (!Number.isSafeInteger(value[field]) || Number(value[field]) < 0) {
        throw tariffError(index, value, 'مقدار «' + field + '» باید عدد صحیح و غیرمنفی باشد.');
      }
    }
    const allocated = Number(value.insuranceShare) + Number(value.patientShare);
    if (!Number.isSafeInteger(allocated) ||
        (allocated !== 0 && allocated !== Number(value.contractPrice))) {
      throw tariffError(index, value, 'مجموع سهم بیمه و بیمار باید صفر یا دقیقاً برابر مبلغ تعرفه باشد.');
    }
    if (value.isActive !== undefined && typeof value.isActive !== 'boolean') {
      throw tariffError(index, value, 'وضعیت فعال بودن تعرفه باید درست/نادرست باشد.');
    }

    const key = [insuranceId ?? 'free', norm(serviceCode), norm(version)].join('|');
    if (tariffKeys.has(key)) {
      throw tariffError(index, value, 'برای این بیمه، کد خدمت و نسخه تعرفه تکراری وجود دارد.');
    }
    tariffKeys.add(key);

    return {
      ...(value as unknown as TariffItem),
      id,
      insuranceId,
      tariffType: inferredType,
      serviceCode,
      serviceName,
      version,
      validFromJalali,
    };
  });

  const optionKeys = new Set<string>();
  const optionIds = new Set<string>();
  const options = (parsed.contents.options as unknown[]).map((value, index): ConfigurableOption => {
    if (!isRecord(value) || typeof value.id !== 'string' || !value.id.trim() ||
        typeof value.categoryKey !== 'string' || !OPTION_CATEGORIES.has(value.categoryKey) ||
        typeof value.label !== 'string' || !value.label.trim() ||
        !Number.isSafeInteger(value.sortOrder) || Number(value.sortOrder) < 0 ||
        typeof value.isActive !== 'boolean') {
      throw new Error('گزینه تنظیمات ردیف ' + (index + 1) + ' ناقص یا نامعتبر است.');
    }
    const key = [value.categoryKey, norm(value.label)].join('|');
    if (optionKeys.has(key) || optionIds.has(value.id)) {
      throw new Error('گزینه تنظیمات ردیف ' + (index + 1) + ' تکراری است.');
    }
    optionKeys.add(key);
    optionIds.add(value.id);
    return value as unknown as ConfigurableOption;
  });

  return {
    format: BASE_DATA_PACKAGE_FORMAT,
    version: BASE_DATA_PACKAGE_VERSION,
    currencyUnit: 'IRR',
    createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : '',
    contents: { insurers, tariffs, options },
  };
}

function uniqueId(id: string, used: Set<string>, suffix: string): string {
  if (!used.has(id)) {
    used.add(id);
    return id;
  }
  let next = id + '_' + suffix;
  let n = 2;
  while (used.has(next)) next = id + '_' + suffix + '_' + n++;
  used.add(next);
  return next;
}

export function applyBaseDataPackage(
  current: BaseDataCollections,
  pack: BaseDataPackage,
  mode: BaseDataImportMode,
) {
  const insurerByName = new Map(current.insurers.map(x => [norm(x.name), x]));
  const idMap = new Map<string, string>();
  const insurers = [...current.insurers];
  const usedInsurerIds = new Set(insurers.map(x => x.id));

  for (const incoming of pack.contents.insurers) {
    const existing = insurerByName.get(norm(incoming.name));
    if (existing) {
      idMap.set(incoming.id, existing.id);
      const i = insurers.findIndex(x => x.id === existing.id);
      insurers[i] = { ...existing, isActive: incoming.isActive };
    } else {
      const id = uniqueId(incoming.id, usedInsurerIds, 'import');
      idMap.set(incoming.id, id);
      const created: InsuranceCompany = {
        id,
        name: incoming.name.trim(),
        contractNumber: '',
        validityJalali: '',
        capAmount: null,
        isActive: incoming.isActive,
      };
      insurers.push(created);
      insurerByName.set(norm(created.name), created);
    }
  }

  const usedTariffIds = new Set(current.tariffs.map(x => x.id));
  const importedTariffs = pack.contents.tariffs.map((x, i) => {
    const insuranceId = x.insuranceId ? idMap.get(x.insuranceId) : undefined;
    if (x.insuranceId && !insuranceId) {
      throw new Error('بیمه مرجع یکی از تعرفه‌ها در بسته پیدا نشد.');
    }
    const same = current.tariffs.find(t =>
      t.insuranceId === insuranceId &&
      norm(t.serviceCode) === norm(x.serviceCode) &&
      norm(t.version) === norm(x.version)
    );
    return {
      ...x,
      insuranceId,
      tariffType: insuranceId ? 'insurance' as const : 'free' as const,
      id: same?.id ?? uniqueId(x.id, usedTariffIds, 'import' + i),
    };
  });

  let tariffs: TariffItem[];
  if (mode === 'replace') {
    tariffs = importedTariffs;
  } else {
    const map = new Map(current.tariffs.map(x => [
      [x.insuranceId ?? 'free', norm(x.serviceCode), norm(x.version)].join('|'),
      x,
    ]));
    for (const x of importedTariffs) {
      map.set([x.insuranceId ?? 'free', norm(x.serviceCode), norm(x.version)].join('|'), x);
    }
    tariffs = [...map.values()];
  }

  const optionMap = new Map(current.options.map(x => [
    [x.categoryKey, norm(x.label)].join('|'),
    x,
  ]));
  const usedOptionIds = new Set(current.options.map(x => x.id));
  const importedOptions = pack.contents.options.map((x, i) => {
    const old = optionMap.get([x.categoryKey, norm(x.label)].join('|'));
    return { ...x, id: old?.id ?? uniqueId(x.id, usedOptionIds, 'import' + i) };
  });

  let options: ConfigurableOption[];
  if (mode === 'replace') {
    options = importedOptions;
  } else {
    for (const x of importedOptions) {
      optionMap.set([x.categoryKey, norm(x.label)].join('|'), x);
    }
    options = [...optionMap.values()];
  }

  return {
    data: { insurers, tariffs, options },
    summary: {
      insurers: pack.contents.insurers.length,
      tariffs: pack.contents.tariffs.length,
      options: pack.contents.options.length,
    },
  };
}
