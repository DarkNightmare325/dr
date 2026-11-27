import test from 'node:test';
import assert from 'node:assert/strict';
import { filterTariffOptions } from './TariffSearchPicker';
import type { TariffItem } from '../../types';

const tariff = (id: string, serviceName: string, serviceCode: string, version = '1405-V1'): TariffItem => ({
  id,
  serviceName,
  serviceCode,
  version,
  freePrice: 0,
  contractPrice: 250_000,
  insuranceShare: 200_000,
  patientShare: 50_000,
  validFromJalali: '1405/01/01',
});

test('shows the complete available tariff list when the search query is empty', () => {
  const options = [
    tariff('t-1', 'ترمیم دندان', 'R-01'),
    tariff('t-2', 'کشیدن دندان', 'E-02'),
  ];

  assert.deepEqual(filterTariffOptions(options, ''), options);
  assert.deepEqual(filterTariffOptions(options, '   '), options);
});

test('matches Persian and Arabic letter variants in service names', () => {
  const options = [tariff('t-1', 'کاربردی', 'A-01')];

  assert.deepEqual(filterTariffOptions(options, 'كاربردي').map(item => item.id), ['t-1']);
});

test('matches every search token across service name, code and tariff version', () => {
  const options = [
    tariff('t-1', 'ترمیم کامپوزیت', 'R-01', '1405-V1'),
    tariff('t-2', 'ترمیم آمالگام', 'A-02', '1404-V2'),
    tariff('t-3', 'کشیدن دندان', 'E-03', '1405-V1'),
  ];

  assert.deepEqual(filterTariffOptions(options, 'ترمیم R-01 1405-V1').map(item => item.id), ['t-1']);
  assert.deepEqual(filterTariffOptions(options, 'آمالگام').map(item => item.id), ['t-2']);
  assert.deepEqual(filterTariffOptions(options, 'ناموجود'), []);
});
