'use strict';

function parsePatientArray(value, label) {
  let parsed;
  try { parsed = value === null || value === undefined ? [] : typeof value === 'string' ? JSON.parse(value || '[]') : value; }
  catch { throw new Error(label + ' معتبر نیست.'); }
  if (!Array.isArray(parsed)) throw new Error(label + ' باید یک فهرست معتبر باشد.');
  return parsed;
}
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
}
function sanitizePatientList(raw, session) {
  const patients = parsePatientArray(raw, 'فهرست بیماران ذخیره‌شده');
  const permissions = new Set(session?.permissions || []);
  const manager = session?.role === 'manager';
  const canViewPatients = manager || permissions.has('view_patients');
  const canViewAppointments = manager || permissions.has('view_appointments');
  const canViewNationalId = manager || permissions.has('view_national_id');
  const canViewInsurance = manager || permissions.has('view_insurance');
  const canViewTreatments = manager || permissions.has('view_treatments');
  const canViewFinancialBalance = manager || permissions.has('view_financial_balance');

  // Renderer-side filtering is not a security boundary: redact sensitive patient
  // fields here, before the Main Process sends records across the IPC bridge.
  return JSON.stringify(patients.map(patient => ({
    ...patient,
    nationalId: canViewNationalId ? patient.nationalId : '',
    fatherName: canViewPatients ? patient.fatherName : undefined,
    birthDateJalali: canViewPatients ? patient.birthDateJalali : undefined,
    gender: canViewPatients ? patient.gender : '',
    phone: canViewPatients || canViewAppointments ? patient.phone : undefined,
    mobile: canViewPatients || canViewAppointments ? patient.mobile : '',
    address: canViewPatients ? patient.address : undefined,
    job: canViewPatients ? patient.job : undefined,
    education: canViewPatients ? patient.education : undefined,
    maritalStatus: canViewPatients ? patient.maritalStatus : undefined,
    acquaintance: canViewPatients ? patient.acquaintance : undefined,
    referrer: canViewPatients ? patient.referrer : undefined,
    insuranceType: canViewInsurance ? patient.insuranceType : undefined,
    insuranceNumber: canViewInsurance ? patient.insuranceNumber : undefined,
    insuranceExpiry: canViewInsurance ? patient.insuranceExpiry : undefined,
    drugAllergies: canViewTreatments ? patient.drugAllergies : undefined,
    chronicDiseases: canViewTreatments ? patient.chronicDiseases : undefined,
    currentMedications: canViewTreatments ? patient.currentMedications : undefined,
    imagingHandedToReception: canViewTreatments ? patient.imagingHandedToReception : false,
    notes: canViewTreatments ? patient.notes : undefined,
    balance: canViewFinancialBalance ? patient.balance : 0,
  })));
}
function mergePatientUpdates(existingRaw, incomingRaw, session) {
  const existing = parsePatientArray(existingRaw, 'فهرست بیماران ذخیره‌شده');
  const incoming = parsePatientArray(incomingRaw, 'فهرست بیماران ارسالی');
  const existingById = new Map();
  for (const patient of existing) {
    if (!patient || typeof patient.id !== 'string' || !patient.id || existingById.has(patient.id)) throw new Error('شناسه یکی از پرونده‌های ذخیره‌شده معتبر نیست.');
    existingById.set(patient.id, patient);
  }
  const incomingIds = new Set();
  const normalized = incoming.map(patient => {
    if (!patient || typeof patient !== 'object' || Array.isArray(patient) || typeof patient.id !== 'string' || !patient.id || incomingIds.has(patient.id)) {
      throw new Error('شناسه پرونده ارسالی معتبر یا یکتا نیست.');
    }
    incomingIds.add(patient.id);
    const previous = existingById.get(patient.id);
    const canUpdateBalance = session.role === 'manager' ||
      session.permissions.includes('create_payments') ||
      session.permissions.includes('create_treatments') ||
      session.permissions.includes('manage_tariffs');
    const canUpdateVisit = session.role === 'manager' || session.permissions.includes('create_treatments');
    if (!previous) {
      if (!session.permissions.includes('create_patients') && session.role !== 'manager') throw new Error('برای ایجاد پرونده بیمار مجوز لازم را ندارید.');
      const candidate = { ...patient };
      // Enforce field-level write permissions even when a caller bypasses the UI.
      if (session.role !== 'manager' && !session.permissions.includes('view_national_id')) candidate.nationalId = '';
      if (!canUpdateBalance) candidate.balance = 0;
      if (!canUpdateVisit) candidate.lastVisitJalali = '';
      return candidate;
    }
    const candidate = { ...patient };
    if (session.role !== 'manager' && !session.permissions.includes('view_national_id')) candidate.nationalId = previous.nationalId;
    const changed = new Set([...Object.keys(previous), ...Object.keys(candidate)].filter(key =>
      JSON.stringify(stable(previous[key])) !== JSON.stringify(stable(candidate[key]))
    ));
    if (changed.has('balance') && !canUpdateBalance) {
      throw new Error('برای تغییر مانده مالی بیمار مجوز لازم را ندارید.');
    }
    if (changed.has('lastVisitJalali') && !canUpdateVisit) {
      throw new Error('برای تغییر تاریخ آخرین مراجعه مجوز لازم را ندارید.');
    }
    const isDeactivationOnly = changed.size === 1 && changed.has('isActive') &&
      previous.isActive !== false && candidate.isActive === false;
    if (changed.has('isActive') && !isDeactivationOnly && session.role !== 'manager') {
      throw new Error('فعال‌سازی مجدد پرونده از این مسیر مجاز نیست.');
    }
    if (isDeactivationOnly && !session.permissions.includes('delete_patients') && session.role !== 'manager') {
      throw new Error('برای غیرفعال‌سازی پرونده بیمار مجوز لازم را ندارید.');
    }
    const demographicChanges = Array.from(changed).some(key => key !== 'balance' && key !== 'lastVisitJalali' && key !== 'isActive');
    if (demographicChanges && !session.permissions.includes('edit_patients') && session.role !== 'manager') {
      throw new Error('برای ویرایش پرونده بیمار مجوز لازم را ندارید.');
    }
    return candidate;
  });
  for (const patient of existing) {
    if (!incomingIds.has(patient.id) && !session.permissions.includes('delete_patients') && session.role !== 'manager') throw new Error('برای حذف پرونده بیمار مجوز لازم را ندارید.');
  }
  return JSON.stringify(normalized);
}

function parseRecordArray(value, label) {
  return parsePatientArray(value, label);
}
function sanitizeTreatmentList(raw, session) {
  const treatments = parseRecordArray(raw, 'فهرست درمان‌های ذخیره‌شده');
  const permissions = new Set(session?.permissions || []);
  const canViewFinancials = session?.role === 'manager' ||
    permissions.has('view_financial_balance') || permissions.has('view_accounting');
  if (canViewFinancials) return JSON.stringify(treatments);
  return JSON.stringify(treatments.map(treatment => ({
    ...treatment,
    grossAmount: 0,
    insuranceShare: 0,
    patientShare: 0,
    discount: 0,
    discountReason: undefined,
    netPayable: 0,
    isFullySettled: undefined,
  })));
}
function sanitizeStaffList(raw, session) {
  const staff = parseRecordArray(raw, 'فهرست پرسنل ذخیره‌شده');
  const permissions = new Set(session?.permissions || []);
  const manager = session?.role === 'manager';
  const canViewPayroll = manager || permissions.has('manage_staff') || permissions.has('settle_doctors');
  const canViewNationalId = manager || permissions.has('view_national_id');
  const canManageStaff = manager || permissions.has('manage_staff');
  return JSON.stringify(staff.map(member => ({
    ...member,
    nationalId: canViewNationalId ? member.nationalId : '',
    notes: canManageStaff ? member.notes : undefined,
    payModel: canViewPayroll ? member.payModel : 'fixed',
    baseRate: canViewPayroll ? member.baseRate : 0,
    overtimeRate: canViewPayroll ? member.overtimeRate : undefined,
    doctorCommissionRate: canViewPayroll ? member.doctorCommissionRate : undefined,
    bankInfo: canViewPayroll ? member.bankInfo : undefined,
  })));
}
function sanitizeClaimList(raw, session) {
  const claims = parseRecordArray(raw, 'فهرست اسناد بیمه ذخیره‌شده');
  const permissions = new Set(session?.permissions || []);
  const manager = session?.role === 'manager';
  const canViewNationalId = manager || permissions.has('view_national_id');
  const canViewPatientContact = manager || permissions.has('view_patients') || permissions.has('view_appointments');
  return JSON.stringify(claims.map(claim => ({
    ...claim,
    patientNationalId: canViewNationalId ? claim.patientNationalId : undefined,
    patientPhone: canViewPatientContact ? claim.patientPhone : undefined,
  })));
}
function recordMap(records, label) {
  const map = new Map();
  for (const record of records) {
    if (!record || typeof record.id !== 'string' || !record.id || map.has(record.id)) throw new Error('شناسه یکی از سوابق ' + label + ' معتبر یا یکتا نیست.');
    map.set(record.id, record);
  }
  return map;
}
function mergeAppointments(existingRaw, incomingRaw, session) {
  const existing = parseRecordArray(existingRaw, 'نوبت‌های ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'نوبت‌های ارسالی');
  const before = recordMap(existing, 'نوبت');
  const after = recordMap(incoming, 'نوبت');
  for (const [id, next] of after) {
    const previous = before.get(id);
    if (!previous) {
      if (!session.permissions.includes('create_appointments') && session.role !== 'manager') throw new Error('برای ثبت نوبت مجوز لازم را ندارید.');
      continue;
    }
    if (JSON.stringify(stable(previous)) === JSON.stringify(stable(next))) continue;
    const changed = new Set([...Object.keys(previous), ...Object.keys(next)].filter(key =>
      JSON.stringify(stable(previous[key])) !== JSON.stringify(stable(next[key]))
    ));
    const cancellationOnly = next.status === 'cancelled' && previous.status !== 'cancelled' &&
      Array.from(changed).every(key => key === 'status' || key === 'cancelReason');
    const required = cancellationOnly ? 'cancel_appointments' : 'edit_appointments';
    if (!session.permissions.includes(required) && session.role !== 'manager') throw new Error(cancellationOnly
      ? 'برای لغو نوبت مجوز لازم را ندارید.' : 'برای ویرایش نوبت مجوز لازم را ندارید.');
  }
  for (const id of before.keys()) if (!after.has(id)) throw new Error('حذف مستقیم نوبت مجاز نیست؛ از لغو نوبت استفاده کنید.');
  return JSON.stringify(incoming);
}
function mergeTreatments(existingRaw, incomingRaw, session) {
  const existing = parseRecordArray(existingRaw, 'درمان‌های ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'درمان‌های ارسالی');
  const before = recordMap(existing, 'درمان');
  const after = recordMap(incoming, 'درمان');
  for (const [id, next] of after) {
    const previous = before.get(id);
    if (!previous) {
      if (!session.permissions.includes('create_treatments') && session.role !== 'manager') throw new Error('برای ثبت درمان مجوز لازم را ندارید.');
    } else if (JSON.stringify(stable(previous)) !== JSON.stringify(stable(next)) &&
      !session.permissions.includes('edit_treatments') && session.role !== 'manager') {
      throw new Error('برای ویرایش درمان مجوز لازم را ندارید.');
    }
  }
  for (const id of before.keys()) if (!after.has(id)) throw new Error('حذف مستقیم سابقه درمان مجاز نیست.');
  return JSON.stringify(incoming);
}
function mergePayments(existingRaw, incomingRaw, session) {
  const existing = parseRecordArray(existingRaw, 'پرداخت‌های ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'پرداخت‌های ارسالی');
  const before = recordMap(existing, 'پرداخت');
  const after = recordMap(incoming, 'پرداخت');
  for (const [id, previous] of before) {
    const next = after.get(id);
    if (!next) throw new Error('حذف رسید پرداخت مجاز نیست؛ اصلاحات مالی باید با سند معکوس ثبت شوند.');
    if (JSON.stringify(stable(previous)) !== JSON.stringify(stable(next))) throw new Error('ویرایش رسید ثبت‌شده مجاز نیست؛ اصلاحات مالی باید با سند معکوس ثبت شوند.');
  }
  for (const id of after.keys()) if (!before.has(id) &&
    !session.permissions.includes('create_payments') && session.role !== 'manager') {
    throw new Error('برای ثبت دریافت وجه مجوز لازم را ندارید.');
  }
  return JSON.stringify(incoming);
}

function mergeClaims(existingRaw, incomingRaw) {
  const existing = parseRecordArray(existingRaw, 'اسناد بیمه ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'اسناد بیمه ارسالی');
  const before = recordMap(existing, 'سند بیمه');
  const after = recordMap(incoming, 'سند بیمه');
  for (const id of before.keys()) {
    if (!after.has(id)) throw new Error('حذف فیزیکی سند بیمه مجاز نیست؛ وضعیت آن باید با سابقه قابل پیگیری اصلاح شود.');
  }
  return JSON.stringify(incoming);
}

function mergeAppendOnlyRecords(existingRaw, incomingRaw, label, errorMessage) {
  const existing = parseRecordArray(existingRaw, label + ' ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, label + ' ارسالی');
  const before = recordMap(existing, label);
  const after = recordMap(incoming, label);
  for (const [id, previous] of before) {
    const next = after.get(id);
    if (!next) throw new Error('حذف ' + errorMessage + ' مجاز نیست؛ اصلاح باید با سند معکوس ثبت شود.');
    if (JSON.stringify(stable(previous)) !== JSON.stringify(stable(next))) {
      throw new Error('ویرایش ' + errorMessage + ' ثبت‌شده مجاز نیست؛ اصلاح باید با سند معکوس ثبت شود.');
    }
  }
  return JSON.stringify(incoming);
}

function mergeInsuranceReceipts(existingRaw, incomingRaw) {
  return mergeAppendOnlyRecords(existingRaw, incomingRaw, 'رسید بیمه', 'رسید بیمه');
}

function mergeDoctorCommissionPayments(existingRaw, incomingRaw) {
  return mergeAppendOnlyRecords(existingRaw, incomingRaw, 'تسویه پزشک', 'سند تسویه پزشک');
}

module.exports = { sanitizePatientList, sanitizeTreatmentList, sanitizeStaffList, sanitizeClaimList, mergePatientUpdates, mergeAppointments, mergeTreatments, mergePayments, mergeClaims, mergeInsuranceReceipts, mergeDoctorCommissionPayments };
