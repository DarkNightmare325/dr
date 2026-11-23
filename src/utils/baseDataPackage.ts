import type { ConfigurableOption, InsuranceCompany, TariffItem } from '../types';

export const BASE_DATA_PACKAGE_FORMAT = 'saadat-clinic-base-data';
export const BASE_DATA_PACKAGE_VERSION = 1;
const MAX_PACKAGE_BYTES = 30 * 1024 * 1024;
const OPTION_CATEGORIES = new Set(['education','maritalStatus','job','acquaintance','referrer','insuranceType','appointmentStatus','expenseCategory','itemCategory','paymentMethod','followUp','toothSurface']);
export interface BaseDataPackage {
  format: typeof BASE_DATA_PACKAGE_FORMAT; version: typeof BASE_DATA_PACKAGE_VERSION; createdAt: string;
  contents: { insurers: Array<{ id: string; name: string; isActive: boolean }>; tariffs: TariffItem[]; options: ConfigurableOption[] };
}
export interface BaseDataCollections { insurers: InsuranceCompany[]; tariffs: TariffItem[]; options: ConfigurableOption[] }
export type BaseDataImportMode = 'merge' | 'replace';
const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const norm = (v: string) => v.normalize('NFKC').trim().toLocaleLowerCase('fa');

export function createBaseDataPackage(data: BaseDataCollections): string {
  return JSON.stringify({
    format: BASE_DATA_PACKAGE_FORMAT, version: BASE_DATA_PACKAGE_VERSION, createdAt: new Date().toISOString(),
    contents: {
      // Contract number, validity and cap are clinic-specific and deliberately excluded.
      insurers: data.insurers.map(({ id, name, isActive }) => ({ id, name, isActive })),
      tariffs: data.tariffs.map(item => ({ ...item })),
      options: data.options.map(item => ({ ...item })),
    },
  }, null, 2);
}
export function parseBaseDataPackage(raw: string): BaseDataPackage {
  if (typeof raw !== 'string' || new TextEncoder().encode(raw).length > MAX_PACKAGE_BYTES) throw new Error('حجم فایل بسته اطلاعات پایه معتبر نیست یا از ۳۰ مگابایت بیشتر است.');
  let v: unknown;
  try { v = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw); } catch { throw new Error('ساختار JSON بسته اطلاعات پایه معتبر نیست.'); }
  if (!isRecord(v) || v.format !== BASE_DATA_PACKAGE_FORMAT || v.version !== BASE_DATA_PACKAGE_VERSION || !isRecord(v.contents) ||
      !Array.isArray(v.contents.insurers) || !Array.isArray(v.contents.tariffs) || !Array.isArray(v.contents.options)) throw new Error('قالب یا نسخه فایل اطلاعات پایه پشتیبانی نمی‌شود.');
  const ids = new Set<string>(), names = new Set<string>();
  for (const x of v.contents.insurers as unknown[]) {
    if (!isRecord(x) || typeof x.id !== 'string' || !x.id.trim() || typeof x.name !== 'string' || !x.name.trim() || typeof x.isActive !== 'boolean') throw new Error('اطلاعات یکی از بیمه‌گرهای بسته معتبر نیست.');
    if (ids.has(x.id) || names.has(norm(x.name))) throw new Error('شناسه یا نام بیمه‌گر در بسته تکراری است.');
    ids.add(x.id); names.add(norm(x.name));
  }
  const tariffKeys = new Set<string>();
  for (const x of v.contents.tariffs as unknown[]) {
    if (!isRecord(x)) throw new Error('یکی از تعرفه‌ها ناقص یا نامعتبر است؛ ارتباط بیمه، تاریخ و مبالغ را بررسی کنید.');
    const hasInsurance = typeof x.insuranceId === 'string' && x.insuranceId.length > 0;
    if (typeof x.id !== 'string' || !x.id.trim() ||
        (hasInsurance ? !ids.has(x.insuranceId as string) : x.insuranceId !== undefined && x.insuranceId !== '') ||
        (x.tariffType !== undefined && x.tariffType !== (hasInsurance ? 'insurance' : 'free')) ||
        typeof x.serviceCode !== 'string' || !x.serviceCode.trim() || typeof x.serviceName !== 'string' || !x.serviceName.trim() ||
        typeof x.version !== 'string' || !x.version.trim() || typeof x.validFromJalali !== 'string' || !/^\d{4}\/\d{2}\/\d{2}$/.test(x.validFromJalali) ||
        !['freePrice','contractPrice','insuranceShare','patientShare'].every(k => Number.isSafeInteger(x[k]) && Number(x[k]) >= 0) ||
        (Number(x.insuranceShare) + Number(x.patientShare) !== 0 && Number(x.insuranceShare) + Number(x.patientShare) !== Number(x.contractPrice)) ||
        (x.isActive !== undefined && typeof x.isActive !== 'boolean')) throw new Error('یکی از تعرفه‌ها ناقص یا نامعتبر است؛ ارتباط بیمه، تاریخ و مبالغ را بررسی کنید.');
    const key = [hasInsurance ? x.insuranceId : 'free',norm(x.serviceCode),norm(x.version)].join('|');
    if (tariffKeys.has(key)) throw new Error('در بسته، کد خدمت و نسخه تعرفه برای یک بیمه تکراری است.');
    tariffKeys.add(key);
  }
  const optionKeys = new Set<string>(), optionIds = new Set<string>();
  for (const x of v.contents.options as unknown[]) {
    if (!isRecord(x) || typeof x.id !== 'string' || !x.id.trim() || typeof x.categoryKey !== 'string' || !OPTION_CATEGORIES.has(x.categoryKey) ||
        typeof x.label !== 'string' || !x.label.trim() || !Number.isSafeInteger(x.sortOrder) || Number(x.sortOrder) < 0 || typeof x.isActive !== 'boolean') throw new Error('یکی از گزینه‌های تنظیمات بسته معتبر نیست.');
    const key = [x.categoryKey,norm(x.label)].join('|');
    if (optionKeys.has(key) || optionIds.has(x.id)) throw new Error('گزینه تکراری در فهرست تنظیمات بسته وجود دارد.');
    optionKeys.add(key); optionIds.add(x.id);
  }
  return v as unknown as BaseDataPackage;
}
function uniqueId(id: string, used: Set<string>, suffix: string): string {
  if (!used.has(id)) { used.add(id); return id; }
  let next = id + '_' + suffix, n = 2;
  while (used.has(next)) next = id + '_' + suffix + '_' + n++;
  used.add(next); return next;
}
export function applyBaseDataPackage(current: BaseDataCollections, pack: BaseDataPackage, mode: BaseDataImportMode) {
  const insurerByName = new Map(current.insurers.map(x => [norm(x.name), x]));
  const idMap = new Map<string,string>(), insurers = [...current.insurers], usedInsurerIds = new Set(insurers.map(x => x.id));
  for (const incoming of pack.contents.insurers) {
    const existing = insurerByName.get(norm(incoming.name));
    if (existing) {
      idMap.set(incoming.id, existing.id);
      const i = insurers.findIndex(x => x.id === existing.id);
      insurers[i] = { ...existing, isActive: incoming.isActive };
    } else {
      const id = uniqueId(incoming.id, usedInsurerIds, 'import');
      idMap.set(incoming.id, id);
      const created: InsuranceCompany = { id, name: incoming.name.trim(), contractNumber: '', validityJalali: '', capAmount: null, isActive: incoming.isActive };
      insurers.push(created); insurerByName.set(norm(created.name), created);
    }
  }
  const usedTariffIds = new Set(current.tariffs.map(x => x.id));
  const importedTariffs = pack.contents.tariffs.map((x, i) => {
    const insuranceId = x.insuranceId ? idMap.get(x.insuranceId) : undefined;
    if (x.insuranceId && !insuranceId) throw new Error('بیمه مرجع یکی از تعرفه‌ها در بسته پیدا نشد.');
    const same = current.tariffs.find(t => t.insuranceId === insuranceId && norm(t.serviceCode) === norm(x.serviceCode) && norm(t.version) === norm(x.version));
    return { ...x, insuranceId, tariffType: insuranceId ? 'insurance' as const : 'free' as const, id: same?.id ?? uniqueId(x.id, usedTariffIds, 'import' + i) };
  });
  let tariffs: TariffItem[];
  if (mode === 'replace') tariffs = importedTariffs;
  else {
    const map = new Map(current.tariffs.map(x => [[x.insuranceId ?? 'free',norm(x.serviceCode),norm(x.version)].join('|'),x]));
    for (const x of importedTariffs) map.set([x.insuranceId ?? 'free',norm(x.serviceCode),norm(x.version)].join('|'),x);
    tariffs = [...map.values()];
  }
  const optionMap = new Map(current.options.map(x => [[x.categoryKey,norm(x.label)].join('|'),x]));
  const usedOptionIds = new Set(current.options.map(x => x.id));
  const importedOptions = pack.contents.options.map((x,i) => {
    const old = optionMap.get([x.categoryKey,norm(x.label)].join('|'));
    return { ...x, id: old?.id ?? uniqueId(x.id, usedOptionIds, 'import' + i) };
  });
  let options: ConfigurableOption[];
  if (mode === 'replace') options = importedOptions;
  else { for (const x of importedOptions) optionMap.set([x.categoryKey,norm(x.label)].join('|'),x); options = [...optionMap.values()]; }
  return { data: { insurers, tariffs, options }, summary: { insurers: pack.contents.insurers.length, tariffs: pack.contents.tariffs.length, options: pack.contents.options.length } };
}
