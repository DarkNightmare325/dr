import test from 'node:test';
import assert from 'node:assert/strict';
import { registerPatientFormOptionCommands } from '../src/commands/patient-form-options.mjs';
import { registerPatientFormOptionsQuery } from '../src/queries/patient-form-options.mjs';
import { assertPatientProfileOptionValues } from '../src/patient-profile-option-validation.mjs';
import { createCoreCommandRegistry } from '../src/commands/registry.mjs';
import { createCoreQueryRegistry } from '../src/queries/user-directory.mjs';

const MANAGER = { userId: '00000000-0000-4000-8000-000000000001', isManager: true };
const ORDINARY = { userId: '00000000-0000-4000-8000-000000000002', isManager: false };
function commandRegistry() { const registry = new Map(); registerPatientFormOptionCommands(registry); return registry; }

test('patient form option writes are fixed Manager-only commands and read query is registered', async () => {
  const commands = createCoreCommandRegistry();
  for (const id of ['clinic.options.add', 'clinic.options.edit']) {
    const entry = commands.get(id);
    assert.equal(entry.permissionId, id);
    assert.equal(await entry.assertScope({ actor: MANAGER }), true);
    assert.equal(await entry.assertScope({ actor: ORDINARY }), false);
  }
  assert.equal(createCoreQueryRegistry().get('patient.form_options.view')?.permissionId, 'patient.form_options.view');
});

test('adding a form option normalizes text and prevents duplicates', async () => {
  const calls = [];
  const command = commandRegistry().get('clinic.options.add');
  const out = await command.operation({
    client: { query: async (sql, values) => { calls.push({ sql: String(sql), values }); return { rowCount: 1, rows: [{ option_value: 'کارشناسی ارشد' }] }; } },
    actor: MANAGER, payload: { optionSet: 'education', value: '  کارشناسی ارشد  ' },
  });
  assert.equal(out.result.value, 'کارشناسی ارشد');
  assert.deepEqual(calls[0].values, ['education', 'کارشناسی ارشد']);
  await assert.rejects(command.operation({
    client: { query: async () => ({ rowCount: 0, rows: [] }) },
    actor: MANAGER, payload: { optionSet: 'education', value: 'دیپلم' },
  }), (error) => error.code === 'PATIENT_FORM_OPTION_ALREADY_EXISTS' && error.status === 409);
});

test('ordinary accounts cannot bypass Manager-only option handlers', async () => {
  let queries = 0;
  for (const [id,payload] of [
    ['clinic.options.add',{optionSet:'education',value:'دیپلم'}],
    ['clinic.options.edit',{education:[],maritalStatus:[],acquaintance:[]}],
  ]) await assert.rejects(commandRegistry().get(id).operation({
    client:{query:async()=>{queries++;throw new Error('must not query');}},actor:ORDINARY,payload,
  }), (error)=>error.code==='MANAGER_REQUIRED'&&error.status===403);
  assert.equal(queries,0);
});

test('batch edit validates full sets and deactivates instead of deleting historical values', async () => {
  const calls=[];
  const out=await commandRegistry().get('clinic.options.edit').operation({
    client:{query:async(sql,values=[])=>{calls.push({sql:String(sql).replace(/\s+/g,' ').trim(),values});return{rowCount:1,rows:[]};}},
    actor:MANAGER,payload:{education:['دیپلم','کارشناسی'],maritalStatus:['مجرد'],acquaintance:['معرفی بیمار']},
  });
  assert.deepEqual(out.result.activeOptionCounts,{education:2,maritalStatus:1,acquaintance:1});
  assert.equal(calls.length,4);
  assert.match(calls[0].sql,/SET is_active = FALSE/);
  assert.equal(calls.some((call)=>/\bDELETE\b/i.test(call.sql)),false);
  for(const payload of [
    {education:[],maritalStatus:[]},
    {education:['دیپلم',' دیپلم '],maritalStatus:[],acquaintance:[]},
    {education:[],maritalStatus:[],acquaintance:['معرف\nناصحیح']},
    {education:[],maritalStatus:[],acquaintance:['معرف نامعتبر\n']},
    {education:Array(31).fill('گزینه'),maritalStatus:[],acquaintance:[]},
  ]) await assert.rejects(commandRegistry().get('clinic.options.edit').operation({
    client:{query:async()=>{throw new Error('validation before SQL');}},actor:MANAGER,payload,
  }));
});

test('read query returns all three active option groups and rejects arbitrary filters', async () => {
  const registry=new Map();registerPatientFormOptionsQuery(registry);
  const query=registry.get('patient.form_options.view');
  const result=await query.query({
    client:{query:async(sql)=>{assert.match(String(sql),/WHERE is_active = TRUE/);return{rows:[
      {option_set:'education',option_value:'دیپلم',sort_order:10},
      {option_set:'marital_status',option_value:'مجرد',sort_order:10},
      {option_set:'acquaintance',option_value:'معرفی بیمار',sort_order:10},
    ]};}},
    criteria:{},page:{limit:10,cursor:null},
  });
  assert.deepEqual(result.items.map(x=>x.optionSet),['education','maritalStatus','acquaintance']);
  await assert.rejects(query.query({client:{query:async()=>{throw new Error('must not query');}},
    criteria:{includeInactive:true},page:{limit:10,cursor:null}}),
    (error)=>error.code==='INVALID_PATIENT_FORM_OPTIONS_CRITERIA');
});

test('new dropdown values must be active while unchanged inactive historic values remain valid', async () => {
  await assert.rejects(assertPatientProfileOptionValues({query:async()=>({rowCount:0,rows:[]})},
    {education:'گزینه نامعتبر'}),(error)=>error.code==='INVALID_EDUCATION');
  let calls=0;
  await assertPatientProfileOptionValues({query:async()=>{calls++;throw new Error('must not query unchanged option');}},
    {education:'قدیمی',maritalStatus:'قدیمی تأهل',acquaintance:'معرف قدیمی'},
    {currentValues:{education:'قدیمی',marital_status:'قدیمی تأهل',acquaintance:'معرف قدیمی'}});
  assert.equal(calls,0);
});
