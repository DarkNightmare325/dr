import { randomUUID } from 'node:crypto';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_RIAL = 9223372036854775807n;
function fail(code, status = 400) { throw new CommandAuthorizationError(code, status); }
function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) fail('INVALID_CLINIC_SERVICE_PAYLOAD');
}
function cleanText(value, code, max, optional = false) {
  if (value === undefined || value === null) { if (optional) return null; fail(code); }
  if (typeof value !== 'string') fail(code);
  const result = value.normalize('NFC').trim();
  if ((!optional && !result) || result.length > max || /[\u0000-\u001f\u007f]/.test(result)) fail(code);
  return result || null;
}
function uuid(value, code) { if (typeof value !== 'string' || !UUID.test(value)) fail(code); return value; }
function rial(value) {
  const s = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof s !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(s) || BigInt(s) > MAX_RIAL) fail('INVALID_PRICE_RIAL');
  return s;
}
function jalali(value, code) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > 24) fail(code);
  try { return normalizeJalaliDateInput(value); } catch { fail(code); }
}
function register(registry, id, operation) {
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Clinic service command registry collision.');
  registry.set(id, Object.freeze({ permissionId: id, entityType: 'clinic_service', resource: 'clinic_service_catalogue', maxExecutionMs: 5000, assertScope: async () => true, operation }));
}
async function createService({ client, actor, payload }) {
  object(payload);
  if (Object.keys(payload).some((k) => !['serviceCode','serviceName','category','description'].includes(k))) fail('UNEXPECTED_CLINIC_SERVICE_FIELD');
  const code = cleanText(payload.serviceCode, 'INVALID_SERVICE_CODE', 80);
  const name = cleanText(payload.serviceName, 'INVALID_SERVICE_NAME', 240);
  const category = cleanText(payload.category, 'INVALID_SERVICE_CATEGORY', 100, true);
  const description = cleanText(payload.description, 'INVALID_SERVICE_DESCRIPTION', 2000, true);
  const id = randomUUID();
  try {
    await client.query('INSERT INTO dr.clinic_services (id, service_code, normalized_code, service_name, category, description, created_by_user_id) VALUES ($1::uuid, $2, lower($3), $4, $5, $6, $7::uuid)',
      [id, code, code, name, category, description, actor.userId]);
  } catch (e) { if (e?.code === '23505') fail('CLINIC_SERVICE_CODE_EXISTS', 409); throw e; }
  return { entityId: id, serviceCode: code, serviceName: name, status: 'active' };
}
async function updateService({ client, actor, payload }) {
  object(payload);
  if (Object.keys(payload).some((k) => !['serviceId','serviceName','category','description','status'].includes(k))) fail('UNEXPECTED_CLINIC_SERVICE_FIELD');
  const id = uuid(payload.serviceId, 'INVALID_SERVICE_ID');
  const name = cleanText(payload.serviceName, 'INVALID_SERVICE_NAME', 240);
  const category = cleanText(payload.category, 'INVALID_SERVICE_CATEGORY', 100, true);
  const description = cleanText(payload.description, 'INVALID_SERVICE_DESCRIPTION', 2000, true);
  if (!['active','inactive'].includes(payload.status)) fail('INVALID_SERVICE_STATUS');
  const result = await client.query('UPDATE dr.clinic_services SET service_name = $2, category = $3, description = $4, status = $5, updated_by_user_id = $6::uuid, updated_at_utc = clock_timestamp() WHERE id = $1::uuid RETURNING id::text AS id',
    [id, name, category, description, payload.status, actor.userId]);
  if (result.rowCount !== 1) fail('CLINIC_SERVICE_NOT_FOUND', 404);
  return { entityId: id, status: payload.status };
}
async function createTariffVersion({ client, actor, payload }) {
  object(payload);
  if (Object.keys(payload).some((k) => !['serviceId','versionNumber','versionLabel','effectiveFromJalali','effectiveToJalali'].includes(k))) fail('UNEXPECTED_CLINIC_TARIFF_VERSION_FIELD');
  const serviceId = uuid(payload.serviceId, 'INVALID_SERVICE_ID');
  if (!Number.isSafeInteger(payload.versionNumber) || payload.versionNumber < 1 || payload.versionNumber > 2147483647) fail('INVALID_VERSION_NUMBER');
  const label = cleanText(payload.versionLabel, 'INVALID_VERSION_LABEL', 120);
  const from = jalali(payload.effectiveFromJalali, 'INVALID_EFFECTIVE_DATE');
  const to = jalali(payload.effectiveToJalali, 'INVALID_EXPIRY_DATE');
  const fromGregorian = from ? jalaliToGregorianIsoDate(from) : null;
  const toGregorian = to ? jalaliToGregorianIsoDate(to) : null;
  if (fromGregorian && toGregorian && toGregorian < fromGregorian) fail('TARIFF_EXPIRY_BEFORE_START');
  const id = randomUUID();
  try {
    const result = await client.query("INSERT INTO dr.clinic_service_tariff_versions (id, service_id, version_number, version_label, effective_from_jalali, effective_to_jalali, effective_from_gregorian, effective_to_gregorian, created_by_user_id) SELECT $1::uuid, id, $3, $4, $5::dr.jalali_date, $6::dr.jalali_date, $7::date, $8::date, $9::uuid FROM dr.clinic_services WHERE id = $2::uuid AND status = 'active' RETURNING id::text AS id",
      [id, serviceId, payload.versionNumber, label, from, to, fromGregorian, toGregorian, actor.userId]);
    if (result.rowCount !== 1) fail('ACTIVE_CLINIC_SERVICE_NOT_FOUND', 404);
  } catch (e) { if (e?.code === '23505') fail('CLINIC_TARIFF_VERSION_EXISTS', 409); throw e; }
  return { entityId: id, serviceId, versionNumber: payload.versionNumber, status: 'draft' };
}
async function createTariffPrice({ client, actor, payload }) {
  object(payload);
  if (Object.keys(payload).some((k) => !['tariffVersionId','priceRial','priceLabel'].includes(k))) fail('UNEXPECTED_CLINIC_TARIFF_PRICE_FIELD');
  const versionId = uuid(payload.tariffVersionId, 'INVALID_TARIFF_VERSION_ID');
  const amount = rial(payload.priceRial);
  const label = cleanText(payload.priceLabel, 'INVALID_PRICE_LABEL', 120);
  const id = randomUUID();
  try {
    const result = await client.query("INSERT INTO dr.clinic_service_tariff_prices (id, tariff_version_id, price_rial, price_label, created_by_user_id) SELECT $1::uuid, v.id, $3::bigint, $4, $5::uuid FROM dr.clinic_service_tariff_versions v WHERE v.id = $2::uuid AND v.status = 'draft' RETURNING id::text AS id",
      [id, versionId, amount, label, actor.userId]);
    if (result.rowCount !== 1) fail('DRAFT_CLINIC_TARIFF_NOT_FOUND', 404);
  } catch (e) { if (e?.code === '23505') fail('CLINIC_TARIFF_PRICE_LABEL_EXISTS', 409); throw e; }
  return { entityId: id, tariffVersionId: versionId, priceRial: amount };
}
async function activateTariffVersion({ client, actor, payload }) {
  object(payload);
  if (Object.keys(payload).some((k) => !['tariffVersionId','reason'].includes(k))) fail('UNEXPECTED_CLINIC_TARIFF_ACTIVATION_FIELD');
  const id = uuid(payload.tariffVersionId, 'INVALID_TARIFF_VERSION_ID');
  const reason = cleanText(payload.reason, 'INVALID_ACTIVATION_REASON', 500);
  if (reason.length < 3) fail('INVALID_ACTIVATION_REASON');
  const version = await client.query("SELECT v.id, v.service_id, v.status FROM dr.clinic_service_tariff_versions v JOIN dr.clinic_services s ON s.id = v.service_id WHERE v.id = $1::uuid AND s.status = 'active' FOR UPDATE OF v, s", [id]);
  if (version.rowCount !== 1 || version.rows[0].status !== 'draft') fail('DRAFT_CLINIC_TARIFF_NOT_FOUND', 404);
  const count = await client.query('SELECT count(*)::int AS price_count FROM dr.clinic_service_tariff_prices WHERE tariff_version_id = $1::uuid', [id]);
  if (count.rows[0].price_count < 1) fail('EMPTY_CLINIC_TARIFF_VERSION');
  const serviceId = version.rows[0].service_id;
  const previous = await client.query("SELECT id FROM dr.clinic_service_tariff_versions WHERE service_id = $1::uuid AND status = 'active' FOR UPDATE", [serviceId]);
  for (const row of previous.rows) {
    await client.query("UPDATE dr.clinic_service_tariff_versions SET status = 'inactive' WHERE id = $1::uuid", [row.id]);
    await client.query("INSERT INTO dr.clinic_service_tariff_events (id, service_id, tariff_version_id, event_type, reason, changed_by_user_id) VALUES ($1::uuid, $2::uuid, $3::uuid, 'deactivated', $4, $5::uuid)",
      [randomUUID(), serviceId, row.id, reason, actor.userId]);
  }
  await client.query("UPDATE dr.clinic_service_tariff_versions SET status = 'active', activated_by_user_id = $2::uuid, activated_at_utc = clock_timestamp() WHERE id = $1::uuid", [id, actor.userId]);
  await client.query("INSERT INTO dr.clinic_service_tariff_events (id, service_id, tariff_version_id, event_type, reason, changed_by_user_id) VALUES ($1::uuid, $2::uuid, $3::uuid, 'activated', $4, $5::uuid)",
    [randomUUID(), serviceId, id, reason, actor.userId]);
  return { entityId: id, serviceId, status: 'active' };
}
export function registerClinicServiceCommands(registry) {
  register(registry, 'clinic_service.create', createService);
  register(registry, 'clinic_service.update', updateService);
  register(registry, 'clinic_service.tariff_version.create', createTariffVersion);
  register(registry, 'clinic_service.tariff_price.create', createTariffPrice);
  register(registry, 'clinic_service.tariff_version.activate', activateTariffVersion);
  return registry;
}
