import test from 'node:test';
import assert from 'node:assert/strict';
import type { ConfigurableOption, InsuranceCompany, TariffItem } from '../types';
import { applyBaseDataPackage, createBaseDataPackage, parseBaseDataPackage } from './baseDataPackage';

const insurers: InsuranceCompany[] = [{
  id: 'ins-a', name: 'بیمه نمونه', contractNumber: 'LOCAL-1',
  validityJalali: '1405/01/01', capAmount: 900, isActive: true,
}];
const tariffs: TariffItem[] = [{
  id: 'tar-a', insuranceId: 'ins-a', tariffType: 'insurance',
  serviceCode: '001', serviceName: 'ترمیم', freePrice: 1000, contractPrice: 800,
  insuranceShare: 400, patientShare: 400, version: '1405',
  validFromJalali: '1405/01/01', isActive: true,
}];
const options: ConfigurableOption[] = [{
  id: 'opt-a', categoryKey: 'education', label: 'دانشگاهی', sortOrder: 1, isActive: true,
}];

test('exports only reusable base data and excludes clinic contract details', () => {
  const pack = parseBaseDataPackage(createBaseDataPackage({ insurers, tariffs, options }));
  assert.equal('contractNumber' in pack.contents.insurers[0], false);
  assert.equal(pack.contents.tariffs.length, 1);
  assert.equal(pack.contents.options.length, 1);
});

test('merges by insurer name and tariff key without overwriting local contract fields', () => {
  const pack = parseBaseDataPackage(createBaseDataPackage({ insurers, tariffs, options }));
  const result = applyBaseDataPackage({
    insurers: [{ ...insurers[0], contractNumber: 'LOCAL-2' }],
    tariffs: [],
    options: [],
  }, pack, 'merge');
  assert.equal(result.data.insurers[0].contractNumber, 'LOCAL-2');
  assert.equal(result.data.tariffs[0].insuranceId, 'ins-a');
  assert.equal(result.data.options[0].label, 'دانشگاهی');
});

test('replace replaces tariffs and options but preserves clinic insurer records', () => {
  const pack = parseBaseDataPackage(createBaseDataPackage({ insurers, tariffs, options }));
  const result = applyBaseDataPackage({
    insurers: [ { ...insurers[0], contractNumber: 'LOCAL-3' } ],
    tariffs: [{ ...tariffs[0], id: 'old', serviceCode: 'old' }],
    options: [{ ...options[0], id: 'old', label: 'قدیمی' }],
  }, pack, 'replace');
  assert.equal(result.data.tariffs.length, 1);
  assert.equal(result.data.options.length, 1);
  assert.equal(result.data.insurers[0].contractNumber, 'LOCAL-3');
});

test('rejects unknown formats, missing insurer references, and inconsistent shares with row diagnostics', () => {
  assert.throws(() => parseBaseDataPackage('{"format":"other"}'), /قالب یا نسخه/);
  const missingInsurer = JSON.parse(createBaseDataPackage({ insurers, tariffs, options }));
  missingInsurer.contents.tariffs[0].insuranceId = 'missing';
  assert.throws(() => parseBaseDataPackage(JSON.stringify(missingInsurer)), /تعرفه ردیف 1.*بیمه‌گر مرجع/);
  const inconsistentShares = JSON.parse(createBaseDataPackage({ insurers, tariffs, options }));
  inconsistentShares.contents.tariffs[0].patientShare = 399;
  assert.throws(() => parseBaseDataPackage(JSON.stringify(inconsistentShares)), /تعرفه ردیف 1.*مجموع سهم/);
});

test('exports and imports free tariffs without insurer references', () => {
  const freeTariff: TariffItem = {
    id: 'free-a', tariffType: 'free', serviceCode: 'F01', serviceName: 'خدمت آزاد',
    freePrice: 1200, contractPrice: 1200, insuranceShare: 0, patientShare: 0,
    version: '1405', validFromJalali: '1405/01/01', isActive: true,
  };
  const pack = parseBaseDataPackage(createBaseDataPackage({ insurers, tariffs: [freeTariff], options }));
  assert.equal(pack.contents.tariffs[0].insuranceId, undefined);
  const result = applyBaseDataPackage({ insurers: [], tariffs: [], options: [] }, pack, 'merge');
  assert.equal(result.data.tariffs[0].insuranceId, undefined);
  assert.equal(result.data.tariffs[0].tariffType, 'free');
});

test('accepts insurer tariffs whose shares are calculated later from the patient referral franchise, including a zero-priced source row', () => {
  const dynamicSplitTariff: TariffItem = {
    id: 'iran-dynamic', insuranceId: 'ins-a', tariffType: 'insurance',
    serviceCode: 'D7140', serviceName: 'کشیدن دندان', freePrice: 0,
    contractPrice: 12700000, insuranceShare: 0, patientShare: 0,
    version: '1405-V1', validFromJalali: '1405/02/01', isActive: true,
  };
  const zeroTariff: TariffItem = {
    ...dynamicSplitTariff, id: 'iran-zero', serviceCode: 'D2950',
    serviceName: 'فایبر پست', contractPrice: 0,
  };
  const parsed = parseBaseDataPackage(createBaseDataPackage({
    insurers, tariffs: [dynamicSplitTariff, zeroTariff], options: [],
  }));
  assert.equal(parsed.contents.tariffs.length, 2);
  assert.equal(parsed.contents.tariffs[0].insuranceShare, 0);
  assert.equal(parsed.contents.tariffs[1].contractPrice, 0);
});

test('round-trips Persian Jalali digits and canonicalizes nullable free-tariff insurer ids', () => {
  const freeTariff: TariffItem = {
    id: 'free-persian-date', tariffType: 'free', serviceCode: 'F02',
    serviceName: 'خدمت با تاریخ فارسی', freePrice: 500, contractPrice: 500,
    insuranceShare: 0, patientShare: 0, version: '1405-V1',
    validFromJalali: '۱۴۰۵/۰۹/۰۲', isActive: true,
  };
  const exported = JSON.parse(createBaseDataPackage({ insurers: [], tariffs: [freeTariff], options: [] }));
  assert.equal(exported.contents.tariffs[0].validFromJalali, '1405/09/02');
  exported.contents.tariffs[0].insuranceId = null;
  const imported = parseBaseDataPackage(JSON.stringify(exported));
  assert.equal(imported.contents.tariffs[0].validFromJalali, '1405/09/02');
  assert.equal(imported.contents.tariffs[0].insuranceId, undefined);
  assert.equal(imported.contents.tariffs[0].tariffType, 'free');
});

test('reports the exact tariff row and field when a value is missing', () => {
  const exported = JSON.parse(createBaseDataPackage({ insurers, tariffs, options }));
  exported.contents.tariffs[0].freePrice = null;
  assert.throws(() => parseBaseDataPackage(JSON.stringify(exported)), /تعرفه ردیف 1.*freePrice/);
});


test('version-1 base-data packages convert known legacy tariff IDs from Toman to Rial', () => {
  const legacy = JSON.parse(createBaseDataPackage({ insurers, tariffs, options }));
  legacy.version = 1;
  delete legacy.currencyUnit;
  legacy.contents.tariffs[0].id = 'tar_legacy_1';
  legacy.contents.tariffs[0].freePrice = 100;
  legacy.contents.tariffs[0].contractPrice = 800;
  legacy.contents.tariffs[0].insuranceShare = 400;
  legacy.contents.tariffs[0].patientShare = 400;

  const parsed = parseBaseDataPackage(JSON.stringify(legacy));
  assert.equal(parsed.version, 2);
  assert.equal(parsed.currencyUnit, 'IRR');
  assert.equal(parsed.contents.tariffs[0].contractPrice, 8_000);
  assert.equal(parsed.contents.tariffs[0].insuranceShare, 4_000);
  assert.equal(parsed.contents.tariffs[0].patientShare, 4_000);
});

test('version-1 packages keep official Iran 1405 tariff values in Rial', () => {
  const legacy = JSON.parse(createBaseDataPackage({ insurers, tariffs, options }));
  legacy.version = 1;
  delete legacy.currencyUnit;
  legacy.contents.tariffs[0].id = 'iran-1405-v1-d7140';
  legacy.contents.tariffs[0].contractPrice = 12_700_000;
  legacy.contents.tariffs[0].insuranceShare = 0;
  legacy.contents.tariffs[0].patientShare = 0;

  const parsed = parseBaseDataPackage(JSON.stringify(legacy));
  assert.equal(parsed.contents.tariffs[0].contractPrice, 12_700_000);
});

test('version-1 packages reject tariffs whose currency provenance cannot be identified', () => {
  const legacy = JSON.parse(createBaseDataPackage({ insurers, tariffs, options }));
  legacy.version = 1;
  delete legacy.currencyUnit;
  legacy.contents.tariffs[0].id = 'unknown-imported-tariff';
  assert.throws(() => parseBaseDataPackage(JSON.stringify(legacy)), /واحد پول این تعرفه قدیمی/);
});

test('version-2 base-data packages require an explicit Rial marker', () => {
  const pack = JSON.parse(createBaseDataPackage({ insurers, tariffs, options }));
  delete pack.currencyUnit;
  assert.throws(() => parseBaseDataPackage(JSON.stringify(pack)), /واحد پول/);
});
