import test from 'node:test';
import assert from 'node:assert/strict';
import { registerInsuranceCatalogCommands } from '../src/commands/insurance-catalog.mjs';
import { registerInsuranceDirectoryQuery, registerPatientInsuranceReferralQuery } from '../src/queries/insurance-catalog.mjs';
import { registerInsuranceTariffQuery } from '../src/queries/insurance-tariff.mjs';

const insurerId = '123e4567-e89b-12d3-a456-426614174000';
const actorId = '223e4567-e89b-12d3-a456-426614174000';
const versionId = '323e4567-e89b-12d3-a456-426614174000';

test('insurance catalog registers exact independent permissions', async () => {
  const registry = registerInsuranceCatalogCommands(new Map());
  for (const id of ['insurance.insurer.create','insurance.contract.create','insurance.contract.edit','insurance.contract.activate','insurance.contract.deactivate','insurance.tariff_version.create','insurance.tariff_line.create','insurance.tariff_line.edit','insurance.tariff_version.activate','insurance.tariff_version.deactivate']) {
    assert.equal(registry.get(id).permissionId, id);
    assert.equal(await registry.get(id).assertScope({ actor: { isManager: false } }), true);
  }
});

test('insurer creation normalizes and persists a clinic-entered insurer', async () => {
  let call;
  const registry = registerInsuranceCatalogCommands(new Map());
  const result = await registry.get('insurance.insurer.create').operation({
    actor: { userId: actorId, isManager: true },
    payload: { name: '  بیمه نمونه  ', legacyCapAmountRial: '2500000' },
    client: { query: async (sql, params) => { call = { sql, params }; return { rowCount: 1, rows: [] }; } },
  });
  assert.match(call.sql, /INSERT INTO dr\.insurers/);
  assert.equal(call.params[1], 'بیمه نمونه');
  assert.equal(call.params[2], 'بیمه نمونه');
  assert.equal(call.params[4], '2500000');
  assert.equal(result.status, 'active');
});

test('tariff line accepts only integer Rial amounts and draft versions', async () => {
  const registry = registerInsuranceCatalogCommands(new Map());
  let params;
  const result = await registry.get('insurance.tariff_line.create').operation({
    actor: { userId: actorId, isManager: true },
    payload: { tariffVersionId: versionId, tariffType: 'عمومی', serviceCode: 'S-01', serviceName: 'ترمیم', freePriceRial: '1000000', insurerSharePercent: '70', patientSharePercent: '30' },
    client: { query: async (_sql, values) => { params = values; return { rowCount: 1, rows: [{ id: '423e4567-e89b-12d3-a456-426614174000', insurer_id: insurerId, contract_id: null, status: 'draft' }] }; } },
  });
  assert.equal(params[5], '1000000');
  assert.equal(result.tariffVersionId, versionId);
  await assert.rejects(() => registry.get('insurance.tariff_line.create').operation({
    actor: { userId: actorId, isManager: true }, payload: { tariffVersionId: versionId, tariffType: 'x', serviceCode: 'x', serviceName: 'x', freePriceRial: '1.5' },
    client: { query: async () => ({ rowCount: 1, rows: [] }) },
  }), (e) => e.code === 'INVALID_FREE_PRICE');
});

test('tariff activation rejects empty versions after locking active insurer and contract state', async () => {
  const registry = registerInsuranceCatalogCommands(new Map());
  const calls=[];
  await assert.rejects(() => registry.get('insurance.tariff_version.activate').operation({
    actor: { userId: actorId, isManager: true }, payload: { tariffVersionId: versionId },
    client: { query: async (sql,params) => {
      calls.push({sql:String(sql),params});
      if(String(sql).includes('SELECT v.insurer_id::text'))return{rowCount:1,rows:[{insurer_id:insurerId,contract_id:null}]};
      if(String(sql).includes('FROM dr.insurers WHERE'))return{rowCount:1,rows:[{id:insurerId}]};
      if(String(sql).includes('FROM dr.tariff_versions WHERE'))return{rowCount:1,rows:[{id:versionId,insurer_id:insurerId}]};
      return{rowCount:1,rows:[{line_count:0}]};
    }},
  }), (e) => e.code === 'EMPTY_TARIFF_VERSION');
  assert.equal(calls.length,4);
  assert.ok(calls[1].sql.endsWith('FOR UPDATE'));
  assert.match(calls[2].sql,/FOR UPDATE/);
});

test('insurance directory query returns contract optimistic version but no tariff details', async () => {
  const query = registerInsuranceDirectoryQuery(new Map()).get('insurance.directory.view');
  let params,sql;
  const result = await query.query({
    client: { query: async (statement, values) => { sql=String(statement);params = values; return { rows: [{
      insurer_id: insurerId,name: 'بیمه نمونه',status: 'active',contract_id: versionId,
      contract_number:'C-1405',effective_from_jalali:'1405-01-01',expiry_date_jalali:'1405-12-29',
      contract_status:'active',contract_notes:'یادداشت قرارداد',contract_updated_at_utc:'2026-11-28 01:00:00+00',
    }] }; } },
    criteria: { includeInactive: false }, actor: { userId: actorId, isManager: true },
  });
  assert.deepEqual(params, [null, false, true, actorId]);
  assert.equal(result.items[0].name, 'بیمه نمونه');
  assert.equal(result.items[0].contract.updatedAtUtc,'2026-11-28 01:00:00+00');
   assert.equal(result.items[0].contract.notes,'یادداشت قرارداد');
  assert.equal(Object.hasOwn(result.items[0],'tariffVersion'),false);
  assert.equal(sql.includes('dr.tariff_lines'),false);
  assert.match(sql,/contract_updated_at_utc/);
  const scopeQuery=registerInsuranceDirectoryQuery(new Map()).get('insurance.directory.view');
  assert.equal(await scopeQuery.assertScope({
    client:{query:async(sql,values)=>{assert.match(String(sql),/user_insurer_scope_grants/);assert.deepEqual(values,[actorId,insurerId]);return{rows:[{allowed:true}]};}},
    actor:{userId:actorId,isManager:false},criteria:{insurerId},
  }),true);
  assert.equal(await scopeQuery.assertScope({
    client:{query:async()=>({rows:[{allowed:false}]})},
    actor:{userId:actorId,isManager:false},criteria:{insurerId},
  }),false);
});

test('patient referral insert binds patient, insurer, contract, referral, policy and dates in the correct order', async () => {
  const registry = registerInsuranceCatalogCommands(new Map());
  let call;
  const result = await registry.get('patient.referral.create').operation({
    actor: { userId: actorId, isManager: true },
    payload: { patientId: insurerId, insurerId, contractId: null, referralNumber: 'REF-9', policyNumber: 'POL-8', issuedDateJalali: '1405-01-01', expiryDateJalali: '1405-12-29' },
    client: { query: async (sql, params) => { call = { sql, params }; return { rowCount: 1, rows: [{ id: versionId }] }; } },
  });
  assert.match(call.sql, /SELECT \$1::uuid, p\.id, i\.id, c\.id, \$5, \$6, \$7::dr\.jalali_date, \$8::dr\.jalali_date, \$9::date, \$10::date, \$11, \$12::uuid/);
  assert.equal(call.params[3], null);
  assert.equal(call.params[4], 'REF-9');
  assert.equal(call.params[5], 'POL-8');
  assert.equal(call.params[6], '1405-01-01');
  assert.equal(call.params[7], '1405-12-29');
  assert.match(call.params[8], /^\d{4}-\d{2}-\d{2}$/);
  assert.match(call.params[9], /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(result.referralNumber, 'REF-9');
});

test('patient referral directory returns patient-scoped referral snapshots', async () => {
  const registry = registerPatientInsuranceReferralQuery(new Map());
  const query = registry.get('patient.referral.view');
  const result = await query.query({
    criteria: { patientId: insurerId }, page: { limit: 20 }, actor: { userId: actorId, isManager: true },
    client: { query: async (_sql, params) => {
      assert.equal(params[0], insurerId);
      return { rows: [{ referral_id: versionId, patient_id: insurerId, insurer_id: actorId, insurer_name: 'بیمه نمونه', contract_id: null, contract_number: null, referral_number: 'R-10', policy_number: 'P-10', issued_date_jalali: '1405-01-01', expiry_date_jalali: '1405-12-29', status: 'active', notes: null, created_at_utc: '2026-11-27T00:00:00Z' }] };
    } },
  });
  assert.equal(result.items[0].referralNumber, 'R-10');
  assert.equal(result.items[0].expiryDateJalali, '1405-12-29');
});

test('referral status updates append an audit event and block terminal reactivation', async () => {
  const registry = registerInsuranceCatalogCommands(new Map());
  const command = registry.get('patient.referral.edit');
  const calls = [];
  const result = await command.operation({
    actor: { userId: actorId, isManager: true },
    payload: { referralId: versionId, status: 'inactive', reason: 'تمدید قرارداد' },
    client: { query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('FROM dr.patient_insurance_referrals')) return { rowCount: 1, rows: [{ id: versionId, status: 'active', patient_id: insurerId, insurer_id: insurerId }] };
      return { rowCount: 1, rows: [] };
    } },
  });
  assert.equal(result.previousStatus, 'active');
  assert.equal(result.status, 'inactive');
  assert.ok(calls.some((x) => x.sql.includes('INSERT INTO dr.patient_insurance_referral_events')));
  await assert.rejects(() => command.operation({
    actor: { userId: actorId, isManager: true }, payload: { referralId: versionId, status: 'active', reason: 'بازگشت' },
    client: { query: async () => ({ rowCount: 1, rows: [{ id: versionId, status: 'cancelled', patient_id: insurerId, insurer_id: insurerId }] }) },
  }), (e) => e.code === 'REFERRAL_STATUS_TERMINAL');
});

test('contract creation writes an initial append-only terms version',async()=>{
 const calls=[];
 const result=await registerInsuranceCatalogCommands(new Map()).get('insurance.contract.create').operation({
  actor:{userId:actorId,isManager:true},
  payload:{insurerId,contractNumber:'C-1405',effectiveFromJalali:'1405-01-01',expiryDateJalali:'1405-12-29',notes:'قرارداد پایه'},
  client:{query:async(sql,params)=>{calls.push({sql:String(sql),params});
   if(String(sql).startsWith('INSERT INTO dr.insurance_contracts'))return{rowCount:1,rows:[{id:versionId}]};
   if(String(sql).includes('MAX(version_number)'))return{rowCount:1,rows:[{version_number:1}]};
   return{rowCount:1,rows:[]};
  }},
 });
 assert.equal(result.termsVersion,1);
 const snapshot=calls.find(x=>x.sql.includes('INSERT INTO dr.insurance_contract_term_versions'));
 assert.equal(JSON.parse(snapshot.params[5]).contractNumber,'C-1405');
 assert.equal(snapshot.params[7],'ایجاد قرارداد');
});

test('contract edit uses optimistic concurrency and appends the new terms snapshot',async()=>{
 const command=registerInsuranceCatalogCommands(new Map()).get('insurance.contract.edit');
 const expected='2026-11-28 01:00:00+00';const calls=[];
 const result=await command.operation({
  actor:{userId:actorId,isManager:true},
  payload:{contractId:versionId,expectedUpdatedAt:expected,contractNumber:'C-2',
   effectiveFromJalali:'1405-02-01',expiryDateJalali:'1405-12-29',notes:'تمدید',reason:'اصلاح شرایط قرارداد'},
  client:{query:async(sql,params)=>{calls.push({sql:String(sql),params});
   if(String(sql).includes('FROM dr.insurance_contracts c'))return{rowCount:1,rows:[{
    id:versionId,insurer_id:insurerId,contract_number:'C-1',effective_from_jalali:'1405-01-01',
    expiry_date_jalali:'1405-12-29',notes:'قبلی',status:'active',updated_at_utc:expected,
   }]};
   if(String(sql).startsWith('UPDATE dr.insurance_contracts'))return{rowCount:1,rows:[{
    id:versionId,insurer_id:insurerId,contract_number:'C-2',effective_from_jalali:'1405-02-01',
    expiry_date_jalali:'1405-12-29',notes:'تمدید',status:'active',
   }]};
   if(String(sql).includes('MAX(version_number)'))return{rowCount:1,rows:[{version_number:2}]};
   return{rowCount:1,rows:[]};
  }},
 });
 assert.equal(result.termsVersion,2);
 assert.ok(calls.some(x=>x.sql.startsWith('UPDATE dr.insurance_contracts')));
 assert.ok(calls.some(x=>x.sql.includes('INSERT INTO dr.insurance_contract_term_versions')));
 await assert.rejects(command.operation({
  actor:{userId:actorId,isManager:true},
  payload:{contractId:versionId,expectedUpdatedAt:'stale',contractNumber:'C-3',
   effectiveFromJalali:'1405-02-01',expiryDateJalali:'1405-12-29',notes:'تمدید',reason:'تغییر'},
  client:{query:async()=>({rowCount:1,rows:[{id:versionId,insurer_id:insurerId,contract_number:'C-2',
   effective_from_jalali:'1405-02-01',expiry_date_jalali:'1405-12-29',notes:'تمدید',
   status:'active',updated_at_utc:expected}]})},
 }),{code:'INSURANCE_CONTRACT_VERSION_CONFLICT',status:409});
});

test('contract deactivation is blocked while a linked tariff version remains active',async()=>{
 const command=registerInsuranceCatalogCommands(new Map()).get('insurance.contract.deactivate');
 const calls=[];
 await assert.rejects(command.operation({
  actor:{userId:actorId,isManager:true},payload:{contractId:versionId,reason:'پایان قرارداد'},
  client:{query:async(sql)=>{calls.push(String(sql));
   if(String(sql).includes('FROM dr.insurance_contracts c'))return{rowCount:1,rows:[{
    id:versionId,insurer_id:insurerId,contract_number:'C-1',effective_from_jalali:'1405-01-01',
    expiry_date_jalali:'1405-12-29',notes:null,status:'active',insurer_status:'active',
   }]};
   return{rowCount:1,rows:[{id:versionId}]};
  }},
 }),{code:'ACTIVE_TARIFF_VERSION_REQUIRES_DEACTIVATION',status:409});
 assert.equal(calls.some(s=>s.includes('UPDATE dr.insurance_contracts SET status')),false);
});

test('tariff line edit permits only unused draft tariff rows',async()=>{
 const command=registerInsuranceCatalogCommands(new Map()).get('insurance.tariff_line.edit');
 const calls=[];
 const result=await command.operation({
  actor:{userId:actorId,isManager:true},
  payload:{tariffLineId:versionId,tariffType:'عمومی',serviceCode:'S-02',serviceName:'جرم‌گیری',
   freePriceRial:'1000000',contractPriceRial:'1000000',insurerShareRial:'700000',insurerSharePercent:'70',
    patientShareRial:'300000',patientSharePercent:'30',lineMetadata:'نسخه پایه',reason:'اصلاح کد خدمت'},
  client:{query:async(sql,params)=>{calls.push({sql:String(sql),params});
   if(String(sql).includes('FROM dr.tariff_lines l'))return{rowCount:1,rows:[{
    id:versionId,tariff_version_id:actorId,insurer_id:insurerId,version_status:'draft',
   }]};
   if(String(sql).includes('FROM dr.treatment_events'))return{rowCount:0,rows:[]};
   return{rowCount:1,rows:[]};
  }},
 });
 assert.equal(result.status,'updated');
 assert.ok(calls.some(x=>x.sql.startsWith('UPDATE dr.tariff_lines')));
 await assert.rejects(command.operation({
  actor:{userId:actorId,isManager:true},
  payload:{tariffLineId:versionId,tariffType:'x',serviceCode:'x',serviceName:'x',freePriceRial:'1',contractPriceRial:'1',
    insurerShareRial:'1',insurerSharePercent:'50',patientShareRial:'1',patientSharePercent:'50',lineMetadata:'نسخه پایه',reason:'اصلاح'},
  client:{query:async(sql)=>String(sql).includes('FROM dr.tariff_lines l')
   ?{rowCount:1,rows:[{id:versionId,tariff_version_id:actorId,insurer_id:insurerId,version_status:'draft'}]}
   :{rowCount:1,rows:[{id:versionId}]}},
 }),{code:'TARIFF_LINE_ALREADY_USED',status:409});
});

test('tariff version deactivate changes only the selected active version',async()=>{
 const command=registerInsuranceCatalogCommands(new Map()).get('insurance.tariff_version.deactivate');
 const calls=[];
 const result=await command.operation({
  actor:{userId:actorId,isManager:true},payload:{tariffVersionId:versionId,reason:'اتمام اعتبار تعرفه'},
  client:{query:async(sql,params)=>{calls.push({sql:String(sql),params});
   if(String(sql).includes('FROM dr.tariff_versions'))return{rowCount:1,rows:[{id:versionId,insurer_id:insurerId,status:'active'}]};
   return{rowCount:1,rows:[]};
  }},
 });
 assert.equal(result.status,'inactive');
 assert.ok(calls.some(x=>x.sql.includes("status='inactive'")));
});

test('tariff view has independent insurer scope and returns Rial snapshots',async()=>{
 const entry=registerInsuranceTariffQuery(new Map()).get('insurance.tariff.view');
 assert.equal(entry.permissionId,'insurance.tariff.view');
 assert.equal(await entry.assertScope({actor:{isManager:true},criteria:{insurerId}}),true);
 assert.equal(await entry.assertScope({client:{query:async()=>({rows:[{allowed:false}]})},
  actor:{userId:actorId,isManager:false},criteria:{insurerId}}),false);
 let sql,params;
 const result=await entry.query({
  client:{query:async(statement,values)=>{sql=String(statement);params=values;return{rows:[{
   insurer_id:insurerId,insurer_name:'بیمه نمونه',contract_id:actorId,contract_number:'C-1',
   tariff_version_id:versionId,version_label:'1405',version_order:2,version_status:'active',
   effective_from_jalali:'1405-01-01',effective_to_jalali:null,
   tariff_line_id:'423e4567-e89b-12d3-a456-426614174000',tariff_type:'عمومی',
   service_code:'S-01',service_name:'ترمیم',free_price_rial:'1000000',
   contract_price_rial:'900000',insurer_share_rial:'630000',insurer_share_percent:'70.00',
   patient_share_rial:'270000',patient_share_percent:'30.00',line_metadata:null,
  }]};}},
  actor:{userId:actorId,isManager:false},criteria:{insurerId},page:{cursor:null,limit:20},
 });
 assert.match(sql,/user_insurer_scope_grants/);
 assert.deepEqual(params.slice(0,5),[insurerId,null,null,false,actorId]);
 assert.equal(result.items[0].tariffLine.insurerShareRial,'630000');
});

test('contract activation is insurer-scoped and appends a versioned status snapshot',async()=>{
 const command=registerInsuranceCatalogCommands(new Map()).get('insurance.contract.activate');
 const calls=[];
 const result=await command.operation({
  actor:{userId:actorId,isManager:true},payload:{contractId:versionId,reason:'شروع قرارداد تمدیدشده'},
  client:{query:async(sql,params)=>{calls.push({sql:String(sql),params});
   if(String(sql).includes('FROM dr.insurance_contracts c'))return{rowCount:1,rows:[{
    id:versionId,insurer_id:insurerId,contract_number:'C-1',effective_from_jalali:'1405-01-01',
    expiry_date_jalali:'1405-12-29',notes:null,status:'inactive',insurer_status:'active',
   }]};
   if(String(sql).includes('MAX(version_number)'))return{rowCount:1,rows:[{version_number:3}]};
   return{rowCount:1,rows:[]};
  }},
 });
 assert.equal(result.previousStatus,'inactive');
 assert.equal(result.status,'active');
 assert.equal(result.termsVersion,3);
 assert.ok(calls.some(x=>x.sql.includes('INSERT INTO dr.insurance_contract_term_versions')));
});


test('tariff version creation locks its active contract and insurer before inserting the version',async()=>{
 const command=registerInsuranceCatalogCommands(new Map()).get('insurance.tariff_version.create');
 const calls=[];
 const result=await command.operation({
  actor:{userId:actorId,isManager:true},
  payload:{insurerId,contractId:versionId,versionLabel:'۱۴۰۵',versionOrder:5,
   effectiveFromJalali:'1405-01-01',effectiveToJalali:'1405-12-29'},
  client:{query:async(sql,params)=>{
   calls.push({sql:String(sql),params});
   if(String(sql).includes('FROM dr.insurance_contracts WHERE'))return{rowCount:1,rows:[{id:versionId}]};
   if(String(sql).includes('FROM dr.insurers WHERE'))return{rowCount:1,rows:[{id:insurerId}]};
   return{rowCount:1,rows:[{id:'423e4567-e89b-12d3-a456-426614174000'}]};
  }},
 });
 assert.equal(result.status,'draft');
 assert.match(calls[0].sql,/FROM dr\.insurance_contracts/);
 assert.ok(calls[0].sql.endsWith('FOR SHARE'));
 assert.match(calls[1].sql,/FROM dr\.insurers/);
 assert.ok(calls[1].sql.endsWith('FOR SHARE'));
 assert.match(calls[2].sql,/INSERT INTO dr\.tariff_versions/);
});

test('tariff line creation locks active contract and insurer before locking the draft version',async()=>{
 const command=registerInsuranceCatalogCommands(new Map()).get('insurance.tariff_line.create');
 const calls=[];
 const result=await command.operation({
  actor:{userId:actorId,isManager:true},
  payload:{tariffVersionId:versionId,tariffType:'عمومی',serviceCode:'S-99',serviceName:'ترمیم',
   freePriceRial:'1000000',insurerSharePercent:'70',patientSharePercent:'30'},
  client:{query:async(sql,params)=>{
   calls.push({sql:String(sql),params});
   if(String(sql).includes('FROM dr.tariff_versions v JOIN dr.insurers'))return{rowCount:1,rows:[{insurer_id:insurerId,contract_id:actorId}]};
   if(String(sql).includes('FROM dr.insurance_contracts WHERE'))return{rowCount:1,rows:[{id:actorId}]};
   if(String(sql).includes('FROM dr.insurers WHERE'))return{rowCount:1,rows:[{id:insurerId}]};
   if(String(sql).includes('FROM dr.tariff_versions v WHERE v.id'))return{rowCount:1,rows:[{id:versionId}]};
   return{rowCount:1,rows:[{id:'423e4567-e89b-12d3-a456-426614174000'}]};
  }},
 });
 assert.equal(result.serviceCode,'S-99');
 assert.ok(calls[0].sql.includes('FOR UPDATE')===false);
 assert.ok(calls[1].sql.endsWith('FOR SHARE'));
 assert.ok(calls[2].sql.endsWith('FOR SHARE'));
 assert.ok(calls[3].sql.endsWith('FOR UPDATE'));
 assert.match(calls[4].sql,/INSERT INTO dr\.tariff_lines/);
});

test('tariff deactivation serializes on the insurer before locking the active version',async()=>{
 const command=registerInsuranceCatalogCommands(new Map()).get('insurance.tariff_version.deactivate');
 const calls=[];
 const result=await command.operation({
  actor:{userId:actorId,isManager:true},
  payload:{tariffVersionId:versionId,reason:'پایان اعتبار نسخه'},
  client:{query:async(sql,params)=>{
   calls.push({sql:String(sql),params});
   if(String(sql).includes('FROM dr.tariff_versions v WHERE')&&calls.length===1)return{rowCount:1,rows:[{insurer_id:insurerId}]};
   if(String(sql).includes('FROM dr.insurers WHERE'))return{rowCount:1,rows:[{id:insurerId}]};
   if(String(sql).includes('FROM dr.tariff_versions v WHERE'))return{rowCount:1,rows:[{id:versionId,insurer_id:insurerId,status:'active'}]};
   return{rowCount:1,rows:[]};
  }},
 });
 assert.equal(result.status,'inactive');
 assert.ok(calls[1].sql.endsWith('FOR UPDATE'));
 assert.match(calls[2].sql, /FROM dr\.tariff_versions v[\s\S]*FOR UPDATE OF v$/);
 assert.match(calls[3].sql,/UPDATE dr\.tariff_versions/);
});

test('referral creation locks active contract and insurer before inserting the referral',async()=>{
 const command=registerInsuranceCatalogCommands(new Map()).get('patient.referral.create');
 const calls=[];
 const result=await command.operation({
  actor:{userId:actorId,isManager:true},
  payload:{patientId:versionId,insurerId,contractId:actorId,referralNumber:'R-100',policyNumber:'P-100',
   issuedDateJalali:'1405-01-01',expiryDateJalali:'1405-12-29'},
  client:{query:async(sql,params)=>{
   calls.push({sql:String(sql),params});
   if(String(sql).includes('FROM dr.insurance_contracts WHERE'))return{rowCount:1,rows:[{id:actorId}]};
   if(String(sql).includes('FROM dr.insurers WHERE'))return{rowCount:1,rows:[{id:insurerId}]};
   return{rowCount:1,rows:[{id:versionId}]};
  }},
 });
 assert.equal(result.referralNumber,'R-100');
 assert.ok(calls[0].sql.endsWith('FOR SHARE'));
 assert.ok(calls[1].sql.endsWith('FOR SHARE'));
 assert.match(calls[2].sql,/INSERT INTO dr\.patient_insurance_referrals/);
});

test('insurance directory query caps insurer and contract rows', async () => {
  const registry = registerInsuranceDirectoryQuery(new Map());
  let statement = '';
  await registry.get('insurance.directory.view').query({
    actor: { userId: actorId, isManager: true },
    criteria: { includeInactive: true },
    client: { query: async (sql) => { statement = String(sql); return { rows: [] }; } },
  });
  assert.match(statement, /ORDER BY[\s\S]*LIMIT 501/);
});
