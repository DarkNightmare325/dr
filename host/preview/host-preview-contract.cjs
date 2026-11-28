const { createHash, createPublicKey } = require('node:crypto');
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_CREATE_FIELDS = new Set([
  'firstName', 'lastName', 'nationalId', 'fatherName', 'birthDateJalali',
  'gender', 'phone', 'mobile', 'address', 'organizationName', 'job',
  'education', 'maritalStatus', 'acquaintance', 'referrer', 'primaryDoctorId',
  'imagingHandedToReception', 'notes',
]);

function errorWithCode(code) {
  const error = new TypeError(code);
  error.code = code;
  return error;
}

function requireExactKeys(value, keys, code) {
  const expected = [...keys].sort().join(',');
  if (Object.keys(value).sort().join(',') !== expected) throw errorWithCode(code);
}

function normalizeSearch(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > 80 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw errorWithCode('INVALID_SEARCH');
  }
  return value.trim();
}

function validateCreateRequest(idempotencyKey, payload) {
  if (typeof idempotencyKey !== 'string' || !UUID_PATTERN.test(idempotencyKey)) {
    throw errorWithCode('INVALID_IDEMPOTENCY_KEY');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype) {
    throw errorWithCode('INVALID_PATIENT_PAYLOAD');
  }
  for (const key of Object.keys(payload)) {
    if (!ALLOWED_CREATE_FIELDS.has(key)) throw errorWithCode('UNEXPECTED_PATIENT_FIELD');
  }

  const limits = {
    firstName: 120, lastName: 120, nationalId: 32, fatherName: 120,
    birthDateJalali: 24, gender: 12, phone: 40, mobile: 40, address: 1500,
    organizationName: 160, job: 160, education: 120, maritalStatus: 80,
    acquaintance: 200, referrer: 200, notes: 4000,
  };
  for (const [field, maxLength] of Object.entries(limits)) {
    if (payload[field] !== undefined && payload[field] !== null
      && (typeof payload[field] !== 'string' || payload[field].length > maxLength)) {
      throw errorWithCode('INVALID_' + field.replace(/[A-Z]/g, (letter) => '_' + letter).toUpperCase());
    }
  }
  if (typeof payload.firstName !== 'string' || !payload.firstName.trim()
    || typeof payload.lastName !== 'string' || !payload.lastName.trim()
    || typeof payload.nationalId !== 'string' || !payload.nationalId.trim()) {
    throw errorWithCode('REQUIRED_PATIENT_FIELDS_MISSING');
  }
  if (payload.imagingHandedToReception !== undefined
    && typeof payload.imagingHandedToReception !== 'boolean') {
    throw errorWithCode('INVALID_IMAGING_HANDOFF');
  }
  if (payload.primaryDoctorId !== undefined && payload.primaryDoctorId !== null
    && payload.primaryDoctorId !== ''
    && (typeof payload.primaryDoctorId !== 'string' || !UUID_PATTERN.test(payload.primaryDoctorId))) {
    throw errorWithCode('INVALID_PRIMARY_DOCTOR');
  }
  return Object.freeze({
    idempotencyKey,
    payload: Object.freeze({
      ...payload,
      ...(Object.hasOwn(payload, 'primaryDoctorId')
        ? { primaryDoctorId: payload.primaryDoctorId || null }
        : {}),
    }),
  });
}


function validateEnrollmentRequest(value) {
  const expected = ['deviceName','fingerprintSha256','publicKeyPem','version'];
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype
    || Object.keys(value).sort().join(',') !== expected.join(',')
    || value.version !== 1
    || typeof value.deviceName !== 'string'
    || value.deviceName.trim().length < 2 || value.deviceName.trim().length > 120
    || /[\u0000-\u001f\u007f]/.test(value.deviceName)
    || typeof value.publicKeyPem !== 'string' || value.publicKeyPem.length < 80 || value.publicKeyPem.length > 16_384
    || typeof value.fingerprintSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.fingerprintSha256)) {
    throw errorWithCode('INVALID_ENROLLMENT_REQUEST');
  }
  let key;
  try { key = createPublicKey(value.publicKeyPem); } catch { throw errorWithCode('INVALID_ENROLLMENT_REQUEST'); }
  if (key.asymmetricKeyType !== 'ed25519') throw errorWithCode('INVALID_ENROLLMENT_REQUEST');
  const fingerprint = createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex');
  if (fingerprint !== value.fingerprintSha256) throw errorWithCode('ENROLLMENT_FINGERPRINT_MISMATCH');
  return Object.freeze({ ...value, deviceName: value.deviceName.trim() });
}

function validateEnrollmentChallenge(value) {
  const expected = ['challenge','challengeId','deviceName','devicePublicKeyFingerprint','expiresAt','version'];
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype
    || Object.keys(value).sort().join(',') !== expected.join(',')
    || value.version !== 1
    || typeof value.challengeId !== 'string' || !UUID_PATTERN.test(value.challengeId)
    || typeof value.challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value.challenge)
    || typeof value.deviceName !== 'string' || value.deviceName.trim().length < 2 || value.deviceName.length > 120
    || typeof value.devicePublicKeyFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(value.devicePublicKeyFingerprint)
    || typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt))
    || Date.parse(value.expiresAt) <= Date.now()) {
    throw errorWithCode('INVALID_ENROLLMENT_CHALLENGE');
  }
  return Object.freeze({ ...value });
}


function validateAppointmentRequest(commandId,idempotencyKey,payload){
 const fields={
  'appointment.create':new Set(['patientId','prospectName','prospectPhone','doctorStaffId','appointmentDateJalali','startTimeLocal','durationMinutes','reason','estimatedAmountRial','followUpText']),
  'appointment.edit':new Set(['appointmentId','doctorStaffId','appointmentDateJalali','startTimeLocal','durationMinutes','reason','estimatedAmountRial','followUpText','prospectName','prospectPhone','status']),
  'appointment.cancel':new Set(['appointmentId','reason']),
  'appointment.patient_link':new Set(['appointmentId','patientId']),
 };
 const allowed=fields[commandId];
 if(!allowed)throw errorWithCode('INVALID_APPOINTMENT_COMMAND');
 if(typeof idempotencyKey!=='string'||!UUID_PATTERN.test(idempotencyKey))throw errorWithCode('INVALID_IDEMPOTENCY_KEY');
 if(!payload||typeof payload!=='object'||Array.isArray(payload)||Object.getPrototypeOf(payload)!==Object.prototype)throw errorWithCode('INVALID_APPOINTMENT_PAYLOAD');
 for(const key of Object.keys(payload)){if(!allowed.has(key))throw errorWithCode('UNEXPECTED_APPOINTMENT_FIELD');}
 const uuid=(v,c)=>{if(typeof v!=='string'||!UUID_PATTERN.test(v))throw errorWithCode(c);return v;};
 const clean=(v,c,max,required=false)=>{
  if(v===undefined||v===null){if(required)throw errorWithCode(c);return undefined;}
  if(typeof v!=='string'||v.length>max||/[\u0000-\u001f\u007f]/.test(v)||(required&&!v.trim()))throw errorWithCode(c);
  return v.trim()||undefined;
 };
 const date=(v)=>{const x=clean(v,'INVALID_APPOINTMENT_DATE',24,true);if(!/^[0-9۰-۹٠-٩]{4}[/-][0-9۰-۹٠-٩]{1,2}[/-][0-9۰-۹٠-٩]{1,2}$/.test(x))throw errorWithCode('INVALID_APPOINTMENT_DATE');return x;};
 const time=(v)=>{const x=clean(v,'INVALID_APPOINTMENT_TIME',8,true);if(!/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(x))throw errorWithCode('INVALID_APPOINTMENT_TIME');return x;};
 const amount=(v)=>{
  if(v===undefined)return undefined;
  if(v===null||v==='')return null;
  const x=typeof v==='number'&&Number.isSafeInteger(v)?String(v):v;
  if(typeof x!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(x)||BigInt(x)>9223372036854775807n)throw errorWithCode('INVALID_ESTIMATED_AMOUNT_RIAL');
  return x;
 };
 const result={};
 if(commandId==='appointment.create'){
  const patientId=payload.patientId==null||payload.patientId===''?null:uuid(payload.patientId,'INVALID_PATIENT_ID');
  if(patientId&&(Object.hasOwn(payload,'prospectName')||Object.hasOwn(payload,'prospectPhone')))throw errorWithCode('PATIENT_AND_PROSPECT_CANNOT_BE_SET_TOGETHER');
  if(patientId)result.patientId=patientId;else result.prospectName=clean(payload.prospectName,'INVALID_PROSPECT_NAME',160,true);
  if(!patientId&&Object.hasOwn(payload,'prospectPhone'))result.prospectPhone=clean(payload.prospectPhone,'INVALID_PROSPECT_PHONE',40);
  result.doctorStaffId=uuid(payload.doctorStaffId,'INVALID_DOCTOR_STAFF_ID');
  result.appointmentDateJalali=date(payload.appointmentDateJalali);
  result.startTimeLocal=time(payload.startTimeLocal);
  if(!Number.isSafeInteger(payload.durationMinutes)||payload.durationMinutes<5||payload.durationMinutes>1440)throw errorWithCode('INVALID_APPOINTMENT_DURATION');
  result.durationMinutes=payload.durationMinutes;
  for(const [field,max] of [['reason',2000],['followUpText',2000]]){
   if(Object.hasOwn(payload,field))result[field]=clean(payload[field],'INVALID_'+field.replace(/[A-Z]/g,c=>'_'+c).toUpperCase(),max);
  }
  if(Object.hasOwn(payload,'estimatedAmountRial'))result.estimatedAmountRial=amount(payload.estimatedAmountRial);
 }else if(commandId==='appointment.edit'){
  result.appointmentId=uuid(payload.appointmentId,'INVALID_APPOINTMENT_ID');
  const editable=[
   ['doctorStaffId','INVALID_DOCTOR_STAFF_ID'],['appointmentDateJalali','INVALID_APPOINTMENT_DATE'],
   ['startTimeLocal','INVALID_APPOINTMENT_TIME'],['durationMinutes','INVALID_APPOINTMENT_DURATION'],
   ['reason','INVALID_APPOINTMENT_REASON'],['estimatedAmountRial','INVALID_ESTIMATED_AMOUNT_RIAL'],
   ['followUpText','INVALID_FOLLOW_UP_TEXT'],['prospectName','INVALID_PROSPECT_NAME'],
   ['prospectPhone','INVALID_PROSPECT_PHONE'],['status','INVALID_APPOINTMENT_STATUS'],
  ];
  for(const [field,code] of editable){
   if(!Object.hasOwn(payload,field))continue;
   const v=payload[field];
   if(field==='doctorStaffId')result[field]=uuid(v,code);
   else if(field==='appointmentDateJalali')result[field]=date(v);
   else if(field==='startTimeLocal')result[field]=time(v);
   else if(field==='durationMinutes'){if(!Number.isSafeInteger(v)||v<5||v>1440)throw errorWithCode(code);result[field]=v;}
   else if(field==='estimatedAmountRial')result[field]=amount(v);
   else if(field==='status'){if(!['scheduled','confirmed','arrived','completed','no_show'].includes(v))throw errorWithCode(code);result[field]=v;}
   else{const max=field==='reason'||field==='followUpText'?2000:field==='prospectName'?160:40;const c=clean(v,code,max,field==='prospectName');result[field]=c===undefined?null:c;}
  }
  if(Object.keys(result).length===1)throw errorWithCode('EMPTY_APPOINTMENT_UPDATE');
 }else if(commandId==='appointment.cancel'){
  result.appointmentId=uuid(payload.appointmentId,'INVALID_APPOINTMENT_ID');
  result.reason=clean(payload.reason,'INVALID_CANCELLATION_REASON',500,true);
  if(result.reason.length<3)throw errorWithCode('INVALID_CANCELLATION_REASON');
 }else{
  result.appointmentId=uuid(payload.appointmentId,'INVALID_APPOINTMENT_ID');
  result.patientId=uuid(payload.patientId,'INVALID_PATIENT_ID');
 }
 return Object.freeze({idempotencyKey,payload:Object.freeze(result)});
}


function validateAppointmentSchedulePolicyRequest(idempotencyKey, payload) {
  if (typeof idempotencyKey !== 'string' || !UUID_PATTERN.test(idempotencyKey)) {
    throw errorWithCode('INVALID_IDEMPOTENCY_KEY');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype) {
    throw errorWithCode('INVALID_APPOINTMENT_POLICY_PAYLOAD');
  }
  const exact = (value, keys, code) => {
    if (Object.keys(value).sort().join(',') !== [...keys].sort().join(',')) throw errorWithCode(code);
  };
  const cleanReason = (value) => {
    if (typeof value !== 'string' || value.trim().length < 3 || value.trim().length > 500
      || /[\u0000-\u001f\u007f]/.test(value)) throw errorWithCode('INVALID_APPOINTMENT_EXCEPTION_REASON');
    return value.trim();
  };
  const normalizeIntervals = (value, required) => {
    if (!Array.isArray(value) || value.length > 4 || (required && value.length === 0)) {
      throw errorWithCode('INVALID_APPOINTMENT_WORKING_INTERVALS');
    }
    const normalized = value.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry) || Object.getPrototypeOf(entry) !== Object.prototype) {
        throw errorWithCode('INVALID_APPOINTMENT_WORKING_INTERVAL');
      }
      exact(entry, ['opensAt', 'closesAt'], 'INVALID_APPOINTMENT_WORKING_INTERVAL');
      const time = (v) => {
        if (typeof v !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v)) {
          throw errorWithCode('INVALID_APPOINTMENT_WORKING_INTERVAL');
        }
        const [h, m] = v.split(':').map(Number);
        return h * 60 + m;
      };
      const start = time(entry.opensAt), end = time(entry.closesAt);
      if (start >= end) throw errorWithCode('INVALID_APPOINTMENT_WORKING_INTERVAL');
      return { opensAt: entry.opensAt, closesAt: entry.closesAt, start, end };
    }).sort((a, b) => a.start - b.start);
    for (let index = 1; index < normalized.length; index += 1) {
      if (normalized[index].start < normalized[index - 1].end) {
        throw errorWithCode('OVERLAPPING_APPOINTMENT_WORKING_INTERVALS');
      }
    }
    return normalized.map(({ opensAt, closesAt }) => ({ opensAt, closesAt }));
  };
  const date = (value) => {
    if (typeof value !== 'string' || value.length > 24
      || !/^[0-9۰-۹٠-٩]{4}[/-][0-9۰-۹٠-٩]{1,2}[/-][0-9۰-۹٠-٩]{1,2}$/.test(value.trim())) {
      throw errorWithCode('INVALID_APPOINTMENT_EXCEPTION_DATE');
    }
    return value.trim();
  };

  const result = {};
  if (payload.kind === 'weekly') {
    exact(payload, ['kind', 'days'], 'INVALID_APPOINTMENT_POLICY_PAYLOAD');
    if (!Array.isArray(payload.days) || payload.days.length !== 7) {
      throw errorWithCode('INVALID_APPOINTMENT_WEEKLY_SCHEDULE');
    }
    const seen = new Set();
    result.kind = 'weekly';
    result.days = payload.days.map((day) => {
      if (!day || typeof day !== 'object' || Array.isArray(day) || Object.getPrototypeOf(day) !== Object.prototype) {
        throw errorWithCode('INVALID_APPOINTMENT_WEEKLY_DAY');
      }
      exact(day, ['weekday', 'isOpen', 'intervals'], 'INVALID_APPOINTMENT_WEEKLY_DAY');
      if (!Number.isInteger(day.weekday) || day.weekday < 0 || day.weekday > 6
        || seen.has(day.weekday) || typeof day.isOpen !== 'boolean') {
        throw errorWithCode('INVALID_APPOINTMENT_WEEKLY_DAY');
      }
      seen.add(day.weekday);
      const intervals = normalizeIntervals(day.intervals, day.isOpen);
      if (!day.isOpen && intervals.length) throw errorWithCode('CLOSED_APPOINTMENT_DAY_HAS_HOURS');
      return { weekday: day.weekday, isOpen: day.isOpen, intervals };
    }).sort((a, b) => a.weekday - b.weekday);
    if (seen.size !== 7) throw errorWithCode('INVALID_APPOINTMENT_WEEKLY_SCHEDULE');
  } else if (payload.kind === 'exception.set') {
    exact(payload, ['kind', 'dateJalali', 'mode', 'reason', 'intervals'], 'INVALID_APPOINTMENT_POLICY_PAYLOAD');
    if (!['closed', 'open'].includes(payload.mode)) throw errorWithCode('INVALID_APPOINTMENT_EXCEPTION_MODE');
    result.kind = 'exception.set';
    result.dateJalali = date(payload.dateJalali);
    result.mode = payload.mode;
    result.reason = cleanReason(payload.reason);
    result.intervals = normalizeIntervals(payload.intervals, payload.mode === 'open');
    if (payload.mode === 'closed' && result.intervals.length) {
      throw errorWithCode('CLOSED_APPOINTMENT_EXCEPTION_HAS_HOURS');
    }
  } else if (payload.kind === 'exception.remove') {
    exact(payload, ['kind', 'dateJalali', 'reason'], 'INVALID_APPOINTMENT_POLICY_PAYLOAD');
    result.kind = 'exception.remove';
    result.dateJalali = date(payload.dateJalali);
    result.reason = cleanReason(payload.reason);
  } else {
    throw errorWithCode('INVALID_APPOINTMENT_POLICY_OPERATION');
  }
  return Object.freeze({ idempotencyKey, payload: Object.freeze(result) });
}

const ALLOWED_EDIT_FIELDS = new Set([
  'firstName', 'lastName', 'nationalId', 'fatherName', 'birthDateJalali',
  'gender', 'phone', 'mobile', 'address', 'organizationName', 'job',
  'education', 'maritalStatus', 'acquaintance', 'referrer',
  'primaryDoctorId', 'imagingHandedToReception', 'notes',
]);

function validatePatientIdentifier(patientId) {
  if (typeof patientId !== 'string' || !UUID_PATTERN.test(patientId)) {
    throw errorWithCode('INVALID_PATIENT_ID');
  }
  return patientId;
}

function validatePatientEditRequest(idempotencyKey, patientId, payload) {
  if (typeof idempotencyKey !== 'string' || !UUID_PATTERN.test(idempotencyKey)) {
    throw errorWithCode('INVALID_IDEMPOTENCY_KEY');
  }
  validatePatientIdentifier(patientId);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype || Object.keys(payload).length === 0) {
    throw errorWithCode('INVALID_PATIENT_PAYLOAD');
  }
  const limits = {
    firstName: 120, lastName: 120, nationalId: 32, fatherName: 120,
    birthDateJalali: 24, gender: 12, phone: 40, mobile: 40, address: 1500,
    organizationName: 160, job: 160, education: 120, maritalStatus: 80,
    acquaintance: 200, referrer: 200, notes: 4000,
  };
  const cleanPayload = {};
  for (const [field, value] of Object.entries(payload)) {
    if (!ALLOWED_EDIT_FIELDS.has(field)) throw errorWithCode('UNEXPECTED_PATIENT_FIELD');
    if (field === 'imagingHandedToReception') {
      if (typeof value !== 'boolean') throw errorWithCode('INVALID_IMAGING_HANDOFF');
      cleanPayload[field] = value;
      continue;
    }
    if (field === 'primaryDoctorId') {
      if (value !== null && value !== '' && (typeof value !== 'string' || !UUID_PATTERN.test(value))) {
        throw errorWithCode('INVALID_PRIMARY_DOCTOR');
      }
      cleanPayload[field] = value === '' ? null : value;
      continue;
    }
    if (value !== null && (typeof value !== 'string'
      || value.length > limits[field]
      || /[\u0000-\u001f\u007f]/.test(value))) {
      throw errorWithCode('INVALID_' + field.replace(/[A-Z]/g, (letter) => '_' + letter).toUpperCase());
    }
    if (['firstName', 'lastName', 'nationalId'].includes(field)
      && (typeof value !== 'string' || !value.trim())) {
      throw errorWithCode('REQUIRED_PATIENT_FIELDS_MISSING');
    }
    if (field === 'gender' && value !== null && !['', 'زن', 'مرد'].includes(value)) {
      throw errorWithCode('INVALID_GENDER');
    }
    cleanPayload[field] = value;
  }
  return Object.freeze({
    idempotencyKey,
    payload: Object.freeze({ patientId, ...cleanPayload }),
  });
}

function validatePatientFormOptionAddRequest(idempotencyKey, payload) {
  if (typeof idempotencyKey !== 'string' || !UUID_PATTERN.test(idempotencyKey)) {
    throw errorWithCode('INVALID_IDEMPOTENCY_KEY');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype
    || Object.keys(payload).sort().join(',') !== 'optionSet,value') {
    throw errorWithCode('INVALID_PATIENT_FORM_OPTION_PAYLOAD');
  }
  const limits = { education: 120, maritalStatus: 80, acquaintance: 200 };
  if (!Object.hasOwn(limits, payload.optionSet)) throw errorWithCode('INVALID_PATIENT_OPTION_SET');
  if (typeof payload.value !== 'string') throw errorWithCode('INVALID_PATIENT_FORM_OPTION_VALUE');
  const value = payload.value.normalize('NFC').trim();
  if (value.length < 1 || value.length > limits[payload.optionSet] || /[\u0000-\u001f\u007f]/.test(value)) {
    throw errorWithCode('INVALID_' + payload.optionSet.replace(/[A-Z]/g, (letter) => '_' + letter).toUpperCase());
  }
  return Object.freeze({ idempotencyKey, payload: Object.freeze({ optionSet: payload.optionSet, value }) });
}

function validatePatientFormOptionsEditRequest(idempotencyKey, payload) {
  if (typeof idempotencyKey !== 'string' || !UUID_PATTERN.test(idempotencyKey)) {
    throw errorWithCode('INVALID_IDEMPOTENCY_KEY');
  }
  const keys = ['education', 'maritalStatus', 'acquaintance'];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype
    || Object.keys(payload).sort().join(',') !== [...keys].sort().join(',')) {
    throw errorWithCode('INVALID_PATIENT_FORM_OPTIONS_PAYLOAD');
  }
  const limits = { education: 120, maritalStatus: 80, acquaintance: 200 };
  const normalized = {};
  for (const key of keys) {
    if (!Array.isArray(payload[key]) || payload[key].length > 30) {
      throw errorWithCode('INVALID_PATIENT_FORM_OPTIONS_LIST');
    }
    const seen = new Set();
    normalized[key] = payload[key].map((raw) => {
      if (typeof raw !== 'string') throw errorWithCode('INVALID_PATIENT_FORM_OPTION_VALUE');
      if (/[\u0000-\u001f\u007f]/.test(raw)) throw errorWithCode('INVALID_PATIENT_FORM_OPTION_VALUE');
      const value = raw.normalize('NFC').trim();
      if (value.length < 1 || value.length > limits[key]) {
        throw errorWithCode('INVALID_' + key.replace(/[A-Z]/g, (letter) => '_' + letter).toUpperCase());
      }
      const duplicateKey = value.toLowerCase();
      if (seen.has(duplicateKey)) throw errorWithCode('DUPLICATE_PATIENT_FORM_OPTION');
      seen.add(duplicateKey);
      return value;
    });
    Object.freeze(normalized[key]);
  }
  return Object.freeze({ idempotencyKey, payload: Object.freeze(normalized) });
}

function validateWorkdayRequest(commandId, idempotencyKey, payload) {
  if (!['workday.close', 'workday.reopen'].includes(commandId)) throw errorWithCode('INVALID_WORKDAY_COMMAND');
  if (typeof idempotencyKey !== 'string' || !UUID_PATTERN.test(idempotencyKey)) {
    throw errorWithCode('INVALID_IDEMPOTENCY_KEY');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype) throw errorWithCode('INVALID_WORKDAY_PAYLOAD');
  const allowed = commandId === 'workday.close' ? ['dateJalali'] : ['dateJalali', 'reason'];
  requireExactKeys(payload, allowed, 'INVALID_WORKDAY_PAYLOAD');
  const dateJalali = typeof payload.dateJalali === 'string' && payload.dateJalali.length <= 24
    && /^[0-9۰-۹٠-٩]{4}[/-][0-9۰-۹٠-٩]{1,2}[/-][0-9۰-۹٠-٩]{1,2}$/.test(payload.dateJalali.trim())
    ? payload.dateJalali.trim() : null;
  if (!dateJalali) throw errorWithCode('INVALID_WORKDAY_DATE');
  if (commandId === 'workday.close') return Object.freeze({ idempotencyKey, payload: Object.freeze({ dateJalali }) });
  if (typeof payload.reason !== 'string') throw errorWithCode('INVALID_WORKDAY_REOPEN_REASON');
  const reason = payload.reason.normalize('NFC').trim();
  if (reason.length < 3 || reason.length > 500 || /[\u0000-\u001f\u007f]/.test(reason)) throw errorWithCode('INVALID_WORKDAY_REOPEN_REASON');
  return Object.freeze({ idempotencyKey, payload: Object.freeze({ dateJalali, reason }) });
}

module.exports={normalizeSearch,validateCreateRequest,validatePatientIdentifier,validatePatientEditRequest,validateEnrollmentRequest,validateEnrollmentChallenge,validateAppointmentRequest,validateAppointmentSchedulePolicyRequest,validateWorkdayRequest,validatePatientFormOptionAddRequest,validatePatientFormOptionsEditRequest};
