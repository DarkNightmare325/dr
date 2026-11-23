import test from 'node:test';
import assert from 'node:assert/strict';
import type { ConfigurableOption, InsuranceCompany, TariffItem } from '../types';
import { applyBaseDataPackage, createBaseDataPackage, parseBaseDataPackage } from './baseDataPackage';
const insurers: InsuranceCompany[] = [{id:'ins-a',name:'بیمه نمونه',contractNumber:'LOCAL-1',validityJalali:'1405/01/01',capAmount:900,isActive:true}];
const tariffs: TariffItem[] = [{id:'tar-a',insuranceId:'ins-a',serviceCode:'001',serviceName:'ترمیم',freePrice:1000,contractPrice:800,insuranceShare:400,patientShare:400,version:'1405',validFromJalali:'1405/01/01',isActive:true}];
const options: ConfigurableOption[] = [{id:'opt-a',categoryKey:'education',label:'دانشگاهی',sortOrder:1,isActive:true}];
test('exports only reusable base data and excludes clinic contract details',()=>{const p=parseBaseDataPackage(createBaseDataPackage({insurers,tariffs,options}));assert.equal('contractNumber' in p.contents.insurers[0],false);assert.equal(p.contents.tariffs.length,1);assert.equal(p.contents.options.length,1);});
test('merges by insurer name and tariff key without overwriting local contract fields',()=>{const p=parseBaseDataPackage(createBaseDataPackage({insurers,tariffs,options}));const r=applyBaseDataPackage({insurers:[{...insurers[0],contractNumber:'LOCAL-2'}],tariffs:[],options:[]},p,'merge');assert.equal(r.data.insurers[0].contractNumber,'LOCAL-2');assert.equal(r.data.tariffs[0].insuranceId,'ins-a');assert.equal(r.data.options[0].label,'دانشگاهی');});
test('replace replaces tariffs and options but preserves clinic insurer records',()=>{const p=parseBaseDataPackage(createBaseDataPackage({insurers,tariffs,options}));const r=applyBaseDataPackage({insurers:[{...insurers[0],contractNumber:'LOCAL-3'}],tariffs:[{...tariffs[0],id:'old',serviceCode:'old'}],options:[{...options[0],id:'old',label:'قدیمی'}]},p,'replace');assert.equal(r.data.tariffs.length,1);assert.equal(r.data.options.length,1);assert.equal(r.data.insurers[0].contractNumber,'LOCAL-3');});
test('rejects unknown formats, missing insurer references, and inconsistent shares',()=>{assert.throws(()=>parseBaseDataPackage('{"format":"other"}'),/قالب یا نسخه/);const a=JSON.parse(createBaseDataPackage({insurers,tariffs,options}));a.contents.tariffs[0].insuranceId='missing';assert.throws(()=>parseBaseDataPackage(JSON.stringify(a)),/تعرفه‌ها/);const b=JSON.parse(createBaseDataPackage({insurers,tariffs,options}));b.contents.tariffs[0].patientShare=399;assert.throws(()=>parseBaseDataPackage(JSON.stringify(b)),/تعرفه‌ها/);});

test('exports and imports free tariffs without insurer references',()=>{
  const freeTariff: TariffItem = {id:'free-a',tariffType:'free',serviceCode:'F01',serviceName:'خدمت آزاد',freePrice:1200,contractPrice:0,insuranceShare:0,patientShare:0,version:'1405',validFromJalali:'1405/01/01',isActive:true};
  const p=parseBaseDataPackage(createBaseDataPackage({insurers,tariffs:[freeTariff],options}));
  assert.equal(p.contents.tariffs[0].insuranceId,undefined);
  const r=applyBaseDataPackage({insurers:[],tariffs:[],options:[]},p,'merge');
  assert.equal(r.data.tariffs[0].insuranceId,undefined);
  assert.equal(r.data.tariffs[0].tariffType,'free');
});


test('accepts insurer tariffs whose shares are calculated later from the patient referral franchise, including a zero-priced source row', () => {
  const dynamicSplitTariff: TariffItem = {
    id:'iran-dynamic', insuranceId:'ins-a', tariffType:'insurance',
    serviceCode:'D7140', serviceName:'کشیدن دندان', freePrice:0,
    contractPrice:12700000, insuranceShare:0, patientShare:0,
    version:'1405-V1', validFromJalali:'1405/02/01', isActive:true,
  };
  const zeroTariff: TariffItem = {
    ...dynamicSplitTariff, id:'iran-zero', serviceCode:'D2950',
    serviceName:'فایبر پست', contractPrice:0,
  };
  const parsed = parseBaseDataPackage(createBaseDataPackage({
    insurers, tariffs:[dynamicSplitTariff,zeroTariff], options:[],
  }));
  assert.equal(parsed.contents.tariffs.length, 2);
  assert.equal(parsed.contents.tariffs[0].insuranceShare, 0);
  assert.equal(parsed.contents.tariffs[1].contractPrice, 0);
});
