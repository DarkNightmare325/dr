import { randomUUID } from 'node:crypto';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';
import { hasPatientResourceScope, hasInsurerResourceScope } from '../security/resource-scope.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const JALALI = /^\d{4}-\d{2}-\d{2}$/;
function fail(code, status = 400) { throw new CommandAuthorizationError(code, status); }
function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) fail('INVALID_INSURANCE_PAYLOAD');
}
function text(value, code, max, required = true) {
  if (value === undefined || value === null) { if (required) fail(code); return null; }
  if (typeof value !== 'string') fail(code);
  const v = value.normalize('NFC').trim();
  if ((required && !v) || v.length > max || /[\u0000-\u001f\u007f]/.test(v)) fail(code);
  return v || null;
}
function uuid(value, code, nullable = false) {
  if (nullable && (value === undefined || value === null || value === '')) return null;
  if (typeof value !== 'string' || !UUID.test(value)) fail(code);
  return value;
}
function jalali(value, code, nullable = false) {
  if (nullable && (value === undefined || value === null || value === '')) return null;
  if (typeof value !== 'string' || value.length > 24) fail(code);
  try { return normalizeJalaliDateInput(value); } catch { fail(code); }
}
function rial(value, code) {
  if (value === undefined || value === null || value === '') return null;
  const s = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof s !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(s) || BigInt(s) > 9223372036854775807n) fail(code);
  return s;
}
function percent(value, code) {
  if (value === undefined || value === null || value === '') return null;
  const s = String(value);
  if (!/^(100(?:\.00?)?|(?:[0-9]{1,2})(?:\.[0-9]{1,2})?)$/.test(s) || Number(s) > 100) fail(code);
  return s;
}
function register(registry, id, operation, maxExecutionMs = 5000) {
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Insurance command registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id, entityType: 'insurance', resource: 'insurance_catalog',
    maxExecutionMs, assertScope: async () => true, operation,
  }));
}
async function createInsurer({ client, actor, payload }) {
  object(payload);
  for (const k of Object.keys(payload)) if (!['name', 'notes', 'legacyCapAmountRial'].includes(k)) fail('UNEXPECTED_INSURER_FIELD');
  const name = text(payload.name, 'INVALID_INSURER_NAME', 160);
  const notes = text(payload.notes, 'INVALID_INSURER_NOTES', 4000, false);
  const cap = rial(payload.legacyCapAmountRial, 'INVALID_LEGACY_CAP_AMOUNT');
  const id = randomUUID();
  try {
    await client.query(
      "INSERT INTO dr.insurers (id, name, normalized_name, notes, legacy_cap_amount_rial, created_by_user_id) VALUES ($1::uuid, $2, lower($3), $4, $5::bigint, $6::uuid)",
      [id, name, name, notes, cap, actor.userId],
    );
  } catch (e) {
    if (e?.code === '23505') fail('INSURER_NAME_EXISTS', 409);
    throw e;
  }
  return { entityId: id, name, status: 'active' };
}

async function appendContractTermsVersion(client, actor, contract, reason) {
  const next = await client.query(
    'SELECT COALESCE(MAX(version_number),0)::integer+1 AS version_number FROM dr.insurance_contract_term_versions WHERE contract_id=$1::uuid',
    [contract.id],
  );
  const versionNumber = next.rows[0].version_number;
  const snapshot = {
    contractNumber: contract.contract_number,
    effectiveFromJalali: contract.effective_from_jalali,
    expiryDateJalali: contract.expiry_date_jalali,
    status: contract.status,
    notes: contract.notes,
  };
  await client.query(
    'INSERT INTO dr.insurance_contract_term_versions ' +
    '(id,contract_id,version_number,effective_from_jalali,effective_to_jalali,terms_snapshot,actor_user_id,reason) ' +
    'VALUES ($1::uuid,$2::uuid,$3,$4::dr.jalali_date,$5::dr.jalali_date,$6::jsonb,$7::uuid,$8)',
    [randomUUID(),contract.id,versionNumber,contract.effective_from_jalali,contract.expiry_date_jalali,
      JSON.stringify(snapshot),actor.userId,reason],
  );
  return versionNumber;
}

async function createContract({ client, actor, payload }) {
  object(payload);
  for (const k of Object.keys(payload)) if (!['insurerId', 'contractNumber', 'effectiveFromJalali', 'expiryDateJalali', 'notes'].includes(k)) fail('UNEXPECTED_CONTRACT_FIELD');
  const insurerId = uuid(payload.insurerId, 'INVALID_INSURER_ID');
  if (!(await hasInsurerResourceScope(client, actor, insurerId))) fail('RESOURCE_SCOPE_DENIED', 403);
  const contractNumber = text(payload.contractNumber, 'INVALID_CONTRACT_NUMBER', 120, false);
  const from = jalali(payload.effectiveFromJalali, 'INVALID_EFFECTIVE_DATE');
  const to = jalali(payload.expiryDateJalali, 'INVALID_EXPIRY_DATE');
  const fromGregorian = jalaliToGregorianIsoDate(from);
  const toGregorian = jalaliToGregorianIsoDate(to);
  if (toGregorian < fromGregorian) fail('CONTRACT_EXPIRY_BEFORE_START');
  const notes = text(payload.notes, 'INVALID_CONTRACT_NOTES', 4000, false);
  const id = randomUUID();
  const result = await client.query(
    "INSERT INTO dr.insurance_contracts (id, insurer_id, contract_number, effective_from_jalali, expiry_date_jalali, effective_from_gregorian, expiry_date_gregorian, notes, created_by_user_id) SELECT $1::uuid, i.id, $3, $4::dr.jalali_date, $5::dr.jalali_date, $6::date, $7::date, $8, $9::uuid FROM dr.insurers i WHERE i.id = $2::uuid AND i.status = 'active' RETURNING id::text AS id",
    [id, insurerId, contractNumber, from, to, fromGregorian, toGregorian, notes, actor.userId],
  );
  if (result.rowCount !== 1) fail('ACTIVE_INSURER_NOT_FOUND', 404);
  await appendContractTermsVersion(client,actor,{id,contract_number:contractNumber,effective_from_jalali:from,
    expiry_date_jalali:to,status:'active',notes},'ایجاد قرارداد');
  return { entityId: id, insurerId, status: 'active', termsVersion: 1 };
}

async function editInsuranceContract({client,actor,payload}) {
  object(payload);
  const allowed=['contractId','expectedUpdatedAt','contractNumber','effectiveFromJalali','expiryDateJalali','notes','reason'];
  for(const key of Object.keys(payload))if(!allowed.includes(key))fail('UNEXPECTED_CONTRACT_EDIT_FIELD');
  const id=uuid(payload.contractId,'INVALID_CONTRACT_ID');
  for(const key of ['expectedUpdatedAt','contractNumber','effectiveFromJalali','expiryDateJalali','notes','reason'])
    if(!Object.hasOwn(payload,key))fail('INCOMPLETE_CONTRACT_EDIT');
  const expected=text(payload.expectedUpdatedAt,'INVALID_CONTRACT_VERSION',80);
  const reason=text(payload.reason,'INSURANCE_CONTRACT_EDIT_REASON',500);
  const current=await client.query(
    'SELECT c.id::text AS id,c.insurer_id::text AS insurer_id,c.contract_number,'+
    'c.effective_from_jalali::text AS effective_from_jalali,c.expiry_date_jalali::text AS expiry_date_jalali,'+
    'c.notes,c.status,c.updated_at_utc::text AS updated_at_utc '+
    'FROM dr.insurance_contracts c WHERE c.id=$1::uuid AND ($2::boolean OR EXISTS ('+
    'SELECT 1 FROM dr.user_insurer_scope_grants s WHERE s.user_id=$3::uuid AND s.insurer_id=c.insurer_id)) FOR UPDATE OF c',
    [id,actor?.isManager===true,actor?.userId??null],
  );
  if(current.rowCount!==1)fail('INSURANCE_CONTRACT_NOT_FOUND',404);
  const row=current.rows[0];
  if(row.updated_at_utc!==expected)fail('INSURANCE_CONTRACT_VERSION_CONFLICT',409);
  const contractNumber=text(payload.contractNumber,'INVALID_CONTRACT_NUMBER',120,false);
  const from=jalali(payload.effectiveFromJalali,'INVALID_EFFECTIVE_DATE');
  const to=jalali(payload.expiryDateJalali,'INVALID_EXPIRY_DATE');
  const fromGregorian=jalaliToGregorianIsoDate(from),toGregorian=jalaliToGregorianIsoDate(to);
  if(toGregorian<fromGregorian)fail('CONTRACT_EXPIRY_BEFORE_START');
  const notes=text(payload.notes,'INVALID_CONTRACT_NOTES',4000,false);
  if(contractNumber===row.contract_number&&from===row.effective_from_jalali&&to===row.expiry_date_jalali&&notes===row.notes)
    fail('INSURANCE_CONTRACT_NO_CHANGE',409);
  const updated=await client.query(
    'UPDATE dr.insurance_contracts SET contract_number=$2,effective_from_jalali=$3::dr.jalali_date,'+
    'expiry_date_jalali=$4::dr.jalali_date,effective_from_gregorian=$5::date,expiry_date_gregorian=$6::date,'+
    'notes=$7,updated_at_utc=clock_timestamp() WHERE id=$1::uuid '+
    'RETURNING id::text AS id,insurer_id::text AS insurer_id,contract_number,'+
    'effective_from_jalali::text AS effective_from_jalali,expiry_date_jalali::text AS expiry_date_jalali,'+
    'notes,status',
    [id,contractNumber,from,to,fromGregorian,toGregorian,notes],
  );
  const version=await appendContractTermsVersion(client,actor,updated.rows[0],reason);
  return {entityId:id,insurerId:row.insurer_id,termsVersion:version,status:'updated'};
}

async function changeInsuranceContractStatus({client,actor,payload},nextStatus) {
  object(payload);
  for(const key of Object.keys(payload))if(!['contractId','reason'].includes(key))fail('UNEXPECTED_CONTRACT_STATUS_FIELD');
  const id=uuid(payload.contractId,'INVALID_CONTRACT_ID');
  const reason=text(payload.reason,'INVALID_CONTRACT_STATUS_REASON',500);
  const current=await client.query(
    'SELECT c.id::text AS id,c.insurer_id::text AS insurer_id,c.contract_number,'+
    'c.effective_from_jalali::text AS effective_from_jalali,c.expiry_date_jalali::text AS expiry_date_jalali,'+
    'c.notes,c.status,i.status AS insurer_status FROM dr.insurance_contracts c JOIN dr.insurers i ON i.id=c.insurer_id WHERE c.id=$1::uuid '+
    'AND ($2::boolean OR EXISTS (SELECT 1 FROM dr.user_insurer_scope_grants s '+
    'WHERE s.user_id=$3::uuid AND s.insurer_id=c.insurer_id)) FOR UPDATE OF c',
    [id,actor?.isManager===true,actor?.userId??null],
  );
  if(current.rowCount!==1)fail('INSURANCE_CONTRACT_NOT_FOUND',404);
  const row=current.rows[0];
  if(row.status===nextStatus)fail('INSURANCE_CONTRACT_STATUS_UNCHANGED',409);
  if(nextStatus==='active'&&row.insurer_status!=='active')fail('INACTIVE_INSURER_CANNOT_ACTIVATE_CONTRACT',409);
  if(nextStatus==='inactive'){
    const activeTariffs=await client.query(
      "SELECT id FROM dr.tariff_versions WHERE contract_id=$1::uuid AND status='active' LIMIT 1 FOR UPDATE",
      [id],
    );
    if(activeTariffs.rowCount)fail('ACTIVE_TARIFF_VERSION_REQUIRES_DEACTIVATION',409);
  }
  await client.query(
    'UPDATE dr.insurance_contracts SET status=$2,updated_at_utc=clock_timestamp() WHERE id=$1::uuid',
    [id,nextStatus],
  );
  const version=await appendContractTermsVersion(client,actor,{...row,status:nextStatus},reason);
  return {entityId:id,insurerId:row.insurer_id,previousStatus:row.status,status:nextStatus,termsVersion:version};
}
function activateInsuranceContract(context) {
  return changeInsuranceContractStatus(context,'active');
}
function deactivateInsuranceContract(context) {
  return changeInsuranceContractStatus(context,'inactive');
}

async function createTariffVersion({ client, actor, payload }) {
  object(payload);
  for (const k of Object.keys(payload)) if (!['insurerId', 'contractId', 'versionLabel', 'versionOrder', 'effectiveFromJalali', 'effectiveToJalali'].includes(k)) fail('UNEXPECTED_TARIFF_VERSION_FIELD');
  const insurerId = uuid(payload.insurerId, 'INVALID_INSURER_ID');
  if (!(await hasInsurerResourceScope(client, actor, insurerId))) fail('RESOURCE_SCOPE_DENIED', 403);
  const contractId = uuid(payload.contractId, 'INVALID_CONTRACT_ID', true);
  if(contractId!==null){
    const contract=await client.query(
      "SELECT id FROM dr.insurance_contracts WHERE id=$1::uuid AND insurer_id=$2::uuid AND status='active' FOR SHARE",
      [contractId,insurerId],
    );
    if(contract.rowCount!==1)fail('ACTIVE_INSURER_OR_CONTRACT_NOT_FOUND',404);
  }
  const insurerLock=await client.query(
    "SELECT id FROM dr.insurers WHERE id=$1::uuid AND status='active' FOR SHARE",
    [insurerId],
  );
  if(insurerLock.rowCount!==1)fail('ACTIVE_INSURER_OR_CONTRACT_NOT_FOUND',404);
  const label = text(payload.versionLabel, 'INVALID_TARIFF_VERSION_LABEL', 120);
  if (!Number.isSafeInteger(payload.versionOrder) || payload.versionOrder < 1 || payload.versionOrder > 2147483647) fail('INVALID_TARIFF_VERSION_ORDER');
  const from = jalali(payload.effectiveFromJalali, 'INVALID_EFFECTIVE_DATE', true);
  const to = jalali(payload.effectiveToJalali, 'INVALID_EXPIRY_DATE', true);
  const fromGregorian = from === null ? null : jalaliToGregorianIsoDate(from);
  const toGregorian = to === null ? null : jalaliToGregorianIsoDate(to);
  if (fromGregorian && toGregorian && toGregorian < fromGregorian) fail('TARIFF_EXPIRY_BEFORE_START');
  const id = randomUUID();
  try {
    const result = await client.query(
      "INSERT INTO dr.tariff_versions (id, insurer_id, contract_id, version_label, version_order, effective_from_jalali, effective_to_jalali, effective_from_gregorian, effective_to_gregorian, created_by_user_id) SELECT $1::uuid, i.id, c.id, $4, $5, $6::dr.jalali_date, $7::dr.jalali_date, $8::date, $9::date, $10::uuid FROM dr.insurers i LEFT JOIN dr.insurance_contracts c ON c.id = $3::uuid AND c.insurer_id = i.id AND c.status = 'active' WHERE i.id = $2::uuid AND i.status = 'active' AND ($3::uuid IS NULL OR c.id IS NOT NULL) RETURNING id::text AS id",
      [id, insurerId, contractId, label, payload.versionOrder, from, to, fromGregorian, toGregorian, actor.userId],
    );
    if (result.rowCount !== 1) fail('ACTIVE_INSURER_OR_CONTRACT_NOT_FOUND', 404);
  } catch (e) {
    if (e?.code === '23505') fail('TARIFF_VERSION_ORDER_EXISTS', 409);
    throw e;
  }
  return { entityId: id, insurerId, versionOrder: payload.versionOrder, status: 'draft' };
}
async function createTariffLine({ client, actor, payload }) {
  object(payload);
  const allowed = ['tariffVersionId', 'tariffType', 'serviceCode', 'serviceName', 'freePriceRial', 'contractPriceRial', 'insurerShareRial', 'insurerSharePercent', 'patientShareRial', 'patientSharePercent', 'lineMetadata'];
  for (const k of Object.keys(payload)) if (!allowed.includes(k)) fail('UNEXPECTED_TARIFF_LINE_FIELD');
  const versionId = uuid(payload.tariffVersionId, 'INVALID_TARIFF_VERSION_ID');
  const type = text(payload.tariffType, 'INVALID_TARIFF_TYPE', 80);
  const code = text(payload.serviceCode, 'INVALID_SERVICE_CODE', 80);
  const name = text(payload.serviceName, 'INVALID_SERVICE_NAME', 240);
  const prices = [
    rial(payload.freePriceRial, 'INVALID_FREE_PRICE'),
    rial(payload.contractPriceRial, 'INVALID_CONTRACT_PRICE'),
    rial(payload.insurerShareRial, 'INVALID_INSURER_SHARE'),
    percent(payload.insurerSharePercent, 'INVALID_INSURER_PERCENT'),
    rial(payload.patientShareRial, 'INVALID_PATIENT_SHARE'),
    percent(payload.patientSharePercent, 'INVALID_PATIENT_PERCENT'),
  ];
  if (prices.every((x) => x === null)) fail('TARIFF_LINE_AMOUNT_REQUIRED');
  const metadata = text(payload.lineMetadata, 'INVALID_TARIFF_LINE_METADATA', 1000, false);
  const versionIdentity = await client.query(
    'SELECT v.insurer_id::text AS insurer_id,v.contract_id::text AS contract_id FROM dr.tariff_versions v '+
    'JOIN dr.insurers i ON i.id=v.insurer_id LEFT JOIN dr.insurance_contracts c ON c.id=v.contract_id '+
    "WHERE v.id=$1::uuid AND v.status='draft' AND i.status='active' "+
    "AND (v.contract_id IS NULL OR c.status='active') "+
    'AND ($2::boolean OR EXISTS (SELECT 1 FROM dr.user_insurer_scope_grants s WHERE s.user_id=$3::uuid AND s.insurer_id=v.insurer_id))',
    [versionId,actor?.isManager===true,actor?.userId??null],
  );
  if (versionIdentity.rowCount !== 1 || !versionIdentity.rows?.[0]) fail('DRAFT_TARIFF_VERSION_NOT_FOUND', 404);
  if(versionIdentity.rows[0].contract_id!==null){
    const contract=await client.query(
      "SELECT id FROM dr.insurance_contracts WHERE id=$1::uuid AND insurer_id=$2::uuid AND status='active' FOR SHARE",
      [versionIdentity.rows[0].contract_id,versionIdentity.rows[0].insurer_id],
    );
    if(contract.rowCount!==1)fail('DRAFT_TARIFF_VERSION_NOT_FOUND',404);
  }
  const insurerLock=await client.query(
    "SELECT id FROM dr.insurers WHERE id=$1::uuid AND status='active' FOR SHARE",
    [versionIdentity.rows[0].insurer_id],
  );
  if(insurerLock.rowCount!==1)fail('DRAFT_TARIFF_VERSION_NOT_FOUND',404);
  const versionLock=await client.query(
    "SELECT id FROM dr.tariff_versions v WHERE v.id=$1::uuid AND v.insurer_id=$2::uuid AND v.status='draft' "+
    'AND ($3::boolean OR EXISTS (SELECT 1 FROM dr.user_insurer_scope_grants s WHERE s.user_id=$4::uuid AND s.insurer_id=v.insurer_id)) FOR UPDATE',
    [versionId,versionIdentity.rows[0].insurer_id,actor?.isManager===true,actor?.userId??null],
  );
  if(versionLock.rowCount!==1)fail('DRAFT_TARIFF_VERSION_NOT_FOUND',404);
  const id = randomUUID();
  try {
    const result = await client.query(
      "INSERT INTO dr.tariff_lines (id, tariff_version_id, tariff_type, service_code, service_name, free_price_rial, contract_price_rial, insurer_share_rial, insurer_share_percent, patient_share_rial, patient_share_percent, line_metadata, created_by_user_id) SELECT $1::uuid, v.id, $3, $4, $5, $6::bigint, $7::bigint, $8::bigint, $9::numeric(5,2), $10::bigint, $11::numeric(5,2), $12, $13::uuid FROM dr.tariff_versions v WHERE v.id = $2::uuid AND v.status = 'draft' RETURNING id::text AS id",
      [id, versionId, type, code, name, ...prices, metadata, actor.userId],
    );
    if (result.rowCount !== 1) fail('DRAFT_TARIFF_VERSION_NOT_FOUND', 404);
  } catch (e) {
    if (e?.code === '23505') fail('TARIFF_LINE_EXISTS', 409);
    throw e;
  }
  return { entityId: id, tariffVersionId: versionId, serviceCode: code };
}

async function editTariffLine({client,actor,payload}) {
  object(payload);
  const allowed=['tariffLineId','tariffType','serviceCode','serviceName','freePriceRial','contractPriceRial',
    'insurerShareRial','insurerSharePercent','patientShareRial','patientSharePercent','lineMetadata','reason'];
  for(const key of Object.keys(payload))if(!allowed.includes(key))fail('UNEXPECTED_TARIFF_LINE_EDIT_FIELD');
  const id=uuid(payload.tariffLineId,'INVALID_TARIFF_LINE_ID');
  for(const key of ['tariffType','serviceCode','serviceName','freePriceRial','contractPriceRial','insurerShareRial',
    'insurerSharePercent','patientShareRial','patientSharePercent','lineMetadata','reason'])
    if(!Object.hasOwn(payload,key))fail('INCOMPLETE_TARIFF_LINE_EDIT');
  const reason=text(payload.reason,'INVALID_TARIFF_LINE_EDIT_REASON',500);
  const current=await client.query(
    'SELECT l.id::text AS id,l.tariff_version_id::text AS tariff_version_id,v.insurer_id::text AS insurer_id,'+
    'v.status AS version_status FROM dr.tariff_lines l JOIN dr.tariff_versions v ON v.id=l.tariff_version_id '+
    'WHERE l.id=$1::uuid AND ($2::boolean OR EXISTS (SELECT 1 FROM dr.user_insurer_scope_grants s '+
    'WHERE s.user_id=$3::uuid AND s.insurer_id=v.insurer_id)) FOR UPDATE OF l,v',
    [id,actor?.isManager===true,actor?.userId??null],
  );
  if(current.rowCount!==1)fail('TARIFF_LINE_NOT_FOUND',404);
  const row=current.rows[0];
  if(row.version_status!=='draft')fail('TARIFF_LINE_VERSION_NOT_DRAFT',409);
  const used=await client.query(
    'SELECT 1 FROM dr.treatment_events WHERE tariff_line_id=$1::uuid LIMIT 1',
    [id],
  );
  if(used.rowCount)fail('TARIFF_LINE_ALREADY_USED',409);
  const type=text(payload.tariffType,'INVALID_TARIFF_TYPE',80);
  const code=text(payload.serviceCode,'INVALID_SERVICE_CODE',80);
  const name=text(payload.serviceName,'INVALID_SERVICE_NAME',240);
  const prices=[
    rial(payload.freePriceRial,'INVALID_FREE_PRICE'),
    rial(payload.contractPriceRial,'INVALID_CONTRACT_PRICE'),
    rial(payload.insurerShareRial,'INVALID_INSURER_SHARE'),
    percent(payload.insurerSharePercent,'INVALID_INSURER_PERCENT'),
    rial(payload.patientShareRial,'INVALID_PATIENT_SHARE'),
    percent(payload.patientSharePercent,'INVALID_PATIENT_PERCENT'),
  ];
  if(prices.every(value=>value===null))fail('TARIFF_LINE_AMOUNT_REQUIRED');
  const metadata=text(payload.lineMetadata,'INVALID_TARIFF_LINE_METADATA',1000,false);
  try{
    await client.query(
      'UPDATE dr.tariff_lines SET tariff_type=$2,service_code=$3,service_name=$4,free_price_rial=$5::bigint,'+
      'contract_price_rial=$6::bigint,insurer_share_rial=$7::bigint,insurer_share_percent=$8::numeric(5,2),'+
      'patient_share_rial=$9::bigint,patient_share_percent=$10::numeric(5,2),line_metadata=$11,'+
      'updated_at_utc=clock_timestamp() WHERE id=$1::uuid',
      [id,type,code,name,...prices,metadata],
    );
  }catch(error){
    if(error?.code==='23505')fail('TARIFF_LINE_EXISTS',409);
    throw error;
  }
  return {entityId:id,tariffVersionId:row.tariff_version_id,serviceCode:code,status:'updated',
    reason};
}

async function activateTariffVersion({ client, actor, payload }) {
  object(payload);
  for (const k of Object.keys(payload)) if (!['tariffVersionId'].includes(k)) fail('UNEXPECTED_TARIFF_ACTIVATION_FIELD');
  const id = uuid(payload.tariffVersionId, 'INVALID_TARIFF_VERSION_ID');
  const identity=await client.query(
    'SELECT v.insurer_id::text AS insurer_id,v.contract_id::text AS contract_id FROM dr.tariff_versions v '+
    'WHERE v.id=$1::uuid AND ($2::boolean OR EXISTS (SELECT 1 FROM dr.user_insurer_scope_grants s '+
    'WHERE s.user_id=$3::uuid AND s.insurer_id=v.insurer_id))',
    [id,actor?.isManager===true,actor?.userId??null],
  );
  if(identity.rowCount!==1)fail('DRAFT_TARIFF_VERSION_NOT_FOUND',404);
  const insurerId=identity.rows[0].insurer_id;
  if(identity.rows[0].contract_id!==null){
    const contract=await client.query(
      "SELECT id FROM dr.insurance_contracts WHERE id=$1::uuid AND status='active' FOR SHARE",
      [identity.rows[0].contract_id],
    );
    if(contract.rowCount!==1)fail('CONTRACT_NOT_ACTIVE',409);
  }
  const insurer=await client.query(
    "SELECT id FROM dr.insurers WHERE id=$1::uuid AND status='active' FOR UPDATE",
    [insurerId],
  );
  if(insurer.rowCount!==1)fail('INSURER_NOT_ACTIVE',409);
  const version=await client.query(
    "SELECT id,insurer_id FROM dr.tariff_versions WHERE id=$1::uuid AND status='draft' FOR UPDATE",
    [id],
  );
  if(version.rowCount!==1)fail('DRAFT_TARIFF_VERSION_NOT_FOUND',404);
  const count = await client.query('SELECT count(*)::int AS line_count FROM dr.tariff_lines WHERE tariff_version_id = $1::uuid', [id]);
  if (count.rows[0].line_count < 1) fail('EMPTY_TARIFF_VERSION');
  await client.query("UPDATE dr.tariff_versions SET status = 'inactive', deactivated_by_user_id = $2::uuid, deactivated_at_utc = clock_timestamp() WHERE insurer_id = $1::uuid AND status = 'active'", [version.rows[0].insurer_id, actor.userId]);
  await client.query("UPDATE dr.tariff_versions SET status = 'active', activated_by_user_id = $2::uuid, activated_at_utc = clock_timestamp() WHERE id = $1::uuid", [id, actor.userId]);
  return { entityId: id, status: 'active' };
}

async function deactivateTariffVersion({client,actor,payload}) {
  object(payload);
  for(const key of Object.keys(payload))if(!['tariffVersionId','reason'].includes(key))fail('UNEXPECTED_TARIFF_DEACTIVATION_FIELD');
  const id=uuid(payload.tariffVersionId,'INVALID_TARIFF_VERSION_ID');
  const reason=text(payload.reason,'INVALID_TARIFF_DEACTIVATION_REASON',500);
  const identity=await client.query(
    'SELECT v.insurer_id::text AS insurer_id FROM dr.tariff_versions v WHERE v.id=$1::uuid '+
    'AND ($2::boolean OR EXISTS (SELECT 1 FROM dr.user_insurer_scope_grants s WHERE s.user_id=$3::uuid AND s.insurer_id=v.insurer_id))',
    [id,actor?.isManager===true,actor?.userId??null],
  );
  if(identity.rowCount!==1)fail('TARIFF_VERSION_NOT_FOUND',404);
  const insurerLock=await client.query(
    'SELECT id FROM dr.insurers WHERE id=$1::uuid FOR UPDATE',[identity.rows[0].insurer_id],
  );
  if(insurerLock.rowCount!==1)fail('INSURER_NOT_FOUND',404);
  const version=await client.query(
    "SELECT v.id::text AS id,v.insurer_id::text AS insurer_id,v.status FROM dr.tariff_versions v WHERE v.id=$1::uuid AND v.status='active' "+
    'AND ($2::boolean OR EXISTS (SELECT 1 FROM dr.user_insurer_scope_grants s WHERE s.user_id=$3::uuid AND s.insurer_id=v.insurer_id)) FOR UPDATE OF v',
    [id,actor?.isManager===true,actor?.userId??null],
  );
  if(version.rowCount!==1)fail('TARIFF_VERSION_NOT_ACTIVE',409);
  await client.query(
    "UPDATE dr.tariff_versions SET status='inactive',deactivated_by_user_id=$2::uuid,deactivated_at_utc=clock_timestamp() WHERE id=$1::uuid",
    [id,actor.userId],
  );
  return {entityId:id,insurerId:version.rows[0].insurer_id,status:'inactive',reason};
}

async function createPatientReferral({ client, actor, payload }) {
  object(payload);
  for (const key of Object.keys(payload)) if (!['patientId','insurerId','contractId','referralNumber','policyNumber','issuedDateJalali','expiryDateJalali','notes'].includes(key)) fail('UNEXPECTED_REFERRAL_FIELD');
  const patientId = uuid(payload.patientId, 'INVALID_PATIENT_ID');
  const insurerId = uuid(payload.insurerId, 'INVALID_INSURER_ID');
  if (!(await hasPatientResourceScope(client, actor, patientId))
    || !(await hasInsurerResourceScope(client, actor, insurerId))) fail('RESOURCE_SCOPE_DENIED', 403);
  const contractId = uuid(payload.contractId, 'INVALID_CONTRACT_ID', true);
  if(contractId!==null){
    const contract=await client.query(
      "SELECT id FROM dr.insurance_contracts WHERE id=$1::uuid AND insurer_id=$2::uuid AND status='active' FOR SHARE",
      [contractId,insurerId],
    );
    if(contract.rowCount!==1)fail('ACTIVE_PATIENT_INSURER_OR_CONTRACT_NOT_FOUND',404);
  }
  const insurerLock=await client.query(
    "SELECT id FROM dr.insurers WHERE id=$1::uuid AND status='active' FOR SHARE",
    [insurerId],
  );
  if(insurerLock.rowCount!==1)fail('ACTIVE_PATIENT_INSURER_OR_CONTRACT_NOT_FOUND',404);
  const referralNumber = text(payload.referralNumber, 'INVALID_REFERRAL_NUMBER', 120);
  const policyNumber = text(payload.policyNumber, 'INVALID_POLICY_NUMBER', 120);
  const issued = jalali(payload.issuedDateJalali, 'INVALID_ISSUED_DATE');
  const expiry = jalali(payload.expiryDateJalali, 'INVALID_EXPIRY_DATE');
  const issuedGregorian = jalaliToGregorianIsoDate(issued);
  const expiryGregorian = jalaliToGregorianIsoDate(expiry);
  if (expiryGregorian < issuedGregorian) fail('REFERRAL_EXPIRY_BEFORE_ISSUE');
  const notes = text(payload.notes, 'INVALID_REFERRAL_NOTES', 2000, false);
  const id = randomUUID();
  try {
    const result = await client.query(
      "INSERT INTO dr.patient_insurance_referrals (id, patient_id, insurer_id, contract_id, referral_number, policy_number, issued_date_jalali, expiry_date_jalali, issued_date_gregorian, expiry_date_gregorian, notes, created_by_user_id) SELECT $1::uuid, p.id, i.id, c.id, $5, $6, $7::dr.jalali_date, $8::dr.jalali_date, $9::date, $10::date, $11, $12::uuid FROM dr.patients p JOIN dr.insurers i ON i.id = $3::uuid AND i.status = 'active' LEFT JOIN dr.insurance_contracts c ON c.id = $4::uuid AND c.insurer_id = i.id AND c.status = 'active' WHERE p.id = $2::uuid AND p.is_active = TRUE AND ($4::uuid IS NULL OR c.id IS NOT NULL) RETURNING id::text AS id",
      [id, patientId, insurerId, contractId, referralNumber, policyNumber, issued, expiry, issuedGregorian, expiryGregorian, notes, actor.userId],
    );
    if (result.rowCount !== 1) fail('ACTIVE_PATIENT_INSURER_OR_CONTRACT_NOT_FOUND', 404);
  } catch (e) {
    if (e?.code === '23505') fail('REFERRAL_NUMBER_EXISTS', 409);
    throw e;
  }
  return { entityId: id, patientId, insurerId, referralNumber, expiryDateJalali: expiry, status: 'active' };
}


async function updatePatientReferralStatus({ client, actor, payload }) {
  object(payload);
  for (const key of Object.keys(payload)) if (!['referralId','status','reason'].includes(key)) fail('UNEXPECTED_REFERRAL_STATUS_FIELD');
  const id = uuid(payload.referralId, 'INVALID_REFERRAL_ID');
  if (!['active','inactive','exhausted','cancelled'].includes(payload.status)) fail('INVALID_REFERRAL_STATUS');
  const reason = text(payload.reason, 'INVALID_REFERRAL_STATUS_REASON', 500);
  if (reason.length < 3) fail('INVALID_REFERRAL_STATUS_REASON');
  const current = await client.query('SELECT id, status, patient_id::text AS patient_id, insurer_id::text AS insurer_id FROM dr.patient_insurance_referrals WHERE id = $1::uuid FOR UPDATE', [id]);
  if (current.rowCount !== 1) fail('PATIENT_REFERRAL_NOT_FOUND', 404);
  if (!(await hasPatientResourceScope(client, actor, current.rows[0].patient_id))
    || !(await hasInsurerResourceScope(client, actor, current.rows[0].insurer_id))) fail('RESOURCE_SCOPE_DENIED', 403);
  const previous = current.rows[0].status;
  if (previous === payload.status) fail('REFERRAL_STATUS_UNCHANGED');
  if (previous === 'cancelled' || previous === 'exhausted') fail('REFERRAL_STATUS_TERMINAL', 409);
  if (payload.status === 'active' && previous !== 'inactive') fail('INVALID_REFERRAL_STATUS_TRANSITION', 409);
  await client.query('UPDATE dr.patient_insurance_referrals SET status = $2 WHERE id = $1::uuid', [id, payload.status]);
  const eventId = randomUUID();
  await client.query('INSERT INTO dr.patient_insurance_referral_events (id, referral_id, previous_status, new_status, reason, changed_by_user_id) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid)',
    [eventId, id, previous, payload.status, reason, actor.userId]);
  return { entityId: id, previousStatus: previous, status: payload.status, auditEventId: eventId };
}

export function registerInsuranceCatalogCommands(registry) {
  register(registry, 'insurance.insurer.create', createInsurer);
  register(registry, 'patient.referral.create', createPatientReferral);
  register(registry, 'patient.referral.edit', updatePatientReferralStatus);
  register(registry, 'insurance.contract.create', createContract);
  register(registry, 'insurance.contract.edit', editInsuranceContract);
  register(registry, 'insurance.contract.activate', activateInsuranceContract);
  register(registry, 'insurance.contract.deactivate', deactivateInsuranceContract);
  register(registry, 'insurance.tariff_version.create', createTariffVersion);
  register(registry, 'insurance.tariff_line.create', createTariffLine);
  register(registry, 'insurance.tariff_line.edit', editTariffLine);
  register(registry, 'insurance.tariff_version.activate', activateTariffVersion);
  register(registry, 'insurance.tariff_version.deactivate', deactivateTariffVersion);
  return registry;
}
