const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSearch, validateCreateRequest, validatePatientIdentifier, validatePatientEditRequest, validateEnrollmentRequest, validateEnrollmentChallenge, validateAppointmentRequest, validateWorkdayRequest, validatePatientFormOptionAddRequest, validatePatientFormOptionsEditRequest } = require('../preview/host-preview-contract.cjs');
const { createHash, generateKeyPairSync } = require('node:crypto');
function testDeviceKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const fingerprintSha256 = createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
  return { publicKeyPem, privateKeyPem, fingerprintSha256 };
}

const KEY = '10000000-0000-4000-8000-000000000099';
const PAYLOAD = Object.freeze({
  firstName: ' نرگس ',
  lastName: ' رضایی ',
  nationalId: '۱۲۳۴۵۶۷۸۹۰',
  birthDateJalali: '۱۴۰۵/۰۱/۰۲',
  gender: 'زن',
  mobile: '۰۹۱۲۱۲۳۴۵۶۷',
});


test('Host Preview enrollment request validates Ed25519 public-key fingerprint', () => {
  const keyPair = testDeviceKeyPair();
  const request = validateEnrollmentRequest({
    version: 1,
    deviceName: 'پذیرش ۲',
    publicKeyPem: keyPair.publicKeyPem,
    fingerprintSha256: keyPair.fingerprintSha256,
  });
  assert.equal(request.deviceName, 'پذیرش ۲');
  assert.throws(() => validateEnrollmentRequest({
    version: 1,
    deviceName: 'پذیرش ۲',
    publicKeyPem: keyPair.publicKeyPem,
    fingerprintSha256: '0'.repeat(64),
  }), (error) => error.code === 'ENROLLMENT_FINGERPRINT_MISMATCH');
  assert.throws(() => validateEnrollmentRequest({
    version: 1, deviceName: 'bad\nname', publicKeyPem: keyPair.publicKeyPem,
    fingerprintSha256: keyPair.fingerprintSha256,
  }), (error) => error.code === 'INVALID_ENROLLMENT_REQUEST');
});

test('Host Preview enrollment challenge requires an unexpired, well-shaped one-time token', () => {
  const challenge = validateEnrollmentChallenge({
    version: 1,
    challengeId: '10000000-0000-4000-8000-000000000099',
    challenge: 'A'.repeat(43),
    deviceName: 'پذیرش ۲',
    devicePublicKeyFingerprint: 'a'.repeat(64),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  assert.equal(challenge.version, 1);
  assert.throws(() => validateEnrollmentChallenge({
    ...challenge, expiresAt: new Date(Date.now() - 1000).toISOString(),
  }), (error) => error.code === 'INVALID_ENROLLMENT_CHALLENGE');
});

test('Host Preview trims search terms and permits an empty directory search', () => {
  assert.equal(normalizeSearch('  ۱۲۳۴۵۶  '), '۱۲۳۴۵۶');
  assert.equal(normalizeSearch('  '), '');
  assert.equal(normalizeSearch(undefined), '');
});

test('Host Preview rejects malformed, oversized and control-character search terms', () => {
  assert.throws(() => normalizeSearch(123), (error) => error.code === 'INVALID_SEARCH');
  assert.throws(() => normalizeSearch('x'.repeat(81)), (error) => error.code === 'INVALID_SEARCH');
  assert.throws(() => normalizeSearch('a\nb'), (error) => error.code === 'INVALID_SEARCH');
});


const APPOINTMENT_ID='20000000-0000-4000-8000-000000000001';
const DOCTOR_ID='20000000-0000-4000-8000-000000000002';
const PATIENT_ID='20000000-0000-4000-8000-000000000003';

test('Host Preview validates bounded appointment creation for patient and prospect',()=>{
 const linked=validateAppointmentRequest('appointment.create',KEY,{patientId:PATIENT_ID,doctorStaffId:DOCTOR_ID,appointmentDateJalali:'۱۴۰۵/۰۲/۱۸',startTimeLocal:'09:30',durationMinutes:45,estimatedAmountRial:'2500000'});
 assert.equal(linked.payload.patientId,PATIENT_ID);assert.equal(linked.payload.durationMinutes,45);assert.equal(linked.idempotencyKey,KEY);
 const prospect=validateAppointmentRequest('appointment.create',KEY,{prospectName:'مراجع نمونه',prospectPhone:'09120000000',doctorStaffId:DOCTOR_ID,appointmentDateJalali:'1405-02-18',startTimeLocal:'09:30:00',durationMinutes:30});
 assert.equal(prospect.payload.prospectName,'مراجع نمونه');assert.equal(prospect.payload.prospectPhone,'09120000000');assert.equal(Object.hasOwn(prospect.payload,'patientId'),false);
});
test('Host Preview rejects mixed patient/prospect identity and malformed schedule input',()=>{
 assert.throws(()=>validateAppointmentRequest('appointment.create',KEY,{patientId:PATIENT_ID,prospectName:'سرنخ',doctorStaffId:DOCTOR_ID,appointmentDateJalali:'1405/01/01',startTimeLocal:'09:00',durationMinutes:30}),(e)=>e.code==='PATIENT_AND_PROSPECT_CANNOT_BE_SET_TOGETHER');
 assert.throws(()=>validateAppointmentRequest('appointment.create',KEY,{prospectName:'مراجع',doctorStaffId:DOCTOR_ID,appointmentDateJalali:'not-a-date',startTimeLocal:'09:00',durationMinutes:30}),(e)=>e.code==='INVALID_APPOINTMENT_DATE');
 assert.throws(()=>validateAppointmentRequest('appointment.create',KEY,{prospectName:'مراجع',doctorStaffId:DOCTOR_ID,appointmentDateJalali:'1405/01/01',startTimeLocal:'25:30',durationMinutes:30}),(e)=>e.code==='INVALID_APPOINTMENT_TIME');
 assert.throws(()=>validateAppointmentRequest('appointment.create',KEY,{prospectName:'مراجع',doctorStaffId:DOCTOR_ID,appointmentDateJalali:'1405/01/01',startTimeLocal:'09:00',durationMinutes:4}),(e)=>e.code==='INVALID_APPOINTMENT_DURATION');
});
test('Host Preview edit uses an allowlist and can clear nullable follow-up and amount fields',()=>{
 const edit=validateAppointmentRequest('appointment.edit',KEY,{appointmentId:APPOINTMENT_ID,status:'confirmed',followUpText:'',estimatedAmountRial:''});
 assert.equal(edit.payload.status,'confirmed');assert.equal(edit.payload.followUpText,null);assert.equal(edit.payload.estimatedAmountRial,null);
 assert.throws(()=>validateAppointmentRequest('appointment.edit',KEY,{appointmentId:APPOINTMENT_ID,status:'cancelled'}),(e)=>e.code==='INVALID_APPOINTMENT_STATUS');
 assert.throws(()=>validateAppointmentRequest('appointment.edit',KEY,{appointmentId:APPOINTMENT_ID,unexpected:true}),(e)=>e.code==='UNEXPECTED_APPOINTMENT_FIELD');
 assert.throws(()=>validateAppointmentRequest('appointment.edit',KEY,{appointmentId:APPOINTMENT_ID}),(e)=>e.code==='EMPTY_APPOINTMENT_UPDATE');
});
test('Host Preview cancellation requires a reason and patient linking exact identifiers',()=>{
 const cancelled=validateAppointmentRequest('appointment.cancel',KEY,{appointmentId:APPOINTMENT_ID,reason:'درخواست بیمار'});assert.equal(cancelled.payload.reason,'درخواست بیمار');
 assert.throws(()=>validateAppointmentRequest('appointment.cancel',KEY,{appointmentId:APPOINTMENT_ID,reason:'نه'}),(e)=>e.code==='INVALID_CANCELLATION_REASON');
 const linked=validateAppointmentRequest('appointment.patient_link',KEY,{appointmentId:APPOINTMENT_ID,patientId:PATIENT_ID});assert.equal(linked.payload.patientId,PATIENT_ID);
 assert.throws(()=>validateAppointmentRequest('appointment.patient_link',KEY,{appointmentId:APPOINTMENT_ID,patientId:'bad'}),(e)=>e.code==='INVALID_PATIENT_ID');
});

test('Host Preview accepts Persian patient data and preserves idempotency identity', () => {
  const value = validateCreateRequest(KEY, PAYLOAD);
  assert.equal(value.idempotencyKey, KEY);
  assert.equal(value.payload.nationalId, PAYLOAD.nationalId);
  assert.equal(value.payload.firstName, PAYLOAD.firstName);
  assert.equal(Object.isFrozen(value), true);
  assert.equal(Object.isFrozen(value.payload), true);
});

test('Host Preview create accepts every supported optional patient field and a doctor UUID', () => {
  const doctorId = '20000000-0000-4000-8000-000000000005';
  const value = validateCreateRequest(KEY, {
    ...PAYLOAD,
    fatherName: 'حسین',
    organizationName: 'شرکت نمونه',
    job: 'کارمند',
    education: 'کارشناسی',
    maritalStatus: 'متأهل',
    acquaintance: 'معرفی بیمار',
    referrer: 'مراجع قبلی',
    primaryDoctorId: doctorId,
  });
  assert.equal(value.payload.fatherName, 'حسین');
  assert.equal(value.payload.organizationName, 'شرکت نمونه');
  assert.equal(value.payload.job, 'کارمند');
  assert.equal(value.payload.education, 'کارشناسی');
  assert.equal(value.payload.maritalStatus, 'متأهل');
  assert.equal(value.payload.acquaintance, 'معرفی بیمار');
  assert.equal(value.payload.referrer, 'مراجع قبلی');
  assert.equal(value.payload.primaryDoctorId, doctorId);
  assert.equal(Object.isFrozen(value.payload), true);
});

test('Host Preview create rejects a malformed primary doctor identifier', () => {
  assert.throws(() => validateCreateRequest(KEY, {
    ...PAYLOAD,
    primaryDoctorId: 'doctor-1',
  }), (error) => error.code === 'INVALID_PRIMARY_DOCTOR');

  const empty = validateCreateRequest(KEY, { ...PAYLOAD, primaryDoctorId: '' });
  assert.equal(empty.payload.primaryDoctorId, null);
});

test('Host Preview rejects renderer-controlled server fields and invalid idempotency keys', () => {
  assert.throws(() => validateCreateRequest('not-a-uuid', PAYLOAD),
    (error) => error.code === 'INVALID_IDEMPOTENCY_KEY');
  assert.throws(() => validateCreateRequest(KEY, { ...PAYLOAD, fileNumber: 700 }),
    (error) => error.code === 'UNEXPECTED_PATIENT_FIELD');
  assert.throws(() => validateCreateRequest(KEY, { ...PAYLOAD, createdAtUtc: 'forged' }),
    (error) => error.code === 'UNEXPECTED_PATIENT_FIELD');
});

test('Host Preview validates required names and value types', () => {
  assert.throws(() => validateCreateRequest(KEY, { ...PAYLOAD, firstName: ' ' }),
    (error) => error.code === 'REQUIRED_PATIENT_FIELDS_MISSING');
  assert.throws(() => validateCreateRequest(KEY, { ...PAYLOAD, address: { value: 'x' } }),
    (error) => error.code === 'INVALID_ADDRESS');
});


test('Host Preview validates seven-day workday policy and dated clinic exceptions', () => {
  const { validateAppointmentSchedulePolicyRequest } = require('../preview/host-preview-contract.cjs');
  const days = Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    isOpen: weekday !== 5,
    intervals: weekday === 5 ? [] : [
      { opensAt: '09:00', closesAt: '13:00' },
      { opensAt: '14:00', closesAt: '18:00' },
    ],
  }));
  const weekly = validateAppointmentSchedulePolicyRequest(KEY, { kind: 'weekly', days });
  assert.equal(weekly.payload.days.length, 7);
  assert.equal(weekly.payload.days[0].intervals.length, 2);
  assert.throws(() => validateAppointmentSchedulePolicyRequest(KEY, {
    kind: 'weekly', days: days.slice(1),
  }), (error) => error.code === 'INVALID_APPOINTMENT_WEEKLY_SCHEDULE');
  assert.throws(() => validateAppointmentSchedulePolicyRequest(KEY, {
    kind: 'weekly',
    days: days.map((day) => day.weekday === 0
      ? { ...day, intervals: [{ opensAt: '09:00', closesAt: '12:00' }, { opensAt: '11:00', closesAt: '15:00' }] }
      : day),
  }), (error) => error.code === 'OVERLAPPING_APPOINTMENT_WORKING_INTERVALS');
  const exception = validateAppointmentSchedulePolicyRequest(KEY, {
    kind: 'exception.set',
    dateJalali: '۱۴۰۵/۰۱/۱۳',
    mode: 'open',
    reason: 'فعالیت ویژه مطب',
    intervals: [{ opensAt: '10:00', closesAt: '14:00' }],
  });
  assert.equal(exception.payload.mode, 'open');
  assert.equal(exception.payload.intervals[0].opensAt, '10:00');
  const removed = validateAppointmentSchedulePolicyRequest(KEY, {
    kind: 'exception.remove',
    dateJalali: '1405-01-13',
    reason: 'اصلاح برنامه',
  });
  assert.equal(removed.payload.kind, 'exception.remove');
});

test('Host Preview validates strict workday close and reopen command payloads', () => {
  const close = validateWorkdayRequest('workday.close', KEY, { dateJalali: '1405/01/01' });
  assert.equal(close.idempotencyKey, KEY);
  assert.deepEqual(close.payload, { dateJalali: '1405/01/01' });
  assert.throws(() => validateWorkdayRequest('workday.close', KEY, { dateJalali: '1405/01/01', totals: [] }),
    (error) => error.code === 'INVALID_WORKDAY_PAYLOAD');
  assert.throws(() => validateWorkdayRequest('workday.close', KEY, {}),
    (error) => error.code === 'INVALID_WORKDAY_PAYLOAD');
  const reopen = validateWorkdayRequest('workday.reopen', KEY, { dateJalali: '1405-01-01', reason: '  اصلاح ثبت  ' });
  assert.deepEqual(reopen.payload, { dateJalali: '1405-01-01', reason: 'اصلاح ثبت' });
  assert.throws(() => validateWorkdayRequest('workday.reopen', KEY, { dateJalali: '1405-01-01', reason: 'نه' }),
    (error) => error.code === 'INVALID_WORKDAY_REOPEN_REASON');
  assert.throws(() => validateWorkdayRequest('workday.reopen', KEY, { dateJalali: '1405-01-01', reason: 'علت معتبر', actor: 'Manager' }),
    (error) => error.code === 'INVALID_WORKDAY_PAYLOAD');
  assert.throws(() => validateWorkdayRequest('workday.close', KEY, { dateJalali: 'not-a-jalali-date' }),
    (error) => error.code === 'INVALID_WORKDAY_DATE');
  assert.throws(() => validateWorkdayRequest('workday.drop', KEY, {}),
    (error) => error.code === 'INVALID_WORKDAY_COMMAND');
});


const EDIT_PATIENT_ID = '20000000-0000-4000-8000-000000000004';

test('Host Preview patient profile read requires a canonical UUID', () => {
  assert.equal(validatePatientIdentifier(EDIT_PATIENT_ID), EDIT_PATIENT_ID);
  assert.throws(() => validatePatientIdentifier('not-a-uuid'),
    (error) => error.code === 'INVALID_PATIENT_ID');
  assert.throws(() => validatePatientIdentifier(null),
    (error) => error.code === 'INVALID_PATIENT_ID');
});

test('Host Preview patient edit accepts only typed, bounded demographic fields', () => {
  const request = validatePatientEditRequest(KEY, EDIT_PATIENT_ID, {
    firstName: ' نرگس ',
    lastName: ' رضایی ',
    nationalId: '۱۲۳۴۵۶۷۸۹۰',
    birthDateJalali: '۱۴۰۵/۰۱/۰۲',
    gender: 'زن',
    imagingHandedToReception: true,
    address: null,
  });
  assert.equal(request.idempotencyKey, KEY);
  assert.equal(request.payload.patientId, EDIT_PATIENT_ID);
  assert.equal(request.payload.nationalId, '۱۲۳۴۵۶۷۸۹۰');
  assert.equal(request.payload.imagingHandedToReception, true);
  assert.equal(Object.isFrozen(request), true);
  assert.equal(Object.isFrozen(request.payload), true);
});

test('Host Preview patient edit rejects unknown fields, empty updates and invalid field types', () => {
  assert.throws(() => validatePatientEditRequest(KEY, EDIT_PATIENT_ID, {}),
    (error) => error.code === 'INVALID_PATIENT_PAYLOAD');
  assert.throws(() => validatePatientEditRequest(KEY, EDIT_PATIENT_ID, { fileNumber: '99' }),
    (error) => error.code === 'UNEXPECTED_PATIENT_FIELD');
  assert.throws(() => validatePatientEditRequest(KEY, EDIT_PATIENT_ID, { firstName: { value: 'Ali' } }),
    (error) => error.code === 'INVALID_FIRST_NAME');
  assert.throws(() => validatePatientEditRequest(KEY, EDIT_PATIENT_ID, { imagingHandedToReception: 'true' }),
    (error) => error.code === 'INVALID_IMAGING_HANDOFF');
  assert.throws(() => validatePatientEditRequest(KEY, EDIT_PATIENT_ID, { gender: 'نامشخص-غیرمجاز' }),
    (error) => error.code === 'INVALID_GENDER');
  assert.throws(() => validatePatientEditRequest('bad-key', EDIT_PATIENT_ID, { firstName: 'A' }),
    (error) => error.code === 'INVALID_IDEMPOTENCY_KEY');
  assert.throws(() => validatePatientEditRequest(KEY, EDIT_PATIENT_ID, { notes: 'x'.repeat(4001) }),
    (error) => error.code === 'INVALID_NOTES');
});

test('Host Preview patient edit rejects control characters in editable strings', () => {
  const controlCharacterText = 'safe' + String.fromCharCode(10) + 'unsafe';
  assert.throws(() => validatePatientEditRequest(KEY, EDIT_PATIENT_ID, { notes: controlCharacterText }),
    (error) => error.code === 'INVALID_NOTES');
});


test('Host Preview validates manager-added patient form options', () => {
  const request = validatePatientFormOptionAddRequest(KEY, { optionSet: 'education', value: ' کارشناسی ' });
  assert.equal(request.payload.value, 'کارشناسی');
  assert.throws(() => validatePatientFormOptionAddRequest(KEY, { optionSet: 'other', value: 'x' }),
    (error) => error.code === 'INVALID_PATIENT_OPTION_SET');
  assert.throws(() => validatePatientFormOptionAddRequest(KEY, { optionSet: 'education', value: 'x'.repeat(121) }),
    (error) => error.code === 'INVALID_EDUCATION');
});

test('Host Preview validates complete bounded option lists without duplicates or controls', () => {
  const request = validatePatientFormOptionsEditRequest(KEY, {
    education: ['دیپلم'], maritalStatus: ['مجرد'], acquaintance: ['معرفی بیمار'],
  });
  assert.deepEqual(request.payload.education, ['دیپلم']);
  for (const payload of [
    { education: [], maritalStatus: [] },
    { education: ['دیپلم', ' دیپلم '], maritalStatus: [], acquaintance: [] },
    { education: [], maritalStatus: [], acquaintance: ['نامعتبر\n'] },
    { education: Array(31).fill('گزینه'), maritalStatus: [], acquaintance: [] },
  ]) assert.throws(() => validatePatientFormOptionsEditRequest(KEY, payload));
});
