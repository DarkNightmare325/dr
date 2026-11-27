'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const permissionRegistry = require('../shared/permission-registry.json');
const { createWorkDaySnapshotFromRecords, authorizeWorkDayUpdate, getDeletedInstallmentReceiptDeltas, getPatientInstallmentAccess, sanitizePatientList, sanitizeAppointmentList, sanitizeTreatmentList, sanitizePaymentList, sanitizeInsuranceReceiptList, sanitizeInstallmentPlanList, sanitizeInsurerList, sanitizeRestrictedInstallmentPlans, mergeInstallmentPlanUpdates, getInstallmentBalanceDeltas, mergeRestrictedInstallmentPlanUpdates, getRestrictedInstallmentBalanceDeltas, getRestrictedInstallmentPaymentDeltas, mergeTreatments, validateReferralInsuranceCapTreatmentUpdates, calculatePatientBalanceDeltas, validateRestrictedInstallmentReceipts, assertSingleInstallmentWriteAllowed, createTreatmentFinancialAuditEvents, createFinancialAuditEvents, prepareTreatmentUpdateWithAudit, appendSafeAuditUpdates, mergeSafeAuditUpdates, sanitizeStaffList, sanitizeShiftList, sanitizeClaimList, sanitizeTariffList, mergePatientUpdates, mergeAppointments, mergePayments, mergeStaffUpdates, getCurrentJalaliDateTehran, canReadTreatmentHistory, mergeClaims, validateInsuranceClaimReceipts, mergeInsuranceReceipts, mergeExpenses, mergeInsurers, mergeTariffs, mergeDoctorCommissionPayments, mergeInventoryUpdates } = require('./storage-authorization.cjs');
test('workday closure snapshot is computed from persisted records, not renderer-supplied totals', () => {
  const today = '1405/08/29';
  const snapshot = createWorkDaySnapshotFromRecords({
    appointments: [
      { dateJalali: today, isDeleted: false },
      { dateJalali: today, isDeleted: true },
      { dateJalali: '1405/08/28', isDeleted: false },
    ],
    treatments: [
      { dateJalali: today, serviceRole: 'performed' },
      { dateJalali: today, serviceRole: 'insurance_claim' },
      { dateJalali: '1405/08/28', serviceRole: 'performed' },
    ],
    payments: [
      { dateJalali: today, cashAmount: 100, cardAmount: 200, netAmount: 300 },
      { dateJalali: '1405/08/28', cashAmount: 900, cardAmount: 900, netAmount: 1800 },
    ],
    insurance_receipts: [{ dateJalali: today, amount: 400 }],
    expenses: [{ dateJalali: today, amount: 50 }],
    inventory_tx: [{ dateJalali: today }, { dateJalali: today }],
  }, today);
  assert.deepEqual(snapshot, {
    appointmentsCount: 1,
    treatmentsCount: 1,
    grossRevenue: 700,
    insuranceCollected: 400,
    cashCollected: 100,
    posCollected: 200,
    expensesTotal: 50,
    inventoryChanges: 2,
  });
  assert.throws(() => createWorkDaySnapshotFromRecords({
    appointments: [], treatments: [],
    payments: [{ dateJalali: today, cashAmount: -1, cardAmount: 0, netAmount: 0 }],
    insurance_receipts: [], expenses: [], inventory_tx: [],
  }, today), /مبلغ نامعتبر/);
});

test('workday writes enforce close and reopen grants at the Main-process authorization boundary', () => {
  const today = '1405/08/29';
  const snapshot = {
    appointmentsCount: 2, treatmentsCount: 3, grossRevenue: 9000, insuranceCollected: 1000,
    cashCollected: 4000, posCollected: 5000, expensesTotal: 500, inventoryChanges: 1,
  };
  const emptySnapshot = {
    appointmentsCount: 0, treatmentsCount: 0, grossRevenue: 0, insuranceCollected: 0,
    cashCollected: 0, posCollected: 0, expensesTotal: 0, inventoryChanges: 0,
  };
  const open = { dateJalali: today, isOpen: true, openedAtJalali: today + ' - 08:00', snapshot: emptySnapshot };
  const closed = { ...open, isOpen: false, closedAtJalali: today + ' - 18:00', closedBy: 'Operator', snapshot };

  assert.throws(() => authorizeWorkDayUpdate(open, closed, {
    role: 'receptionist', permissions: ['close_workday'],
  }, today), /مجوز مستقل بستن روز/);
  assert.deepEqual(JSON.parse(authorizeWorkDayUpdate(open, closed, {
    role: 'receptionist', permissions: ['close_workday', 'view_accounting'],
  }, today)).snapshot, snapshot);

  const reopenAttempt = { ...closed, isOpen: true, closedAtJalali: undefined, reopenReason: 'Correction', reopenedBy: 'Operator' };
  assert.throws(() => authorizeWorkDayUpdate(closed, reopenAttempt, {
    role: 'receptionist', permissions: ['close_workday', 'view_accounting'],
  }, today), /بازگشایی روز کاری/);
  const reopened = JSON.parse(authorizeWorkDayUpdate(closed, {
    ...reopenAttempt, reopenReason: 'اصلاح ثبت اشتباه',
  }, {
    role: 'receptionist', permissions: ['reopen_workday'],
  }, today));
  assert.equal(reopened.isOpen, true);
  assert.equal(reopened.snapshot.grossRevenue, snapshot.grossRevenue);
  assert.equal(reopened.reopenReason, 'اصلاح ثبت اشتباه');

  const forgedSnapshot = { ...open, snapshot: { ...emptySnapshot, grossRevenue: 999999 } };
  assert.deepEqual(JSON.parse(authorizeWorkDayUpdate(open, forgedSnapshot, {
    role: 'receptionist', permissions: ['close_workday', 'view_accounting'],
  }, today)).snapshot, emptySnapshot);
  assert.throws(() => authorizeWorkDayUpdate(open, {
    ...closed, snapshot: { ...snapshot, cashCollected: -1 },
  }, { role: 'receptionist', permissions: ['close_workday', 'view_accounting'] }, today), /گزارش مالی/);
});

test('workday date rollover opens a fresh day without carrying a prior closure snapshot', () => {
  const today = '1405/08/29';
  const old = { dateJalali: '1405/08/28', isOpen: false, closedAtJalali: '1405/08/28 - 18:00',
    closedBy: 'Operator', snapshot: { appointmentsCount: 9, treatmentsCount: 9, grossRevenue: 99,
      insuranceCollected: 0, cashCollected: 99, posCollected: 0, expensesTotal: 0, inventoryChanges: 0 } };
  const next = { dateJalali: today, isOpen: true, openedAtJalali: today + ' - 08:00', snapshot: old.snapshot };
  const result = JSON.parse(authorizeWorkDayUpdate(old, next, {
    role: 'receptionist', permissions: ['close_workday'],
  }, today));
  assert.equal(result.isOpen, true);
  assert.equal(result.dateJalali, today);
  assert.equal(result.snapshot.grossRevenue, 0);
  assert.equal(result.closedAtJalali, undefined);
});

test('patient-scoped installment access includes treatment users and plan creators without exposing all plans', () => {
  assert.deepEqual(getPatientInstallmentAccess({
    role: 'doctor', permissions: ['view_treatments', 'pay_installments'],
  }), { canViewAll: false, canViewRestricted: true });
  assert.deepEqual(getPatientInstallmentAccess({
    role: 'receptionist', permissions: ['view_treatments', 'create_installment_plans'],
  }), { canViewAll: false, canViewRestricted: true });
  assert.deepEqual(getPatientInstallmentAccess({
    role: 'accountant', permissions: ['view_accounting', 'view_patient_installments'],
  }), { canViewAll: false, canViewRestricted: true });
  assert.deepEqual(getPatientInstallmentAccess({
    role: 'receptionist', permissions: ['create_appointments', 'pay_installments'],
  }), { canViewAll: false, canViewRestricted: true });
  assert.deepEqual(getPatientInstallmentAccess({
    role: 'accountant', permissions: ['view_accounting'],
  }), { canViewAll: false, canViewRestricted: false });
  assert.deepEqual(getPatientInstallmentAccess({
    role: 'assistant', permissions: ['view_reports'],
  }), { canViewAll: false, canViewRestricted: false });
  assert.deepEqual(getPatientInstallmentAccess({
    role: 'doctor', permissions: ['view_treatments'],
  }), { canViewAll: false, canViewRestricted: false });
  assert.deepEqual(getPatientInstallmentAccess({
    role: 'manager', permissions: [],
  }), { canViewAll: true, canViewRestricted: false });
  assert.deepEqual(getPatientInstallmentAccess({
    role: 'accountant', permissions: ['view_installments'],
  }), { canViewAll: true, canViewRestricted: false });
});

const patient = (overrides = {}) => ({ id: 'p-1', fileNumber: 1, nationalId: '1234567890', firstName: 'A', lastName: 'B', balance: 0, isActive: true, ...overrides });
test('staff linked to any user account cannot be deleted from storage', () => {
  const staff = [{ id: 'staff-1', fullName: 'Staff', role: 'assistant', status: 'inactive', nationalId: '1234567890', phone: '09120000000', payModel: 'fixed', baseRate: 0, startDateJalali: '1405/01/01' }];
  const users = [{ id: 'user-1', staffId: 'staff-1', role: 'assistant', isActive: false }];
  assert.throws(() => mergeStaffUpdates(staff, [], { role: 'manager', permissions: [] }, users), /پرسنل متصل به حساب کاربری قابل حذف نیست/);
});

test('active staff linked to an active user cannot be deactivated through storage IPC', () => {
  const existing = [{ id: 'staff-1', fullName: 'Staff', role: 'assistant', status: 'active', nationalId: '1234567890', phone: '09120000000', payModel: 'fixed', baseRate: 0, startDateJalali: '1405/01/01' }];
  const users = [{ id: 'user-1', staffId: 'staff-1', role: 'assistant', isActive: true }];
  assert.throws(() => mergeStaffUpdates(existing, [{ ...existing[0], status: 'inactive' }], {
    role: 'manager', permissions: [],
  }, users), /ابتدا حساب ورود پرسنل را غیرفعال کنید/);
});

test('patient archive uses the delete permission while physical record removal remains prohibited', () => {
  const original = [patient({ balance: 0, installmentBalance: 0, isActive: true })];
  assert.throws(
    () => mergePatientUpdates(original, [], { role: 'manager', permissions: [] }),
    /حذف کامل پرونده بیمار/,
  );
  const archivedByManager = JSON.parse(mergePatientUpdates(
    original, [patient({ balance: 0, installmentBalance: 0, isActive: false })],
    { role: 'manager', permissions: [] },
  ));
  assert.equal(archivedByManager[0].isActive, false);
  const archivedByOperator = JSON.parse(mergePatientUpdates(
    original, [patient({ balance: 0, installmentBalance: 0, isActive: false })],
    { role: 'assistant', permissions: ['delete_patients'] },
  ));
  assert.equal(archivedByOperator[0].isActive, false);
  assert.throws(
    () => mergePatientUpdates(original, [patient({ isActive: false })],
      { role: 'assistant', permissions: ['edit_patients'] }),
    /مجوز مستقل/,
  );
  assert.throws(
    () => mergePatientUpdates(original, [patient({ isActive: false, firstName: 'Changed' })],
      { role: 'assistant', permissions: ['delete_patients'] }),
    /بایگانی پرونده باید به‌تنهایی/,
  );
  assert.equal(JSON.parse(mergePatientUpdates(original, [patient({ lastName: 'Updated' })], {
    role: 'manager', permissions: [],
  }))[0].lastName, 'Updated');
});

test('patient record National ID is visible only after page entry, record opening and its field grant', () => {
  const base = ['access_patients_page', 'view_patients', 'open_patient_record'];
  const result = JSON.parse(sanitizePatientList(JSON.stringify([patient()]), { role: 'doctor', permissions: [...base] }));
  assert.equal(result[0].nationalId, '');
  const permitted = JSON.parse(sanitizePatientList(JSON.stringify([patient()]), { role: 'doctor', permissions: [...base, 'view_national_id'] }));
  assert.equal(permitted[0].nationalId, '1234567890');
  assert.deepEqual(JSON.parse(sanitizePatientList(JSON.stringify([patient()]), { role: 'doctor', permissions: ['view_national_id'] })), []);
});

test('receptionist patient-directory permission returns all patient files without a search term', () => {
  const records = [
    patient({ id: 'p-reception-a', fileNumber: 31 }),
    patient({ id: 'p-reception-b', fileNumber: 32, firstName: 'Second' }),
  ];
  const rows = JSON.parse(sanitizePatientList(records, {
    role: 'receptionist', permissions: ['access_patients_page', 'view_patients', 'view_patient_list'],
  }));
  assert.deepEqual(rows.map(row => row.fileNumber), [31, 32]);
});

test('insurance approval and receipt permissions do not grant patient-directory or patient-scoped installment access', () => {
  const records = [patient()];
  for (const permission of ['approve_insurance', 'receive_insurance_payments']) {
    assert.deepEqual(JSON.parse(sanitizePatientList(records, {
      role: 'insurance_manager', permissions: [permission],
    })), []);
    assert.deepEqual(getPatientInstallmentAccess({
      role: 'insurance_manager', permissions: [permission],
    }), { canViewAll: false, canViewRestricted: false });
  }

  assert.deepEqual(getPatientInstallmentAccess({
    role: 'insurance_manager', permissions: ['view_patient_installments'],
  }), { canViewAll: false, canViewRestricted: true });
  assert.equal(JSON.parse(sanitizePatientList(records, {
    role: 'insurance_manager', permissions: ['submit_insurance_claims'],
  })).length, 0);
});

test('accounting permissions do not expose the Patients page record collection', () => {
  const record = patient({ balance: 500000, mobile: '09120000000', address: 'Private address' });
  assert.deepEqual(JSON.parse(sanitizePatientList([record], {
    role: 'accountant', permissions: ['view_accounting', 'view_payments'],
  })), []);
  assert.deepEqual(JSON.parse(sanitizePatientList([record], {
    role: 'accountant', permissions: ['view_accounting', 'view_payments', 'view_national_id'],
  })), []);
});

test('selected patient records expose only sections granted beneath the opened-record parent', () => {
  const source = patient({
    fatherName: 'Father',
    drugAllergies: 'Allergy',
    notes: 'Clinical note',
  });
  const base = ['access_patients_page', 'view_patients', 'open_patient_record'];
  const [patientViewer] = JSON.parse(sanitizePatientList([source], {
    role: 'doctor', permissions: [...base],
  }));
  const [treatmentViewer] = JSON.parse(sanitizePatientList([source], {
    role: 'doctor', permissions: [...base, 'view_treatments', 'view_patient_medical_history'],
  }));
  assert.equal(patientViewer.fatherName, 'Father');
  assert.equal(patientViewer.drugAllergies, undefined);
  assert.equal(treatmentViewer.drugAllergies, 'Allergy');
  assert.equal(treatmentViewer.notes, 'Clinical note');
  assert.equal(patientViewer.balance, 0);
  assert.equal(treatmentViewer.nationalId, '');
});

test('treatment creation receives only a patient-selection projection, not the patient record', () => {
  const source = patient({
    balance: 800000,
    drugAllergies: 'Allergy',
    chronicDiseases: 'Condition',
    currentMedications: 'Medication',
    imagingHandedToReception: true,
    notes: 'Private clinical note',
    nationalId: '1234567890',
    mobile: '09120000000',
    insuranceNumber: 'INS-PRIVATE',
    insuranceExpiry: '1406/01/01',
    referralLetters: [
      { id: 'ref-old', insurerId: 'ins-old', number: 'R-OLD', dateJalali: '1405/01/01', franchisePercent: 35, insuranceCapAmount: 900000 },
      { id: 'ref-new', insurerId: 'ins-new', insurerName: 'Insurer', number: 'R-NEW', dateJalali: '1405/08/29', franchisePercent: 30, insuranceCapAmount: 1500000 },
    ],
  });
  const [selected] = JSON.parse(sanitizePatientList([source], {
    role: 'doctor', permissions: ['access_treatments_page', 'create_treatments'],
  }));
  assert.equal(selected.id, source.id);
  assert.equal(selected.fileNumber, source.fileNumber);
  assert.equal(selected.firstName, source.firstName);
  assert.equal(selected.lastName, source.lastName);
  assert.equal(selected.primaryDoctorId, source.primaryDoctorId);
  assert.equal(selected.primaryDoctorName, source.primaryDoctorName);
  assert.equal(selected.isActive, true);
  assert.deepEqual(selected.referralLetters, [{
    id: 'ref-new', insurerId: 'ins-new', insurerName: 'Insurer',
    number: 'R-NEW', dateJalali: '1405/08/29', franchisePercent: 30,
    insuranceCapAmount: 1500000,
  }]);
  for (const field of [
    'nationalId', 'mobile', 'phone', 'address', 'insuranceNumber', 'insuranceExpiry',
    'balance', 'installmentBalance', 'drugAllergies', 'chronicDiseases',
    'currentMedications', 'imagingHandedToReception', 'notes', 'dentalChart',
  ]) assert.equal(selected[field], undefined, field + ' must not be sent to the treatment creator');
  assert.deepEqual(JSON.parse(sanitizePatientList([source], {
    role: 'doctor', permissions: ['access_treatments_page'],
  })), []);
  assert.deepEqual(JSON.parse(sanitizePatientList([source], {
    role: 'doctor', permissions: ['view_treatments'],
  })), []);
});

test('patient list and search grants receive directory columns but not selected-record section details', () => {
  const record = patient({
    firstName: 'Directory', lastName: 'Only', mobile: '09120000000',
    phone: '02100000000', fatherName: 'Private Father',
    birthDateJalali: '1370/01/01', address: 'Private address',
    drugAllergies: 'Private allergy', chronicDiseases: 'Private condition',
    currentMedications: 'Private medication', notes: 'Private note',
    referralLetters: [{ id: 'private-referral', number: 'R-1' }],
    balance: 950000, installmentBalance: 250000,
  });
  const permissions = ['access_patients_page', 'view_patients', 'view_patient_search', 'view_patient_list'];
  const [directoryOnly] = JSON.parse(sanitizePatientList([record], {
    role: 'receptionist', permissions,
  }));

  assert.equal(directoryOnly.fileNumber, record.fileNumber);
  assert.equal(directoryOnly.firstName, 'Directory');
  assert.equal(directoryOnly.lastName, 'Only');
  assert.equal(directoryOnly.mobile, '09120000000');
  assert.equal(directoryOnly.primaryDoctorName, record.primaryDoctorName);
  assert.equal(directoryOnly.isActive, true);
  assert.equal(directoryOnly.nationalId, '');
  for (const field of [
    'phone', 'fatherName', 'birthDateJalali', 'address',
    'drugAllergies', 'chronicDiseases', 'currentMedications', 'notes',
    'referralLetters', 'balance', 'installmentBalance',
  ]) assert.equal(directoryOnly[field], undefined, field + ' must stay out of a directory-only projection');

  const [openedRecord] = JSON.parse(sanitizePatientList([record], {
    role: 'receptionist', permissions: [...permissions, 'open_patient_record'],
  }));
  assert.equal(openedRecord.fatherName, 'Private Father');
  assert.equal(openedRecord.drugAllergies, undefined);
  assert.equal(openedRecord.referralLetters, undefined);
  assert.equal(openedRecord.balance, 0);
});

test('patient list IPC redacts financial, insurance, and clinical fields without their permissions', () => {
  const record = patient({
    balance: 725000,
    fatherName: 'Father',
    birthDateJalali: '1370/01/01',
    gender: 'female',
    phone: '02100000000',
    mobile: '09120000000',
    address: 'Private address',
    job: 'Private job',
    education: 'Private education',
    maritalStatus: 'married',
    acquaintance: 'Private source',
    referrer: 'Private referrer',
    insuranceType: 'Private insurer',
    insuranceNumber: 'INS-123',
    insuranceExpiry: '1406/01/01',
    drugAllergies: 'Private allergy',
    chronicDiseases: 'Private condition',
    currentMedications: 'Private medication',
    imagingHandedToReception: true,
    notes: 'Private clinical note',
  });
  const [result] = JSON.parse(sanitizePatientList([record], {
    role: 'assistant',
    permissions: ['access_patients_page', 'view_patients', 'open_patient_record'],
  }));

  assert.equal(result.firstName, 'A');
  assert.equal(result.nationalId, '');
  assert.equal(result.balance, 0);
  assert.equal(result.insuranceType, undefined);
  assert.equal(result.insuranceNumber, undefined);
  assert.equal(result.drugAllergies, undefined);
  assert.equal(result.chronicDiseases, undefined);
  assert.equal(result.currentMedications, undefined);
  assert.equal(result.notes, undefined);
  assert.equal(result.address, 'Private address');
});

test('financial permission exposes only the patient balance, not unrelated private fields', () => {
  const record = patient({
    balance: 420000,
    nationalId: '1234567890',
    insuranceNumber: 'INS-456',
    drugAllergies: 'Allergy',
  });
  assert.deepEqual(JSON.parse(sanitizePatientList([record], {
    role: 'accountant',
    permissions: ['view_financial_balance'],
  })), []);
});

test('insurance and treatment permissions reveal only their respective patient fields', () => {
  const [result] = JSON.parse(sanitizePatientList([patient({
    insuranceType: 'Insurer',
    insuranceNumber: 'INS-789',
    drugAllergies: 'Allergy',
    notes: 'Clinical note',
    balance: 900,
  })], {
    role: 'doctor',
    permissions: ['access_patients_page', 'view_patients', 'open_patient_record', 'view_insurance', 'view_treatments', 'view_patient_medical_history'],
  }));

  assert.equal(result.insuranceType, 'Insurer');
  assert.equal(result.insuranceNumber, 'INS-789');
  assert.equal(result.drugAllergies, 'Allergy');
  assert.equal(result.notes, 'Clinical note');
  assert.equal(result.balance, 0);
});

test('appointment permissions alone do not open the Patients page record collection', () => {
  const record = patient({
    phone: '02100000000',
    mobile: '09120000000',
    address: 'Private address',
    job: 'Private job',
    balance: 500,
  });
  assert.deepEqual(JSON.parse(sanitizePatientList([record], {
    role: 'receptionist',
    permissions: ['view_appointments'],
  })), []);
});

test('manager retains full patient record visibility', () => {
  const source = patient({
    balance: 123,
    insuranceNumber: 'INS-999',
    drugAllergies: 'Allergy',
  });
  const [result] = JSON.parse(sanitizePatientList([source], { role: 'manager', permissions: [] }));
  assert.deepEqual(result, source);
});
test('patient writes preserve hidden national identifiers on unrelated edits', () => {
  const result = JSON.parse(mergePatientUpdates([patient()], [patient({ firstName: 'Updated', nationalId: '' })], { role: 'doctor', permissions: ['access_patients_page', 'view_patients', 'open_patient_record', 'edit_patients'] }));
  assert.equal(result[0].nationalId, '1234567890');
  assert.equal(result[0].firstName, 'Updated');
});
test('Main-process patient updates preserve insurance and clinical fields without their read grants', () => {
  const original = [patient({
    insuranceNumber: 'INS-PRIVATE',
    insuranceExpiry: '1406/01/01',
    referralLetters: [{ id: 'ref-1', insurerId: 'ins-1', number: 'R-1' }],
    drugAllergies: 'Penicillin',
    chronicDiseases: 'Private condition',
    currentMedications: 'Private medication',
    imagingHandedToReception: true,
    notes: 'Private clinical notes',
  })];

  const attemptedTampering = [patient({
    firstName: 'Updated',
    insuranceNumber: 'INS-FORGED',
    insuranceExpiry: '1390/01/01',
    drugAllergies: 'None',
    chronicDiseases: '',
    currentMedications: '',
    imagingHandedToReception: false,
    notes: 'Forged notes',
  })];
  const [result] = JSON.parse(mergePatientUpdates(original, attemptedTampering, {
    role: 'receptionist',
    permissions: ['access_patients_page', 'view_patients', 'open_patient_record', 'edit_patients'],
  }));

  assert.equal(result.firstName, 'Updated');
  assert.equal(result.insuranceNumber, 'INS-PRIVATE');
  assert.equal(result.insuranceExpiry, '1406/01/01');
  assert.deepEqual(result.referralLetters, original[0].referralLetters);
  assert.equal(result.drugAllergies, 'Penicillin');
  assert.equal(result.chronicDiseases, 'Private condition');
  assert.equal(result.currentMedications, 'Private medication');
  assert.equal(result.imagingHandedToReception, true);
  assert.equal(result.notes, 'Private clinical notes');
});

test('Main-process patient updates allow protected field edits only with explicit field grants', () => {
  const original = [patient({
    insuranceNumber: 'INS-OLD',
    drugAllergies: 'Old allergy',
  })];
  const [result] = JSON.parse(mergePatientUpdates(original, [patient({
    firstName: 'Updated',
    insuranceNumber: 'INS-NEW',
    drugAllergies: 'New allergy',
  })], {
    role: 'doctor',
    permissions: ['access_patients_page', 'view_patients', 'open_patient_record', 'edit_patients', 'view_treatments', 'view_insurance', 'view_patient_medical_history', 'edit_patient_medical_history'],
  }));
  assert.equal(result.insuranceNumber, 'INS-NEW');
  assert.equal(result.drugAllergies, 'New allergy');
});

test('new patient creation cannot inject referral letters through insurer-view permission', () => {
  const incoming = [patient({
    id: 'new-referral-patient',
    referralLetters: [{ id: 'forged-ref', insurerId: 'ins-1', insurerName: 'Insurer', number: 'R-99' }],
  })];
  const created = JSON.parse(mergePatientUpdates([], incoming, {
    role: 'receptionist', permissions: ['create_patients', 'view_insurance'],
  }, undefined, undefined, undefined, [{ id: 'ins-1', name: 'Insurer', isActive: true }]));
  assert.equal(created.length, 1);
  assert.equal(created[0].referralLetters, undefined);
});

test('referral create, edit and delete each work without the referral view grant', () => {
  const original = [patient({ referralLetters: [{ id: 'ref-1', insurerId: 'ins-1', insurerName: 'Insurer', number: 'R-1', dateJalali: '1405/08/01', franchisePercent: 20, insuranceCapAmount: 1000000, createdAtJalali: '1405/08/01' }] })];
  const appended = { id: 'ref-2', insurerId: 'ins-1', insurerName: 'Insurer', number: 'R-2', dateJalali: '1405/08/20', franchisePercent: 15, insuranceCapAmount: 2000000, createdAtJalali: '1405/08/20' };
  const insurers = [{ id: 'ins-1', name: 'Insurer', isActive: true }];
  const record = ['access_patients_page', 'open_patient_record'];

  const created = JSON.parse(mergePatientUpdates(original, [patient({
    referralLetters: [...original[0].referralLetters, appended],
  })], { role: 'receptionist', permissions: [...record, 'create_referral_letters'] },
  undefined, undefined, undefined, insurers));
  assert.equal(created[0].referralLetters.length, 2);

  assert.throws(() => mergePatientUpdates(original, [patient({
    referralLetters: [...original[0].referralLetters, appended],
  })], { role: 'receptionist', permissions: record },
  undefined, undefined, undefined, insurers), /ثبت معرفی‌نامه/);

  assert.throws(() => mergePatientUpdates(original, [patient({
    referralLetters: [...original[0].referralLetters, { ...appended, insurerId: 'unknown-insurer' }],
  })], { role: 'receptionist', permissions: [...record, 'create_referral_letters'] },
  undefined, undefined, undefined, insurers), /مشخصات معرفی‌نامه جدید معتبر نیست/);

  const edited = { ...original[0].referralLetters[0], franchisePercent: 10 };
  const updated = JSON.parse(mergePatientUpdates(original, [patient({ referralLetters: [edited] })], {
    role: 'receptionist', permissions: [...record, 'edit_referral_letters'],
  }));
  assert.equal(updated[0].referralLetters[0].franchisePercent, 10);
  assert.throws(() => mergePatientUpdates(original, [patient({ referralLetters: [edited] })], {
    role: 'receptionist', permissions: record,
  }), /ویرایش معرفی‌نامه/);

  const deleted = JSON.parse(mergePatientUpdates(original, [patient({ referralLetters: [] })], {
    role: 'receptionist', permissions: [...record, 'delete_referral_letters'],
  }));
  assert.deepEqual(deleted[0].referralLetters, []);
  assert.throws(() => mergePatientUpdates(original, [patient({ referralLetters: [] })], {
    role: 'receptionist', permissions: [...record, 'edit_referral_letters'],
  }), /حذف معرفی‌نامه/);
});


test('new patient records cannot inject insurance or clinical fields without explicit grants', () => {
  const [result] = JSON.parse(mergePatientUpdates([], [patient({
    insuranceNumber: 'INS-FORGED',
    insuranceExpiry: '1406/01/01',
    referralLetters: [{ id: 'ref-forged' }],
    drugAllergies: 'Allergy',
    chronicDiseases: 'Condition',
    currentMedications: 'Medication',
    imagingHandedToReception: true,
    notes: 'Private notes',
  })], {
    role: 'receptionist',
    permissions: ['create_patients'],
  }));
  assert.equal(result.insuranceNumber, undefined);
  assert.equal(result.insuranceExpiry, undefined);
  assert.equal(result.referralLetters, undefined);
  assert.equal(result.drugAllergies, undefined);
  assert.equal(result.chronicDiseases, undefined);
  assert.equal(result.currentMedications, undefined);
  assert.equal(result.imagingHandedToReception, undefined);
  assert.equal(result.notes, undefined);
});

test('create-only permission cannot edit or delete existing patient records', () => {
  assert.throws(() => mergePatientUpdates([patient()], [patient({ lastName: 'Tampered' })], { role: 'assistant', permissions: ['create_patients'] }), /ویرایش پرونده/);
  assert.throws(() => mergePatientUpdates([patient()], [], { role: 'assistant', permissions: ['create_patients'] }), /حذف.*پرونده/);
});
test('patient records cannot be deleted even by managers or users with legacy delete grants', () => {
  const original = [patient(), patient({ id: 'p-2', fileNumber: 2, nationalId: '9876543210' })];
  for (const session of [
    { role: 'manager', permissions: [] },
    { role: 'assistant', permissions: ['delete_patients'] },
  ]) {
    assert.throws(() => mergePatientUpdates(original, [original[0]], session), /حذف کامل پرونده/);
    assert.throws(() => mergePatientUpdates(original, [], session), /حذف کامل پرونده/);
  }
});

test('new patient records cannot be created in an inactive or soft-deleted state', () => {
  for (const session of [
    { role: 'manager', permissions: [] },
    { role: 'assistant', permissions: ['create_patients'] },
  ]) {
    assert.throws(() => mergePatientUpdates([], [patient({ isActive: false })], session), /پرونده جدید باید فعال ایجاد شود/);
  }
});

test('patient archive is a standalone delete operation and cannot be combined with edits or used to reactivate records', () => {
  const original = [patient({ isActive: true })];
  assert.throws(() => mergePatientUpdates(original, [patient({ isActive: false })], {
    role: 'assistant', permissions: ['edit_patients'],
  }), /مجوز مستقل/);
  assert.throws(() => mergePatientUpdates(original, [patient({ isActive: false, firstName: 'Changed' })], {
    role: 'assistant', permissions: ['delete_patients'],
  }), /بایگانی پرونده باید به‌تنهایی/);
  assert.throws(() => mergePatientUpdates([patient({ isActive: false })], [patient({ isActive: true })], {
    role: 'assistant', permissions: ['delete_patients', 'edit_patients'],
  }), /فعال‌سازی مجدد/);
});

test('patient create, edit and delete permissions remain independently enforced', () => {
  const created = [patient(), patient({ id: 'p-2', fileNumber: 2, nationalId: '9876543210' })];
  assert.equal(JSON.parse(mergePatientUpdates([patient()], created, { role: 'assistant', permissions: ['create_patients'] })).length, 2);
  assert.equal(JSON.parse(mergePatientUpdates([patient()], [patient({ lastName: 'Edited' })], { role: 'assistant', permissions: ['access_patients_page', 'view_patients', 'open_patient_record', 'edit_patients'] }))[0].lastName, 'Edited');
  const archived = JSON.parse(mergePatientUpdates([patient()], [patient({ isActive: false })], {
    role: 'assistant', permissions: ['delete_patients'],
  }));
  assert.equal(archived[0].isActive, false);
  assert.throws(() => mergePatientUpdates([patient()], [], {
    role: 'assistant', permissions: ['delete_patients'],
  }), /حذف کامل پرونده/);
});

test('duplicate and malformed patient identifiers are rejected', () => {
  assert.throws(() => mergePatientUpdates([], [patient(), patient()], { role: 'manager', permissions: [] }), /یکتا/);
  assert.throws(() => mergePatientUpdates('not-json', [], { role: 'manager', permissions: [] }), /ذخیره‌شده/);
});

const appointment = (overrides = {}) => ({ id: 'a-1', dateJalali: '1405/08/20', time: '10:00', status: 'registered', ...overrides });
test('appointment create, edit and cancellation permissions are independently enforced', () => {
  const original = [appointment()];
  assert.equal(JSON.parse(mergeAppointments([], original, { role: 'assistant', permissions: ['create_appointments'] })).length, 1);
  assert.throws(() => mergeAppointments(original, [appointment({ time: '11:00' })], { role: 'assistant', permissions: ['create_appointments'] }), /ویرایش نوبت/);
  assert.equal(JSON.parse(mergeAppointments(original, [appointment({ status: 'cancelled', cancelReason: 'بیمار لغو کرد' })], { role: 'assistant', permissions: ['cancel_appointments'] }))[0].status, 'cancelled');
  assert.throws(() => mergeAppointments(original, [], { role: 'assistant', permissions: ['cancel_appointments'] }), /حذف مستقیم نوبت/);
});

test('appointment creation preserves hidden soft-deleted rows from the Main-process store', () => {
  const active = appointment({ id: 'a-active' });
  const deleted = appointment({ id: 'a-deleted', isDeleted: true });
  const added = appointment({ id: 'a-new', time: '11:00' });
  // sanitizeAppointmentList omits deleted rows, so the renderer sends only active + new.
  const merged = JSON.parse(mergeAppointments(
    [active, deleted],
    [active, added],
    { role: 'receptionist', permissions: ['view_appointments', 'create_appointments'] },
  ));

  assert.deepEqual(merged.map(item => item.id), ['a-active', 'a-new', 'a-deleted']);
  assert.equal(merged[2].isDeleted, true);
  assert.throws(() => mergeAppointments([active], [added], {
    role: 'receptionist', permissions: ['view_appointments', 'create_appointments'],
  }), /حذف مستقیم نوبت/);
  assert.throws(() => mergeAppointments([deleted], [{ ...deleted, isDeleted: false }], {
    role: 'receptionist', permissions: ['edit_appointments'],
  }), /نوبت حذف‌شده قابل ویرایش یا بازیابی نیست/);
});
test('treatments cannot be created or financially changed with unrelated permissions or deleted', () => {
  const today = getCurrentJalaliDateTehran();
  const original = [{ id: 't-1', dateJalali: today, amount: 100 }];
  assert.throws(() => mergeTreatments([], original, { role: 'assistant', permissions: ['edit_treatments'] }), /ثبت درمان/);
  const createOnly = JSON.parse(mergeTreatments([], original, {
    role: 'assistant', permissions: ['create_treatments'],
  }, undefined, today));
  assert.equal(createOnly.length, 1);
  assert.equal(createOnly[0].id, 't-1');
  const preserved = JSON.parse(mergeTreatments(original, [{ ...original[0], amount: 200 }], { role: 'assistant', permissions: ['view_treatments', 'create_treatments'] }, undefined, today))[0];
  assert.equal(preserved.amount, 100);
  assert.throws(() => mergeTreatments(original, [], { role: 'assistant', permissions: ['view_treatments', 'edit_treatments'] }, undefined, today), /مجوز مستقل/);
  assert.equal(JSON.parse(mergeTreatments(original, [], { role: 'manager', permissions: [] }, undefined, today)).length, 0);
  assert.throws(() => mergeTreatments([{ ...original[0], insurerId: 'ins-1', insuranceShare: 10 }], [], { role: 'manager', permissions: [] }, undefined, today), /درمان بیمه‌ای/);
  assert.throws(() => mergeTreatments([{ ...original[0], insuranceName: 'بیمه رازی' }], [], { role: 'manager', permissions: [] }, undefined, today), /درمان بیمه‌ای/);
});
test('insurance-only and hidden treatment flags require both view and create/manage grants', () => {
  const today = getCurrentJalaliDateTehran();
  const record = [{ id: 't-flag', dateJalali: today, serviceRole: 'performed', isInsuranceOnly: true, grossAmount: 100, insuranceShare: 0, patientShare: 100, discount: 0, netPayable: 100 }];
  assert.throws(() => mergeTreatments([], record, { role: 'assistant', permissions: ['create_treatments', 'create_insurance_only_treatments'] }, undefined, today), /ثبت خدمت صرفاً بیمه‌ای/);
  assert.throws(() => mergeTreatments([], [{ ...record[0], isInsuranceOnly: false, isHiddenFromReception: true }], { role: 'assistant', permissions: ['create_treatments', 'manage_hidden_treatments'] }, undefined, today), /ثبت درمان مخفی/);
});

test('receptionists cannot create or alter either protected treatment flag, even with explicit flag grants', () => {
  const today = getCurrentJalaliDateTehran();
  const fullFlagPermissions = [
    'create_treatments', 'view_insurance_only_treatments', 'create_insurance_only_treatments',
    'view_hidden_treatments', 'manage_hidden_treatments',
  ];
  const flaggedTreatment = {
    id: 't-reception-flag', fileNumber: 12, dateJalali: today, serviceRole: 'performed',
    isInsuranceOnly: true, isHiddenFromReception: true,
    grossAmount: 100, insuranceShare: 0, patientShare: 100, discount: 0, netPayable: 100,
  };
  assert.throws(() => mergeTreatments([], [flaggedTreatment], {
    role: 'receptionist', permissions: fullFlagPermissions,
  }, undefined, today), /حساب پذیرش اجازه ثبت درمان/);
  const ordinary = { ...flaggedTreatment, isInsuranceOnly: false, isHiddenFromReception: false };
  assert.throws(() => mergeTreatments([ordinary], [{
    ...ordinary, isInsuranceOnly: true,
  }], {
    role: 'receptionist', permissions: fullFlagPermissions,
  }, undefined, today), /حساب پذیرش اجازه تغییر وضعیت/);
});

test('editing the insurance-only flag requires its dedicated permission and a valid insurer treatment', () => {
  const today = getCurrentJalaliDateTehran();
  const original = { id: 't-ins-only', fileNumber: 101, dateJalali: today, serviceRole: 'performed',
    insurerId: 'ins-1', referralLetterId: 'ref-1', insuranceClaimBaseAmount: 1000,
    insuranceClaimServiceName: 'خدمت بیمه‌ای', insuranceClaimServiceCode: 'I-1',
    grossAmount: 1000, insuranceShare: 800, patientShare: 200, discount: 0, netPayable: 200,
    isInsuranceOnly: false };
  assert.throws(() => mergeTreatments([original], [{ ...original, isInsuranceOnly: true, netPayable: 0 }], {
    role: 'insurance_manager', permissions: ['view_treatments', 'view_insurance_only_treatments'],
  }, undefined, today), /مجوز مستقل ویرایش/);
  const allowed = JSON.parse(mergeTreatments([original], [{ ...original, isInsuranceOnly: true, netPayable: 0 }], {
    role: 'insurance_manager', permissions: ['view_treatments', 'view_insurance_only_treatments', 'edit_insurance_only_treatments', 'view_financial_balance', 'edit_treatment_financials'],
  }, undefined, today));
  assert.equal(allowed[0].isInsuranceOnly, true);
  const restored = JSON.parse(mergeTreatments(allowed, [{ ...allowed[0], isInsuranceOnly: false, netPayable: 200 }], {
    role: 'insurance_manager', permissions: ['view_treatments', 'view_insurance_only_treatments', 'edit_insurance_only_treatments', 'view_financial_balance', 'edit_treatment_financials'],
  }, undefined, today));
  assert.equal(restored[0].isInsuranceOnly, false);
  assert.equal(restored[0].netPayable, 200);
});

test('insurance-only and zero-franchise treatments cannot gain a patient payable balance', () => {
  const today = getCurrentJalaliDateTehran();
  const original = { id: 't-free', fileNumber: 101, dateJalali: today, serviceRole: 'performed',
    isFreeByZeroFranchise: true, grossAmount: 1000, insuranceShare: 0, patientShare: 0,
    discount: 0, netPayable: 0, serviceCode: 'F1', serviceName: 'خدمت رایگان' };
  assert.throws(() => mergeTreatments([original], [{ ...original, netPayable: 1000 }], {
    role: 'manager', permissions: [],
  }, undefined, today), /نباید مانده قابل‌پرداخت/);
});

test('removing an authorized ordinary treatment reverses its patient-balance contribution', () => {
  const treatment = { id: 't-delete-balance', fileNumber: 101, serviceRole: 'performed', netPayable: 750, patientShare: 750 };
  const deltas = calculatePatientBalanceDeltas([treatment], [], [], [], [], [], [], []);
  assert.equal(deltas.get(101), -750);
  const claimLine = { ...treatment, id: 't-claim-line', serviceRole: 'insurance_claim', netPayable: 0 };
  assert.equal(calculatePatientBalanceDeltas([claimLine], [], [], [], [], [], [], []).size, 0);
});

test('authorized treatment deletion persists while restricted omissions preserve hidden and historical records', () => {
  const today = getCurrentJalaliDateTehran();
  const treatment = { id: 't-delete-persist', fileNumber: 101, dateJalali: today,
    serviceRole: 'performed', netPayable: 750, patientShare: 750, insuranceShare: 0 };
  const removed = JSON.parse(mergeTreatments([treatment], [], {
    role: 'manager', permissions: [],
  }, undefined, today));
  assert.equal(removed.length, 0);

  const restricted = { role: 'receptionist', permissions: ['view_treatments'] };
  assert.throws(() => mergeTreatments([treatment], [], restricted, undefined, today), /حذف درمان ثبت‌شده/);

  const oldTreatment = { ...treatment, id: 't-old', dateJalali: '1400/01/01' };
  const hiddenTreatment = { ...treatment, id: 't-hidden', isHiddenFromReception: true };
  const preserved = JSON.parse(mergeTreatments([oldTreatment, hiddenTreatment], [], restricted, undefined, today));
  assert.deepEqual(preserved.map(item => item.id), ['t-old', 't-hidden']);
});

test('payment edits require explicit permission, preserve receipt identity and remain auditable', () => {
  const today = getCurrentJalaliDateTehran();
  const original = [{
    id: 'pay-1', receiptNumber: 5001, fileNumber: 1, patientName: 'A B', createdBy: 'Cashier',
    dateJalali: today, time: '10:00', grossAmount: 1000, netAmount: 900, discount: 100,
    cashAmount: 900, cardAmount: 0, paymentMethod: 'cash', discountCategory: 'employee',
    discountEmployeeId: 's-1', discountEmployeeName: 'Staff', discountReason: 'staff discount',
    discountDeductFromSalary: false,
  }];
  const noDiscount = { id: 'pay-2', dateJalali: today, grossAmount: 50, netAmount: 50, discount: 0, cashAmount: 50, cardAmount: 0, paymentMethod: 'نقدی' };
  const visible = { role: 'accountant', permissions: ['view_payments', 'create_payments'] };
  const editor = { role: 'accountant', permissions: ['view_payments', 'edit_payments'] };
  assert.equal(JSON.parse(mergePayments(original, [...original, noDiscount], visible, today)).length, 2);
  assert.throws(() => mergePayments(original, [{ ...original[0], grossAmount: 1200, netAmount: 1100, cashAmount: 1100 }], visible, today), /مجوز مستقل ویرایش/);
  const edited = { ...original[0], grossAmount: 1200, netAmount: 1100, cashAmount: 1100, time: '11:00' };
  assert.equal(JSON.parse(mergePayments(original, [edited], editor, today))[0].grossAmount, 1200);
  assert.throws(() => mergePayments(original, [{ ...edited, receiptNumber: 7000 }], editor, today), /مجوز مستقل ویرایش پرداخت/);
  assert.throws(() => mergePayments(original, [], editor, today), /حذف رسید/);
  const managerEdited = JSON.parse(mergePayments(original, [edited], { role: 'manager', permissions: [] }, today));
  assert.equal(managerEdited[0].grossAmount, 1200);
  assert.throws(() => mergePayments(original, [{ ...edited, dateJalali: '1405/01/01' }], editor, today), /فقط می‌تواند رسیدهای همان روز/);
  assert.throws(() => mergePayments(original, [{ ...edited, time: '25:90' }], editor, today), /تاریخ یا ساعت/);
  const deltas = calculatePatientBalanceDeltas([], [], original, [edited], [], [], [], []);
  assert.equal(deltas.get(1), -200);
  assert.throws(() => mergePayments(original, [{ ...original[0], discountDeductFromSalary: true }], {
    role: 'accountant', permissions: ['view_payments', 'manage_payroll_adjustments'],
  }, today), /تصمیم درباره کسر/);
  assert.equal(JSON.parse(mergePayments(original, [{ ...original[0], discountDeductFromSalary: true }], {
    role: 'accountant', permissions: ['view_payments', 'approve_payroll'],
  }, today))[0].discountDeductFromSalary, true);
  assert.throws(() => mergePayments(original, [{ ...original[0], discountDeductFromSalary: true }], visible, today), /تصمیم درباره کسر/);
  assert.throws(() => mergePayments(original, [{ ...original[0], discountDeductFromSalary: true, discountReason: 'tampered' }], { role: 'accountant', permissions: ['view_payments', 'approve_payroll'] }, today), /مجوز مستقل ویرایش/);
});

test('payment deletion has its own grant and is independent from creation and editing', () => {
  const today = getCurrentJalaliDateTehran();
  const receipt = [{ id: 'pay-delete', receiptNumber: 5200, fileNumber: 1, patientName: 'A B', createdBy: 'Cashier', dateJalali: today, time: '10:00', grossAmount: 100, discount: 0, netAmount: 100, cashAmount: 100, cardAmount: 0, paymentMethod: 'نقدی' }];
  assert.throws(() => mergePayments(receipt, [], { role: 'receptionist', permissions: ['view_payments', 'create_payments'] }, today), /مجوز مستقل حذف/);
  assert.throws(() => mergePayments(receipt, [], { role: 'receptionist', permissions: ['view_payments', 'edit_payments'] }, today), /مجوز مستقل حذف/);
  assert.deepEqual(JSON.parse(mergePayments(receipt, [], { role: 'receptionist', permissions: ['view_payments', 'delete_payments'] }, today)), []);
  assert.deepEqual(JSON.parse(mergePayments(receipt, [], { role: 'receptionist', permissions: ['access_payments_page', 'delete_payments'] }, today)), []);
  const created = { ...receipt[0], id: 'pay-created' };
  assert.equal(JSON.parse(mergePayments([], [created], { role: 'receptionist', permissions: ['create_payments'] }, today)).length, 1);
});

test('installment-linked payment receipts remain immutable even with edit_payments permission', () => {
  const today = getCurrentJalaliDateTehran();
  const receipt = [{
    id: 'pay-installment', dateJalali: today, grossAmount: 100, netAmount: 100, discount: 0,
    cashAmount: 100, cardAmount: 0, paymentMethod: 'نقدی',
    installmentPaymentKind: 'installment', installmentPlanId: 'plan-1', installmentId: 'inst-1',
    notes: 'پرداخت قسط',
  }];
  assert.throws(() => mergePayments(receipt, [{ ...receipt[0], notes: 'اصلاح' }], {
    role: 'manager', permissions: [],
  }, today), /رسیدهای مرتبط با اقساط/);
});

test('new discounts require manage_discounts and employee deductions must start pending', () => {
  const noGrant = { role: 'receptionist', permissions: ['create_payments'] };
  const clinicDiscount = { id: 'pay-2', grossAmount: 1000, netAmount: 900, discount: 100, cashAmount: 900, cardAmount: 0, paymentMethod: 'نقدی', discountReason: 'تخفیف مدیر', discountCategory: 'clinic' };
  assert.throws(() => mergePayments([], [clinicDiscount], noGrant), /مجوز مستقل اعطای تخفیف/);
  assert.equal(JSON.parse(mergePayments([], [clinicDiscount], { role: 'manager', permissions: [] })).length, 1);
  assert.throws(() => mergePayments([], [{ ...clinicDiscount, discountCategory: 'employee', discountEmployeeId: 's-1', discountDeductFromSalary: true }], { role: 'manager', permissions: [] }), /در وضعیت اطلاعاتی ثبت شود/);
  assert.throws(() => mergePayments([], [{ ...clinicDiscount, discountCategory: 'employee', discountDeductFromSalary: false }], { role: 'manager', permissions: [] }), /کارمند دریافت‌کننده/);
  assert.throws(() => mergePayments([], [{ ...clinicDiscount, cardAmount: 900, cashAmount: 0, trackingNumber: '' }], { role: 'manager', permissions: [] }), /شماره پیگیری/);
});

test('zero-receipt permission permits only a full zero receipt with a reason, not ordinary discounts', () => {
  const today = getCurrentJalaliDateTehran();
  const session = {
    role: 'receptionist', userId: 'u-reception',
    permissions: ['create_payments', 'create_zero_discount_receipts'],
  };
  const zeroReceipt = {
    id: 'pay-zero-only', dateJalali: today, time: '10:00',
    grossAmount: 800000, discount: 800000, netAmount: 0,
    cashAmount: 0, cardAmount: 0,
    paymentMethod: 'تسویه غیرنقدی (تخفیف ۱۰۰٪)',
    discountReason: 'تخفیف کامل با دلیل ثبت‌شده',
    discountCategory: 'clinic',
    isFullDiscountZeroReceipt: true,
  };
  const saved = JSON.parse(mergePayments([], [zeroReceipt], session, today));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].isFullDiscountZeroReceipt, true);

  const ordinaryDiscount = {
    ...zeroReceipt, id: 'pay-ordinary-discount',
    grossAmount: 800000, discount: 100000, netAmount: 700000,
    cashAmount: 700000, isFullDiscountZeroReceipt: false,
  };
  assert.throws(() => mergePayments([], [ordinaryDiscount], session, today), /مجوز مستقل اعطای تخفیف/);

  const missingReason = { ...zeroReceipt, id: 'pay-zero-no-reason', discountReason: '   ' };
  assert.throws(() => mergePayments([], [missingReason], session, today), /نوع یا دلیل تخفیف پرداخت معتبر نیست/);
});

test('Main payment persistence replaces Renderer creator with the authenticated account', () => {
  const today = getCurrentJalaliDateTehran();
  const receipt = {
    id: 'pay-main-actor', receiptNumber: 5100, fileNumber: 20, patientName: 'Patient',
    grossAmount: 500, discount: 0, netAmount: 500, cashAmount: 500, cardAmount: 0,
    paymentMethod: 'نقدی', dateJalali: today, time: '10:00', createdBy: 'Renderer Spoof',
  };
  const session = { role: 'accountant', userId: 'u-cashier', permissions: ['create_payments'] };
  const users = [{ id: 'u-cashier', fullName: 'Authenticated Cashier', isActive: true }];
  const [stored] = JSON.parse(mergePayments([], [receipt], session, today, users));
  assert.equal(stored.createdBy, 'Authenticated Cashier');
  assert.throws(() => mergePayments([], [receipt], session, today, []), /حساب ثبت‌کننده رسید/);
});

test('financial permissions may update only the patient ledger summary fields', () => {
  const original = [patient()];
  const paid = [patient({ balance: -100 })];
  assert.equal(JSON.parse(mergePatientUpdates(
    original, paid, { role: 'accountant', permissions: ['create_payments'] },
    new Map(), new Map([[1, -100]]),
  ))[0].balance, -100);
  assert.throws(() => mergePatientUpdates(original, [patient({ balance: -100, firstName: 'Changed' })], {
    role: 'accountant', permissions: ['create_payments'],
  }), /ویرایش پرونده/);
  assert.throws(() => mergePatientUpdates(original, [patient({ lastVisitJalali: '1405/08/20' })], {
    role: 'accountant', permissions: ['create_payments'],
  }), /آخرین مراجعه/);
  assert.equal(JSON.parse(mergePatientUpdates(original, [patient({ balance: 200, lastVisitJalali: '1405/08/20' })], {
    role: 'doctor', permissions: ['create_treatments'],
  }, new Map(), new Map([[1, 200]])))[0].balance, 200);
});

test('Main reconciles redacted debt and installment balances from validated financial deltas', () => {
  const original = [patient({ balance: 500000, installmentBalance: 300000 })];
  const redactedSnapshot = [patient({ firstName: 'Updated', balance: 0, installmentBalance: 0 })];
  const receptionist = { role: 'receptionist', permissions: ['access_patients_page', 'view_patients', 'open_patient_record', 'edit_patients', 'view_treatments', 'create_treatments'] };

  const ordinaryEdit = JSON.parse(mergePatientUpdates(original, redactedSnapshot, receptionist));
  assert.equal(ordinaryEdit[0].firstName, 'Updated');
  assert.equal(ordinaryEdit[0].balance, 500000);
  assert.equal(ordinaryEdit[0].installmentBalance, 300000);

  const financialWrite = JSON.parse(mergePatientUpdates(
    original, redactedSnapshot, receptionist,
    new Map([[1, 80000]]),
    new Map([[1, 125000]]),
  ));
  assert.equal(financialWrite[0].balance, 625000);
  assert.equal(financialWrite[0].installmentBalance, 220000);

  // A renderer that starts from the redacted zero balance may submit only the
  // positive authorized delta. Main must still apply it to the real stored balance.
  const redactedTreatmentWrite = JSON.parse(mergePatientUpdates(
    original, [patient({ balance: 125000, installmentBalance: 0 })], receptionist,
    new Map(), new Map([[1, 125000]]),
  ));
  assert.equal(redactedTreatmentWrite[0].balance, 625000);
  assert.equal(redactedTreatmentWrite[0].installmentBalance, 300000);

  assert.throws(() => mergePatientUpdates(
    original, [patient({ balance: 999999, installmentBalance: 300000 })],
    { role: 'receptionist', permissions: ['access_patients_page', 'view_patients', 'open_patient_record', 'edit_patients', 'view_patient_payment_balance'] },
  ), /تغییر مانده بدهی\/مالی فقط در برابر عملیات مالی معتبر/);
});

test('manager keeps the existing ability to correct patient ledger balances directly', () => {
  const original = [patient({ balance: 500000, installmentBalance: 300000 })];
  const adjusted = [patient({ balance: 700000, installmentBalance: 250000 })];
  const [saved] = JSON.parse(mergePatientUpdates(original, adjusted, { role: 'manager', permissions: [] }));
  assert.equal(saved.balance, 700000);
  assert.equal(saved.installmentBalance, 250000);
});

test('edit-patient permission cannot bypass separate ledger and last-visit permissions', () => {
  const original = [patient()];
  assert.equal(JSON.parse(mergePatientUpdates(original, [patient({ firstName: 'Edited' })], {
    role: 'assistant', permissions: ['access_patients_page', 'view_patients', 'open_patient_record', 'edit_patients'],
  }))[0].firstName, 'Edited');
  const [hiddenLedger] = JSON.parse(mergePatientUpdates(original, [patient({ balance: 900000 })], {
    role: 'assistant', permissions: ['access_patients_page', 'view_patients', 'open_patient_record', 'edit_patients'],
  }));
  assert.equal(hiddenLedger.balance, original[0].balance);
  assert.throws(() => mergePatientUpdates(original, [patient({ balance: 900000 })], {
    role: 'assistant', permissions: ['access_patients_page', 'view_patients', 'open_patient_record', 'edit_patients', 'view_patient_payment_balance'],
  }), /تغییر مانده بدهی\/مالی فقط در برابر عملیات مالی معتبر/);
  assert.throws(() => mergePatientUpdates(original, [patient({ lastVisitJalali: '1405/08/20' })], {
    role: 'assistant', permissions: ['access_patients_page', 'view_patients', 'open_patient_record', 'edit_patients'],
  }), /آخرین مراجعه/);
  assert.equal(JSON.parse(mergePatientUpdates(original, [patient({ balance: 900000, firstName: 'Changed' })], {
    role: 'accountant', permissions: ['access_patients_page', 'view_patients', 'open_patient_record', 'edit_patients', 'create_payments'],
  }, new Map(), new Map([[1, 900000]])))[0].balance, 900000);
});

test('patient creation cannot inject financial balances or visit history without matching permissions', () => {
  const [restricted] = JSON.parse(mergePatientUpdates([], [patient({
    balance: -500000,
    lastVisitJalali: '1405/08/20',
  })], {
    role: 'assistant',
    permissions: ['create_patients'],
  }));
  assert.equal(restricted.balance, 0);
  assert.equal(restricted.lastVisitJalali, '');

  const [financial] = JSON.parse(mergePatientUpdates([], [patient({
    balance: -500000,
    lastVisitJalali: '1405/08/20',
  })], {
    role: 'accountant',
    permissions: ['create_patients', 'create_payments'],
  }));
  assert.equal(financial.balance, 0);
  assert.equal(financial.lastVisitJalali, '');
});


test('new installations accept an unset patient collection as empty', () => {
  assert.equal(JSON.parse(mergePatientUpdates(null, [patient()], { role: 'assistant', permissions: ['create_patients'] })).length, 1);
  assert.deepEqual(JSON.parse(mergeAppointments(null, [], { role: 'assistant', permissions: ['create_appointments'] })), []);
  assert.deepEqual(JSON.parse(mergeTreatments(null, [], { role: 'doctor', permissions: ['create_treatments'] })), []);
  assert.deepEqual(JSON.parse(mergePayments(null, [], { role: 'accountant', permissions: ['create_payments'] })), []);
});

test('insurance claim reviewers can apply approved balance adjustments without editing demographics', () => {
  const original = [patient()];
  const adjusted = [patient({ balance: 250 })];
  assert.equal(JSON.parse(mergePatientUpdates(original, adjusted, {
    role: 'accountant', permissions: ['manage_tariffs'],
  }, new Map(), new Map([[1, 250]])))[0].balance, 250);
  assert.throws(() => mergePatientUpdates(original, [patient({ balance: 250, mobile: '09120000000' })], {
    role: 'accountant', permissions: ['manage_tariffs'],
  }), /ویرایش پرونده/);
});

test('patient creators submit the required national ID but cannot change existing IDs without permission', () => {
  const created = JSON.parse(mergePatientUpdates([], [patient()], {
    role: 'assistant', permissions: ['create_patients'],
  }));
  assert.equal(created[0].nationalId, '1234567890');
  const existing = [patient()];
  const attemptedUpdate = JSON.parse(mergePatientUpdates(existing, [patient({ nationalId: 'FORGED' })], {
    role: 'assistant', permissions: ['create_patients'],
  }));
  assert.equal(attemptedUpdate[0].nationalId, existing[0].nationalId);
  const managerCreated = JSON.parse(mergePatientUpdates([], [patient()], {
    role: 'manager', permissions: [],
  }));
  assert.equal(managerCreated[0].nationalId, '1234567890');
  const permittedCreated = JSON.parse(mergePatientUpdates([], [patient()], {
    role: 'assistant', permissions: ['create_patients', 'view_national_id'],
  }));
  assert.equal(permittedCreated[0].nationalId, '1234567890');
});


test('treatment list hides financial amounts and accounting-only access does not expose treatment records', () => {
  const treatment = {
    id: 't-1',
    dateJalali: getCurrentJalaliDateTehran(),
    grossAmount: 1200000,
    insuranceShare: 400000,
    patientShare: 800000,
    discount: 100000,
    discountReason: 'approved',
    netPayable: 700000,
    isFullySettled: true,
    isHiddenFromReception: false,
    isInsuranceOnly: false,
    serviceName: 'Treatment',
  };
  const [restricted] = JSON.parse(sanitizeTreatmentList([treatment], {
    role: 'doctor',
    permissions: ['view_treatments'],
  }));
  assert.equal(restricted.grossAmount, 0);
  assert.equal(Object.hasOwn(restricted, 'isHiddenFromReception'), false);
  assert.equal(Object.hasOwn(restricted, 'isInsuranceOnly'), false);
  assert.equal(restricted.insuranceShare, 0);
  assert.equal(restricted.patientShare, 0);
  assert.equal(restricted.discount, 0);
  assert.equal(restricted.discountReason, undefined);
  assert.equal(restricted.netPayable, 0);
  assert.equal(restricted.isFullySettled, undefined);
  assert.equal(restricted.serviceName, 'Treatment');

  assert.deepEqual(JSON.parse(sanitizeTreatmentList([treatment], {
    role: 'accountant', permissions: ['view_accounting'],
  })), []);
  const [treatmentWithScopedRead] = JSON.parse(sanitizeTreatmentList([treatment], {
    role: 'accountant', permissions: ['view_treatments', 'view_accounting'],
  }));
  assert.equal(treatmentWithScopedRead.id, 't-1');
  assert.equal(treatmentWithScopedRead.serviceName, 'Treatment');
  assert.equal(treatmentWithScopedRead.grossAmount, 0);
  assert.equal(treatmentWithScopedRead.insuranceShare, 0);
  assert.equal(treatmentWithScopedRead.patientShare, 0);
  assert.equal(treatmentWithScopedRead.discount, 0);
  assert.equal(treatmentWithScopedRead.netPayable, 0);
  assert.equal(treatmentWithScopedRead.discountReason, undefined);
  assert.equal(treatmentWithScopedRead.isFullySettled, undefined);

  const historicalTreatments = [
    { ...treatment, id: 't-today', dateJalali: '1405/08/29' },
    { ...treatment, id: 't-old', dateJalali: '1405/08/28' },
  ];
  assert.deepEqual(
    JSON.parse(sanitizeTreatmentList(historicalTreatments, {
      role: 'doctor', permissions: ['view_treatments'],
    }, '1405/08/29')).map(record => record.id),
    ['t-today'],
  );
  assert.deepEqual(
    JSON.parse(sanitizeTreatmentList(historicalTreatments, {
      role: 'accountant', permissions: ['view_accounting'],
    }, '1405/08/29')).map(record => record.id),
    [],
  );
});

const staffMember = (overrides = {}) => ({
  id: 's-payroll', fullName: 'Staff Member', nationalId: '1234567890', phone: '09120000000',
  role: 'assistant', payModel: 'fixed', baseRate: 1000000, status: 'active',
  startDateJalali: '1405/01/01', bankInfo: 'bank-secret', payrollAdjustments: [], ...overrides,
});
const payrollDeduction = (overrides = {}) => ({
  id: 'adj-1', category: 'fine', direction: 'deduction', dateJalali: '1405/08/10',
  amount: 100000, reason: 'جریمه ثبت‌شده', createdBy: 'مدیر', deductFromSalary: false, ...overrides,
});

test('payroll adjustment creation and approval require separate permissions', () => {
  const original = [staffMember()];
  const appended = [staffMember({ payrollAdjustments: [payrollDeduction()] })];
  const payrollEditor = { role: 'accountant', permissions: ['manage_payroll_adjustments'] };
  const approvalOnly = { role: 'accountant', permissions: ['approve_payroll'] };
  assert.equal(JSON.parse(mergeStaffUpdates(original, appended, payrollEditor))[0].payrollAdjustments.length, 1);

  const approved = [staffMember({ payrollAdjustments: [payrollDeduction({ deductFromSalary: true })] })];
  assert.throws(() => mergeStaffUpdates(appended, approved, payrollEditor), /قلم فیش حقوقی پس از ثبت قابل ویرایش نیست/);
  assert.equal(JSON.parse(mergeStaffUpdates(appended, approved, approvalOnly))[0].payrollAdjustments[0].deductFromSalary, true);

  const payrollEditorSalaryAttempt = JSON.parse(mergeStaffUpdates(
    original, [staffMember({ baseRate: 9000000 })], payrollEditor,
  ));
  assert.equal(payrollEditorSalaryAttempt[0].baseRate, original[0].baseRate);
  assert.throws(() => mergeStaffUpdates(appended, [staffMember({ payrollAdjustments: [payrollDeduction({ amount: 999999 })] })], payrollEditor), /فیش حقوقی پس از ثبت قابل ویرایش نیست/);
  assert.throws(() => mergeStaffUpdates(appended, [staffMember({ payrollAdjustments: [payrollDeduction({ deductFromSalary: true, reason: 'تغییر شرح' })] })], approvalOnly), /فیش حقوقی پس از ثبت قابل ویرایش نیست/);
});

test('staff management cannot read or change payroll configuration, bank data, or salary payments', () => {
  const original = [staffMember()];
  const staffManager = { role: 'receptionist', permissions: ['manage_staff'] };
  const attempted = [staffMember({
    baseRate: 9000000,
    bankInfo: 'attacker-bank',
    payrollPayments: [salaryPayment()],
  })];
  const result = JSON.parse(mergeStaffUpdates(original, attempted, staffManager))[0];
  assert.equal(result.baseRate, original[0].baseRate);
  assert.equal(result.bankInfo, original[0].bankInfo);
  assert.deepEqual(result.payrollPayments, original[0].payrollPayments);
});

test('payroll payment creation does not grant salary-rate editing and salary edit does not grant staff profile edit', () => {
  const original = [staffMember()];
  const payrollPayer = { role: 'accountant', permissions: ['create_payroll_payments'] };
  const attempted = [staffMember({ baseRate: 7000000, payrollPayments: [salaryPayment()] })];
  const saved = JSON.parse(mergeStaffUpdates(original, attempted, payrollPayer))[0];
  assert.equal(saved.baseRate, original[0].baseRate);
  assert.deepEqual(saved.payrollPayments, [salaryPayment()]);

  const salaryEditor = { role: 'accountant', permissions: ['edit_payroll'] };
  const profileAttempt = [staffMember({ fullName: 'Tampered Name', baseRate: 8000000 })];
  assert.throws(() => mergeStaffUpdates(original, profileAttempt, salaryEditor), /ویرایش مشخصات پرسنل/);
  const salaryChange = [staffMember({ baseRate: 8000000 })];
  assert.equal(JSON.parse(mergeStaffUpdates(original, salaryChange, salaryEditor))[0].baseRate, 8000000);
});


test('Main stamps payroll adjustment creator and payroll payment actor for new records', () => {
  const users = [{ id: 'u-payroll', fullName: 'Authenticated Payroll Actor', isActive: true }];
  const manager = { role: 'manager', userId: 'u-payroll', permissions: [] };
  const base = [staffMember()];
  const adjustment = payrollDeduction({ createdBy: 'Renderer Spoof' });
  const withAdjustment = JSON.parse(mergeStaffUpdates(base,
    [staffMember({ payrollAdjustments: [adjustment] })], manager, users))[0];
  assert.equal(withAdjustment.payrollAdjustments[0].createdBy, 'Authenticated Payroll Actor');

  const payment = salaryPayment({ paidBy: 'Renderer Spoof' });
  const withPayment = JSON.parse(mergeStaffUpdates(base,
    [staffMember({ payrollPayments: [payment] })], manager, users))[0];
  assert.equal(withPayment.payrollPayments[0].paidBy, 'Authenticated Payroll Actor');
  assert.throws(() => mergeStaffUpdates(base,
    [staffMember({ payrollPayments: [payment] })], manager, []), /حساب ثبت‌کننده واریز حقوق/);
  assert.throws(() => mergeStaffUpdates(base,
    [staffMember({ payrollAdjustments: [adjustment] })], manager, []), /حساب ثبت‌کننده قلم فیش حقوقی/);
});

test('new staff records cannot smuggle payroll history into the staff collection', () => {
  const manager = { role: 'manager', userId: 'u-payroll', permissions: [] };
  assert.throws(() => mergeStaffUpdates([], [staffMember({
    payrollPayments: [salaryPayment()],
  })], manager, [{ id: 'u-payroll', fullName: 'Manager', isActive: true }]), /سابقه حقوق پرسنل باید/);
});

test('new salary deductions remain pending and unauthorized payroll changes are rejected', () => {
  assert.throws(() => mergeStaffUpdates([staffMember()], [staffMember({ payrollAdjustments: [payrollDeduction({ deductFromSalary: true })] })], { role: 'accountant', permissions: ['manage_payroll_adjustments'] }), /کسورات جدید باید ابتدا در انتظار تصمیم بمانند/);
  assert.throws(() => mergeStaffUpdates([staffMember()], [staffMember({ payrollAdjustments: [payrollDeduction()] })], { role: 'receptionist', permissions: ['view_staff'] }), /مجوز لازم را ندارید/);
  assert.throws(() => mergeStaffUpdates([staffMember({ payrollAdjustments: [payrollDeduction()] })], [staffMember()], { role: 'accountant', permissions: ['manage_payroll_adjustments'] }), /حذف قلم ثبت‌شده/);
});

const salaryPayment = (overrides = {}) => ({
  id: 'salary-1', periodKey: '1405/08', amount: 250000, paidAtJalali: '1405/08/14',
  paidBy: 'مدیر', method: 'انتقال بانکی', note: 'پرداخت حقوق ماهانه', ...overrides,
});

test('salary payment history is append-only and requires staff management permission', () => {
  const original = [staffMember()];
  const appended = [staffMember({ payrollPayments: [salaryPayment()] })];
  const manager = { role: 'manager', permissions: [] };
  assert.equal(JSON.parse(mergeStaffUpdates(original, appended, manager))[0].payrollPayments.length, 1);
  assert.throws(() => mergeStaffUpdates(appended, [staffMember()], manager), /حذف سابقه واریز حقوق/);
  assert.throws(() => mergeStaffUpdates(appended, [staffMember({ payrollPayments: [salaryPayment({ amount: 1 })] })], manager), /قابل ویرایش نیست/);
  assert.throws(() => mergeStaffUpdates(original, [staffMember({ payrollPayments: [salaryPayment({ amount: 0 })] })], manager), /واریز حقوق معتبر نیست/);
  const payrollViewer = { role: 'accountant', permissions: ['settle_doctors'] };
  const ignored = JSON.parse(mergeStaffUpdates(original, appended, payrollViewer));
  assert.equal(ignored[0].payrollPayments, undefined);
});

test('staff directory does not expose payroll, commission, or bank details by default', () => {
  const member = {
    id: 's-1',
    fullName: 'Staff Member',
    role: 'assistant',
    payModel: 'hourly',
    baseRate: 250000,
    overtimeRate: 400000,
    doctorCommissionRate: 35,
    bankInfo: 'private-bank-account',
    payrollAdjustments: [payrollDeduction()],
    payrollPayments: [salaryPayment()],
  };
  const [restricted] = JSON.parse(sanitizeStaffList([member], {
    role: 'receptionist',
    permissions: ['view_staff'],
  }));
  assert.equal(restricted.fullName, 'Staff Member');
  assert.equal(restricted.payModel, 'fixed');
  assert.equal(restricted.baseRate, 0);
  assert.equal(restricted.overtimeRate, undefined);
  assert.equal(restricted.doctorCommissionRate, undefined);
  assert.equal(restricted.bankInfo, undefined);
  assert.equal(restricted.payrollAdjustments, undefined);
  assert.equal(restricted.payrollPayments, undefined);

  const [payrollAuthorized] = JSON.parse(sanitizeStaffList([member], {
    role: 'accountant', permissions: ['manage_payroll_adjustments'],
  }));
  assert.equal(payrollAuthorized.baseRate, 250000);
  assert.deepEqual(payrollAuthorized.payrollAdjustments, member.payrollAdjustments);
  assert.deepEqual(payrollAuthorized.payrollPayments, member.payrollPayments);

  const [managerAccess] = JSON.parse(sanitizeStaffList([member], {
    role: 'manager',
    permissions: [],
  }));
  assert.deepEqual(managerAccess, member);
});

test('staff payroll visibility requires staff management or doctor settlement permission', () => {
  const member = {
    id: 's-2',
    fullName: 'Doctor',
    role: 'doctor',
    status: 'active',
    nationalId: '1234567890',
    payModel: 'shift',
    baseRate: 300000,
    doctorCommissionRate: 45,
    bankInfo: 'bank-details',
  };
  const [settlement] = JSON.parse(sanitizeStaffList([member], {
    role: 'accountant',
    permissions: ['settle_doctors'],
  }));
  assert.deepEqual(settlement, { ...member, nationalId: '' });
  const [payrollOnly] = JSON.parse(sanitizeStaffList([member], {
    role: 'accountant', permissions: ['manage_payroll_adjustments'],
  }));
  assert.equal(payrollOnly.baseRate, 300000);
  assert.equal(payrollOnly.bankInfo, undefined);
  assert.equal(payrollOnly.nationalId, '');
  const [management] = JSON.parse(sanitizeStaffList([member], {
    role: 'manager',
    permissions: [],
  }));
  assert.deepEqual(management, member);
});


test('staff identifiers and private notes follow independent permissions', () => {
  const member = {
    id: 's-3',
    fullName: 'Staff Member',
    nationalId: '1234567890',
    phone: '09120000000',
    notes: 'Confidential HR note',
    payModel: 'fixed',
    baseRate: 500000,
    bankInfo: 'private-bank-account',
  };
  const [directory] = JSON.parse(sanitizeStaffList([member], {
    role: 'receptionist',
    permissions: ['view_staff'],
  }));
  assert.equal(directory.fullName, 'Staff Member');
  assert.equal(directory.nationalId, '');
  assert.equal(directory.phone, '09120000000');
  assert.equal(directory.notes, undefined);
  assert.equal(directory.baseRate, 0);
  assert.equal(directory.bankInfo, undefined);

  const [idAuthorized] = JSON.parse(sanitizeStaffList([member], {
    role: 'accountant',
    permissions: ['view_staff', 'view_national_id'],
  }));
  assert.equal(idAuthorized.nationalId, '1234567890');
  assert.equal(idAuthorized.notes, undefined);

  const [staffManager] = JSON.parse(sanitizeStaffList([member], {
    role: 'manager',
    permissions: [],
  }));
  assert.deepEqual(staffManager, member);
});

test('insurance claims redact patient identifiers and contact details independently', () => {
  const claim = {
    id: 'c-1',
    fileNumber: 10,
    patientName: 'Patient Name',
    patientNationalId: '1234567890',
    patientPhone: '09120000000',
    insurerName: 'Insurer',
    claimedAmount: 900000,
    acceptedAmount: 700000,
    rejectedAmount: 200000,
  };
  const [insuranceOnly] = JSON.parse(sanitizeClaimList([claim], {
    role: 'accountant',
    permissions: ['view_insurance'],
  }));
  assert.equal(insuranceOnly.patientName, 'Patient Name');
  assert.equal(insuranceOnly.patientNationalId, undefined);
  assert.equal(insuranceOnly.patientPhone, undefined);
  assert.equal(insuranceOnly.claimedAmount, 900000);

  const [contactOnly] = JSON.parse(sanitizeClaimList([claim], {
    role: 'receptionist',
    permissions: ['view_insurance', 'view_appointments'],
  }));
  assert.equal(contactOnly.patientNationalId, undefined);
  assert.equal(contactOnly.patientPhone, '09120000000');

  const [idOnly] = JSON.parse(sanitizeClaimList([claim], {
    role: 'doctor',
    permissions: ['view_insurance', 'view_national_id'],
  }));
  assert.equal(idOnly.patientNationalId, '1234567890');
  assert.equal(idOnly.patientPhone, undefined);

  const [manager] = JSON.parse(sanitizeClaimList([claim], { role: 'manager', permissions: [] }));
  assert.deepEqual(manager, claim);
});


test('new insurance claims are created only with a valid linked billing line and treatment', () => {
  const parent = {
    id: 't-parent', fileNumber: 1, patientName: 'A B', doctorId: 'd-1', doctorName: 'Doctor',
    serviceRole: 'performed', insurerId: 'ins-1', referralLetterId: 'ref-1',
    insuranceClaimServiceName: 'Insurance service', insuranceClaimBaseAmount: 1000,
    insuranceShare: 800, isInsuranceOnly: false,
  };
  const billing = {
    ...parent, id: 't-billing', serviceRole: 'insurance_claim', parentTreatmentId: 't-parent',
    serviceCode: 'I-1', serviceName: 'Insurance service', grossAmount: 0,
    insuranceShare: 0, patientShare: 0, discount: 0, netPayable: 0,
  };
  const claim = {
    id: 'claim-1', fileNumber: 1, patientName: 'A B', insurerId: 'ins-1', insurerName: 'Insurer',
    referralLetterId: 'ref-1', treatmentId: 't-billing', serviceName: 'Insurance service',
    claimedAmount: 1000, expectedInsuranceAmount: 800, acceptedAmount: 0, rejectedAmount: 0,
    status: 'submitted', submissionStatus: 'unsubmitted', postOpPhotoReceived: false,
  };
  const users = [{ id: 'u-insurance', fullName: 'Insurance User', isActive: true }];
  const created = JSON.parse(mergeClaims([], [claim], {
    role: 'doctor', userId: 'u-insurance', permissions: ['create_treatments'],
  }, [parent, billing], users));
  assert.equal(created[0].treatmentId, 't-billing');
  assert.throws(() => mergeClaims([], [{ ...claim, treatmentId: 'unrelated' }], {
    role: 'doctor', userId: 'u-insurance', permissions: ['create_treatments'],
  }, [parent, billing], users), /ردیف مالی معتبر/);
  assert.throws(() => mergeClaims([], [claim], {
    role: 'insurance_manager', userId: 'u-insurance', permissions: ['submit_insurance_claims'],
  }, [parent, billing], users), /فقط همراه با ثبت درمان/);
});

test('insurance submission and review use separate Main-process permissions', () => {
  const original = [{
    id: 'claim-1', fileNumber: 1, patientName: 'A B', insurerId: 'ins-1', insurerName: 'Insurer',
    referralLetterId: 'ref-1', treatmentId: 't-billing', serviceName: 'Insurance service',
    claimedAmount: 1000, expectedInsuranceAmount: 800, acceptedAmount: 0, rejectedAmount: 0,
    status: 'submitted', submissionStatus: 'unsubmitted', postOpPhotoReceived: false,
  }];
  const users = [{ id: 'u-1', fullName: 'Insurance Operator', isActive: true }];
  const submitted = JSON.parse(mergeClaims(original, [{
    ...original[0], submissionStatus: 'submitted', submissionBatchNo: 'B-1',
    submissionDateJalali: 'spoof', submittedBy: 'spoof',
  }], {
    role: 'insurance_manager', userId: 'u-1', permissions: ['submit_insurance_claims'],
  }, [], users))[0];
  assert.equal(submitted.submittedBy, 'Insurance Operator');
  assert.match(submitted.submissionDateJalali, /^\d{4}\/\d{2}\/\d{2}$/);
  assert.throws(() => mergeClaims(original, [{
    ...original[0], acceptedAmount: 700, rejectedAmount: 100, status: 'accepted',
  }], {
    role: 'insurance_manager', userId: 'u-1', permissions: ['submit_insurance_claims'],
  }, [], users), /مجوز مستقل/);
  const reviewed = JSON.parse(mergeClaims(original, [{
    ...original[0], acceptedAmount: 700, rejectedAmount: 100, status: 'accepted',
    managerDecision: 'remain_receivable', decisionAppliedToPatient: false,
  }], {
    role: 'insurance_manager', userId: 'u-1', permissions: ['approve_insurance'],
  }, [], users))[0];
  assert.equal(reviewed.acceptedAmount, 700);
  assert.throws(() => mergeClaims(original, [{
    ...original[0], acceptedAmount: 700, rejectedAmount: 100, status: 'accepted',
    managerDecision: 'remain_receivable', decisionAppliedToPatient: false,
  }], {
    role: 'insurance_manager', userId: 'u-1', permissions: ['receive_insurance_payments'],
  }, [], users), /مجوز مستقل/);
  assert.throws(() => mergeClaims(original, [], {
    role: 'insurance_manager', userId: 'u-1', permissions: ['receive_insurance_payments'],
  }, [], users), /حذف فیزیکی/);

  const submittedClaim = submitted;
  const closed = JSON.parse(mergeClaims([submittedClaim], [{
    ...submittedClaim, isClosed: true, closedAtJalali: '1405/08/29', closedBy: 'spoof',
  }], {
    role: 'insurance_manager', userId: 'u-1', permissions: ['approve_insurance'],
  }, [], users))[0];
  assert.equal(closed.isClosed, true);
  assert.equal(closed.closedBy, 'Insurance Operator');
  assert.throws(() => mergeClaims([submittedClaim], [{
    ...submittedClaim, isClosed: true, closedAtJalali: '1405/08/29',
  }], {
    role: 'insurance_manager', userId: 'u-1', permissions: ['receive_insurance_payments'],
  }, [], users), /تأیید مستقل/);
});

test('referral photo checklist updates do not require patient demographic editing', () => {
  const original = [patient({
    referralLetters: [{
      id: 'ref-1', insurerId: 'ins-1', insurerName: 'Insurer', number: 'R-1',
      dateJalali: '1405/08/29', franchisePercent: 20, insuranceCapAmount: 100000,
      createdAtJalali: '1405/08/29', preOpPhotoReceived: false,
    }],
    insuranceNumber: 'PRIVATE-1',
  })];
  const [updated] = JSON.parse(mergePatientUpdates(original, [patient({
    ...original[0], referralLetters: [{ ...original[0].referralLetters[0], preOpPhotoReceived: true }],
  })], {
    role: 'insurance_manager', permissions: ['submit_insurance_claims'],
  }));
  assert.equal(updated.referralLetters[0].preOpPhotoReceived, true);
  assert.equal(updated.insuranceNumber, 'PRIVATE-1');
  const [tamperAttempt] = JSON.parse(mergePatientUpdates(original, [patient({
    ...original[0], referralLetters: [{ ...original[0].referralLetters[0], number: 'FORGED', preOpPhotoReceived: true }],
  })], {
    role: 'insurance_manager', permissions: ['submit_insurance_claims'],
  }));
  assert.equal(tamperAttempt.referralLetters[0].number, 'R-1');
  assert.equal(tamperAttempt.referralLetters[0].preOpPhotoReceived, false);
});

test('insurance receipts must match a claim, billing treatment, insurer and cumulative approved ceiling', () => {
  const billing = {
    id: 't-billing', fileNumber: 1, patientName: 'A B', insurerId: 'ins-1',
    doctorId: 'd-1', doctorName: 'Doctor', serviceRole: 'insurance_claim',
  };
  const claim = {
    id: 'claim-1', fileNumber: 1, patientName: 'A B', insurerId: 'ins-1', insurerName: 'Insurer',
    treatmentId: 't-billing', serviceName: 'Service', claimedAmount: 1000, expectedInsuranceAmount: 800,
    acceptedAmount: 700, rejectedAmount: 100, managerDecision: 'remain_receivable', submissionStatus: 'submitted',
  };
  const receipt = {
    id: 'receipt-1', claimId: 'claim-1', treatmentId: 't-billing', doctorId: 'd-1', doctorName: 'Doctor',
    fileNumber: 1, patientName: 'A B', insurerId: 'ins-1', insurerName: 'Insurer',
    amount: 500, dateJalali: '1405/08/29', method: 'انتقال بانکی', trackingNumber: 'TR-1', createdBy: 'Insurance User',
  };
  assert.equal(validateInsuranceClaimReceipts([claim], [receipt], [billing]), true);
  assert.throws(() => validateInsuranceClaimReceipts([claim], [
    receipt, { ...receipt, id: 'receipt-2', amount: 301 },
  ], [billing]), /بیشتر باشد/);
  assert.throws(() => validateInsuranceClaimReceipts([claim], [
    { ...receipt, insurerId: 'other-insurer' },
  ], [billing]), /متصل باشد/);
  assert.throws(() => validateInsuranceClaimReceipts([claim], [
    { ...receipt, fileNumber: 2 },
  ], [billing]), /متصل باشد/);
});

test('insurance receipts are immutable, append-only and stamped by the authenticated Main actor', () => {
  const claim = {
    id: 'claim-1', fileNumber: 1, patientName: 'A B', insurerId: 'ins-1', insurerName: 'Insurer',
    treatmentId: 't-billing', serviceName: 'Service', claimedAmount: 1000, expectedInsuranceAmount: 1000,
    acceptedAmount: 1000, rejectedAmount: 0, managerDecision: 'discount', submissionStatus: 'submitted',
  };
  const treatment = {
    id: 't-billing', fileNumber: 1, patientName: 'A B', insurerId: 'ins-1',
    doctorId: 'd-1', doctorName: 'Doctor', serviceRole: 'insurance_claim',
  };
  const session = {
    role: 'insurance_manager', userId: 'u-insurance', permissions: ['receive_insurance_payments'],
  };
  const users = [{ id: 'u-insurance', fullName: 'Trusted Insurance User', isActive: true }];
  const first = {
    id: 'receipt-1', claimId: 'claim-1', treatmentId: 't-billing', doctorId: 'd-1', doctorName: 'Doctor',
    fileNumber: 1, patientName: 'A B', insurerId: 'ins-1', insurerName: 'Insurer',
    amount: 100, dateJalali: '1405/08/29', method: 'انتقال بانکی',
    trackingNumber: 'TR-1', createdBy: 'Renderer Spoof',
  };
  assert.throws(() => mergeInsuranceReceipts(
    [], [first], { role: 'insurance_manager', userId: 'u-insurance', permissions: ['view_insurance'] },
    [claim], [treatment], users,
  ), /مجوز مستقل/);
  const normalized = JSON.parse(mergeInsuranceReceipts(
    [], [first], session, [claim], [treatment], users,
  ));
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].createdBy, 'Trusted Insurance User');

  const closedClaim = { ...claim, isClosed: true };
  assert.deepEqual(JSON.parse(mergeInsuranceReceipts(
    normalized, normalized, session, [closedClaim], [treatment], users,
  )).map(item => item.id), ['receipt-1']);
  assert.throws(() => mergeInsuranceReceipts(
    [], [first], session, [{ ...claim, submissionStatus: 'unsubmitted' }], [treatment], users,
  ), /ارسال‌شده/);
  assert.throws(() => mergeInsuranceReceipts(
    [], [first], session, [closedClaim], [treatment], users,
  ), /ارسال‌شده و باز/);

  const second = { ...first, id: 'receipt-2', amount: 200 };
  const appended = JSON.parse(mergeInsuranceReceipts(
    normalized, [...normalized, second], session, [claim], [treatment], users,
  ));
  assert.equal(appended.length, 2);
  assert.equal(appended[1].createdBy, 'Trusted Insurance User');

  assert.throws(() => mergeInsuranceReceipts(
    normalized, [], session, [claim], [treatment], users,
  ), /حذف رسید بیمه/);
  assert.throws(() => mergeInsuranceReceipts(
    normalized, [{ ...normalized[0], amount: 500 }], session, [claim], [treatment], users,
  ), /ویرایش رسید بیمه/);
  assert.throws(() => mergeInsuranceReceipts(
    [], [first], { role: 'insurance_manager', userId: 'inactive', permissions: ['receive_insurance_payments'] },
    [claim], [treatment], users,
  ), /حساب ثبت‌کننده وصول بیمه معتبر نیست/);
});


test('Main expenses are append-only, require active configured options and stamp the trusted actor', () => {
  const today = getCurrentJalaliDateTehran();
  const options = [
    { id: 'opt-exp', categoryKey: 'expenseCategory', label: 'اجاره', isActive: true },
    { id: 'opt-method', categoryKey: 'paymentMethod', label: 'نقدی', isActive: true },
    { id: 'opt-disabled', categoryKey: 'expenseCategory', label: 'غیرفعال', isActive: false },
  ];
  const users = [{ id: 'u-exp', fullName: 'Trusted Accountant', isActive: true }];
  const session = { role: 'accountant', userId: 'u-exp', permissions: ['manage_expenses'] };
  const valid = {
    id: 'exp-1', dateJalali: today, category: 'اجاره', amount: 2500000,
    method: 'نقدی', description: 'اجاره ماهانه', createdBy: 'Renderer Spoof',
  };
  const result = JSON.parse(mergeExpenses([], [valid], session, users, options, {
    dateJalali: today, isOpen: true,
  }, today));
  assert.equal(result[0].createdBy, 'Trusted Accountant');
  assert.throws(() => mergeExpenses([], [valid], {
    role: 'accountant', userId: 'u-exp', permissions: ['view_accounting'],
  }, users, options, { dateJalali: today, isOpen: true }, today), /مجوز/);
  assert.throws(() => mergeExpenses([], [{ ...valid, amount: -1 }], session, users, options,
    { dateJalali: today, isOpen: true }, today), /مبلغ، تاریخ/);
  assert.throws(() => mergeExpenses([], [{ ...valid, category: 'غیرفعال' }], session, users, options,
    { dateJalali: today, isOpen: true }, today), /مبلغ، تاریخ/);
  assert.throws(() => mergeExpenses([], [valid], session, users, options,
    { dateJalali: today, isOpen: false }, today), /روز کاری بسته/);
  assert.throws(() => mergeExpenses([result[0]], [], session, users, options,
    { dateJalali: today, isOpen: true }, today), /حذف هزینه/);
  assert.throws(() => mergeExpenses([result[0]], [{ ...result[0], amount: 1 }], session, users, options,
    { dateJalali: today, isOpen: true }, today), /ویرایش هزینه/);
});

test('create-only expense accounts append without reading or replacing historical expense rows', () => {
  const today = getCurrentJalaliDateTehran();
  const options = [
    { id: 'cat-rent', categoryKey: 'expenseCategory', label: 'اجاره', isActive: true },
    { id: 'method-cash', categoryKey: 'paymentMethod', label: 'نقدی', isActive: true },
  ];
  const users = [{ id: 'u-exp-create', fullName: 'Expense Creator', isActive: true }];
  const previous = [{
    id: 'exp-private-history', dateJalali: today, category: 'اجاره',
    amount: 500, method: 'نقدی', description: 'Historical expense', createdBy: 'Owner',
  }];
  const added = {
    id: 'exp-new-only', dateJalali: today, category: 'اجاره',
    amount: 1000, method: 'نقدی', description: 'New expense', createdBy: 'Spoof',
  };
  const merged = JSON.parse(mergeExpenses(previous, [added], {
    role: 'accountant', userId: 'u-exp-create', permissions: ['create_expenses'],
  }, users, options, { dateJalali: today, isOpen: true }, today));
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, previous[0].id);
  assert.equal(merged[1].createdBy, 'Expense Creator');
  assert.throws(() => mergeExpenses(previous, [{ ...added, id: 'exp-private-history', amount: 900 }], {
    role: 'accountant', userId: 'u-exp-create', permissions: ['create_expenses'],
  }, users, options, { dateJalali: today, isOpen: true }, today), /ویرایش هزینه ثبت‌شده/);
});

test('payroll grants append only their own generated expense categories and preserve hidden history', () => {
  const today = getCurrentJalaliDateTehran();
  const options = [{ id: 'method-cash', categoryKey: 'paymentMethod', label: 'نقدی', isActive: true }];
  const users = [{ id: 'u-payroll-exp', fullName: 'Payroll Operator', isActive: true }];
  const historical = [{
    id: 'hidden-expense', dateJalali: today, category: 'اجاره',
    amount: 400, method: 'نقدی', description: 'Hidden historical expense', createdBy: 'Owner',
  }];
  const payrollRows = [
    {
      id: 'salary-1', dateJalali: today, category: 'پرداخت حقوق پرسنل',
      amount: 1200, method: 'نقدی', description: 'واریز حقوق مریم برای دوره 1405/08', createdBy: 'spoof',
    },
    {
      id: 'doctor-payroll-1', dateJalali: today, category: 'پرداخت حقوق و کارانه پزشکان',
      amount: 1800, method: 'نقدی', description: 'پرداخت به دکتر الف بابت فیش 1405/08 · پرداخت ماهانه', createdBy: 'spoof',
    },
    {
      id: 'doctor-commission-1', dateJalali: today, category: 'تسویه کارانه پزشکان',
      amount: 900, method: 'نقدی', description: 'پرداخت کارانه دکتر الف برای دوره 1405-Q3 (فصلی)', createdBy: 'spoof',
    },
  ];
  const payrollSession = { role: 'accountant', userId: 'u-payroll-exp', permissions: ['create_payroll_payments', 'settle_doctors'] };
  const merged = JSON.parse(mergeExpenses(
    historical, payrollRows, payrollSession, users, options,
    { dateJalali: today, isOpen: true }, today,
  ));
  assert.equal(merged.length, 4);
  assert.equal(merged[0].id, historical[0].id);
  assert.ok(merged.slice(1).every(row => row.createdBy === 'Payroll Operator'));
  const payrollOnlySession = { ...payrollSession, permissions: ['create_payroll_payments'] };
  assert.throws(() => mergeExpenses(
    historical, [payrollRows[1]], payrollOnlySession, users, options,
    { dateJalali: today, isOpen: true }, today,
  ), /مجوز مستقل/);
  assert.throws(() => mergeExpenses(
    historical, [{ ...payrollRows[0], category: 'اجاره', description: 'سند عادی جعلی' }],
    payrollSession, users, options, { dateJalali: today, isOpen: true }, today,
  ), /مبلغ، تاریخ/);
});

test('Main insurer collection accepts built-in placeholders but rejects half-completed contract metadata', () => {
  const manager = { role: 'manager', userId: 'u-manager', permissions: [] };
  const placeholder = {
    id: 'ins_iran', name: 'ایران', contractNumber: '', validityJalali: '',
    capAmount: null, isActive: true, notes: 'شماره قرارداد و تاریخ اعتبار باید توسط مدیر ثبت شود.',
  };
  assert.deepEqual(JSON.parse(mergeInsurers([], [placeholder], manager)), [placeholder]);
  assert.throws(() => mergeInsurers([], [{
    ...placeholder, contractNumber: 'C-1',
  }], manager), /اطلاعات شرکت بیمه معتبر/);
  assert.throws(() => mergeInsurers([], [{
    ...placeholder, validityJalali: '1405/08/29',
  }], manager), /اطلاعات شرکت بیمه معتبر/);
  const configured = { ...placeholder, contractNumber: 'C-1', validityJalali: '1405/08/29' };
  assert.deepEqual(JSON.parse(mergeInsurers([placeholder], [configured], manager)), [configured]);
});

test('Main insurer writes reject deletion, duplicate names and invalid contracts while preserving IDs', () => {
  const session = { role: 'manager', userId: 'u-manager', permissions: [] };
  const original = [{
    id: 'ins-1', name: 'Insurer One', contractNumber: 'C-1',
    validityJalali: '1405/08/29', capAmount: 5000000, isActive: true,
  }];
  const updated = [{ ...original[0], contractNumber: 'C-2' }];
  assert.equal(JSON.parse(mergeInsurers(original, updated, session))[0].id, 'ins-1');
  assert.throws(() => mergeInsurers(original, [], session), /حذف فیزیکی شرکت بیمه/);
  assert.throws(() => mergeInsurers(original, [
    original[0], { ...original[0], id: 'ins-2', name: ' insurer one ' },
  ], session), /نام شرکت بیمه باید یکتا/);
  assert.throws(() => mergeInsurers([], [{
    id: 'ins-bad', name: 'Insurer', contractNumber: '', validityJalali: '1405/08/29',
    capAmount: -1, isActive: true,
  }], session), /اطلاعات شرکت بیمه معتبر/);
  assert.throws(() => mergeInsurers(original, updated, {
    role: 'insurance_manager', permissions: ['submit_insurance_claims'],
  }), /مجوز/);
});

test('Main tariffs validate financial splits and prevent changes to historical tariff versions', () => {
  const session = { role: 'manager', userId: 'u-manager', permissions: [] };
  const insurer = { id: 'ins-1', name: 'Insurer One', isActive: true };
  const free = {
    id: 'tar-free', tariffType: 'free', serviceCode: 'S-1', serviceName: 'Free service',
    freePrice: 100000, contractPrice: 100000, insuranceShare: 0, patientShare: 0,
    version: 'V1', validFromJalali: '1405/08/29', isActive: true,
  };
  const created = JSON.parse(mergeTariffs([], [free], session, [], []));
  assert.equal(created[0].id, 'tar-free');
  assert.throws(() => mergeTariffs([], [{ ...free, insuranceShare: 1000 }], session, [], []), /تعرفه آزاد/);
  assert.throws(() => mergeTariffs([], [{
    ...free, id: 'bad-insurance', tariffType: 'insurance', insuranceId: 'missing',
  },], session, [], []), /شرکت بیمه تعرفه/);
  assert.throws(() => mergeTariffs([free], [], session, [], []), /حذف فیزیکی نسخه تعرفه/);
  assert.throws(() => mergeTariffs([free], [{ ...free, freePrice: 200000, contractPrice: 200000 }], session, [], [
    { id: 't-used', serviceRole: 'performed', performedTariffId: 'tar-free' },
  ]), /نسخه جدید بسازید/);
  const deactivated = JSON.parse(mergeTariffs([free], [{ ...free, isActive: false }], session, [], []));
  assert.equal(deactivated[0].isActive, false);

  const insuranceTariff = {
    id: 'tar-ins', tariffType: 'insurance', insuranceId: 'ins-1',
    serviceCode: 'I-1', serviceName: 'Insured service', freePrice: 0,
    contractPrice: 500000, insuranceShare: 350000, patientShare: 150000,
    version: 'V1', validFromJalali: '1405/08/29', isActive: true,
  };
  const validInsurance = JSON.parse(mergeTariffs([], [insuranceTariff], session, [insurer], []));
  assert.equal(validInsurance[0].insuranceId, 'ins-1');
  assert.throws(() => mergeTariffs([], [insuranceTariff], {
    role: 'accountant', permissions: ['view_insurance'],
  }, [insurer], []), /مجوز/);
});

test('doctor commission settlements are append-only, permission-checked and Main-stamped', () => {
  const original = [{ id: 'settle-1', doctorId: 'd-1', amount: 5000 }];
  const added = [...original, {
    id: 'settle-2', doctorId: 'd-2', doctorName: 'Doctor Two', periodType: 'patient_month',
    periodKey: '1405/08', amount: 7000, paidAtJalali: '1405/08/29',
    paidBy: 'Renderer Spoof', method: 'انتقال بانکی',
  }];
  const session = { role: 'accountant', userId: 'u-settlement', permissions: ['settle_doctors'] };
  const users = [{ id: 'u-settlement', fullName: 'Authenticated Accountant', isActive: true }];
  const merged = JSON.parse(mergeDoctorCommissionPayments(original, added, session, users));
  assert.equal(merged.length, 2);
  assert.equal(merged[1].paidBy, 'Authenticated Accountant');
  assert.throws(() => mergeDoctorCommissionPayments(original, added,
    { role: 'accountant', userId: 'u-no-permission', permissions: ['view_accounting'] }, users), /مجوز مستقل/);
  assert.throws(() => mergeDoctorCommissionPayments(original, added, session, []), /حساب ثبت‌کننده/);
  assert.throws(() => mergeDoctorCommissionPayments(original, [], session, users), /حذف سند تسویه پزشک/);
  assert.throws(() => mergeDoctorCommissionPayments(original, [{ ...original[0], amount: 1 }], session, users), /ویرایش سند تسویه پزشک/);
  assert.throws(() => mergeDoctorCommissionPayments(original, [...original, {
    ...added[1], id: 'bad-period', periodKey: '1405/14',
  }], session, users), /اطلاعات تسویه کارانه/);
});

test('hidden treatment rows are filtered in Main before crossing the IPC boundary', () => {
  const today = getCurrentJalaliDateTehran();
  const treatments = [
    { id: 'visible-1', dateJalali: today, isHiddenFromReception: false, grossAmount: 1000 },
    { id: 'hidden-1', dateJalali: today, isHiddenFromReception: true, grossAmount: 2000 },
  ];
  const restricted = JSON.parse(sanitizeTreatmentList(treatments, { role: 'receptionist', permissions: ['view_treatments'] }));
  assert.deepEqual(restricted.map(record => record.id), ['visible-1']);
  const permitted = JSON.parse(sanitizeTreatmentList(treatments, { role: 'doctor', permissions: ['view_treatments', 'view_hidden_treatments'] }));
  assert.deepEqual(permitted.map(record => record.id), ['visible-1', 'hidden-1']);
});


test('treatment financial fields require their independent grant, including mixed edits', () => {
  const today = '1405/08/29';
  const original = [{ id: 't-fin', dateJalali: today, grossAmount: 1000, insuranceShare: 300, patientShare: 700, discount: 0, netPayable: 700, discountReason: '' }];
  const financialOnly = [{ ...original[0], grossAmount: 1200 }];
  const billingFlagOnly = [{ ...original[0], isFreeByZeroFranchise: true, patientShare: 0, netPayable: 0 }];
  assert.throws(() => mergeTreatments(original, billingFlagOnly, { role: 'doctor', permissions: ['view_treatments', 'view_financial_balance', 'edit_treatments'] }, undefined, today), /اطلاعات مالی/);
  assert.equal(JSON.parse(mergeTreatments(original, billingFlagOnly, { role: 'doctor', permissions: ['view_treatments', 'view_financial_balance', 'edit_treatment_financials'] }, undefined, today))[0].isFreeByZeroFranchise, true);
  assert.throws(() => mergeTreatments(original, financialOnly, { role: 'doctor', permissions: ['view_treatments', 'view_financial_balance', 'edit_treatments'] }, undefined, today), /اطلاعات مالی/);
  assert.throws(() => mergeTreatments(original, financialOnly, { role: 'doctor', permissions: ['view_treatments', 'view_financial_balance', 'manage_tariffs'] }, undefined, today), /اطلاعات مالی/);
  assert.equal(JSON.parse(mergeTreatments(original, financialOnly, { role: 'doctor', permissions: ['view_treatments', 'view_financial_balance', 'edit_treatment_financials'] }, undefined, today))[0].grossAmount, 1200);

  const mixed = [{ ...original[0], grossAmount: 1200, notes: 'clinical note' }];
  assert.throws(() => mergeTreatments(original, mixed, { role: 'doctor', permissions: ['view_treatments', 'view_financial_balance', 'edit_treatment_financials'] }, undefined, today), /غیرمالی/);
  assert.throws(() => mergeTreatments(original, mixed, { role: 'doctor', permissions: ['view_treatments', 'view_financial_balance', 'edit_treatments'] }, undefined, today), /اطلاعات مالی/);
  assert.equal(JSON.parse(mergeTreatments(original, mixed, { role: 'doctor', permissions: ['view_treatments', 'view_financial_balance', 'edit_treatments', 'edit_treatment_financials'] }, undefined, today))[0].notes, 'clinical note');
});

test('treatment hidden state and creator are protected independently; treatment deletion stays forbidden', () => {
  const today = '1405/08/29';
  const original = [{ id: 't-hidden', dateJalali: today, createdBy: 'u-1', isHiddenFromReception: false, notes: 'before' }];
  assert.throws(() => mergeTreatments(original, [{ ...original[0], isHiddenFromReception: true }], { role: 'receptionist', permissions: ['view_treatments', 'edit_treatments'] }, undefined, today), /وضعیت مخفی/);
  assert.equal(JSON.parse(mergeTreatments(original, [{ ...original[0], isHiddenFromReception: true }], { role: 'insurance_manager', permissions: ['view_treatments', 'view_hidden_treatments', 'manage_hidden_treatments'] }, undefined, today))[0].isHiddenFromReception, true);
  assert.throws(() => mergeTreatments(original, [{ ...original[0], createdBy: 'u-2' }], { role: 'manager', permissions: [] }, undefined, today), /ثبت‌کننده/);
  assert.equal(JSON.parse(mergeTreatments(original, [], { role: 'manager', permissions: [] }, undefined, today)).length, 0);
});

test('non-financial treatment edits preserve authoritative financial values for users without financial read access', () => {
  const today = getCurrentJalaliDateTehran();
  const stored = {
    id: 't-redacted', fileNumber: 1, patientName: 'A B', doctorId: 'doc-1', doctorName: 'Doctor',
    serviceCode: 'S1', serviceName: 'Service', toothNumber: 16, dateJalali: today, time: '10:00',
    grossAmount: 1000, insuranceShare: 0, patientShare: 1000, discount: 100,
    discountReason: 'authorized discount', netPayable: 900, serviceRole: 'performed',
  };
  const redacted = {
    ...stored, grossAmount: 0, insuranceShare: 0, patientShare: 0, discount: 0,
    discountReason: undefined, netPayable: 0,
  };
  const edited = JSON.parse(mergeTreatments([stored], [{ ...redacted, notes: 'metadata corrected' }], {
    role: 'doctor', permissions: ['view_treatments', 'edit_treatments'],
  }, undefined, today))[0];
  assert.equal(edited.notes, 'metadata corrected');
  assert.equal(edited.grossAmount, 1000);
  assert.equal(edited.discount, 100);
  assert.equal(edited.netPayable, 900);
});

test('insurance-only treatment flag is hidden and editable only with its dedicated permissions', () => {
  const today = getCurrentJalaliDateTehran();
  const insuranceOnly = {
    id: 't-insurance-only', dateJalali: today, isInsuranceOnly: true,
    serviceRole: 'performed', insurerId: 'ins-1', referralLetterId: 'ref-1',
    insuranceClaimBaseAmount: 1000, insuranceClaimServiceName: 'Insurance service', insuranceClaimServiceCode: 'I-1',
    grossAmount: 1000, insuranceShare: 1000, patientShare: 0, discount: 0, netPayable: 0,
  };
  assert.deepEqual(
    JSON.parse(sanitizeTreatmentList([insuranceOnly], { role: 'doctor', permissions: ['view_treatments'] }, today)),
    [],
  );
  assert.equal(
    JSON.parse(sanitizeTreatmentList([insuranceOnly], {
      role: 'doctor', permissions: ['view_treatments', 'view_insurance_only_treatments'],
    }, today))[0].isInsuranceOnly,
    true,
  );
  assert.throws(() => mergeTreatments([insuranceOnly], [{ ...insuranceOnly, isInsuranceOnly: false }], {
    role: 'doctor', permissions: ['view_treatments', 'view_insurance_only_treatments', 'edit_treatments'],
  }, undefined, today), /مجوز مستقل ویرایش/);
  assert.equal(JSON.parse(mergeTreatments([insuranceOnly], [{ ...insuranceOnly, isInsuranceOnly: false }], {
    role: 'doctor', permissions: ['view_treatments', 'view_insurance_only_treatments', 'edit_insurance_only_treatments'],
  }, undefined, today))[0].isInsuranceOnly, false);
});

test('Main-process treatment reader enforces separate view and edit/delete scopes', () => {
  const rows = [
    { id: 'today', fileNumber: 4, dateJalali: '1405/08/29', isHiddenFromReception: false,
      patientName: 'A B', serviceName: 'Today', serviceCode: 'T-1', toothNumber: 16,
      doctorId: 'doc-1', doctorName: 'Doctor', grossAmount: 900, insuranceShare: 0,
      patientShare: 900, discount: 0, netPayable: 900, notes: 'private note' },
    { id: 'old', fileNumber: 4, dateJalali: '1405/08/28', isHiddenFromReception: false,
      serviceName: 'Past', grossAmount: 500 },
    { id: 'hidden', fileNumber: 4, dateJalali: '1405/08/29', isHiddenFromReception: true,
      serviceName: 'Hidden' },
  ];
  assert.deepEqual(JSON.parse(sanitizeTreatmentList(rows, { role: 'doctor', permissions: ['view_treatments'] }, '1405/08/29')).map(row => row.id), ['today']);
  assert.deepEqual(JSON.parse(sanitizeTreatmentList(rows, { role: 'doctor', permissions: ['view_treatments', 'view_all_treatments'] }, '1405/08/29')).map(row => row.id), ['today', 'old']);
  assert.deepEqual(JSON.parse(sanitizeTreatmentList(rows, { role: 'accountant', permissions: ['view_accounting'] }, '1405/08/29')), []);
  assert.deepEqual(JSON.parse(sanitizeTreatmentList(rows, { role: 'assistant', permissions: ['create_treatments'] }, '1405/08/29')), []);

  const editOnly = JSON.parse(sanitizeTreatmentList(rows, { role: 'assistant', permissions: ['edit_treatments'] }, '1405/08/29'));
  assert.deepEqual(editOnly.map(row => row.id), ['today']);
  assert.equal(editOnly[0].serviceName, 'Today');
  assert.equal(editOnly[0].patientName, 'A B');
  assert.equal(editOnly[0].notes, 'private note');
  assert.equal(editOnly[0].grossAmount, undefined);
  assert.equal(editOnly[0].createdBy, undefined);
  assert.equal(editOnly[0].insuranceName, undefined);

  const deleteOnly = JSON.parse(sanitizeTreatmentList(rows, { role: 'assistant', permissions: ['delete_treatments'] }, '1405/08/29'));
  assert.deepEqual(deleteOnly.map(row => row.id), ['today']);
  assert.equal(Boolean(deleteOnly[0].id), true);
});

test('patient balance fields require the page, record and balance-view grants', () => {
  const raw = JSON.stringify([{
    id: 'patient-balance-scope', fileNumber: 4, firstName: 'A', lastName: 'B',
    balance: 750000, installmentBalance: 420000, isActive: true,
  }]);
  const base = ['access_patients_page', 'view_patients', 'open_patient_record'];
  const hidden = JSON.parse(sanitizePatientList(raw, {
    role: 'receptionist', permissions: [...base],
  }))[0];
  assert.equal(hidden.balance, 0);
  assert.equal(hidden.installmentBalance, 0);

  const visible = JSON.parse(sanitizePatientList(raw, {
    role: 'receptionist', permissions: [...base, 'view_patient_payment_balance'],
  }))[0];
  assert.equal(visible.balance, 750000);
  assert.equal(visible.installmentBalance, 420000);
});

test('Main-process payment reader scopes ordinary viewers to today and never grants history from create_payments', () => {
  const rows = [
    { id: 'pay-today', dateJalali: '1405/08/29' },
    { id: 'pay-old', dateJalali: '1405/08/28' },
  ];
  assert.deepEqual(JSON.parse(sanitizePaymentList(rows, { role: 'receptionist', permissions: ['access_patients_page', 'view_patients', 'open_patient_record', 'view_payments', 'create_payments'] }, '1405/08/29')).map(row => row.id), ['pay-today']);
  assert.deepEqual(JSON.parse(sanitizePaymentList(rows, { role: 'accountant', permissions: ['view_all_payments'] }, '1405/08/29')).map(row => row.id), ['pay-today', 'pay-old']);
  assert.deepEqual(
    JSON.parse(sanitizePaymentList(rows, { role: 'accountant', permissions: ['view_accounting'] }, '1405/08/29')).map(row => row.id),
    ['pay-today', 'pay-old'],
  );
  assert.deepEqual(JSON.parse(sanitizePaymentList(rows, { role: 'receptionist', permissions: ['create_payments'] }, '1405/08/29')), []);
});


test('Main validates new installment plans and reconciles the downpayment without double-deducting patient balance', () => {
  const now = new Date('2026-11-19T10:00:00.000Z');
  const users = [{ id: 'u-plan', fullName: 'Authenticated Plan Manager', isActive: true }];
  const session = { role: 'accountant', userId: 'u-plan', permissions: ['create_installment_plans', 'create_payments'] };
  const storedPatient = patient({ balance: 1000, installmentBalance: 0 });
  const plan = {
    id: 'plan-new', planNumber: 201, fileNumber: 1, patientName: 'Renderer Patient',
    totalAmount: 1000, downpayment: 200, installmentCount: 2,
    firstDueDateJalali: '1405/09/01', status: 'active', balanceTransferred: true,
    notes: 'two-month plan', createdBy: 'Renderer Spoof', createdAtJalali: '1300/01/01',
    installments: [
      { id: 'inst-1', installmentIndex: 1, dueDateJalali: '1405/09/01', amount: 400, paidAmount: 0, status: 'unpaid' },
      { id: 'inst-2', installmentIndex: 2, dueDateJalali: '1405/10/01', amount: 400, paidAmount: 0, status: 'unpaid' },
    ],
  };
  const created = JSON.parse(mergeInstallmentPlanUpdates([], [plan], session, users, [storedPatient], now));
  assert.equal(created[0].planNumber, 201);
  const afterOlderClinicPlan = JSON.parse(mergeInstallmentPlanUpdates([
    { id: 'old-global-plan', planNumber: 900, fileNumber: 99, installments: [], status: 'completed' },
  ], [{ ...plan, planNumber: 201 }], session, users, [storedPatient], now));
  assert.equal(afterOlderClinicPlan.find(item => item.id === 'plan-new').planNumber, 901);
  assert.equal(created[0].patientName, 'A B');
  assert.equal(created[0].createdBy, 'Authenticated Plan Manager');
  assert.equal(created[0].createdAtJalali, getCurrentJalaliDateTehran(now));

  const oversizedPlanOne = {
    ...plan,
    id: 'plan-over-1',
    planNumber: 201,
    totalAmount: 600,
    downpayment: 0,
    installmentCount: 2,
    installments: [
      { id: 'inst-over-1', installmentIndex: 1, dueDateJalali: '1405/09/01', amount: 300, paidAmount: 0, status: 'unpaid' },
      { id: 'inst-over-1b', installmentIndex: 2, dueDateJalali: '1405/10/01', amount: 300, paidAmount: 0, status: 'unpaid' },
    ],
  };
  const oversizedPlanTwo = {
    ...oversizedPlanOne,
    id: 'plan-over-2',
    planNumber: 202,
    installments: [
      { ...oversizedPlanOne.installments[0], id: 'inst-over-2' },
      { ...oversizedPlanOne.installments[1], id: 'inst-over-2b' },
    ],
  };
  assert.throws(() => mergeInstallmentPlanUpdates(
    [], [oversizedPlanOne, oversizedPlanTwo], session, users, [storedPatient], now,
  ), /مجموع طرح‌های جدید/);

  const receipt = {
    id: 'pay-downpayment', receiptNumber: 5001, fileNumber: 1, patientName: 'A B',
    grossAmount: 200, discount: 0, netAmount: 200, cashAmount: 200, cardAmount: 0,
    paymentMethod: 'نقدی', dateJalali: '1405/08/29', time: '10:00',
    notes: 'پیش‌پرداخت طرح اقساط 201', installmentPlanId: 'plan-new',
    installmentPaymentKind: 'downpayment', createdBy: 'Renderer Spoof',
  };
  const patientDeltas = calculatePatientBalanceDeltas([], [], [], [receipt], [], [], [], created);
  assert.deepEqual([...patientDeltas], [[1, -1000]]);
  const installmentDeltas = getInstallmentBalanceDeltas([], created);
  assert.deepEqual([...installmentDeltas], [[1, -800]]);
  assert.throws(() => calculatePatientBalanceDeltas([], [], [], [], [], [], [], created), /پیش‌پرداخت/);
  assert.throws(() => calculatePatientBalanceDeltas([], [], [], [{
    ...receipt, installmentPlanId: 'wrong-plan',
  }], [], [], [], created), /طرح جدید/);

  const updatedPatient = patient({ balance: 0, installmentBalance: 800 });
  const persisted = JSON.parse(mergePatientUpdates(
    [storedPatient], [updatedPatient], session, installmentDeltas, patientDeltas,
  ))[0];
  assert.equal(persisted.balance, 0);
  assert.equal(persisted.installmentBalance, 800);

  const malformed = {
    ...plan,
    id: 'bad-plan',
    planNumber: 202,
    installments: [
      plan.installments[0],
      { ...plan.installments[1], amount: 799 },
    ],
  };
  assert.throws(() => mergeInstallmentPlanUpdates(
    created, [created[0], malformed], session, users, [storedPatient], now,
  ), /ساختار اولیه/);
  assert.throws(() => mergeInstallmentPlanUpdates([], [plan], {
    role: 'accountant', userId: 'u-plan', permissions: ['create_payments'],
  }, users, [storedPatient], now), /مجوز مستقل/);
  assert.throws(() => mergeInstallmentPlanUpdates([], [plan], session, users, [
    patient({ balance: 999, installmentBalance: 0 }),
  ], now), /ساختار اولیه/);
});

test('Main installment payment and void restore the exact remaining patient balance', () => {
  const now = new Date('2026-11-19T10:00:00.000Z');
  const users = [{ id: 'u-plan', fullName: 'Authenticated Accountant', isActive: true }];
  const oldPatient = patient({ balance: 0, installmentBalance: 800 });
  const plan = {
    id: 'plan-paid', planNumber: 201, fileNumber: 1, patientName: 'A B',
    totalAmount: 1000, downpayment: 200, installmentCount: 2,
    firstDueDateJalali: '1405/09/01', status: 'active', balanceTransferred: true,
    createdBy: 'Authenticated Accountant', createdAtJalali: '1405/08/29',
    installments: [
      { id: 'inst-1', installmentIndex: 1, dueDateJalali: '1405/09/01', amount: 400, paidAmount: 0, status: 'unpaid' },
      { id: 'inst-2', installmentIndex: 2, dueDateJalali: '1405/10/01', amount: 400, paidAmount: 0, status: 'unpaid' },
    ],
  };
  const paySession = { role: 'accountant', userId: 'u-plan', permissions: ['pay_installments', 'create_payments'] };
  const paid = JSON.parse(mergeInstallmentPlanUpdates([plan], [{
    ...plan,
    installments: [
      { ...plan.installments[0], paidAmount: 100, status: 'partial', paidDateJalali: '1300/01/01' },
      plan.installments[1],
    ],
  }], paySession, users, [oldPatient], now));
  assert.equal(paid[0].installments[0].paidDateJalali, getCurrentJalaliDateTehran(now));

  const receipt = {
    id: 'pay-one', fileNumber: 1, grossAmount: 100, discount: 0, netAmount: 100,
    cashAmount: 100, cardAmount: 0, paymentMethod: 'نقدی - پرداخت قسط',
    notes: 'پرداخت قسط 1 از طرح شماره 201', installmentPlanId: 'plan-paid',
    installmentId: 'inst-1', installmentPaymentKind: 'installment',
  };
  const patientDeltas = calculatePatientBalanceDeltas([], [], [], [receipt], [], [], [plan], paid);
  assert.deepEqual([...patientDeltas], []);
  const installmentDeltas = getInstallmentBalanceDeltas([plan], paid);
  assert.deepEqual([...installmentDeltas], [[1, 100]]);
  const afterPayment = patient({ balance: 0, installmentBalance: 700 });
  const paidPatient = JSON.parse(mergePatientUpdates(
    [oldPatient], [afterPayment], paySession, installmentDeltas, patientDeltas,
  ))[0];
  assert.equal(paidPatient.installmentBalance, 700);

  const voidSession = { role: 'accountant', userId: 'u-plan', permissions: ['void_installment_plans'] };
  const voided = JSON.parse(mergeInstallmentPlanUpdates(
    paid, [{ ...paid[0], status: 'voided' }], voidSession, users, [afterPayment], now,
  ));
  assert.equal(voided[0].status, 'voided');
  const voidDeltas = getInstallmentBalanceDeltas(paid, voided);
  const voidPatientDeltas = calculatePatientBalanceDeltas([], [], [], [], [], [], paid, voided);
  assert.deepEqual([...voidDeltas], [[1, 700]]);
  assert.deepEqual([...voidPatientDeltas], [[1, 700]]);
  const restored = JSON.parse(mergePatientUpdates(
    [afterPayment], [patient({ balance: 700, installmentBalance: 0 })],
    voidSession, voidDeltas, voidPatientDeltas,
  ))[0];
  assert.equal(restored.balance, 700);
  assert.equal(restored.installmentBalance, 0);
  assert.throws(() => mergeInstallmentPlanUpdates(
    paid, [{ ...paid[0], status: 'voided' }],
    { role: 'accountant', userId: 'u-plan', permissions: ['view_all_installments'] },
    users, [afterPayment], now,
  ), /مجوز مستقل/);
});

test('restricted installment-payment permission never receives clinic-wide installment plans', () => {
  const plans = [
    { id: 'plan-1', fileNumber: 1, patientName: 'Patient One', totalAmount: 1000 },
    { id: 'plan-2', fileNumber: 2, patientName: 'Patient Two', totalAmount: 2000 },
  ];
  assert.deepEqual(JSON.parse(sanitizeInstallmentPlanList(plans, { role: 'receptionist', permissions: ['manage_installments_restricted'] })), []);
  assert.deepEqual(JSON.parse(sanitizeInstallmentPlanList(plans, { role: 'accountant', permissions: ['view_all_installments'] })), plans);
  assert.deepEqual(JSON.parse(sanitizeInstallmentPlanList(plans, { role: 'accountant', permissions: ['view_installments'] })), plans);
});

test('financial audit events are Main-generated with actor, treatment, timestamp and exact changed values', () => {
  const previous = [{ id: 't-audit', grossAmount: 1000, discount: 0, netPayable: 1000 }];
  const next = [{ id: 't-audit', grossAmount: 1200, discount: 100, netPayable: 1100 }];
  const events = createTreatmentFinancialAuditEvents(previous, next, { userId: 'u-1' }, [{ id: 'u-1', fullName: 'Trusted Actor', isActive: true }], new Date('2026-11-19T10:00:00.000Z'));
  assert.equal(events.length, 1);
  assert.equal(events[0].actorId, 'u-1');
  assert.equal(events[0].actorName, 'Trusted Actor');
  assert.equal(events[0].treatmentId, 't-audit');
  assert.deepEqual(events[0].changedFields, ['grossAmount', 'discount', 'netPayable']);
  assert.deepEqual(events[0].previousValues, { grossAmount: 1000, discount: 0, netPayable: 1000 });
  assert.deepEqual(events[0].newValues, { grossAmount: 1200, discount: 100, netPayable: 1100 });
  assert.equal(events[0].occurredAtUtc, '2026-11-19T10:00:00.000Z');
  assert.throws(() => createTreatmentFinancialAuditEvents(previous, next, { userId: 'spoofed' }, [{ id: 'u-1', fullName: 'Trusted Actor', isActive: true }]), /حساب ثبت‌کننده/);
});



test('Main-generated financial audit covers payments, submission, review, insurance receipts, installments and payroll', () => {
  const previous = {
    payments: [],
    claims: [
      { id: 'claim-submit', fileNumber: 8, treatmentId: 'billing-audit', insurerId: 'ins-audit',
        claimedAmount: 800, expectedInsuranceAmount: 800, acceptedAmount: 0, rejectedAmount: 0,
        submissionStatus: 'unsubmitted', status: 'submitted' },
      { id: 'claim-review', fileNumber: 9, treatmentId: 'billing-review', insurerId: 'ins-audit',
        claimedAmount: 900, expectedInsuranceAmount: 900, acceptedAmount: 0, rejectedAmount: 0,
        submissionStatus: 'submitted', status: 'submitted' },
    ],
    insurance_receipts: [],
    installment_plans: [{
      id: 'plan-audit', fileNumber: 8, totalAmount: 500, status: 'active',
      installments: [{ id: 'inst-audit', amount: 500, paidAmount: 0, status: 'unpaid' }],
    }],
    expenses: [],
    doctor_commission_payments: [],
    staff: [{ id: 'staff-audit', payrollAdjustments: [], payrollPayments: [] }],
  };
  const next = {
    payments: [{
      id: 'pay-audit', receiptNumber: 5001, fileNumber: 8, grossAmount: 100,
      discount: 0, netAmount: 100, cashAmount: 100, cardAmount: 0,
      paymentMethod: 'نقدی', dateJalali: '1405/08/29', createdBy: 'Renderer Spoof',
    }],
    claims: [
      { ...previous.claims[0], submissionStatus: 'submitted', submissionBatchNo: 'BATCH-A',
        submissionDateJalali: '1405/08/29', submittedBy: 'Trusted Insurance Actor' },
      { ...previous.claims[1], acceptedAmount: 600, rejectedAmount: 100,
        managerDecision: 'remain_receivable', decisionDateJalali: '1405/08/29' },
    ],
    insurance_receipts: [{
      id: 'insurance-receipt-audit', claimId: 'claim-review', treatmentId: 'billing-review',
      fileNumber: 9, amount: 50, dateJalali: '1405/08/29', method: 'انتقال بانکی',
      createdBy: 'Trusted Insurance Actor',
    }],
    installment_plans: [{
      ...previous.installment_plans[0],
      installments: [{ id: 'inst-audit', amount: 500, paidAmount: 100, status: 'partial', paidDateJalali: '1405/08/29' }],
    }],
    expenses: [{
      id: 'expense-audit', dateJalali: '1405/08/29', category: 'مواد', amount: 200,
      method: 'نقدی', description: 'خرید مواد', createdBy: 'Trusted Actor',
    }],
    doctor_commission_payments: [{
      id: 'commission-audit', doctorId: 'doctor-1', doctorName: 'Doctor',
      periodType: 'patient_month', periodKey: '1405/08', amount: 300,
      paidAtJalali: '1405/08/29', paidBy: 'Renderer Spoof', method: 'انتقال بانکی',
    }],
    staff: [{
      id: 'staff-audit',
      payrollAdjustments: [{
        id: 'adjustment-audit', category: 'fine', direction: 'deduction',
        dateJalali: '1405/08/29', amount: 40, reason: 'ثبت تستی',
        createdBy: 'Renderer Spoof', deductFromSalary: true,
      }],
      payrollPayments: [{
        id: 'payroll-audit', periodKey: '1405/08', amount: 1000,
        paidAtJalali: '1405/08/29', paidBy: 'Renderer Spoof', method: 'انتقال بانکی',
      }],
    }],
  };
  const now = new Date('2026-11-19T10:00:00.000Z');
  const events = createFinancialAuditEvents(previous, next,
    { userId: 'u-audit', role: 'accountant', permissions: [] },
    [{ id: 'u-audit', fullName: 'Authenticated Financial Actor', isActive: true }],
    now,
  );
  const actions = events.map(event => event.action);
  for (const action of [
    'ثبت رسید دریافت وجه', 'ارسال مطالبه بیمه',
    'ثبت نتیجه رسیدگی و تصمیم مالی بیمه', 'ثبت وصول وجه بیمه',
    'ثبت پرداخت قسط', 'ثبت هزینه', 'ثبت تسویه کارانه پزشک',
    'ثبت قلم فیش حقوقی', 'ثبت واریز حقوق پرسنل',
  ]) assert.ok(actions.includes(action), action);
  assert.equal(events.length, 9);
  for (const event of events) {
    assert.equal(event.actorId, 'u-audit');
    assert.equal(event.actorName, 'Authenticated Financial Actor');
    assert.equal(event.occurredAtUtc, now.toISOString());
    assert.equal(event.outcome, 'success');
    assert.ok(Array.isArray(event.changedFields));
    assert.ok(Object.keys(event.newValues).length > 0);
  }
  assert.throws(() => createFinancialAuditEvents(previous, next,
    { userId: 'spoofed', role: 'accountant', permissions: [] },
    [{ id: 'u-audit', fullName: 'Authenticated Financial Actor', isActive: true }],
    now,
  ), /حساب ثبت‌کننده گزارش مالی/);
});

test('voided payments create an append-only financial audit event with the original receipt values', () => {
  const { createFinancialAuditEvents } = require('./storage-authorization.cjs');
  const receipt = {
    id: 'pay-audit-void', receiptNumber: 6123, fileNumber: 9, grossAmount: 1250,
    discount: 250, netAmount: 1000, cashAmount: 1000, cardAmount: 0,
    paymentMethod: 'cash', dateJalali: '1405/08/28', time: '10:30',
    createdBy: 'Cashier',
  };
  const events = createFinancialAuditEvents({ payments: [receipt] }, { payments: [] },
    { userId: 'manager-void', role: 'manager', permissions: [] },
    [{ id: 'manager-void', fullName: 'Clinic Manager', isActive: true }],
    new Date('2026-11-20T10:00:00.000Z'));
  const event = events.find(item => item.action === 'حذف رسید پرداخت');
  assert.ok(event);
  assert.equal(event.actorName, 'Clinic Manager');
  assert.equal(event.previousValues.receiptNumber, 6123);
  assert.equal(event.previousValues.grossAmount, 1250);
  assert.equal(event.outcome, 'success');
});

test('audit history is append-only and Renderer cannot forge actor or timestamp', () => {
  const original = [{ id: 'old-log', actorId: 'u-old', actorName: 'Old Actor', module: 'patients', action: 'old event', timestampJalali: '1405/01/01', outcome: 'success' }];
  const changedAndNew = [
    { ...original[0], action: 'tampered old event' },
    { id: 'new-log', actorId: 'spoofed-user', actorName: 'Spoofed', timestampJalali: '1300/01/01', module: 'patients', action: 'view record', outcome: 'success' },
  ];
  const merged = JSON.parse(mergeSafeAuditUpdates(original, changedAndNew, { userId: 'u-real' }, [
    { id: 'u-real', fullName: 'Authenticated Actor', isActive: true },
  ], new Date('2026-11-19T10:00:00.000Z')));
  assert.equal(merged.length, 2);
  assert.equal(merged[0].actorId, 'u-real');
  assert.equal(merged[0].actorName, 'Authenticated Actor');
  assert.equal(merged[0].occurredAtUtc, '2026-11-19T10:00:00.000Z');
  assert.notEqual(merged[0].timestampJalali, '1300/01/01');
  assert.equal(merged[1].action, 'old event');
  assert.equal(merged[1].actorId, 'u-old');
});

test('existing Main-owned financial audit rows can be echoed while new forged financial rows remain rejected', () => {
  const trustedFinancialEvent = {
    id: 'trusted-financial-log',
    actorId: 'u-real',
    actorName: 'Authenticated Actor',
    treatmentId: 't-42',
    module: 'درمان',
    action: 'ثبت درمان با اطلاعات مالی',
    target: 't-42',
    timestampJalali: '1405/08/29 - 12:30:00',
    occurredAtUtc: '2026-11-20T09:00:00.000Z',
    changedFields: ['grossAmount', 'netPayable'],
    previousValues: { grossAmount: null, netPayable: null },
    newValues: { grossAmount: 1000, netPayable: 1000 },
    outcome: 'success',
    details: 'رویداد مالی معتبر ایجادشده در پردازش اصلی.',
  };
  const original = [trustedFinancialEvent, {
    id: 'old-log',
    actorId: 'u-old',
    actorName: 'Old Actor',
    module: 'patients',
    action: 'old event',
    timestampJalali: '1405/01/01',
    outcome: 'success',
  }];
  const incomingEcho = [
    { ...trustedFinancialEvent },
    { ...original[1], action: 'tampered old event' },
    { id: 'new-log', module: 'patients', action: 'view record', outcome: 'success' },
  ];

  const merged = JSON.parse(mergeSafeAuditUpdates(original, incomingEcho, {
    userId: 'u-real',
  }, [{ id: 'u-real', fullName: 'Authenticated Actor', isActive: true }],
  new Date('2026-11-20T10:00:00.000Z')));

  assert.equal(merged.length, 3);
  assert.deepEqual(merged.find(entry => entry.id === trustedFinancialEvent.id), trustedFinancialEvent);
  assert.equal(merged.find(entry => entry.id === 'old-log').action, 'old event');
  const newEntry = merged.find(entry => entry.id === 'new-log');
  assert.equal(newEntry.actorId, 'u-real');
  assert.equal(newEntry.actorName, 'Authenticated Actor');
  assert.equal(newEntry.occurredAtUtc, '2026-11-20T10:00:00.000Z');
});

test('audit history cannot be deleted or forged as a financial audit from Renderer', () => {
  const original = [{ id: 'old-log', actorId: 'u-old', module: 'patients', action: 'old event', outcome: 'success' }];
  const omitted = JSON.parse(mergeSafeAuditUpdates(original, [], { userId: 'u-real' }, [
    { id: 'u-real', fullName: 'Actor', isActive: true },
  ]));
  assert.deepEqual(omitted, original);
  assert.throws(() => mergeSafeAuditUpdates(original, [{
    id: 'fake-financial', module: 'درمان', action: 'ویرایش اطلاعات مالی درمان',
    treatmentId: 't-1', changedFields: ['grossAmount'], previousValues: { grossAmount: 1 },
    newValues: { grossAmount: 2 }, outcome: 'success',
  }], { userId: 'u-real' }, [{ id: 'u-real', fullName: 'Actor', isActive: true }]), /رزروشده/);
  assert.throws(() => mergeSafeAuditUpdates(original, [{
    id: 'fake-create-financial', module: 'درمان', action: 'ثبت درمان با اطلاعات مالی', outcome: 'success',
  }], { userId: 'u-real' }, [{ id: 'u-real', fullName: 'Actor', isActive: true }]), /رزروشده/);
  assert.throws(() => mergeSafeAuditUpdates(original, [{
    id: 'fake-cross-module-financial', module: 'patients', action: 'ویرایش اطلاعات مالی درمان', outcome: 'success',
  }], { userId: 'u-real' }, [{ id: 'u-real', fullName: 'Actor', isActive: true }]), /رزروشده/);
  assert.throws(() => mergeSafeAuditUpdates(original, [{
    id: 'fake-financial-whitespace', module: 'patients', action: 'ویرایش اطلاعات مالی درمان ', outcome: 'success',
  }], { userId: 'u-real' }, [{ id: 'u-real', fullName: 'Actor', isActive: true }]), /رزروشده/);
});


test('patient installment viewers get full plan status only for the selected patient, without receipt history', () => {
  const plans = [
    {
      id: 'plan-active', planNumber: 201, fileNumber: 10, patientName: 'Private Patient',
      totalAmount: 9000, downpayment: 1000, installmentCount: 2,
      firstDueDateJalali: '1405/09/01', status: 'active', notes: 'private note',
      createdBy: 'manager', createdAtJalali: '1405/08/20',
      installments: [
        { id: 'inst-paid', installmentIndex: 1, dueDateJalali: '1405/09/01', amount: 4000, paidAmount: 4000, status: 'paid', paidDateJalali: '1405/08/20' },
        { id: 'inst-open', installmentIndex: 2, dueDateJalali: '1405/10/01', amount: 4000, paidAmount: 1000, status: 'partial', paidDateJalali: '1405/08/25' },
      ],
    },
    {
      id: 'plan-complete', planNumber: 202, fileNumber: 10, totalAmount: 1000, downpayment: 0,
      installmentCount: 1, firstDueDateJalali: '1405/09/01', status: 'completed',
      installments: [{ id: 'inst-complete', installmentIndex: 1, dueDateJalali: '1405/09/01', amount: 1000, paidAmount: 1000 }],
    },
    { id: 'plan-other', planNumber: 203, fileNumber: 20, totalAmount: 5000, status: 'active', installments: [] },
  ];
  const scoped = JSON.parse(sanitizeRestrictedInstallmentPlans(plans, 10, 'Private Patient', true));
  assert.deepEqual(scoped.map(plan => plan.id), ['plan-active', 'plan-complete']);
  assert.equal(scoped[0].planNumber, 201);
  assert.equal(scoped[0].totalAmount, 9000);
  assert.equal(scoped[0].downpayment, 1000);
  assert.equal(scoped[0].installmentCount, 2);
  assert.equal(scoped[0].installments[0].status, 'paid');
  assert.equal(scoped[0].installments[0].dueDateJalali, '1405/09/01');
  assert.equal(scoped[0].installments[1].status, 'partial');
  assert.equal(scoped[0].createdBy, '');
  assert.equal(scoped[0].notes, undefined);
  assert.equal(scoped[1].status, 'completed');
});

test('restricted installment reader returns only the selected patient and payment-minimum fields', () => {
  const plans = [
    { id: 'plan-a', fileNumber: 10, patientName: 'Private Patient', totalAmount: 9000, notes: 'private note', createdBy: 'manager', installments: [
      { id: 'inst-a', installmentIndex: 1, dueDateJalali: '1405/09/01', amount: 3000, paidAmount: 1000, status: 'partial', paidDateJalali: '1405/08/20' },
    ] },
    { id: 'plan-b', fileNumber: 20, patientName: 'Other Patient', totalAmount: 8000, installments: [
      { id: 'inst-b', installmentIndex: 1, dueDateJalali: '1405/09/02', amount: 4000, paidAmount: 0, status: 'unpaid' },
    ] },
  ];
  const scoped = JSON.parse(sanitizeRestrictedInstallmentPlans(plans, 10));
  assert.equal(scoped.length, 1);
  assert.equal(scoped[0].fileNumber, 10);
  assert.equal(scoped[0].patientName, '');
  assert.equal(scoped[0].totalAmount, 0);
  assert.equal(scoped[0].notes, undefined);
  assert.equal(scoped[0].createdBy, '');
  assert.deepEqual(scoped[0].installments[0], {
    id: 'inst-a', installmentIndex: 1, dueDateJalali: '1405/09/01',
    amount: 3000, paidAmount: 1000, status: 'partial',
  });
});

test('restricted installment payment merges only selected patient payment amounts and preserves all other records', () => {
  const existing = [
    { id: 'plan-a', fileNumber: 10, patientName: 'Patient A', totalAmount: 3000, notes: 'private', installments: [
      { id: 'inst-a', installmentIndex: 1, dueDateJalali: '1405/09/01', amount: 3000, paidAmount: 1000, status: 'partial', paidDateJalali: '1405/08/20' },
    ] },
    { id: 'plan-b', fileNumber: 20, patientName: 'Patient B', totalAmount: 4000, installments: [
      { id: 'inst-b', installmentIndex: 1, dueDateJalali: '1405/09/02', amount: 4000, paidAmount: 0, status: 'unpaid' },
    ] },
  ];
  const restrictedIncoming = [{
    id: 'plan-a', fileNumber: 10, patientName: '', totalAmount: 0,
    installments: [{ id: 'inst-a', installmentIndex: 1, amount: 3000, paidAmount: 2000, status: 'partial', paidDateJalali: '1405/08/29' }],
  }];
  const merged = JSON.parse(mergeRestrictedInstallmentPlanUpdates(existing, restrictedIncoming, {
    role: 'receptionist', permissions: ['manage_installments_restricted'],
  }, 10));
  assert.equal(merged[0].totalAmount, 3000);
  assert.equal(merged[0].notes, 'private');
  assert.equal(merged[0].installments[0].dueDateJalali, '1405/09/01');
  assert.equal(merged[0].installments[0].paidAmount, 2000);
  assert.equal(merged[1].patientName, 'Patient B');
  assert.equal(merged[1].installments[0].paidAmount, 0);
  assert.deepEqual(JSON.parse(mergeRestrictedInstallmentPlanUpdates(existing, [], { role: 'receptionist', permissions: ['manage_installments_restricted'] }, null)), existing);
  const unchangedScopedSnapshot = JSON.parse(sanitizeRestrictedInstallmentPlans(existing, 10, 'Patient A', true));
  assert.deepEqual(JSON.parse(mergeRestrictedInstallmentPlanUpdates(existing, unchangedScopedSnapshot, {
    role: 'receptionist', permissions: ['pay_installments'],
  }, null)), existing);
  assert.deepEqual(JSON.parse(mergeRestrictedInstallmentPlanUpdates(existing, restrictedIncoming.map(plan => ({ ...plan, installments: [{ ...plan.installments[0], paidAmount: 1000 }] })), { role: 'receptionist', permissions: ['pay_installments'] }, 10))[1], existing[1]);
  assert.throws(() => mergeRestrictedInstallmentPlanUpdates(existing, restrictedIncoming, {
    role: 'receptionist', permissions: ['manage_installments_restricted'],
  }, 20), /پرونده انتخاب‌شده/);
  assert.throws(() => mergeRestrictedInstallmentPlanUpdates(existing, [{
    ...restrictedIncoming[0], installments: [{ ...restrictedIncoming[0].installments[0], paidAmount: 4000 }],
  }], { role: 'receptionist', permissions: ['manage_installments_restricted'] }, 10), /محدوده پرداخت/);
  assert.throws(() => mergeRestrictedInstallmentPlanUpdates(existing, restrictedIncoming, {
    role: 'receptionist', permissions: ['view_patient_installments'],
  }, 10), /مجوز محدود اقساط/);
});


test('new treatment creator and creation time are derived from the authenticated Main session', () => {
  const created = JSON.parse(mergeTreatments([], [{
    id: 't-created', grossAmount: 1000, createdBy: 'forged actor', createdAtJalali: '1300/01/01',
  }], {
    role: 'doctor', userId: 'u-real', permissions: ['create_treatments'],
  }, [{ id: 'u-real', fullName: 'Trusted Doctor', isActive: true }]))[0];
  assert.equal(created.createdBy, 'Trusted Doctor');
  assert.notEqual(created.createdAtJalali, '1300/01/01');
  assert.throws(() => mergeTreatments([], [{
    id: 't-hidden-new', grossAmount: 1000, isHiddenFromReception: true,
  }], {
    role: 'doctor', userId: 'u-real', permissions: ['create_treatments'],
  }, [{ id: 'u-real', fullName: 'Trusted Doctor', isActive: true }]), /ثبت درمان مخفی/);
});

test('new treatment financial values are audited with null previous values', () => {
  const users = [{ id: 'u-real', fullName: 'Trusted Doctor', isActive: true }];
  const session = { userId: 'u-real', role: 'doctor', permissions: ['create_treatments'] };
  const created = JSON.parse(mergeTreatments([], [{
    id: 't-new-audit', grossAmount: 1000, insuranceShare: 300, patientShare: 700,
    discount: 0, netPayable: 700,
  }], session, users));
  const events = createTreatmentFinancialAuditEvents([], created, session, users, new Date('2026-11-19T10:00:00.000Z'));
  assert.equal(events.length, 1);
  assert.equal(events[0].action, 'ثبت درمان با اطلاعات مالی');
  assert.equal(events[0].treatmentId, 't-new-audit');
  assert.deepEqual(events[0].previousValues, {
    grossAmount: null, insuranceShare: null, patientShare: null, discount: null, netPayable: null,
  });
});


test('restricted installment payments require matching new receipts and preserve completion state', () => {
  const existingPlans = [{
    id: 'plan-close', fileNumber: 30, status: 'active', installments: [
      { id: 'inst-close', installmentIndex: 1, dueDateJalali: '1405/09/01', amount: 500, paidAmount: 0, status: 'unpaid' },
    ],
  }];
  const incomingPlans = [{
    id: 'plan-close', fileNumber: 30, installments: [
      { id: 'inst-close', installmentIndex: 1, amount: 500, paidAmount: 500, paidDateJalali: '1405/08/29' },
    ],
  }];
  const session = { role: 'receptionist', userId: 'u-1', permissions: ['manage_installments_restricted'] };
  const deltas = getRestrictedInstallmentBalanceDeltas(existingPlans, incomingPlans, session, 30);
  const paymentDeltas = getRestrictedInstallmentPaymentDeltas(existingPlans, incomingPlans, session, 30);
  assert.deepEqual([...deltas.entries()], [[30, 500]]);
  assert.deepEqual([...paymentDeltas.entries()], [[JSON.stringify(['plan-close', 'inst-close']), { fileNumber: 30, amount: 500 }]]);
  const validReceipt = {
    id: 'pay-installment', fileNumber: 30, grossAmount: 500, discount: 0,
    netAmount: 500, cashAmount: 500, cardAmount: 0,
    notes: 'پرداخت قسط 1', installmentPlanId: 'plan-close', installmentId: 'inst-close',
  };
  assert.equal(validateRestrictedInstallmentReceipts([], [validReceipt], paymentDeltas), true);
  assert.throws(() => validateRestrictedInstallmentReceipts([], [], paymentDeltas), /بدون رسید/);
  assert.throws(() => validateRestrictedInstallmentReceipts([], [{ ...validReceipt, netAmount: 400, grossAmount: 400, cashAmount: 400 }], paymentDeltas), /مطابقت داشته باشد/);
  assert.throws(() => validateRestrictedInstallmentReceipts([], [{ ...validReceipt, installmentPlanId: 'another-plan' }], paymentDeltas), /همان طرح/);
  assert.throws(() => validateRestrictedInstallmentReceipts([], [{ ...validReceipt, installmentId: 'another-installment' }], paymentDeltas), /همان طرح/);
  assert.throws(() => validateRestrictedInstallmentReceipts([], [{ ...validReceipt, installmentPlanId: undefined }], paymentDeltas), /شناسه طرح و قسط/);
  assert.throws(() => validateRestrictedInstallmentReceipts([], [{ ...validReceipt, fileNumber: 31 }], paymentDeltas), /همان طرح/);
  assert.throws(() => validateRestrictedInstallmentReceipts([], [{ ...validReceipt, id: 'orphan', fileNumber: 31 }], paymentDeltas), /همان طرح/);
  assert.throws(() => validateRestrictedInstallmentReceipts([], [{ ...validReceipt, id: 'unpaired', installmentPlanId: 'other' }], new Map()), /همان طرح/);
  const completed = JSON.parse(mergeRestrictedInstallmentPlanUpdates(existingPlans, incomingPlans, session, 30));
  assert.equal(completed[0].status, 'completed');
});


test('restricted installment balance changes require the exact Main-validated payment delta', () => {
  const original = [patient({ installmentBalance: 500, balance: 1000 })];
  const paid = [patient({ installmentBalance: 400, balance: 1000 })];
  const session = { role: 'receptionist', permissions: ['create_payments'] };
  assert.throws(() => mergePatientUpdates(original, [patient({ installmentBalance: 400, balance: 900 })], session), /پرداخت معتبر/);
  const merged = JSON.parse(mergePatientUpdates(original, paid, session, new Map([[1, 100]])));
  assert.equal(merged[0].installmentBalance, 400);
  assert.equal(merged[0].balance, 1000);
  assert.throws(() => mergePatientUpdates(original, [patient({ installmentBalance: 500, balance: 1000 })], session, new Map([[1, 100]])), /مانده اقساط/);
  assert.throws(() => mergePatientUpdates(original, [patient({ installmentBalance: 400, balance: 900 })], session, new Map([[1, 100]])), /پرداخت معتبر/);
});


test('Main-process treatment merge rejects invalid financial values even with the financial grant', () => {
  const session = { role: 'doctor', userId: 'u-1', permissions: ['create_treatments', 'edit_treatment_financials'] };
  const users = [{ id: 'u-1', fullName: 'Doctor', isActive: true }];
  assert.throws(() => mergeTreatments([], [{ id: 't-negative', grossAmount: -1 }], session, users), /مقدار مالی درمان نامعتبر/);
  assert.throws(() => mergeTreatments([], [{ id: 't-percent', grossAmount: 100, franchisePercent: 150 }], session, users), /درصد مالی درمان/);
  assert.throws(() => mergeTreatments([], [{ id: 't-reason', grossAmount: 100, discountReason: 'x'.repeat(501) }], session, users), /علت تخفیف/);
});


test('restricted installment snapshots tolerate unchanged completed plans but reject reopening them', () => {
  const completed = [{
    id: 'plan-done', fileNumber: 44, status: 'completed', installments: [
      { id: 'inst-done', installmentIndex: 1, amount: 1000, paidAmount: 1000, status: 'paid' },
    ],
  }];
  const session = { role: 'receptionist', permissions: ['manage_installments_restricted'] };
  assert.deepEqual(JSON.parse(mergeRestrictedInstallmentPlanUpdates(completed, [{
    id: 'plan-done', fileNumber: 44, installments: [
      { id: 'inst-done', installmentIndex: 1, amount: 1000, paidAmount: 1000, status: 'paid' },
    ],
  }], session, 44)), completed);
  assert.throws(() => mergeRestrictedInstallmentPlanUpdates(completed, [{
    id: 'plan-done', fileNumber: 44, installments: [
      { id: 'inst-done', installmentIndex: 1, amount: 1000, paidAmount: 500, status: 'partial' },
    ],
  }], session, 44), /طرح بسته‌شده/);
});


test('single-key treatment writes prepare financial audit records using the authenticated Main actor', () => {
  const now = new Date('2026-11-19T10:00:00.000Z');
  const today = getCurrentJalaliDateTehran(now);
  const existingTreatments = [{ id: 't-single', dateJalali: today, grossAmount: 1000, insuranceShare: 200, patientShare: 800 }];
  const incomingTreatments = [{ id: 't-single', dateJalali: today, grossAmount: 1200, insuranceShare: 300, patientShare: 900 }];
  const users = [{ id: 'u-main', fullName: 'Trusted Main Actor', isActive: true }];
  const prepared = prepareTreatmentUpdateWithAudit(
    existingTreatments, incomingTreatments,
    { role: 'doctor', userId: 'u-main', permissions: ['view_treatments', 'view_financial_balance', 'edit_treatment_financials'] },
    users, [],
    now,
  );
  const events = prepared.audit_changes.upsert;
  assert.equal(JSON.parse(prepared.treatments)[0].grossAmount, 1200);
  assert.equal(events.length, 1);
  assert.equal(events[0].actorId, 'u-main');
  assert.equal(events[0].actorName, 'Trusted Main Actor');
  assert.equal(events[0].treatmentId, 't-single');
  assert.deepEqual(events[0].changedFields, ['grossAmount', 'insuranceShare', 'patientShare']);
  assert.throws(() => prepareTreatmentUpdateWithAudit(
    existingTreatments, incomingTreatments,
    { role: 'doctor', userId: 'u-main', permissions: ['view_treatments', 'view_financial_balance', 'edit_treatments'] },
    users, [], now,
  ), /اطلاعات مالی/);
  assert.throws(() => prepareTreatmentUpdateWithAudit(
    existingTreatments, incomingTreatments,
    { role: 'insurance_manager', userId: 'u-main', permissions: ['view_treatments', 'manage_tariffs'] },
    users, [], now,
  ), /اطلاعات مالی/);
  assert.throws(() => prepareTreatmentUpdateWithAudit(
    existingTreatments, incomingTreatments,
    { role: 'doctor', userId: 'renderer-spoof', permissions: ['view_treatments', 'edit_treatment_financials'] },
    users, [], now,
  ), /حساب ثبت‌کننده/);
});

test('append-only audit validation replaces renderer-supplied identity and rejects reserved financial fields', () => {
  const events = appendSafeAuditUpdates([{
    id: 'audit-append-test',
    module: 'patients',
    action: 'بازکردن پرونده',
    outcome: 'success',
    actorId: 'spoofed-actor',
    actorName: 'Spoofed Name',
    timestampJalali: '1300/01/01',
  }], { userId: 'u-main', role: 'manager', permissions: [] }, [
    { id: 'u-main', fullName: 'Authenticated Main', isActive: true },
  ], new Date('2026-11-20T10:00:00.000Z'));
  assert.equal(events.length, 1);
  assert.equal(events[0].actorId, 'u-main');
  assert.equal(events[0].actorName, 'Authenticated Main');
  assert.equal(events[0].occurredAtUtc, '2026-11-20T10:00:00.000Z');
  assert.notEqual(events[0].timestampJalali, '1300/01/01');
  assert.throws(() => appendSafeAuditUpdates([{
    id: 'audit-forged-financial',
    module: 'patients',
    action: 'ثبت درمان با اطلاعات مالی',
    outcome: 'success',
  }], { userId: 'u-main' }, [
    { id: 'u-main', fullName: 'Authenticated Main', isActive: true },
  ]), /رزروشده/);
  assert.throws(() => appendSafeAuditUpdates([{
    id: 'audit-reserved-fields',
    module: 'patients',
    action: 'بازکردن پرونده',
    outcome: 'success',
    changedFields: ['grossAmount'],
  }], { userId: 'u-main' }, [
    { id: 'u-main', fullName: 'Authenticated Main', isActive: true },
  ]), /رزروشده/);
});

test('single-key installment writes are rejected for every role to preserve atomic patient, receipt and audit updates', () => {
  for (const session of [
    { role: 'manager', permissions: [] },
    { role: 'accountant', permissions: ['manage_installments'] },
    { role: 'receptionist', userId: 'u-1', permissions: ['manage_installments_restricted'] },
    { role: 'receptionist', userId: 'u-1', permissions: ['pay_installments'] },
  ]) assert.throws(() => assertSingleInstallmentWriteAllowed(session), /ذخیره‌سازی اتمیک/);
});


test('daily treatment readers can update today while older and hidden records remain preserved', () => {
  const today = '1405/08/28';
  const existing = [
    { id: 't-old', dateJalali: '1405/08/27', serviceName: 'Past', notes: 'keep' },
    { id: 't-today', dateJalali: today, serviceName: 'Today', notes: 'before' },
    { id: 't-hidden', dateJalali: today, serviceName: 'Hidden', isHiddenFromReception: true, notes: 'private' },
  ];
  const incoming = [
    { ...existing[1], notes: 'updated' },
    { id: 't-new', dateJalali: today, serviceName: 'New', amount: 100 },
  ];
  const session = { role: 'assistant', userId: 'u-1', permissions: ['view_treatments', 'edit_treatments', 'create_treatments'] };
  const merged = JSON.parse(mergeTreatments(existing, incoming, session, undefined, today));
  assert.deepEqual(merged.map(item => item.id), ['t-old', 't-today', 't-hidden', 't-new']);
  assert.equal(merged[0].notes, 'keep');
  assert.equal(merged[1].notes, 'updated');
  assert.equal(merged[2].notes, 'private');
});

test('daily treatment readers cannot edit older records or omit visible same-day records', () => {
  const today = '1405/08/28';
  const existing = [
    { id: 't-old', dateJalali: '1405/08/27', serviceName: 'Past', notes: 'keep' },
    { id: 't-today', dateJalali: today, serviceName: 'Today', notes: 'before' },
  ];
  const session = { role: 'doctor', userId: 'u-1', permissions: ['view_treatments', 'edit_treatments'] };
  assert.throws(() => mergeTreatments(existing, [
    { ...existing[0], notes: 'tampered' }, existing[1],
  ], session, undefined, today), /خارج از محدوده مشاهده/);
  assert.throws(() => mergeTreatments(existing, [], session, undefined, today), /حذف درمان ثبت‌شده/);
});

test('view-all treatment permission allows historical edits but never direct deletion', () => {
  const today = '1405/08/28';
  const existing = [{ id: 't-old', dateJalali: '1405/08/27', serviceName: 'Past', notes: 'before' }];
  const session = { role: 'doctor', userId: 'u-1', permissions: ['view_treatments', 'view_all_treatments', 'edit_treatments'] };
  const merged = JSON.parse(mergeTreatments(existing, [{ ...existing[0], notes: 'after' }], session, undefined, today));
  assert.equal(merged[0].notes, 'after');
  assert.throws(() => mergeTreatments(existing, [], session, undefined, today), /حذف درمان ثبت‌شده/);
});


test('daily payment readers can add today receipts without replacing hidden historical payment rows', () => {
  const today = '1405/08/28';
  const existing = [
    { id: 'pay-old', dateJalali: '1405/08/27', grossAmount: 100, discount: 0, netAmount: 100, cashAmount: 100, cardAmount: 0, paymentMethod: 'cash' },
    { id: 'pay-today', dateJalali: today, grossAmount: 200, discount: 0, netAmount: 200, cashAmount: 200, cardAmount: 0, paymentMethod: 'cash' },
  ];
  const newPayment = { id: 'pay-new', dateJalali: today, grossAmount: 300, discount: 0, netAmount: 300, cashAmount: 300, cardAmount: 0, paymentMethod: 'cash' };
  const session = { role: 'receptionist', userId: 'u-1', permissions: ['view_payments', 'create_payments'] };
  const merged = JSON.parse(mergePayments(existing, [existing[1], newPayment], session, today));
  assert.deepEqual(merged.map(item => item.id), ['pay-old', 'pay-today', 'pay-new']);
  assert.equal(merged[0].grossAmount, 100);
});

test('daily payment readers cannot edit historical receipts or omit visible same-day receipts', () => {
  const today = '1405/08/28';
  const existing = [
    { id: 'pay-old', dateJalali: '1405/08/27', grossAmount: 100, discount: 0, netAmount: 100, cashAmount: 100, cardAmount: 0, paymentMethod: 'cash' },
    { id: 'pay-today', dateJalali: today, grossAmount: 200, discount: 0, netAmount: 200, cashAmount: 200, cardAmount: 0, paymentMethod: 'cash' },
  ];
  const session = { role: 'receptionist', userId: 'u-1', permissions: ['view_payments', 'create_payments'] };
  assert.throws(() => mergePayments(existing, [{ ...existing[0], notes: 'tampered' }, existing[1]], session, today), /خارج از محدوده/);
  assert.throws(() => mergePayments(existing, [existing[0]], session, today), /حذف رسید/);
});

test('ordinary receipts can be voided only with the dedicated permission and installment receipts stay protected', () => {
  const today = '1405/08/28';
  const ordinary = {
    id: 'pay-voidable', fileNumber: 1, dateJalali: today, grossAmount: 100,
    discount: 0, netAmount: 100, cashAmount: 100, cardAmount: 0, paymentMethod: 'cash',
  };
  assert.deepEqual(JSON.parse(mergePayments([ordinary], [], {
    role: 'manager', userId: 'manager-1', permissions: [],
  }, today)), []);
  assert.deepEqual(JSON.parse(mergePayments([ordinary], [], {
    role: 'accountant', userId: 'accountant-1', permissions: ['view_payments', 'delete_payments'],
  }, today)), []);
  assert.throws(() => mergePayments([ordinary], [], {
    role: 'receptionist', userId: 'reception-1', permissions: ['view_payments'],
  }, today), /مجوز مستقل حذف/);
  const installment = {
    ...ordinary, id: 'pay-installment', notes: 'پرداخت قسط',
    installmentPaymentKind: 'installment', installmentPlanId: 'plan-1', installmentId: 'inst-1',
  };
  assert.throws(() => mergePayments([installment], [], {
    role: 'manager', userId: 'manager-1', permissions: [],
  }, today), /اقساط یا پیش‌پرداخت/);
});

test('payment creation without history access preserves all existing receipts', () => {
  const existing = [{ id: 'pay-old', dateJalali: '1405/08/27', grossAmount: 100, discount: 0, netAmount: 100, cashAmount: 100, cardAmount: 0, paymentMethod: 'cash' }];
  const incoming = [{ id: 'pay-new', dateJalali: '1405/08/28', grossAmount: 200, discount: 0, netAmount: 200, cashAmount: 200, cardAmount: 0, paymentMethod: 'cash' }];
  const merged = JSON.parse(mergePayments(existing, incoming, { role: 'receptionist', userId: 'u-1', permissions: ['create_payments'] }, '1405/08/28'));
  assert.deepEqual(merged.map(item => item.id), ['pay-old', 'pay-new']);
});


test('staff name changes cannot desynchronize a linked user account', () => {
  const existing = [{ id: 'staff-name', fullName: 'Maryam Ghasemi', nationalId: '1234567891',
    role: 'receptionist', status: 'active', payModel: 'fixed', baseRate: 0 }];
  const users = [{ id: 'user-name', role: 'receptionist', staffId: 'staff-name', isActive: false }];
  assert.throws(() => mergeStaffUpdates(existing, [{ ...existing[0], fullName: 'Maryam G.' }], {
    role: 'manager', userId: 'manager-1', permissions: [],
  }, users), /تغییر نام پرسنل متصل به حساب/);
});

test('staff role changes cannot silently desynchronize a linked insurance-manager account', () => {
  const existing = [{
    id: 'staff-insurance', fullName: 'Insurance Operator', nationalId: '1234567891',
    role: 'insurance_manager', status: 'active', payModel: 'fixed', baseRate: 0,
  }];
  const users = [{
    id: 'user-insurance', username: 'insurer', role: 'insurance_manager',
    staffId: 'staff-insurance', isActive: true,
  }];
  const manager = { role: 'manager', userId: 'manager-1', permissions: [] };
  assert.throws(() => mergeStaffUpdates(
    existing, [{ ...existing[0], role: 'assistant' }], manager, users,
  ), /تغییر نقش پرسنل متصل/);
  const unchanged = JSON.parse(mergeStaffUpdates(existing, existing, manager, users));
  assert.equal(unchanged[0].role, 'insurance_manager');
});


test('patient balance cannot be changed directly by operational permissions', () => {
  const original = [patient({ balance: 1000 })];
  for (const permissions of [
    ['create_payments'], ['create_treatments'], ['manage_tariffs'],
    ['manage_installments'], ['view_accounting'],
  ]) {
    assert.throws(() => mergePatientUpdates(original, [patient({ balance: 500 })], {
      role: 'accountant', permissions,
    }), /تغییر مانده بدهی/);
  }
});

test('patient balance changes must exactly match Main-derived treatment and payment deltas', () => {
  const original = [patient({ balance: 1000 })];
  assert.throws(() => mergePatientUpdates(original, [patient({ balance: 1100 })], {
    role: 'doctor', permissions: ['create_treatments'],
  }), /عملیات مالی معتبر/);
  const [afterTreatment] = JSON.parse(mergePatientUpdates(
    original, [patient({ balance: 1100 })],
    { role: 'doctor', permissions: ['create_treatments'] },
    new Map(), new Map([[1, 100]]),
  ));
  assert.equal(afterTreatment.balance, 1100);
  assert.throws(() => mergePatientUpdates(
    original, [patient({ balance: 900 })],
    { role: 'receptionist', permissions: ['create_payments'] },
    new Map(), new Map([[1, -50]]),
  ), /عملیات مالی معتبر/);
  const [afterPayment] = JSON.parse(mergePatientUpdates(
    original, [patient({ balance: 900 })],
    { role: 'receptionist', permissions: ['create_payments'] },
    new Map(), new Map([[1, -100]]),
  ));
  assert.equal(afterPayment.balance, 900);
});

test('Main derives patient balance deltas from treatments, payments, insurance decisions and transferred plans', () => {
  const { calculatePatientBalanceDeltas } = require('./storage-authorization.cjs');
  const treatments = [{ id: 't-1', fileNumber: 1, netPayable: 500, serviceRole: 'performed' }];
  const nextTreatments = [...treatments, { id: 't-2', fileNumber: 1, netPayable: 300, serviceRole: 'performed' }];
  const payments = [{ id: 'pay-1', fileNumber: 1, netAmount: 100, discount: 0, notes: 'دریافت' }];
  const nextPayments = [...payments,
    { id: 'pay-2', fileNumber: 1, netAmount: 50, discount: 10, notes: 'دریافت' },
    { id: 'pay-installment', fileNumber: 1, grossAmount: 40, netAmount: 40, discount: 0, cashAmount: 40, cardAmount: 0, notes: 'پرداخت قسط ۱', installmentPlanId: 'plan-existing', installmentId: 'inst-1' },
  ];
  const claims = [{ id: 'claim-1', fileNumber: 1, rejectedAmount: 0, decisionAppliedToPatient: false }];
  const nextClaims = [{ ...claims[0], rejectedAmount: 200, decisionAppliedToPatient: true }];
  const plans = [{
    id: 'plan-existing', fileNumber: 1, status: 'active',
    installments: [{ id: 'inst-1', installmentIndex: 1, amount: 100, paidAmount: 0 }],
  }];
  const nextPlans = [
    { id: 'plan-new', fileNumber: 1, totalAmount: 250, downpayment: 0, balanceTransferred: true, status: 'active', installments: [] },
    { ...plans[0], installments: [{ id: 'inst-1', installmentIndex: 1, amount: 100, paidAmount: 40 }] },
  ];
  const deltas = calculatePatientBalanceDeltas(
    treatments, nextTreatments, payments, nextPayments,
    claims, nextClaims, plans, nextPlans,
  );
  assert.equal(deltas.get(1), 300 - 60 + 200 - 250);
});

test('Main rejects moving a treatment or insurance claim to a different patient to manipulate balances', () => {
  const { calculatePatientBalanceDeltas } = require('./storage-authorization.cjs');
  assert.throws(() => calculatePatientBalanceDeltas(
    [{ id: 't-1', fileNumber: 1, netPayable: 100 }],
    [{ id: 't-1', fileNumber: 2, netPayable: 100 }],
    [], [], [], [], [], [],
  ), /انتقال سابقه درمان/);
  assert.throws(() => calculatePatientBalanceDeltas(
    [], [], [],
    [],
    [{ id: 'cl-1', fileNumber: 1, rejectedAmount: 0 }],
    [{ id: 'cl-1', fileNumber: 2, rejectedAmount: 100, decisionAppliedToPatient: true }],
    [], [],
  ), /انتقال سند بیمه/);
});


test('installment receipts must match the exact paid-amount increase for the same patient', () => {
  const { calculatePatientBalanceDeltas } = require('./storage-authorization.cjs');
  const previousPlans = [{
    id: 'plan-1', fileNumber: 1, balanceTransferred: true, totalAmount: 500,
    status: 'active', installments: [{ id: 'inst-1', installmentIndex: 1, amount: 500, paidAmount: 0 }],
  }];
  const nextPlans = [{
    ...previousPlans[0],
    installments: [{ id: 'inst-1', installmentIndex: 1, amount: 500, paidAmount: 100 }],
  }];
  const receipt = {
    id: 'pay-installment', fileNumber: 1, grossAmount: 100, netAmount: 100,
    discount: 0, cashAmount: 100, cardAmount: 0, notes: 'پرداخت قسط ۱',
    installmentPlanId: 'plan-1', installmentId: 'inst-1',
  };
  assert.deepEqual([...calculatePatientBalanceDeltas([], [], [], [receipt], [], [], previousPlans, nextPlans)], []);
  assert.throws(() => calculatePatientBalanceDeltas([], [], [], [receipt], [], [], previousPlans, previousPlans), /همان طرح/);
  assert.throws(() => calculatePatientBalanceDeltas([], [], [], [], [], [], previousPlans, nextPlans), /مطابقت داشته باشد/);
  const mismatchedReceipt = { ...receipt, fileNumber: 2 };
  assert.throws(() => calculatePatientBalanceDeltas([], [], [], [mismatchedReceipt], [], [], previousPlans, nextPlans), /همان طرح/);
});

test('installment receipts are bound to the exact plan and installment, not only the patient total', () => {
  const { calculatePatientBalanceDeltas } = require('./storage-authorization.cjs');
  const previousPlans = [
    { id: 'plan-a', fileNumber: 1, status: 'active', installments: [
      { id: 'inst-a', amount: 300, paidAmount: 0 },
      { id: 'inst-b', amount: 300, paidAmount: 0 },
    ] },
    { id: 'plan-b', fileNumber: 1, status: 'active', installments: [
      { id: 'inst-c', amount: 300, paidAmount: 0 },
    ] },
  ];
  const nextPlans = [
    { ...previousPlans[0], installments: [
      { ...previousPlans[0].installments[0], paidAmount: 100 },
      previousPlans[0].installments[1],
    ] },
    previousPlans[1],
  ];
  const receipt = {
    id: 'pay-exact', fileNumber: 1, grossAmount: 100, discount: 0, netAmount: 100,
    cashAmount: 100, cardAmount: 0, notes: 'پرداخت قسط 1',
    installmentPlanId: 'plan-a', installmentId: 'inst-a',
  };
  assert.deepEqual([...calculatePatientBalanceDeltas([], [], [], [receipt], [], [], previousPlans, nextPlans)], []);
  assert.throws(() => calculatePatientBalanceDeltas(
    [], [], [], [{ ...receipt, installmentPlanId: 'plan-b', installmentId: 'inst-c' }],
    [], [], previousPlans, nextPlans,
  ), /همان طرح/);
  assert.throws(() => calculatePatientBalanceDeltas(
    [], [], [], [{ ...receipt, installmentId: 'inst-b' }],
    [], [], previousPlans, nextPlans,
  ), /همان طرح/);
  assert.throws(() => calculatePatientBalanceDeltas(
    [], [], [], [{ ...receipt, installmentPlanId: undefined }],
    [], [], previousPlans, nextPlans,
  ), /شناسه طرح و قسط/);
  assert.throws(() => calculatePatientBalanceDeltas(
    [], [], [], [], [], [], previousPlans, nextPlans,
  ), /همان قسط/);
  assert.throws(() => calculatePatientBalanceDeltas(
    [], [], [], [{ ...receipt, fileNumber: 2 }],
    [], [], previousPlans, nextPlans,
  ), /همان طرح/);
});

test('omitted historical payment rows for daily readers are not treated as voided receipts', () => {
  const { calculatePatientBalanceDeltas } = require('./storage-authorization.cjs');
  const historical = {
    id: 'pay-hidden-history', fileNumber: 8, dateJalali: '1405/08/27',
    grossAmount: 500, discount: 0, netAmount: 500, cashAmount: 500,
    cardAmount: 0, paymentMethod: 'cash',
  };
  const deltas = calculatePatientBalanceDeltas([], [], [historical], [], [], [], [], [],
    { role: 'receptionist', permissions: ['view_payments'] }, '1405/08/28');
  assert.deepEqual([...deltas.entries()], []);
  assert.throws(() => calculatePatientBalanceDeltas([], [], [{
    ...historical, dateJalali: '1405/08/28',
  }], [], [], [], [], [], {
    role: 'receptionist', permissions: ['view_payments'],
  }, '1405/08/28'), /مجوز مستقل حذف/);
});

test('voiding a normal receipt restores the patient balance without allowing installment receipt deletion', () => {
  const { calculatePatientBalanceDeltas } = require('./storage-authorization.cjs');
  const receipt = {
    id: 'pay-voided', fileNumber: 7, grossAmount: 130, discount: 30,
    netAmount: 100, cashAmount: 100, cardAmount: 0, paymentMethod: 'cash',
  };
  const deltas = calculatePatientBalanceDeltas([], [], [receipt], [], [], [], [], []);
  assert.equal(deltas.get(7), 130);
  assert.throws(() => calculatePatientBalanceDeltas([], [], [{
    ...receipt, installmentPaymentKind: 'installment', installmentPlanId: 'plan-1',
    installmentId: 'inst-1', notes: 'پرداخت قسط',
  }], [], [], [], [], []), /اقساط|پیش‌پرداخت/);
});

test('installment receipt text alone cannot bypass patient balance validation', () => {
  const { calculatePatientBalanceDeltas } = require('./storage-authorization.cjs');
  const forged = {
    id: 'pay-forged', fileNumber: 1, grossAmount: 100, netAmount: 100,
    discount: 0, cashAmount: 100, cardAmount: 0, notes: 'پرداخت قسط جعلی',
  };
  assert.throws(() => calculatePatientBalanceDeltas([], [], [], [forged], [], [], [], []), /شناسه طرح و قسط/);
});


test('insurance-only treatment rows are hidden at the Main boundary without their dedicated view grant', () => {
  const today = getCurrentJalaliDateTehran();
  const treatments = [
    { id: 'ordinary', dateJalali: today, serviceRole: 'performed', isInsuranceOnly: false },
    { id: 'insurance-only', dateJalali: today, serviceRole: 'performed', isInsuranceOnly: true },
    { id: 'insurance-billing-line', dateJalali: today, serviceRole: 'insurance_claim', isInsuranceOnly: true },
  ];
  const standard = JSON.parse(sanitizeTreatmentList(treatments, {
    role: 'receptionist', permissions: ['view_treatments'],
  }));
  assert.deepEqual(standard.map(item => item.id), ['ordinary']);
  const permitted = JSON.parse(sanitizeTreatmentList(treatments, {
    role: 'insurance_manager', permissions: ['view_treatments', 'view_insurance_only_treatments'],
  }));
  assert.deepEqual(permitted.map(item => item.id), ['ordinary', 'insurance-only', 'insurance-billing-line']);
});

test('Main requires a separate grant to create insurance-only treatments and validates linked billing rows', () => {
  const today = getCurrentJalaliDateTehran();
  const base = {
    id: 't-parent', fileNumber: 5, patientName: 'A B', dateJalali: today,
    serviceCode: 'S-1', serviceName: 'Service', grossAmount: 1000,
    insuranceShare: 700, patientShare: 300, discount: 0, netPayable: 0,
    insurerId: 'ins-1', referralLetterId: 'ref-1',
    insuranceClaimBaseAmount: 1000, insuranceClaimServiceCode: 'I-1',
    insuranceClaimServiceName: 'Insurance service', serviceRole: 'performed',
    isInsuranceOnly: true, createdBy: 'spoof', createdAtJalali: 'spoof',
  };
  const users = [{ id: 'u-1', fullName: 'Insurance User', isActive: true }];
  assert.throws(() => mergeTreatments([], [base], {
    role: 'doctor', userId: 'u-1', permissions: ['create_treatments'],
  }, users, today), /خدمت صرفاً بیمه‌ای/);
  const parent = { ...base, createdBy: 'Insurance User' };
  const child = {
    ...parent,
    id: 't-child',
    serviceRole: 'insurance_claim',
    parentTreatmentId: 't-parent',
    serviceCode: 'I-1',
    serviceName: 'Insurance service',
    grossAmount: 0,
    insuranceShare: 0,
    patientShare: 0,
    discount: 0,
    netPayable: 0,
  };
  const merged = JSON.parse(mergeTreatments([], [parent, child], {
    role: 'insurance_manager', userId: 'u-1',
    permissions: ['create_treatments', 'view_insurance_only_treatments', 'create_insurance_only_treatments'],
  }, users, today));
  assert.equal(merged.length, 2);
  assert.equal(merged[1].parentTreatmentId, 't-parent');
  assert.throws(() => mergeTreatments([], [{ ...child, parentTreatmentId: 'missing' }], {
    role: 'insurance_manager', userId: 'u-1',
    permissions: ['create_treatments', 'create_insurance_only_treatments'],
  }, users, today), /درمان اصلی معتبر/);
});


test('claim updates preserve patient contact and national identifiers hidden from the insurance operator', () => {
  const original = [{
    id: 'claim-1', fileNumber: 1, patientName: 'A B',
    patientNationalId: '1234567890', patientPhone: '09120000000',
    insurerId: 'ins-1', insurerName: 'Insurer', treatmentId: 't-billing',
    serviceName: 'Service', claimedAmount: 1000, expectedInsuranceAmount: 800,
    acceptedAmount: 0, rejectedAmount: 0, status: 'submitted', submissionStatus: 'unsubmitted',
  }];
  const session = { role: 'insurance_manager', userId: 'u-1', permissions: ['receive_insurance_payments', 'approve_insurance', 'view_insurance'] };
  const [visible] = JSON.parse(sanitizeClaimList(original, session));
  assert.equal(visible.patientNationalId, undefined);
  assert.equal(visible.patientPhone, undefined);
  const [updated] = JSON.parse(mergeClaims(original, [{
    ...visible, acceptedAmount: 700, rejectedAmount: 100, status: 'accepted',
    managerDecision: 'remain_receivable', decisionAppliedToPatient: false,
  }], session, [], [{ id: 'u-1', fullName: 'Insurance Operator', isActive: true }]));
  assert.equal(updated.patientNationalId, '1234567890');
  assert.equal(updated.patientPhone, '09120000000');
});

test('treatment-only claim readers receive referral usage fields but no insurance workflow or patient details', () => {
  const original = [{
    id: 'claim-limited', fileNumber: 22, patientName: 'Private Patient',
    patientNationalId: '1234567890', patientPhone: '09120000000',
    insurerId: 'ins-1', insurerName: 'Private Insurer', treatmentId: 't-limited',
    referralLetterId: 'ref-22', letterOfIntroNumber: 'R-22', letterOfIntroDateJalali: '1405/08/29',
    claimedAmount: 900, expectedInsuranceAmount: 800, acceptedAmount: 700, rejectedAmount: 100,
    submissionStatus: 'submitted', submissionBatchNo: 'SECRET-BATCH',
    postOpPhotoReceived: true, status: 'accepted',
  }];
  const treatmentCreator = { role: 'receptionist', userId: 'u-treatment', permissions: ['create_treatments'] };
  const [projection] = JSON.parse(sanitizeClaimList(original, treatmentCreator));
  assert.deepEqual(Object.keys(projection).sort(), [
    'claimedAmount', 'expectedInsuranceAmount', 'fileNumber', 'id',
    'insurerId', 'letterOfIntroDateJalali', 'letterOfIntroNumber',
    'referralLetterId', 'treatmentId',
  ].sort());
  const merged = JSON.parse(mergeClaims(original, [projection], treatmentCreator, [], []));
  assert.deepEqual(merged, original);
});

test('accounting-only users receive no insurance claims while receipt collectors get only a settlement projection', () => {
  const claim = {
    id: 'claim-receiver', fileNumber: 42, patientName: 'Settlement Patient',
    patientNationalId: '1234567890', patientPhone: '09120000000',
    insurerId: 'ins-1', insurerName: 'Insurer One', treatmentId: 't-1',
    serviceName: 'Restoration', referralLetterId: 'ref-42',
    letterOfIntroNumber: 'R-42', letterOfIntroDateJalali: '1405/08/20',
    claimedAmount: 900, expectedInsuranceAmount: 800, acceptedAmount: 700, rejectedAmount: 100,
    status: 'accepted', submissionStatus: 'submitted', managerDecision: 'remain_receivable',
    isInsuranceOnly: false, isClosed: false,
    submissionBatchNo: 'PRIVATE-BATCH', submissionDateJalali: '1405/08/20',
    decisionNotes: 'PRIVATE-DECISION', uploadedDocuments: [{ name: 'private.pdf' }],
  };
  const accountant = JSON.parse(sanitizeClaimList([claim], {
    role: 'accountant', permissions: ['view_accounting'],
  }));
  assert.deepEqual(accountant, []);

  const [receiver] = JSON.parse(sanitizeClaimList([claim], {
    role: 'insurance_manager', permissions: ['receive_insurance_payments'],
  }));
  assert.deepEqual(Object.keys(receiver).sort(), [
    'id', 'fileNumber', 'patientName', 'insurerId', 'insurerName', 'treatmentId',
    'serviceName', 'letterOfIntroNumber', 'claimedAmount', 'expectedInsuranceAmount',
    'acceptedAmount', 'rejectedAmount', 'status', 'submissionStatus', 'managerDecision',
    'isInsuranceOnly', 'isClosed',
  ].sort());
  assert.equal(receiver.patientNationalId, undefined);
  assert.equal(receiver.patientPhone, undefined);
  assert.equal(receiver.submissionBatchNo, undefined);
  assert.equal(receiver.decisionNotes, undefined);
  assert.equal(receiver.uploadedDocuments, undefined);

  const [receiverAndTreatmentCreator] = JSON.parse(sanitizeClaimList([claim], {
    role: 'insurance_manager', permissions: ['receive_insurance_payments', 'create_treatments'],
  }));
  assert.equal(receiverAndTreatmentCreator.acceptedAmount, 700);
  assert.equal(receiverAndTreatmentCreator.submissionBatchNo, undefined);

  const treatmentOnly = JSON.parse(sanitizeClaimList([claim], {
    role: 'doctor', permissions: ['create_treatments'],
  }));
  assert.deepEqual(Object.keys(treatmentOnly[0]).sort(), [
    'id', 'fileNumber', 'insurerId', 'referralLetterId', 'letterOfIntroNumber',
    'letterOfIntroDateJalali', 'treatmentId', 'claimedAmount', 'expectedInsuranceAmount',
  ].sort());
});

test('insurance workflow readers see insurer names but not internal contract data without view_insurance', () => {
  const records = [{
    id: 'ins-1', name: 'Insurer One', contractNumber: 'SECRET-CONTRACT',
    validityJalali: '1406/01/01', capAmount: 5000000, isActive: true, notes: 'Internal note',
  }];
  const submitter = JSON.parse(sanitizeInsurerList(records, {
    role: 'insurance_manager', permissions: ['submit_insurance_claims'],
  }));
  assert.equal(submitter[0].name, 'Insurer One');
  assert.equal(submitter[0].contractNumber, '');
  assert.equal(submitter[0].validityJalali, '');
  assert.equal(submitter[0].capAmount, undefined);
  assert.equal(submitter[0].notes, undefined);
  const receiver = JSON.parse(sanitizeInsurerList(records, {
    role: 'insurance_manager', permissions: ['receive_insurance_payments'],
  }));
  assert.equal(receiver[0].contractNumber, '');
  const fullViewer = JSON.parse(sanitizeInsurerList(records, {
    role: 'insurance_manager', permissions: ['view_insurance'],
  }));
  assert.equal(fullViewer[0].contractNumber, 'SECRET-CONTRACT');
  assert.equal(fullViewer[0].capAmount, 5000000);

  const accountingOnly = JSON.parse(sanitizeInsurerList(records, {
    role: 'accountant', permissions: ['view_accounting'],
  }));
  assert.equal(accountingOnly[0].name, 'Insurer One');
  assert.equal(accountingOnly[0].contractNumber, '');
  assert.equal(accountingOnly[0].validityJalali, '');
  assert.equal(accountingOnly[0].capAmount, undefined);
  assert.equal(accountingOnly[0].notes, undefined);
});


test('patient dental charts require record opening and their own view permission', () => {
  const source = patient({ dentalChart: { teeth: { '11': ['caries'] } } });
  const base = ['access_patients_page', 'view_patients', 'open_patient_record'];
  const [withoutGrant] = JSON.parse(sanitizePatientList([source], { role: 'doctor', permissions: [...base] }));
  const [viewGranted] = JSON.parse(sanitizePatientList([source], { role: 'doctor', permissions: [...base, 'view_dental_chart'] }));
  const [editWithoutView] = JSON.parse(sanitizePatientList([source], { role: 'doctor', permissions: [...base, 'edit_dental_chart'] }));
  const [editGranted] = JSON.parse(sanitizePatientList([source], { role: 'doctor', permissions: [...base, 'view_dental_chart', 'edit_dental_chart'] }));
  assert.equal(withoutGrant.dentalChart, undefined);
  assert.deepEqual(viewGranted.dentalChart, source.dentalChart);
  assert.equal(editWithoutView.dentalChart, undefined);
  assert.deepEqual(editGranted.dentalChart, source.dentalChart);
});

test('treatment creation does not expose historical dental chart data without a chart view grant', () => {
  const source = patient({ dentalChart: { teeth: { '11': ['caries'] } } });
  const base = ['access_patients_page', 'view_patients', 'open_patient_record', 'view_treatments', 'create_treatments'];
  const [creator] = JSON.parse(sanitizePatientList([source], {
    role: 'doctor', permissions: base,
  }));
  const [chartViewer] = JSON.parse(sanitizePatientList([source], {
    role: 'doctor', permissions: [...base, 'view_dental_chart'],
  }));
  assert.equal(creator.dentalChart, undefined);
  assert.deepEqual(chartViewer.dentalChart, source.dentalChart);
});

test('dental chart permission cannot bypass patient page and selected-record access', () => {
  const source = patient({
    fatherName: 'Private father',
    mobile: '09120000000',
    address: 'Private address',
    dentalChart: { teeth: { '11': ['caries'] } },
  });
  assert.deepEqual(JSON.parse(sanitizePatientList([source], {
    role: 'doctor', permissions: ['view_dental_chart'],
  })), []);
  const [directoryOnly] = JSON.parse(sanitizePatientList([source], {
    role: 'doctor', permissions: ['access_patients_page', 'view_patients', 'view_patient_list', 'view_dental_chart'],
  }));
  assert.equal(directoryOnly.dentalChart, undefined);
  const [opened] = JSON.parse(sanitizePatientList([source], {
    role: 'doctor', permissions: ['access_patients_page', 'view_patients', 'open_patient_record', 'view_dental_chart'],
  }));
  assert.deepEqual(opened.dentalChart, source.dentalChart);
  assert.equal(opened.fatherName, 'Private father');
  assert.equal(opened.address, 'Private address');
});

test('dental chart editing requires the edit grant but not the separate view grant', () => {
  const original = [patient({ dentalChart: { teeth: { '11': ['caries'] } } })];
  const updated = patient({ dentalChart: { teeth: { '11': ['treated'] } } });
  const record = ['access_patients_page', 'open_patient_record'];
  assert.throws(() => mergePatientUpdates(original, [updated], {
    role: 'doctor', permissions: [...record, 'view_dental_chart'],
  }), /چارت دندان/);
  const [saved] = JSON.parse(mergePatientUpdates(original, [updated], {
    role: 'doctor', permissions: [...record, 'edit_dental_chart'],
  }));
  assert.deepEqual(saved.dentalChart, updated.dentalChart);
  assert.equal(saved.firstName, original[0].firstName);
});


test('staff creation, profile editing, deactivation, and deletion use separate grants', () => {
  const original = [staffMember({ id: 's-granular' })];
  const added = staffMember({ id: 's-new', fullName: 'New Staff' });
  assert.equal(JSON.parse(mergeStaffUpdates([], [added], {
    role: 'receptionist', permissions: ['create_staff'],
  })).length, 1);
  assert.throws(() => mergeStaffUpdates([], [added], {
    role: 'receptionist', permissions: ['edit_staff'],
  }), /افزودن پرسنل/);

  const edited = JSON.parse(mergeStaffUpdates(original, [{
    ...original[0], phone: '09121111111',
  }], { role: 'receptionist', permissions: ['edit_staff'] }));
  assert.equal(edited[0].phone, '09121111111');
  const createOnlyEditAttempt = JSON.parse(mergeStaffUpdates(original, [{
    ...original[0], phone: '09122222222',
  }], { role: 'receptionist', permissions: ['create_staff'] }));
  assert.equal(createOnlyEditAttempt[0].phone, original[0].phone);

  assert.equal(JSON.parse(mergeStaffUpdates(original, [{
    ...original[0], status: 'inactive',
  }], { role: 'receptionist', permissions: ['delete_staff'] }))[0].status, 'inactive');
  assert.throws(() => mergeStaffUpdates(original, [{
    ...original[0], status: 'inactive',
  }], { role: 'receptionist', permissions: ['edit_staff'] }), /غیرفعال‌سازی پرسنل/);
  assert.deepEqual(JSON.parse(mergeStaffUpdates(original, [], {
    role: 'receptionist', permissions: ['delete_staff'],
  })), []);
  assert.throws(() => mergeStaffUpdates(original, [], {
    role: 'receptionist', permissions: ['edit_staff'],
  }), /حذف پرسنل/);
});


test('payroll adjustment management and approval are separate from salary configuration editing', () => {
  const original = [staffMember()];
  const pending = [staffMember({ payrollAdjustments: [payrollDeduction()] })];
  assert.throws(() => mergeStaffUpdates(original, pending, {
    role: 'accountant', userId: 'payroll-editor', permissions: ['edit_payroll'],
  }), /مجوز/);
  const created = JSON.parse(mergeStaffUpdates(original, pending, {
    role: 'accountant', userId: 'payroll-editor', permissions: ['manage_payroll_adjustments'],
  }));
  assert.equal(created[0].payrollAdjustments.length, 1);
  const approved = [staffMember({ payrollAdjustments: [payrollDeduction({ deductFromSalary: true })] })];
  const saved = JSON.parse(mergeStaffUpdates(pending, approved, {
    role: 'accountant', userId: 'payroll-approver', permissions: ['approve_payroll'],
  }));
  assert.equal(saved[0].payrollAdjustments[0].deductFromSalary, true);
  assert.throws(() => mergeStaffUpdates(original, pending, {
    role: 'accountant', permissions: ['approve_payroll'],
  }), /ویرایش حقوق/);
  assert.throws(() => mergeStaffUpdates(pending, approved, {
    role: 'accountant', permissions: ['edit_payroll'],
  }), /مجوز/);
});


test('soft deletion of an appointment requires delete_appointments, not cancellation or edit permission', () => {
  const original = [{
    id: 'apt-delete', patientName: 'Patient', dateJalali: '1405/08/20',
    status: 'registered', isDeleted: false,
  }];
  const deleted = [{ ...original[0], isDeleted: true }];
  assert.throws(() => mergeAppointments(original, deleted, {
    role: 'receptionist', permissions: ['cancel_appointments'],
  }), /ویرایش نوبت/);
  assert.throws(() => mergeAppointments(original, deleted, {
    role: 'receptionist', permissions: ['edit_appointments'],
  }), /ویرایش نوبت/);
  assert.equal(JSON.parse(mergeAppointments(original, deleted, {
    role: 'receptionist', permissions: ['delete_appointments'],
  }))[0].isDeleted, true);
});


test('insurer records support independent create, edit, deactivate and approve permissions', () => {
  const base = { id: 'ins-granular', name: 'Granular Insurer', contractNumber: '', validityJalali: '', capAmount: null, isActive: false };
  assert.equal(JSON.parse(mergeInsurers([], [base], { role: 'insurance_manager', permissions: ['create_insurance'] })).length, 1);
  assert.throws(() => mergeInsurers([], [{ ...base, isActive: true }], {
    role: 'insurance_manager', permissions: ['create_insurance'],
  }), /مجوز تأیید بیمه/);
  const active = { ...base, isActive: true };
  assert.equal(JSON.parse(mergeInsurers([], [active], {
    role: 'insurance_manager', permissions: ['create_insurance', 'approve_insurance'],
  }))[0].isActive, true);
  assert.equal(JSON.parse(mergeInsurers([active], [{ ...active, name: 'Edited Insurer' }], {
    role: 'insurance_manager', permissions: ['edit_insurance'],
  }))[0].name, 'Edited Insurer');
  assert.equal(JSON.parse(mergeInsurers([active], [{ ...active, isActive: false }], {
    role: 'insurance_manager', permissions: ['delete_insurance'],
  }))[0].isActive, false);
});

test('insurance service grants enforce tariff create edit delete and approval independently', () => {
  const service = {
    id: 'tar-service-grant', tariffType: 'free', serviceCode: 'S-SVC', serviceName: 'Insurance service',
    freePrice: 100000, contractPrice: 100000, insuranceShare: 0, patientShare: 0,
    version: 'V1', validFromJalali: '1405/08/29', isActive: false,
  };
  assert.equal(JSON.parse(mergeTariffs([], [service], {
    role: 'insurance_manager', permissions: ['create_insurance_services'],
  }, [], []))[0].isActive, false);
  assert.throws(() => mergeTariffs([], [{ ...service, isActive: true }], {
    role: 'insurance_manager', permissions: ['create_insurance_services'],
  }, [], []), /مجوز تأیید لازم/);
  const active = { ...service, isActive: true };
  assert.equal(JSON.parse(mergeTariffs([], [active], {
    role: 'insurance_manager', permissions: ['create_insurance_services', 'approve_insurance_services'],
  }, [], []))[0].isActive, true);
  assert.equal(JSON.parse(mergeTariffs([active], [{ ...active, serviceName: 'Updated service' }], {
    role: 'insurance_manager', permissions: ['edit_insurance_services'],
  }, [], []))[0].serviceName, 'Updated service');
  assert.equal(JSON.parse(mergeTariffs([active], [{ ...active, isActive: false }], {
    role: 'insurance_manager', permissions: ['delete_insurance_services'],
  }, [], []))[0].isActive, false);
});

test('tariffs support independent create, edit, deactivate and approval grants', () => {
  const free = {
    id: 'tar-granular', tariffType: 'free', serviceCode: 'S-G', serviceName: 'Granular service',
    freePrice: 100000, contractPrice: 100000, insuranceShare: 0, patientShare: 0,
    version: 'V1', validFromJalali: '1405/08/29', isActive: false,
  };
  assert.equal(JSON.parse(mergeTariffs([], [free], {
    role: 'insurance_manager', permissions: ['create_tariffs'],
  }, [], []))[0].isActive, false);
  assert.throws(() => mergeTariffs([], [{ ...free, isActive: true }], {
    role: 'insurance_manager', permissions: ['create_tariffs'],
  }, [], []), /مجوز تأیید لازم/);
  const active = { ...free, isActive: true };
  assert.equal(JSON.parse(mergeTariffs([], [active], {
    role: 'insurance_manager', permissions: ['create_tariffs', 'approve_tariffs'],
  }, [], []))[0].isActive, true);
  assert.equal(JSON.parse(mergeTariffs([active], [{ ...active, serviceName: 'Edited service' }], {
    role: 'insurance_manager', permissions: ['edit_tariffs'],
  }, [], []))[0].serviceName, 'Edited service');
  assert.equal(JSON.parse(mergeTariffs([active], [{ ...active, isActive: false }], {
    role: 'insurance_manager', permissions: ['delete_tariffs'],
  }, [], []))[0].isActive, false);
});

test('expense creation accepts create_expenses without the legacy manage_expenses grant', () => {
  const today = getCurrentJalaliDateTehran();
  const options = [
    { id: 'cat', categoryKey: 'expenseCategory', label: 'اجاره', isActive: true },
    { id: 'method', categoryKey: 'paymentMethod', label: 'نقدی', isActive: true },
  ];
  const users = [{ id: 'u-create-expense', fullName: 'Expense Clerk', isActive: true }];
  const expense = { id: 'exp-granular', dateJalali: today, category: 'اجاره', amount: 1000, method: 'نقدی', description: 'test' };
  const result = JSON.parse(mergeExpenses([], [expense], {
    role: 'receptionist', userId: 'u-create-expense', permissions: ['create_expenses'],
  }, users, options, { dateJalali: today, isOpen: true }, today));
  assert.equal(result[0].createdBy, 'Expense Clerk');
});


function makeReferralCapFixture(overrides = {}) {
  const referral = {
    id: 'ref-cap-1',
    insurerId: 'ins-cap-1',
    insurerName: 'Insurer',
    number: 'REF-100',
    dateJalali: '1405/08/01',
    franchisePercent: 10,
    insuranceCapAmount: 1000,
    createdAtJalali: '1405/08/01',
  };
  const patients = [{
    id: 'patient-cap-1',
    fileNumber: 10,
    firstName: 'A',
    lastName: 'B',
    isActive: true,
    balance: 0,
    referralLetters: [referral],
  }];
  const existingTreatments = [{
    id: 'prior-cap-treatment',
    fileNumber: 10,
    patientName: 'A B',
    serviceRole: 'performed',
    insurerId: 'ins-cap-1',
    referralLetterId: 'ref-cap-1',
    insuranceShare: 800,
    grossAmount: 1000,
    patientShare: 200,
  }];
  const existingClaims = [{
    id: 'prior-cap-claim',
    fileNumber: 10,
    insurerId: 'ins-cap-1',
    referralLetterId: 'ref-cap-1',
    treatmentId: 'prior-cap-treatment',
    claimedAmount: 1000,
    expectedInsuranceAmount: 800,
  }];
  const newTreatment = {
    id: 'new-cap-treatment',
    fileNumber: 10,
    patientName: 'A B',
    serviceRole: 'performed',
    insurerId: 'ins-cap-1',
    referralLetterId: 'ref-cap-1',
    grossAmount: 1200,
    insuranceClaimBaseAmount: 1000,
    franchisePercent: 10,
    franchiseAmount: 100,
    insuranceShare: 200,
    patientShare: 1000,
    netPayable: 1000,
    discount: 0,
    insuranceClaimServiceName: 'Insurance Service',
    insuranceClaimServiceCode: 'INS-1',
    referralInsuranceCapAmount: 1000,
    referralInsuranceUsedBefore: 800,
    referralInsuranceRemainingBefore: 200,
    insuranceShareBeforeCap: 900,
    referralCapExcessToPatient: 700,
    referralCapOverrunConfirmed: true,
    ...overrides,
  };
  return { patients, existingTreatments, existingClaims, newTreatment };
}

test('Main validates referral-cap split and confirmed transfer of insurer overrun to patient', () => {
  const fixture = makeReferralCapFixture();
  assert.equal(validateReferralInsuranceCapTreatmentUpdates(
    fixture.existingTreatments,
    [...fixture.existingTreatments, fixture.newTreatment],
    fixture.patients,
    fixture.existingClaims,
  ), true);

  const unsafeFixture = makeReferralCapFixture();
  unsafeFixture.patients[0].referralLetters[0].insuranceCapAmount = Number.MAX_SAFE_INTEGER;
  assert.throws(() => validateReferralInsuranceCapTreatmentUpdates(
    unsafeFixture.existingTreatments,
    [...unsafeFixture.existingTreatments, unsafeFixture.newTreatment],
    unsafeFixture.patients,
    unsafeFixture.existingClaims,
  ), /اطلاعات پایه محاسبه سقف معرفی‌نامه معتبر نیست/);
});

test('Main rejects referral-cap overrun without explicit user confirmation', () => {
  const fixture = makeReferralCapFixture({ referralCapOverrunConfirmed: undefined });
  assert.throws(() => validateReferralInsuranceCapTreatmentUpdates(
    fixture.existingTreatments,
    [...fixture.existingTreatments, fixture.newTreatment],
    fixture.patients,
    fixture.existingClaims,
  ), /تأیید صریح/);
});

test('Main rejects forged patient share, insurer share, or stale cap usage', () => {
  for (const patch of [
    { patientShare: 300 },
    { insuranceShare: 900 },
    { referralInsuranceUsedBefore: 700 },
    { referralInsuranceRemainingBefore: 300 },
    { referralCapExcessToPatient: 600 },
  ]) {
    const fixture = makeReferralCapFixture(patch);
    assert.throws(() => validateReferralInsuranceCapTreatmentUpdates(
      fixture.existingTreatments,
      [...fixture.existingTreatments, fixture.newTreatment],
      fixture.patients,
      fixture.existingClaims,
    ));
  }
});

test('Main rejects changing a persisted referral-cap calculation snapshot', () => {
  const fixture = makeReferralCapFixture();
  const persisted = { ...fixture.newTreatment };
  const edited = { ...persisted, referralInsuranceUsedBefore: 0 };
  assert.throws(() => validateReferralInsuranceCapTreatmentUpdates(
    [...fixture.existingTreatments, persisted],
    [...fixture.existingTreatments, edited],
    fixture.patients,
    fixture.existingClaims,
  ), /قابل تغییر نیست/);
});

test('Main leaves an uncapped referral on the original insurance settlement path', () => {
  const fixture = makeReferralCapFixture();
  delete fixture.patients[0].referralLetters[0].insuranceCapAmount;
  const uncapped = { ...fixture.newTreatment };
  for (const key of [
    'referralInsuranceCapAmount', 'referralInsuranceUsedBefore',
    'referralInsuranceRemainingBefore', 'insuranceShareBeforeCap',
    'referralCapExcessToPatient', 'referralCapOverrunConfirmed',
  ]) delete uncapped[key];
  uncapped.insuranceShare = 900;
  uncapped.patientShare = 300;
  uncapped.franchiseAmount = 100;
  uncapped.netPayable = 300;
  assert.equal(validateReferralInsuranceCapTreatmentUpdates(
    fixture.existingTreatments,
    [...fixture.existingTreatments, uncapped],
    fixture.patients,
    fixture.existingClaims,
  ), true);
});


function makeInventoryFixture() {
  const items = [{
    id: 'inv-1',
    name: 'ماسک',
    category: 'consumables',
    categoryLabel: 'مواد مصرفی',
    quantity: 10,
    alertThreshold: 3,
    unit: 'عدد',
    status: 'normal',
    lastRestockedJalali: '1405/08/01',
    isActive: true,
  }];
  const users = [{ id: 'inventory-user', fullName: 'مسئول انبار', isActive: true }];
  return { items, transactions: [], users, session: { userId: 'inventory-user', role: 'assistant', permissions: [] } };
}

function validateInventoryFixture(fixture, nextItems, nextTransactions, session = fixture.session) {
  return mergeInventoryUpdates(
    fixture.items,
    nextItems,
    fixture.transactions,
    nextTransactions,
    session,
    fixture.users,
  );
}

test('inventory item creation requires create permission and validates the initial stock', () => {
  const fixture = makeInventoryFixture();
  const newItem = {
    id: 'inv-2', name: 'دستکش', category: 'consumables', categoryLabel: 'مواد مصرفی',
    quantity: 25, alertThreshold: 5, unit: 'جفت', status: 'normal',
    lastRestockedJalali: '1405/09/01', isActive: true,
  };
  assert.throws(() => validateInventoryFixture(fixture, [...fixture.items, newItem], []), /افزودن کالای جدید/);
  const saved = validateInventoryFixture(
    { ...fixture, session: { ...fixture.session, permissions: ['create_inventory_items'] } },
    [...fixture.items, newItem],
    [],
    { ...fixture.session, permissions: ['create_inventory_items'] },
  );
  assert.equal(JSON.parse(saved.inventory).find(item => item.id === 'inv-2').quantity, 25);
});

test('inventory metadata edits and soft deletion use separate grants', () => {
  const fixture = makeInventoryFixture();
  const renamed = { ...fixture.items[0], name: 'ماسک پزشکی' };
  assert.throws(() => validateInventoryFixture(fixture, [renamed], []), /ویرایش مشخصات کالا/);
  const edited = validateInventoryFixture(
    fixture,
    [renamed],
    [],
    { ...fixture.session, permissions: ['edit_inventory_items'] },
  );
  assert.equal(JSON.parse(edited.inventory)[0].name, 'ماسک پزشکی');

  const inactive = { ...fixture.items[0], isActive: false };
  assert.throws(() => validateInventoryFixture(fixture, [inactive], []), /غیرفعال‌سازی کالا/);
  const deleted = validateInventoryFixture(
    fixture,
    [inactive],
    [],
    { ...fixture.session, permissions: ['delete_inventory_items'] },
  );
  assert.equal(JSON.parse(deleted.inventory)[0].isActive, false);
});

test('inventory quantity cannot be changed without a matching append-only stock movement', () => {
  const fixture = makeInventoryFixture();
  const changed = { ...fixture.items[0], quantity: 8, status: 'normal' };
  assert.throws(() => validateInventoryFixture(
    fixture,
    [changed],
    [],
    { ...fixture.session, permissions: ['adjust_inventory'] },
  ), /گردش ورود یا خروج متناظر/);
});

test('inventory adjustment requires an authenticated movement record matching the exact stock delta', () => {
  const fixture = makeInventoryFixture();
  const changed = { ...fixture.items[0], quantity: 8, status: 'normal' };
  const movement = {
    id: 'tx-1', itemId: 'inv-1', itemName: 'ماسک', type: 'out', quantity: 2,
    dateJalali: '1405/09/01', description: 'مصرف درمان', createdBy: 'مسئول انبار',
  };
  const saved = validateInventoryFixture(
    fixture,
    [changed],
    [movement],
    { ...fixture.session, permissions: ['adjust_inventory'] },
  );
  assert.equal(JSON.parse(saved.inventory)[0].quantity, 8);
  assert.equal(JSON.parse(saved.inventoryTransactions).length, 1);

  const forged = { ...movement, quantity: 3 };
  assert.throws(() => validateInventoryFixture(
    fixture,
    [changed],
    [forged],
    { ...fixture.session, permissions: ['adjust_inventory'] },
  ), /گردش ورود یا خروج متناظر/);
});

test('inventory validator accepts append-only movements without loading prior history', () => {
  const fixture = makeInventoryFixture();
  const today = getCurrentJalaliDateTehran();
  const changed = { ...fixture.items[0], quantity: 12, status: 'normal' };
  const movement = { id: 'tx-new-patch', itemId: 'inv-1', itemName: 'ماسک', type: 'in', quantity: 2,
    dateJalali: today, description: 'رسید جدید', createdBy: 'مسئول انبار' };
  const saved = mergeInventoryUpdates(fixture.items, [changed], '[]', [movement],
    { ...fixture.session, permissions: ['adjust_inventory'] }, fixture.users, { partialTransactions: true });
  assert.equal(JSON.parse(saved.inventory)[0].quantity, 12);
  assert.deepEqual(JSON.parse(saved.inventoryTransactions), [movement]);
});

test('inventory items cannot be physically deleted', () => {
  const fixture = makeInventoryFixture();
  assert.throws(() => validateInventoryFixture(fixture, [], []), /حذف فیزیکی قلم انبار/);
});

test('inventory movements cannot change stock of an inactive item', () => {
  const fixture = makeInventoryFixture();
  const inactive = { ...fixture.items[0], isActive: false };
  const movement = {
    id: 'tx-inactive', itemId: 'inv-1', itemName: 'ماسک', type: 'out', quantity: 2,
    dateJalali: '1405/09/01', description: 'مصرف', createdBy: 'مسئول انبار',
  };
  assert.throws(() => validateInventoryFixture(
    fixture,
    [inactive],
    [movement],
    { ...fixture.session, permissions: ['adjust_inventory', 'delete_inventory_items'] },
  ), /گردش انبار به قلم معتبر/);
});

test('inventory transaction history is append-only and cannot be deleted or rewritten', () => {
  const fixture = makeInventoryFixture();
  const oldMovement = {
    id: 'tx-old', itemId: 'inv-1', itemName: 'ماسک', type: 'in', quantity: 5,
    dateJalali: '1405/08/01', description: 'رسید اولیه', createdBy: 'مسئول انبار',
  };
  const withHistory = { ...fixture, transactions: [oldMovement] };
  assert.throws(() => validateInventoryFixture(withHistory, fixture.items, []), /حذف فیزیکی گردش/);
  assert.throws(() => validateInventoryFixture(
    withHistory,
    fixture.items,
    [{ ...oldMovement, quantity: 6 }],
  ), /قابل ویرایش نیست/);
});

test('inventory validator rejects a stock transaction whose authenticated actor or item name was forged', () => {
  const fixture = makeInventoryFixture();
  const movement = {
    id: 'tx-1', itemId: 'inv-1', itemName: 'نام جعلی', type: 'in', quantity: 2,
    dateJalali: '1405/09/01', description: 'تحویل', createdBy: 'کاربر دیگر',
  };
  const changed = { ...fixture.items[0], quantity: 12, status: 'normal' };
  assert.throws(() => validateInventoryFixture(
    fixture,
    [changed],
    [movement],
    { ...fixture.session, permissions: ['adjust_inventory'] },
  ), /نام ثبت‌کننده|نام کالا/);
});


test('staff IPC projection returns only names required by the authorized workflow', () => {
  const roster = [
    { id: 'doc-1', fullName: 'Doctor One', nationalId: '1234567890', phone: '09120000001', role: 'doctor', status: 'active', payModel: 'fixed', baseRate: 900000, startDateJalali: '1405/01/01', bankInfo: 'doctor-bank' },
    { id: 'assist-1', fullName: 'Assistant One', nationalId: '1234567891', phone: '09120000002', role: 'assistant', status: 'active', payModel: 'hourly', baseRate: 300000, startDateJalali: '1405/01/01', bankInfo: 'assistant-bank' },
    { id: 'reception-1', fullName: 'Reception One', nationalId: '1234567892', phone: '09120000003', role: 'receptionist', status: 'active', payModel: 'fixed', baseRate: 500000, startDateJalali: '1405/01/01', bankInfo: 'reception-bank' },
  ];

  const patientCreator = JSON.parse(sanitizeStaffList(roster, { role: 'receptionist', permissions: ['create_patients'] }));
  assert.deepEqual(patientCreator.map(item => item.id), ['doc-1']);
  assert.equal(patientCreator[0].phone, '');
  assert.equal(patientCreator[0].baseRate, 0);

  const patientEditor = JSON.parse(sanitizeStaffList(roster, { role: 'receptionist', permissions: ['edit_patients'] }));
  assert.deepEqual(patientEditor.map(item => item.id), ['doc-1']);
  assert.equal(patientEditor[0].bankInfo, undefined);

  const appointment = JSON.parse(sanitizeStaffList(roster, { role: 'receptionist', permissions: ['create_appointments'] }));
  assert.deepEqual(appointment.map(item => item.id), ['doc-1']);
  assert.equal(appointment[0].fullName, 'Doctor One');
  assert.equal(appointment[0].phone, '');
  assert.equal(appointment[0].baseRate, 0);
  assert.equal(appointment[0].bankInfo, undefined);

  const treatment = JSON.parse(sanitizeStaffList(roster, { role: 'doctor', permissions: ['create_treatments'] }));
  assert.deepEqual(treatment.map(item => item.id), ['doc-1', 'assist-1']);
  assert.equal(treatment.every(item => item.nationalId === '' && item.phone === '' && item.baseRate === 0), true);

  const shifts = JSON.parse(sanitizeStaffList(roster, { role: 'assistant', permissions: ['view_shifts'] }));
  assert.deepEqual(shifts.map(item => item.id), ['doc-1', 'assist-1']);
  assert.equal(shifts.every(item => item.phone === '' && item.baseRate === 0), true);

  const discount = JSON.parse(sanitizeStaffList(roster, { role: 'receptionist', permissions: ['manage_discounts'] }));
  assert.deepEqual(discount.map(item => item.id), ['assist-1', 'reception-1']);
  assert.equal(discount.some(item => item.role === 'doctor'), false);

  const accounting = JSON.parse(sanitizeStaffList(roster, { role: 'accountant', permissions: ['view_accounting'] }));
  assert.deepEqual(accounting, []);

  const createOnly = JSON.parse(sanitizeStaffList(roster, { role: 'receptionist', permissions: ['create_staff'] }));
  assert.deepEqual(createOnly, []);

  const directory = JSON.parse(sanitizeStaffList(roster, { role: 'receptionist', permissions: ['view_staff'] }));
  assert.equal(directory.length, 3);
  assert.equal(directory[0].phone, '09120000001');
  assert.equal(directory[0].baseRate, 0);
  assert.equal(directory[0].bankInfo, undefined);

  const staffManager = JSON.parse(sanitizeStaffList(roster, { role: 'receptionist', permissions: ['manage_staff'] }));
  assert.equal(staffManager[0].bankInfo, undefined);
  assert.equal(staffManager[0].baseRate, 0);
});


test('payroll-only shift access receives attendance inputs without shift-management details', () => {
  const shift = {
    id: 'shift-1', staffId: 'staff-1', staffName: 'Staff One', dateJalali: '1405/01/02',
    startTime: '08:00', endTime: '16:00', doctorIds: ['doctor-1'], doctorNames: ['Doctor One'],
    shiftUnits: 2, presence: 'present', overtimeHours: 1.5, createdBy: 'Manager',
    notes: 'Private shift note',
  };

  const [payroll] = JSON.parse(sanitizeShiftList([shift], {
    role: 'accountant', permissions: ['view_payroll'],
  }));
  assert.equal(payroll.staffId, 'staff-1');
  assert.equal(payroll.startTime, '08:00');
  assert.equal(payroll.endTime, '16:00');
  assert.equal(payroll.shiftUnits, 2);
  assert.equal(payroll.presence, 'present');
  assert.equal(payroll.overtimeHours, 1.5);
  assert.deepEqual(payroll.doctorIds, []);
  assert.deepEqual(payroll.doctorNames, []);
  assert.equal(payroll.createdBy, '');
  assert.equal(payroll.notes, undefined);

  const [shiftManager] = JSON.parse(sanitizeShiftList([shift], {
    role: 'assistant', permissions: ['view_shifts'],
  }));
  assert.deepEqual(shiftManager, shift);
  assert.deepEqual(JSON.parse(sanitizeShiftList([shift], {
    role: 'receptionist', permissions: ['view_staff'],
  })), []);
});


test('payroll payment reads return only discount deductions without patient receipt data', () => {
  const rows = [
    {
      id: 'employee-discount', receiptNumber: 55, fileNumber: 10, patientName: 'Private Patient',
      grossAmount: 900000, discount: 50000, discountCategory: 'employee',
      discountEmployeeId: 'staff-1', discountEmployeeName: 'Staff One',
      discountDeductFromSalary: true, netAmount: 850000, cashAmount: 850000,
      cardAmount: 0, paymentMethod: 'نقدی', dateJalali: '1405/08/29', time: '10:00',
      notes: 'private patient receipt note', trackingNumber: 'secret-track',
    },
    {
      id: 'doctor-discount', receiptNumber: 56, fileNumber: 11, patientName: 'Another Private Patient',
      grossAmount: 700000, discount: 30000, discountCategory: 'doctor',
      discountDoctorId: 'doctor-1', netAmount: 670000, cashAmount: 670000,
      cardAmount: 0, paymentMethod: 'کارت', dateJalali: '1405/08/29', time: '11:00',
    },
    {
      id: 'regular-receipt', receiptNumber: 57, fileNumber: 12, patientName: 'Third Private Patient',
      grossAmount: 600000, discount: 0, netAmount: 600000, cashAmount: 600000,
      cardAmount: 0, paymentMethod: 'کارت', dateJalali: '1405/08/29', time: '12:00',
    },
  ];

  const payroll = JSON.parse(sanitizePaymentList(rows, {
    role: 'accountant', permissions: ['view_payroll'],
  }));
  assert.deepEqual(payroll.map(item => item.id), ['employee-discount', 'doctor-discount']);
  assert.equal(payroll[0].discountDeductFromSalary, true);
  assert.equal(payroll[0].discountEmployeeId, 'staff-1');
  assert.equal(payroll[1].discountDoctorId, 'doctor-1');
  for (const item of payroll) {
    assert.equal(item.patientName, undefined);
    assert.equal(item.fileNumber, undefined);
    assert.equal(item.receiptNumber, undefined);
    assert.equal(item.grossAmount, undefined);
    assert.equal(item.netAmount, undefined);
    assert.equal(item.paymentMethod, undefined);
    assert.equal(item.trackingNumber, undefined);
    assert.equal(item.notes, undefined);
    assert.equal(item.discountReason, undefined);
  }

  const settlement = JSON.parse(sanitizePaymentList(rows, {
    role: 'accountant', permissions: ['settle_doctors'],
  }));
  assert.deepEqual(settlement.map(item => item.id), ['doctor-discount']);
  assert.equal(settlement[0].discountEmployeeId, undefined);
  assert.equal(settlement[0].discountDeductFromSalary, undefined);
});


test('accounting insurance receipt projection hides patient identity and private notes', () => {
  const receipts = [{
    id: 'receipt-1', claimId: 'claim-1', treatmentId: 'treatment-1',
    doctorId: 'doctor-1', doctorName: 'Doctor One',
    fileNumber: 123, patientName: 'Private Patient',
    insurerId: 'insurer-1', insurerName: 'Insurer One',
    amount: 450000, dateJalali: '1405/08/29', method: 'انتقال بانکی',
    trackingNumber: 'BANK-TRACK-123', note: 'Private patient note', createdBy: 'Cashier',
  }];

  const accounting = JSON.parse(sanitizeInsuranceReceiptList(receipts, {
    role: 'accountant', permissions: ['view_accounting'],
  }));
  assert.equal(accounting.length, 1);
  assert.equal(accounting[0].amount, 450000);
  assert.equal(accounting[0].insurerName, 'Insurer One');
  assert.equal(accounting[0].method, 'انتقال بانکی');
  assert.equal(accounting[0].trackingNumber, 'BANK-TRACK-123');
  assert.equal(accounting[0].patientName, undefined);
  assert.equal(accounting[0].fileNumber, undefined);
  assert.equal(accounting[0].note, undefined);

  const payroll = JSON.parse(sanitizeInsuranceReceiptList(receipts, {
    role: 'accountant', permissions: ['view_payroll'],
  }));
  assert.equal(payroll[0].doctorId, 'doctor-1');
  assert.equal(payroll[0].amount, 450000);
  assert.equal(payroll[0].insurerName, undefined);
  assert.equal(payroll[0].trackingNumber, undefined);
  assert.equal(payroll[0].patientName, undefined);

  const insuranceApprover = JSON.parse(sanitizeInsuranceReceiptList(receipts, {
    role: 'insurance_manager', permissions: ['approve_insurance'],
  }));
  assert.equal(insuranceApprover[0].amount, 450000);
  assert.equal(insuranceApprover[0].patientName, undefined);
  assert.equal(insuranceApprover[0].fileNumber, undefined);
  assert.equal(insuranceApprover[0].treatmentId, undefined);
  assert.equal(insuranceApprover[0].note, undefined);

  const insuranceReceiver = JSON.parse(sanitizeInsuranceReceiptList(receipts, {
    role: 'insurance_manager', permissions: ['receive_insurance_payments'],
  }));
  assert.equal(insuranceReceiver[0].amount, 450000);
  assert.equal(insuranceReceiver[0].patientName, undefined);
});


test('treatment and insurance module grants do not open or expose the Patients record collection', () => {
  const patientRecord = patient({
    insuranceNumber: 'SECRET-POLICY',
    insuranceExpiry: '1406/01/01',
    referralLetters: [{
      id: 'ref-treatment', insurerId: 'ins-1', insurerName: 'Insurer One', number: 'R-10',
      dateJalali: '1405/08/29', franchisePercent: 30, insuranceCapAmount: 1500000,
      preOpPhotoReceived: true, postOpPhotoReceived: true, createdAtJalali: '1405/08/29',
    }],
    balance: 900000,
  });
  for (const [role, permissions] of [
    ['doctor', ['create_treatments']],
    ['doctor', ['view_treatments']],
    ['insurance_manager', ['view_insurance']],
    ['insurance_manager', ['submit_insurance_claims']],
  ]) {
    assert.deepEqual(JSON.parse(sanitizePatientList([patientRecord], { role, permissions })), []);
  }
});

test('treatment creators receive only active tariff fields required for treatment entry', () => {
  const tariffs = [
    {
      id: 'tariff-active', insuranceId: 'ins-1', tariffType: 'insurance',
      serviceCode: 'S-1', serviceName: 'Treatment A', freePrice: 800000,
      contractPrice: 600000, insuranceShare: 420000, patientShare: 180000,
      version: 'v2', validFromJalali: '1405/01/01', isActive: true,
      internalNote: 'should not be projected',
    },
    {
      id: 'tariff-inactive', serviceCode: 'S-OLD', serviceName: 'Old service',
      freePrice: 100, contractPrice: 50, version: 'v1', isActive: false,
    },
  ];
  const scoped = JSON.parse(sanitizeTariffList(tariffs, {
    role: 'doctor', permissions: ['create_treatments'],
  }));
  assert.deepEqual(scoped, [{
    id: 'tariff-active', insuranceId: 'ins-1', tariffType: 'insurance',
    serviceCode: 'S-1', serviceName: 'Treatment A', freePrice: 800000,
    contractPrice: 600000, version: 'v2', isActive: true,
  }]);

  const full = JSON.parse(sanitizeTariffList(tariffs, {
    role: 'doctor', permissions: ['view_tariffs'],
  }));
  assert.equal(full.length, 2);
  assert.equal(full[0].insuranceShare, 420000);
});

test('insurance service users receive only supported tariff fields, not unknown internal metadata', () => {
  const records = [{ id: 'tar-private', serviceCode: 'S-1', serviceName: 'Service', freePrice: 100, contractPrice: 80, version: 'V1', validFromJalali: '1405/08/29', isActive: true, internalNote: 'SECRET' }];
  for (const permission of ['view_insurance_services', 'create_insurance_services', 'edit_insurance_services', 'delete_insurance_services', 'approve_insurance_services']) {
    const [tariff] = JSON.parse(sanitizeTariffList(records, { role: 'insurance_manager', permissions: [permission] }));
    assert.equal(tariff.serviceName, 'Service');
    assert.equal(tariff.internalNote, undefined, permission);
  }
});

test('service managers and referral creators receive only active insurer references', () => {
  const insurers = [
    { id: 'ins-service', name: 'Insurer Service', contractNumber: 'PRIVATE', validityJalali: '1406/01/01', capAmount: 900000, isActive: true, notes: 'private' },
    { id: 'ins-inactive', name: 'Inactive Insurer', contractNumber: 'PRIVATE-2', validityJalali: '1404/01/01', capAmount: 700000, isActive: false, notes: 'private' },
  ];
  for (const permission of ['view_insurance_services', 'create_insurance_services', 'edit_insurance_services', 'delete_insurance_services', 'approve_insurance_services', 'create_referral_letters']) {
    const result = JSON.parse(sanitizeInsurerList(insurers, { role: 'insurance_manager', permissions: [permission] }));
    assert.deepEqual(result, [{ id: 'ins-service', name: 'Insurer Service', isActive: true }], permission);
  }
});

test('treatment creators receive insurer names and active status without contract details', () => {
  const insurers = [{
    id: 'ins-1', name: 'Insurer One', contractNumber: 'SECRET-CONTRACT',
    validityJalali: '1406/01/01', capAmount: 5000000, isActive: true, notes: 'private note',
  }];
  const [scoped] = JSON.parse(sanitizeInsurerList(insurers, {
    role: 'doctor', permissions: ['create_treatments'],
  }));
  assert.deepEqual(scoped, { id: 'ins-1', name: 'Insurer One', isActive: true });
});


test('create-patient-only IPC reads expose file-number metadata and nothing else', () => {
  const source = patient({
    id: 'p-private', fileNumber: 42, nationalId: '1000000001', firstName: 'Private',
    lastName: 'Patient', phone: '02111111111', mobile: '09121111111',
    address: 'Private address', balance: 900000,
    insuranceNumber: 'SECRET-POLICY', notes: 'Clinical note',
  });
  const [limited] = JSON.parse(sanitizePatientList([source], {
    role: 'receptionist', permissions: ['access_patients_page', 'create_patients'],
  }));
  assert.deepEqual(limited, { id: 'p-private', fileNumber: 42, isActive: true });
});

test('Main validates patient creation national ID uniqueness, sequential file numbers, and active doctor', () => {
  const activeDoctors = [{
    id: 'doctor-1', fullName: 'Canonical Doctor', role: 'doctor', status: 'active',
  }];
  const existing = [patient({
    id: 'existing-1', fileNumber: 10, nationalId: '1000000001',
    firstName: 'Existing', lastName: 'Patient', primaryDoctorName: 'Existing Doctor',
  })];
  const makeCandidate = overrides => ({
    id: 'new-patient', fileNumber: 11, nationalId: '1000000011',
    firstName: 'New', lastName: 'Patient', birthDateJalali: '1405/01/01',
    gender: 'زن', phone: '02122222222', mobile: '09122222222',
    address: 'New patient address', primaryDoctorId: 'doctor-1',
    primaryDoctorName: 'Renderer Spoof', balance: 0, isActive: true,
    ...overrides,
  });
  const creator = { role: 'receptionist', permissions: ['create_patients'] };

  const created = JSON.parse(mergePatientUpdates(
    existing, [existing[0], makeCandidate({})], creator, new Map(), new Map(), activeDoctors,
  ));
  assert.equal(created.length, 2);
  assert.equal(created[0].primaryDoctorName, 'Existing Doctor');
  assert.equal(created[1].primaryDoctorName, 'Canonical Doctor');
  assert.equal(created[1].nationalId, '1000000011');

  assert.throws(() => mergePatientUpdates(
    existing, [existing[0], makeCandidate({ nationalId: '1000000001' })],
    creator, new Map(), new Map(), activeDoctors,
  ), /کد ملی.*قبلاً/);

  assert.throws(() => mergePatientUpdates(
    existing, [existing[0], makeCandidate({ fileNumber: 12 })],
    creator, new Map(), new Map(), activeDoctors,
  ), /شماره پرونده جدید/);

  assert.throws(() => mergePatientUpdates(
    existing, [existing[0], makeCandidate({ nationalId: '1234567890' })],
    creator, new Map(), new Map(), activeDoctors,
  ), /کد ملی پرونده جدید معتبر/);

  assert.throws(() => mergePatientUpdates(
    existing, [existing[0], makeCandidate({ primaryDoctorId: 'inactive-doctor' })],
    creator, new Map(), new Map(), activeDoctors,
  ), /پزشک معالج باید یک پزشک فعال/);
});


test('create-only patient projection can be round-tripped without erasing existing patient data', () => {
  const original = patient({
    id: 'p-hidden', fileNumber: 21, nationalId: '1000000001',
    firstName: 'Existing', lastName: 'Patient', gender: 'زن',
    phone: '02111111111', mobile: '09121111111', address: 'Private address',
    primaryDoctorId: 'doctor-1', primaryDoctorName: 'Doctor One',
    balance: 250000, insuranceNumber: 'SECRET-POLICY',
  });
  const limitedRendererRecord = {
    id: original.id,
    fileNumber: original.fileNumber,
    isActive: true,
  };
  const saved = JSON.parse(mergePatientUpdates(
    [original], [limitedRendererRecord],
    { role: 'receptionist', permissions: ['create_patients'] },
    new Map(), new Map(), [{ id: 'doctor-1', fullName: 'Doctor One', role: 'doctor', status: 'active' }],
  ));
  assert.deepEqual(saved[0], original);
});

test('patient viewers with edit permission receive demographics but not national ID without its explicit grant', () => {
  const source = patient({
    id: 'p-editor', fileNumber: 12, nationalId: '1000000001',
    firstName: 'Editable', lastName: 'Patient', fatherName: 'Father',
    birthDateJalali: '1400/01/01', gender: 'زن', phone: '02122222222',
    mobile: '09122222222', address: 'Address',
  });
  const [editor] = JSON.parse(sanitizePatientList([source], {
    role: 'receptionist', permissions: ['access_patients_page', 'view_patients', 'open_patient_record', 'edit_patients'],
  }));
  assert.equal(editor.firstName, 'Editable');
  assert.equal(editor.fatherName, 'Father');
  assert.equal(editor.birthDateJalali, '1400/01/01');
  assert.equal(editor.gender, 'زن');
  assert.equal(editor.phone, '02122222222');
  assert.equal(editor.mobile, '09122222222');
  assert.equal(editor.address, 'Address');
  assert.equal(editor.nationalId, '');
});


test('staff IPC selector grants return only the active selected role without directory details', () => {
  const roster = [
    { id: 'doc-1', fullName: 'Doctor One', nationalId: '1234567890', phone: '09120000001', role: 'doctor', status: 'active', payModel: 'fixed', baseRate: 900000, startDateJalali: '1405/01/01', bankInfo: 'doctor-bank' },
    { id: 'assist-1', fullName: 'Assistant One', nationalId: '1234567891', phone: '09120000002', role: 'assistant', status: 'active', payModel: 'hourly', baseRate: 300000, startDateJalali: '1405/01/01', bankInfo: 'assistant-bank' },
    { id: 'reception-1', fullName: 'Reception One', nationalId: '1234567892', phone: '09120000003', role: 'receptionist', status: 'active', payModel: 'fixed', baseRate: 500000, startDateJalali: '1405/01/01', bankInfo: 'reception-bank' },
    { id: 'inactive-doc', fullName: 'Inactive Doctor', nationalId: '1234567893', phone: '09120000004', role: 'doctor', status: 'inactive', payModel: 'fixed', baseRate: 1000000, startDateJalali: '1405/01/01', bankInfo: 'inactive-bank' },
  ];

  const doctors = JSON.parse(sanitizeStaffList(roster, { role: 'receptionist', permissions: ['select_doctors'] }));
  assert.deepEqual(doctors.map(item => item.id), ['doc-1']);
  assert.equal(doctors[0].fullName, 'Doctor One');
  assert.equal(doctors[0].phone, '');
  assert.equal(doctors[0].nationalId, '');
  assert.equal(doctors[0].baseRate, 0);
  assert.equal(doctors[0].bankInfo, undefined);
  assert.equal(doctors[0].notes, undefined);

  const assistants = JSON.parse(sanitizeStaffList(roster, { role: 'doctor', permissions: ['select_assistants'] }));
  assert.deepEqual(assistants.map(item => item.id), ['assist-1']);
  assert.equal(assistants[0].phone, '');
  assert.equal(assistants[0].nationalId, '');
  assert.equal(assistants[0].baseRate, 0);
  assert.equal(assistants[0].bankInfo, undefined);
});


test('patient balance is visible only inside an opened record with the balance child grant', () => {
  const record = patient({ balance: 425000, address: 'Private address', mobile: '09120000000' });
  const pageAndRecord = ['access_patients_page', 'view_patients', 'open_patient_record'];
  const [allowed] = JSON.parse(sanitizePatientList([record], {
    role: 'receptionist',
    permissions: [...pageAndRecord, 'view_patient_payment_balance'],
  }));
  assert.equal(allowed.balance, 425000);
  assert.equal(allowed.installmentBalance, 0);
  assert.equal(allowed.address, 'Private address');
  assert.equal(allowed.mobile, '09120000000');
  assert.equal(allowed.nationalId, '');

  assert.deepEqual(JSON.parse(sanitizePatientList([record], {
    role: 'receptionist',
    permissions: ['create_payments', 'view_patient_payment_balance'],
  })), []);
});


test('delete_payments alone can reverse a selected installment receipt without changing ordinary patient debt', () => {
  const today = getCurrentJalaliDateTehran();
  const session = { role: 'receptionist', permissions: ['access_payments_page', 'delete_payments'] };
  const oldPlan = {
    id: 'plan-delete', fileNumber: 41, status: 'completed',
    installments: [{
      id: 'inst-delete', installmentIndex: 1, dueDateJalali: '1405/09/01',
      amount: 1000, paidAmount: 1000, status: 'paid', paidDateJalali: today,
    }],
  };
  const nextPlan = {
    ...oldPlan, status: 'active',
    installments: [{
      ...oldPlan.installments[0], paidAmount: 400, status: 'partial',
    }],
  };
  const receipt = {
    id: 'pay-installment-delete', receiptNumber: 9001, fileNumber: 41,
    dateJalali: today, time: '12:00', grossAmount: 600, discount: 0,
    netAmount: 600, cashAmount: 600, cardAmount: 0,
    notes: 'پرداخت قسط ۱', installmentPaymentKind: 'installment',
    installmentPlanId: 'plan-delete', installmentId: 'inst-delete',
  };
  const deleted = getDeletedInstallmentReceiptDeltas(
    [receipt], [], session, 41, today, [oldPlan], [nextPlan],
  );
  assert.deepEqual([...deleted.entries()], [[JSON.stringify(['plan-delete', 'inst-delete']), { fileNumber: 41, amount: 600 }]]);
  assert.deepEqual(getDeletedInstallmentReceiptDeltas(
    [receipt], [], { role: 'receptionist', permissions: ['access_payments_page'] },
    41, today, [oldPlan], [nextPlan],
  ), new Map());
  assert.deepEqual([...getInstallmentBalanceDeltas([oldPlan], [nextPlan], deleted)], [[41, -600]]);
  const mergedRestricted = JSON.parse(mergeRestrictedInstallmentPlanUpdates(
    [oldPlan, { id: 'other-plan', fileNumber: 42, status: 'active', installments: [] }],
    [nextPlan], session, 41, deleted,
  ));
  assert.equal(mergedRestricted[0].status, 'active');
  assert.equal(mergedRestricted[0].installments[0].paidAmount, 400);
  assert.equal(mergedRestricted[1].fileNumber, 42);
  assert.equal(mergedRestricted[1].status, 'active');
  assert.equal(JSON.parse(mergePayments(
    [receipt], [], session, today, undefined, [oldPlan], [nextPlan],
  )).length, 0);

  const patientDebtDeltas = calculatePatientBalanceDeltas(
    [], [], [receipt], [], [], [], [oldPlan], [nextPlan], session, today,
  );
  assert.deepEqual([...patientDebtDeltas], []);
});

test('installment receipt deletion rejects missing permission, downpayments and mismatched receipt/plan reversals', () => {
  const today = getCurrentJalaliDateTehran();
  const oldPlan = {
    id: 'plan-guard', fileNumber: 51, status: 'active',
    installments: [{ id: 'inst-guard', installmentIndex: 1, amount: 700, paidAmount: 500, status: 'partial' }],
  };
  const nextPlan = {
    ...oldPlan,
    installments: [{ ...oldPlan.installments[0], paidAmount: 0, status: 'unpaid' }],
  };
  const receipt = {
    id: 'pay-guard', fileNumber: 51, dateJalali: today,
    grossAmount: 500, discount: 0, netAmount: 500, cashAmount: 500, cardAmount: 0,
    notes: 'پرداخت قسط ۱', installmentPaymentKind: 'installment',
    installmentPlanId: 'plan-guard', installmentId: 'inst-guard',
  };
  const plans = [oldPlan], nextPlans = [nextPlan];
  assert.throws(() => getDeletedInstallmentReceiptDeltas(
    [receipt], [], { role: 'receptionist', permissions: ['view_payments'] }, 51, today, plans, nextPlans,
  ), /مجوز مستقل حذف پرداخت/);
  assert.throws(() => getDeletedInstallmentReceiptDeltas(
    [{ ...receipt, installmentPaymentKind: 'downpayment', notes: 'پیش‌پرداخت طرح اقساط 1' }], [],
    { role: 'receptionist', permissions: ['access_payments_page', 'delete_payments'] }, 51, today, plans, nextPlans,
  ), /پیش‌پرداخت/);
  assert.throws(() => getDeletedInstallmentReceiptDeltas(
    [receipt], [], { role: 'receptionist', permissions: ['access_payments_page', 'delete_payments'] }, 52, today, plans, nextPlans,
  ), /پرونده/);
  assert.throws(() => getDeletedInstallmentReceiptDeltas(
    [receipt], [], { role: 'receptionist', permissions: ['access_payments_page', 'delete_payments'] }, 51, today,
    plans, [{ ...nextPlan, installments: [{ ...nextPlan.installments[0], paidAmount: 100, status: 'partial' }] }],
  ), /دقیقاً مبلغ همان قسط/);
  assert.throws(() => getDeletedInstallmentReceiptDeltas(
    [receipt], [], { role: 'receptionist', permissions: ['access_payments_page', 'delete_payments'] }, 51, today,
    plans, [{ ...nextPlan, fileNumber: 52 }],
  ), /طرح مرتبط/);
  assert.throws(() => mergePayments([receipt], [], {
    role: 'receptionist', permissions: ['access_payments_page', 'delete_payments'],
  }, today), /اصلاح اتمیک همان طرح/);
  assert.deepEqual(getDeletedInstallmentReceiptDeltas(
    [receipt], [], { role: 'receptionist', permissions: ['delete_payments'] },
    51, today, plans, nextPlans,
  ), new Map());
});

test('delete_payments cannot be used to record new installment payments', () => {
  const existing = [{
    id: 'plan-only-delete', fileNumber: 61, status: 'active',
    installments: [{ id: 'inst-only-delete', installmentIndex: 1, amount: 900, paidAmount: 300, status: 'partial' }],
  }];
  const incoming = [{
    ...existing[0],
    installments: [{ ...existing[0].installments[0], paidAmount: 600, status: 'partial' }],
  }];
  assert.throws(() => mergeRestrictedInstallmentPlanUpdates(existing, incoming, {
    role: 'receptionist', permissions: ['delete_payments'],
  }, 61), /اجازه ثبت پرداخت قسط جدید را نمی‌دهد/);
});

test('delete_payments grants patient-scoped installment access but not clinic-wide installment visibility', () => {
  assert.deepEqual(getPatientInstallmentAccess({
    role: 'receptionist', permissions: ['delete_payments'],
  }), { canViewAll: false, canViewRestricted: true });
});

test('treatment record visibility and mutation permissions remain granular and consistent', () => {
  const today = getCurrentJalaliDateTehran();
  const ordinary = {
    id: 't-ordinary-scope', fileNumber: 1, patientName: 'A B', dateJalali: today,
    serviceRole: 'performed', isHiddenFromReception: false,
    grossAmount: 1000, insuranceShare: 0, patientShare: 1000, discount: 0, netPayable: 1000,
    notes: 'before',
  };
  const hidden = { ...ordinary, id: 't-hidden-scope', isHiddenFromReception: true };
  const insuranceOnly = { ...ordinary, id: 't-insurance-scope', isInsuranceOnly: true, insurerId: 'ins-1', referralLetterId: 'ref-1' };
  const rows = [ordinary, hidden, insuranceOnly];

  const editOnlySession = {
    role: 'doctor', permissions: ['access_treatments_page', 'edit_treatments'],
  };
  const editOnlyRows = JSON.parse(sanitizeTreatmentList(rows, editOnlySession, today));
  assert.deepEqual(editOnlyRows.map(row => row.id), ['t-ordinary-scope']);
  assert.equal(editOnlyRows[0].grossAmount, undefined);
  assert.equal(editOnlyRows[0].insurerId, undefined);
  const editOnlyResult = JSON.parse(mergeTreatments(
    rows, [{ ...editOnlyRows[0], notes: 'updated without viewing treatment history' }],
    editOnlySession, undefined, today,
  ));
  assert.equal(editOnlyResult.find(row => row.id === ordinary.id).notes, 'updated without viewing treatment history');
  assert.equal(editOnlyResult.find(row => row.id === hidden.id).notes, hidden.notes);
  assert.equal(editOnlyResult.find(row => row.id === insuranceOnly.id).notes, insuranceOnly.notes);

  const deleteOnlySession = {
    role: 'doctor', permissions: ['access_treatments_page', 'delete_treatments'],
  };
  const deleteOnlyRows = JSON.parse(sanitizeTreatmentList(rows, deleteOnlySession, today));
  assert.deepEqual(deleteOnlyRows.map(row => row.id), ['t-ordinary-scope']);
  const deletedOrdinary = JSON.parse(mergeTreatments(rows, [], deleteOnlySession, undefined, today));
  assert.deepEqual(deletedOrdinary.map(row => row.id), ['t-hidden-scope', 't-insurance-scope']);
  assert.deepEqual(
    JSON.parse(sanitizeTreatmentList(rows, { role: 'doctor', permissions: ['view_treatments'] }, today)).map(row => row.id),
    ['t-ordinary-scope'],
  );
  assert.deepEqual(
    JSON.parse(sanitizeTreatmentList(rows, { role: 'receptionist', permissions: ['view_hidden_treatments'] }, today)),
    [],
  );
  assert.deepEqual(
    JSON.parse(sanitizeTreatmentList(rows, { role: 'insurance_manager', permissions: ['view_insurance_only_treatments'] }, today)),
    [],
  );
  assert.deepEqual(
    JSON.parse(sanitizeTreatmentList(rows, { role: 'doctor', permissions: ['view_treatments', 'view_hidden_treatments'] }, today)).map(row => row.id),
    ['t-ordinary-scope', 't-hidden-scope'],
  );
  assert.deepEqual(
    JSON.parse(sanitizeTreatmentList(rows, { role: 'doctor', permissions: ['view_treatments', 'view_insurance_only_treatments'] }, today)).map(row => row.id),
    ['t-ordinary-scope', 't-insurance-scope'],
  );

  const edited = JSON.parse(mergeTreatments([ordinary], [{ ...ordinary, notes: 'updated' }], {
    role: 'doctor', permissions: ['view_treatments', 'edit_treatments'],
  }, undefined, today));
  assert.equal(edited[0].notes, 'updated');

  assert.deepEqual(JSON.parse(mergeTreatments([ordinary], [], {
    role: 'doctor', permissions: ['view_treatments', 'delete_treatments'],
  }, undefined, today)), []);

  const financialActionWithoutView = JSON.parse(mergeTreatments([ordinary], [{ ...ordinary, grossAmount: 1200 }], {
    role: 'doctor', permissions: ['view_treatments', 'edit_treatment_financials'],
  }, undefined, today));
  assert.equal(financialActionWithoutView[0].grossAmount, ordinary.grossAmount);

  const financiallyEdited = JSON.parse(mergeTreatments([ordinary], [{ ...ordinary, grossAmount: 1200 }], {
    role: 'doctor', permissions: ['view_treatments', 'view_financial_balance', 'edit_treatment_financials'],
  }, undefined, today));
  assert.equal(financiallyEdited[0].grossAmount, 1200);

  assert.throws(() => mergeTreatments([hidden], [{ ...hidden, notes: 'tampered' }], {
    role: 'doctor', permissions: ['edit_treatments'],
  }, undefined, today), /خارج از محدوده مشاهده/);
  assert.throws(() => mergeTreatments([ordinary], [{ ...ordinary, notes: 'tampered' }], {
    role: 'doctor', permissions: ['view_treatments'],
  }, undefined, today), /مجوز لازم/);
});

test('receptionist insurer lookup remains separate from the Patients record collection', () => {
  const receptionist = {
    role: 'receptionist',
    permissions: permissionRegistry.roleTemplates.receptionist,
  };
  assert.deepEqual(getPatientInstallmentAccess(receptionist), {
    canViewAll: false,
    canViewRestricted: true,
  });

  const insurerRows = [
    { id: 'ins-active', name: 'Insurer Active', contractNumber: 'PRIVATE-1', validityJalali: '1406/01/01', capAmount: 9000, isActive: true },
    { id: 'ins-inactive', name: 'Insurer Inactive', contractNumber: 'PRIVATE-2', validityJalali: '1406/01/01', capAmount: 8000, isActive: false },
  ];
  assert.deepEqual(JSON.parse(sanitizeInsurerList(JSON.stringify(insurerRows), {
    role: 'receptionist', permissions: ['create_treatments'],
  })), [
    { id: 'ins-active', name: 'Insurer Active', isActive: true },
  ]);

  const patientRows = [{
    id: 'patient-1', fileNumber: 1, nationalId: '1234567890',
    firstName: 'Test', lastName: 'Patient', gender: 'مرد', mobile: '09120000000',
    balance: 4500, insuranceNumber: 'INS-PRIVATE', isActive: true,
    referralLetters: [{ id: 'ref-1', insurerId: 'ins-active', insurerName: 'Insurer Active', number: 'R-1', dateJalali: '1405/08/01' }],
  }];
  const insurerLookupOnly = { role: 'receptionist', permissions: ['create_treatments'] };
  assert.deepEqual(JSON.parse(sanitizePatientList(JSON.stringify(patientRows), insurerLookupOnly)), []);
});


test('receptionist national ID grant is exposed only inside an opened patient record', () => {
  const source = patient({ id: 'p-receptionist-id', nationalId: '1234567890' });
  const base = ['access_patients_page', 'view_patients', 'open_patient_record'];
  const [permitted] = JSON.parse(sanitizePatientList([source], {
    role: 'receptionist',
    permissions: [...base, 'view_national_id'],
  }));
  const [restricted] = JSON.parse(sanitizePatientList([source], {
    role: 'receptionist',
    permissions: base,
  }));
  const [directoryOnly] = JSON.parse(sanitizePatientList([source], {
    role: 'receptionist',
    permissions: ['access_patients_page', 'view_patients', 'view_patient_list', 'view_national_id'],
  }));
  assert.equal(permitted.nationalId, '1234567890');
  assert.equal(restricted.nationalId, '');
  assert.equal(directoryOnly.nationalId, '');
});


test('adding a new claim does not revalidate immutable historical receipts with legacy metadata', () => {
  const billing = {
    id: 't-billing-old', fileNumber: 1, patientName: 'A B', insurerId: 'ins-1',
    doctorId: 'd-1', doctorName: 'Doctor', serviceRole: 'insurance_claim',
  };
  const historicalClaim = {
    id: 'claim-old', fileNumber: 1, patientName: 'A B', insurerId: 'ins-1', insurerName: 'Insurer',
    treatmentId: 't-billing-old', claimedAmount: 1000, expectedInsuranceAmount: 1000,
    acceptedAmount: 1000, rejectedAmount: 0, submissionStatus: 'submitted',
  };
  const legacyReceipt = {
    id: 'receipt-old', claimId: 'claim-old', treatmentId: 't-billing-old',
    fileNumber: 1, patientName: 'A B', insurerId: 'ins-1', insurerName: 'Insurer',
    doctorId: '', doctorName: '', amount: 300, dateJalali: '1405/08/29',
    method: 'انتقال بانکی', createdBy: 'کاربر قدیمی',
  };
  const newBilling = {
    ...billing, id: 't-billing-new', doctorId: 'd-2', doctorName: 'Doctor Two',
  };
  const newClaim = {
    ...historicalClaim, id: 'claim-new', treatmentId: 't-billing-new',
  };

  assert.equal(validateInsuranceClaimReceipts(
    [historicalClaim, newClaim],
    [legacyReceipt],
    [billing, newBilling],
    {
      receiptsRaw: [legacyReceipt],
      claimsRaw: [historicalClaim],
      treatmentsRaw: [billing],
    },
  ), true);
});

test('immutable historical insurance receipts do not block new treatments when legacy claim or treatment metadata differs', () => {
  const billing = {
    id: 't-billing-legacy', fileNumber: 1, patientName: 'A B', insurerId: 'ins-legacy',
    doctorId: 'd-1', doctorName: 'Doctor', serviceRole: 'insurance_claim',
  };
  const historicalClaim = {
    id: 'claim-legacy', fileNumber: 1, patientName: 'A B', insurerId: 'ins-legacy', insurerName: 'Legacy Insurer',
    treatmentId: 't-billing-legacy', claimedAmount: 1000, expectedInsuranceAmount: 1000,
    acceptedAmount: 1000, rejectedAmount: 0, submissionStatus: 'submitted',
  };
  const legacyReceipt = {
    id: 'receipt-legacy', claimId: 'claim-legacy', treatmentId: 't-billing-legacy',
    fileNumber: 1, patientName: 'A B', insurerId: 'ins-legacy', insurerName: 'Legacy Insurer',
    doctorId: '', doctorName: '', amount: 300, dateJalali: '1405/08/29',
    method: 'انتقال بانکی', createdBy: 'کاربر قدیمی',
  };
  const newBilling = {
    id: 't-billing-new', fileNumber: 1, patientName: 'A B', insurerId: 'ins-new',
    doctorId: 'd-2', doctorName: 'Doctor Two', serviceRole: 'insurance_claim',
  };
  const newClaim = {
    id: 'claim-new', fileNumber: 1, patientName: 'A B', insurerId: 'ins-new', insurerName: 'New Insurer',
    treatmentId: 't-billing-new', claimedAmount: 500, expectedInsuranceAmount: 500,
    acceptedAmount: 0, rejectedAmount: 0, submissionStatus: 'unsubmitted',
  };

  // The old receipt is a snapshot and is never rewritten just because linked
  // legacy metadata is incomplete or differs from the current treatment records.
  assert.equal(validateInsuranceClaimReceipts(
    [historicalClaim, newClaim],
    [legacyReceipt],
    [{ ...billing, insurerId: 'ins-renamed', doctorId: 'd-3', doctorName: 'Updated Doctor' }, newBilling],
    {
      receiptsRaw: [legacyReceipt],
      claimsRaw: [historicalClaim],
      treatmentsRaw: [billing],
    },
  ), true);
});

test('new insurance receipts and changed treatment links remain strictly validated with legacy history present', () => {
  const billing = {
    id: 't-billing-old', fileNumber: 1, patientName: 'A B', insurerId: 'ins-1',
    doctorId: 'd-1', doctorName: 'Doctor', serviceRole: 'insurance_claim',
  };
  const claim = {
    id: 'claim-old', fileNumber: 1, patientName: 'A B', insurerId: 'ins-1', insurerName: 'Insurer',
    treatmentId: 't-billing-old', claimedAmount: 1000, expectedInsuranceAmount: 1000,
    acceptedAmount: 1000, rejectedAmount: 0, submissionStatus: 'submitted',
  };
  const legacyReceipt = {
    id: 'receipt-old', claimId: 'claim-old', treatmentId: 't-billing-old',
    fileNumber: 1, patientName: 'A B', insurerId: 'ins-1', insurerName: 'Insurer',
    doctorId: '', doctorName: '', amount: 100, dateJalali: '1405/08/29',
    method: 'انتقال بانکی', createdBy: 'کاربر قدیمی',
  };
  const validNewReceipt = {
    ...legacyReceipt, id: 'receipt-new', doctorId: 'd-1', doctorName: 'Doctor', amount: 100,
  };

  assert.throws(() => validateInsuranceClaimReceipts(
    [claim], [legacyReceipt, { ...validNewReceipt, insurerId: 'ins-other' }], [billing],
    { receiptsRaw: [legacyReceipt], claimsRaw: [claim], treatmentsRaw: [billing] },
  ), /رسید بیمه باید به مطالبه/);

  // Doctor identity on an old receipt is a historical snapshot; changing the
  // current treatment's assigned doctor must not invalidate that immutable receipt.
  assert.equal(validateInsuranceClaimReceipts(
    [claim], [legacyReceipt], [{ ...billing, doctorId: 'd-2', doctorName: 'Changed Doctor' }],
    { receiptsRaw: [legacyReceipt], claimsRaw: [claim], treatmentsRaw: [billing] },
  ), true);

  // A new receipt must match the currently assigned doctor.
  assert.throws(() => validateInsuranceClaimReceipts(
    [claim], [legacyReceipt, { ...validNewReceipt, id: 'receipt-wrong-doctor', doctorId: 'd-2', doctorName: 'Other Doctor' }],
    [billing],
    { receiptsRaw: [legacyReceipt], claimsRaw: [claim], treatmentsRaw: [billing] },
  ), /رسید بیمه باید به مطالبه/);

  assert.throws(() => validateInsuranceClaimReceipts(
    [claim], [{ ...validNewReceipt, id: 'receipt-new-invalid-date', dateJalali: 'not-a-date' }, legacyReceipt],
    [billing],
    { receiptsRaw: [legacyReceipt], claimsRaw: [claim], treatmentsRaw: [billing] },
  ), /رسید بیمه باید به مطالبه/);
});


test('unchanged legacy insurance receipt overages do not block unrelated new claims but still block new excess receipts', () => {
  const oldBilling = {
    id: 't-billing-legacy-overage', fileNumber: 21, patientName: 'Old Patient', insurerId: 'ins-old',
    doctorId: 'd-old', doctorName: 'Old Doctor', serviceRole: 'insurance_claim',
  };
  const oldClaim = {
    id: 'claim-legacy-overage', fileNumber: 21, patientName: 'Old Patient', insurerId: 'ins-old',
    insurerName: 'Old Insurer', treatmentId: oldBilling.id, claimedAmount: 1000,
    expectedInsuranceAmount: 800, acceptedAmount: 100, rejectedAmount: 0,
    managerDecision: 'discount', submissionStatus: 'submitted',
  };
  const oldReceipt = {
    id: 'receipt-legacy-overage', claimId: oldClaim.id, treatmentId: oldBilling.id,
    doctorId: oldBilling.doctorId, doctorName: oldBilling.doctorName,
    fileNumber: oldClaim.fileNumber, patientName: oldClaim.patientName,
    insurerId: oldClaim.insurerId, insurerName: oldClaim.insurerName,
    amount: 150, dateJalali: '1405/08/29', method: 'انتقال بانکی',
    createdBy: 'کاربر نسخه قدیمی',
  };
  const newBilling = {
    id: 't-billing-new-overage-test', fileNumber: 22, patientName: 'New Patient', insurerId: 'ins-new',
    doctorId: 'd-new', doctorName: 'New Doctor', serviceRole: 'insurance_claim',
  };
  const newClaim = {
    id: 'claim-new-overage-test', fileNumber: 22, patientName: 'New Patient', insurerId: 'ins-new',
    insurerName: 'New Insurer', treatmentId: newBilling.id, claimedAmount: 500,
    expectedInsuranceAmount: 400, acceptedAmount: 0, rejectedAmount: 0,
    submissionStatus: 'unsubmitted',
  };
  const previousState = {
    receiptsRaw: [oldReceipt],
    claimsRaw: [oldClaim],
    treatmentsRaw: [oldBilling],
  };

  // A prior release could leave an unchanged receipt above the approved ceiling.
  // Creating an unrelated insured treatment must not get blocked by that history.
  assert.equal(validateInsuranceClaimReceipts(
    [oldClaim, newClaim], [oldReceipt], [oldBilling, newBilling], previousState,
  ), true);

  // The same exception must not permit any additional receipt against that overpaid claim.
  const excessNewReceipt = {
    ...oldReceipt, id: 'receipt-new-overage-test', amount: 1,
  };
  assert.throws(() => validateInsuranceClaimReceipts(
    [oldClaim, newClaim], [oldReceipt, excessNewReceipt], [oldBilling, newBilling], previousState,
  ), /بیشتر باشد/);

  // Changing the claim's financial ceiling cannot use the historical exception either.
  assert.throws(() => validateInsuranceClaimReceipts(
    [{ ...oldClaim, acceptedAmount: 149 }, newClaim],
    [oldReceipt], [oldBilling, newBilling], previousState,
  ), /بیشتر باشد/);

  // A legitimate correction that raises the ceiling to cover the historical receipt is allowed.
  assert.equal(validateInsuranceClaimReceipts(
    [{ ...oldClaim, acceptedAmount: 150 }, newClaim],
    [oldReceipt], [oldBilling, newBilling], previousState,
  ), true);
});


test('legacy claim zero-value normalization does not invalidate unchanged historical insurance receipts', () => {
  const billing = {
    id: 't-billing-zero-normalization', fileNumber: 31, patientName: 'Legacy Patient',
    insurerId: 'ins-legacy', doctorId: 'd-legacy', doctorName: 'Legacy Doctor',
    serviceRole: 'insurance_claim',
  };
  const oldClaim = {
    id: 'claim-zero-normalization', fileNumber: 31, patientName: 'Legacy Patient',
    insurerId: 'ins-legacy', insurerName: 'Legacy Insurer', treatmentId: billing.id,
    claimedAmount: 1000, expectedInsuranceAmount: 800,
    submissionStatus: 'submitted',
  };
  const oldReceipt = {
    id: 'receipt-zero-normalization', claimId: oldClaim.id, treatmentId: billing.id,
    fileNumber: 31, patientName: 'Legacy Patient', insurerId: 'ins-legacy',
    insurerName: 'Legacy Insurer', doctorId: '', doctorName: '',
    amount: 100, dateJalali: '1405/08/29', method: 'انتقال بانکی',
    createdBy: 'کاربر نسخه قدیمی',
  };
  const normalizedClaim = {
    ...oldClaim, acceptedAmount: 0, rejectedAmount: 0, isInsuranceOnly: false,
  };
  assert.equal(validateInsuranceClaimReceipts(
    [normalizedClaim], [oldReceipt], [billing],
    { claimsRaw: [oldClaim], receiptsRaw: [oldReceipt], treatmentsRaw: [billing] },
  ), true);
  assert.throws(() => validateInsuranceClaimReceipts(
    [{ ...normalizedClaim, acceptedAmount: 99 }], [oldReceipt], [billing],
    { claimsRaw: [oldClaim], receiptsRaw: [oldReceipt], treatmentsRaw: [billing] },
  ), /وصول ثبت‌شده بیمه نمی‌تواند/);
});

test('Main appointment sanitizer separates view details from operation-only row access', () => {
  const rows = [
    { id: 'apt-1', fileNumber: 12, patientName: 'نام بیمار', patientPhone: '09120000000',
      doctorId: 'doc-1', doctorName: 'Doctor', dateJalali: '1405/08/29', time: '10:00',
      durationMinutes: 30, reason: 'پیگیری', amount: 500, status: 'registered',
      createdBy: 'Private Creator', followUp: 'none' },
  ];
  const editOnly = JSON.parse(sanitizeAppointmentList(rows, {
    role: 'assistant', permissions: ['edit_appointments'],
  }));
  assert.equal(editOnly.length, 1);
  assert.equal(editOnly[0].patientName, 'نام بیمار');
  assert.equal(editOnly[0].time, '10:00');
  assert.equal(editOnly[0].reason, 'پیگیری');
  assert.equal(editOnly[0].patientPhone, undefined);
  assert.equal(editOnly[0].createdBy, undefined);

  const patientView = JSON.parse(sanitizeAppointmentList(rows, {
    role: 'assistant',
    permissions: ['access_patients_page', 'view_patients', 'open_patient_record', 'view_appointments'],
  }));
  assert.equal(patientView[0].patientName, 'نام بیمار');
  assert.equal(patientView[0].patientPhone, '09120000000');
  const moduleView = JSON.parse(sanitizeAppointmentList(rows, {
    role: 'assistant', permissions: ['access_appointments_page', 'view_appointments'],
  }));
  assert.equal(moduleView[0].patientName, 'نام بیمار');
});

test('Main payment sanitizer never treats edit-only grants as payment-history visibility', () => {
  const rows = [{ id: 'pay-1', fileNumber: 12, patientName: 'نام بیمار', dateJalali: '1405/08/29', netAmount: 500 }];
  assert.deepEqual(JSON.parse(sanitizePaymentList(rows, {
    role: 'assistant', permissions: ['edit_payments'],
  }, '1405/08/29')), []);
  const patientView = JSON.parse(sanitizePaymentList(rows, {
    role: 'assistant',
    permissions: ['access_patients_page', 'view_patients', 'open_patient_record', 'view_payments'],
  }, '1405/08/29'));
  assert.equal(patientView.length, 1);
  const pageView = JSON.parse(sanitizePaymentList(rows, {
    role: 'assistant', permissions: ['access_payments_page', 'view_payments'],
  }, '1405/08/29'));
  assert.equal(pageView.length, 1);
});


test('installment receipt creation is authorized by pay_installments without create_payments', () => {
  const users = [{ id: 'u-installment', fullName: 'Installment Operator', isActive: true }];
  const receipt = {
    id: 'installment-receipt-1', fileNumber: 12, patientName: 'Test Patient',
    grossAmount: 500, discount: 0, netAmount: 500, cashAmount: 500, cardAmount: 0,
    paymentMethod: 'نقدی', dateJalali: '1405/08/29', time: '10:00',
    notes: 'پرداخت قسط ۱', createdBy: 'forged',
    installmentPaymentKind: 'installment', installmentPlanId: 'plan-1', installmentId: 'item-1',
  };
  const result = JSON.parse(mergePayments([], [receipt], {
    userId: 'u-installment', role: 'receptionist', permissions: ['pay_installments'],
  }, '1405/08/29', users, [], []));
  assert.equal(result.length, 1);
  assert.equal(result[0].createdBy, 'Installment Operator');
});

test('installment downpayment receipt creation is authorized by create_installment_plans without create_payments', () => {
  const users = [{ id: 'u-plan', fullName: 'Plan Creator', isActive: true }];
  const receipt = {
    id: 'downpayment-receipt-1', fileNumber: 12, patientName: 'Test Patient',
    grossAmount: 200, discount: 0, netAmount: 200, cashAmount: 200, cardAmount: 0,
    paymentMethod: 'نقدی', dateJalali: '1405/08/29', time: '10:00',
    notes: 'پیش‌پرداخت طرح اقساط ۲۰۱', createdBy: 'forged',
    installmentPaymentKind: 'downpayment', installmentPlanId: 'plan-1',
  };
  const result = JSON.parse(mergePayments([], [receipt], {
    userId: 'u-plan', role: 'receptionist', permissions: ['create_installment_plans'],
  }, '1405/08/29', users, [], []));
  assert.equal(result.length, 1);
  assert.equal(result[0].createdBy, 'Plan Creator');
});


test('tariff administration does not grant insurer, claim submission or insurance receipt writes', () => {
  const tariffAdmin = { role: 'accountant', userId: 'u-tariff', permissions: ['manage_tariffs'] };
  const insurer = {
    id: 'ins-tariff-only', name: 'Tariff-only insurer', contractNumber: '',
    validityJalali: '', capAmount: null, isActive: true,
  };
  assert.throws(
    () => mergeInsurers([], [insurer], tariffAdmin),
    /برای افزودن شرکت بیمه مجوز مستقل لازم است/,
  );

  const claim = {
    id: 'claim-tariff-only', fileNumber: 1, patientName: 'Test Patient',
    insurerId: 'ins-tariff-only', insurerName: 'Tariff-only insurer',
    treatmentId: 't-tariff-only', claimedAmount: 100, expectedInsuranceAmount: 100,
    acceptedAmount: 0, rejectedAmount: 0, submissionStatus: 'unsubmitted', status: 'submitted',
  };
  const treatment = {
    id: 't-tariff-only', fileNumber: 1, serviceRole: 'insurance_claim',
    insurerId: 'ins-tariff-only', grossAmount: 100, insuranceShare: 100,
  };
  assert.throws(
    () => mergeClaims([], [claim], tariffAdmin, [treatment], []),
    /ایجاد سند بیمه فقط همراه با ثبت درمان مجاز است/,
  );
  assert.throws(
    () => mergeInsuranceReceipts([], [{ id: 'receipt-tariff-only' }], tariffAdmin, [], [], []),
    /مجوز مستقل/,
  );
});


test('manage_tariffs does not reveal patient insurance identifiers or referral letters through IPC projection', () => {
  const patient = {
    id: 'p-tariff-only', fileNumber: 77, firstName: 'Test', lastName: 'Patient',
    nationalId: '1234567890', insuranceType: 'contract', insuranceNumber: 'INS-SECRET',
    insuranceExpiry: '1406/01/01', referralLetters: [{
      id: 'ref-secret', insurerId: 'ins-1', insurerName: 'Insurer',
      number: 'REF-SECRET', dateJalali: '1405/08/29',
    }],
    isActive: true, gender: 'male', mobile: '', phone: '', address: '',
  };
  const result = JSON.parse(sanitizePatientList([patient], {
    role: 'accountant',
    permissions: [
      'manage_tariffs', 'access_patients_page', 'view_patients',
      'view_patient_search', 'open_patient_record',
    ],
  }));
  assert.equal(result.length, 1);
  assert.equal(result[0].insuranceNumber, undefined);
  assert.equal(result[0].insuranceExpiry, undefined);
  assert.equal(result[0].referralLetters, undefined);
});


test('tariff administration cannot read patient insurance identifiers or change them through patient storage', () => {
  const original = [patient({
    insuranceNumber: 'INS-OLD',
    insuranceExpiry: '1406/01/01',
  })];
  const incoming = [patient({
    insuranceNumber: 'INS-FORGED',
    insuranceExpiry: '1407/01/01',
  })];
  const result = JSON.parse(mergePatientUpdates(original, incoming, {
    role: 'accountant',
    permissions: ['manage_tariffs', 'view_patients', 'edit_patients'],
  }));
  assert.equal(result[0].insuranceNumber, 'INS-OLD');
  assert.equal(result[0].insuranceExpiry, '1406/01/01');

  const created = JSON.parse(mergePatientUpdates([], [patient({
    insuranceNumber: 'INS-NEW',
    insuranceExpiry: '1406/02/01',
  })], {
    role: 'accountant',
    permissions: ['manage_tariffs', 'create_patients'],
  }));
  assert.equal(created[0].insuranceNumber, undefined);
  assert.equal(created[0].insuranceExpiry, undefined);
});

test('tariff administration alone cannot select a patient to access their installment plans', () => {
  assert.deepEqual(
    getPatientInstallmentAccess({ role: 'accountant', permissions: ['manage_tariffs'] }),
    { canViewAll: false, canViewRestricted: false },
  );
});

test('insurance view permission does not expose the tariff administration catalogue', () => {
  const tariffs = [{
    id: 'tariff-private', serviceCode: 'S-1', serviceName: 'Private tariff',
    freePrice: 100, contractPrice: 80, insuranceShare: 40, patientShare: 40,
    version: 'V1', validFromJalali: '1405/01/01', isActive: true,
  }];
  assert.deepEqual(sanitizeTariffList(tariffs, {
    role: 'insurance_manager', permissions: ['view_insurance'],
  }), JSON.stringify([]));
});


test('insurer-view permission does not reveal tariff catalogue data', () => {
  const tariffs = [{
    id: 'tariff-private', serviceCode: 'S-1', serviceName: 'Private tariff',
    freePrice: 100, contractPrice: 80, insuranceShare: 40, patientShare: 40,
    version: 'V1', validFromJalali: '1405/01/01', isActive: true,
  }];
  assert.deepEqual(sanitizeTariffList(tariffs, {
    role: 'insurance_manager', permissions: ['view_insurance'],
  }), JSON.stringify([]));
});


test('patient archive with delete_patients is distinct from patient demographic editing', () => {
  const original = [patient({ isActive: true, balance: 0, installmentBalance: 0 })];
  const archiveOnly = { role: 'assistant', permissions: ['delete_patients'] };
  const archived = JSON.parse(mergePatientUpdates(
    original, [patient({ isActive: false, balance: 0, installmentBalance: 0 })], archiveOnly,
  ));
  assert.equal(archived[0].isActive, false);
  assert.throws(
    () => mergePatientUpdates(original, [patient({ lastName: 'Changed' })], archiveOnly),
    /ویرایش اطلاعات اصلی پرونده بیمار مجوز لازم را ندارید|ویرایش پرونده/,
  );
});


test('treatment creators can calculate referral usage without receiving patient treatment history', () => {
  const record = patient({
    referralLetters: [{
      id: 'ref-usage', insurerId: 'ins-1', number: 'R-1',
      dateJalali: '1405/08/29', franchisePercent: 30, insuranceCapAmount: 1500000,
    }],
    balance: 750000, notes: 'Private note',
  });
  const [selected] = JSON.parse(sanitizePatientList([record], {
    role: 'doctor', permissions: ['access_treatments_page', 'create_treatments'],
  }));
  assert.equal(selected.referralLetters[0].insuranceCapAmount, 1500000);
  assert.equal(selected.notes, undefined);
  assert.equal(selected.balance, undefined);
});


test('edit-only treatment writes preserve confidential fields and delete-only grants cannot edit', () => {
  const today = '1405/08/29';
  const stored = {
    id: 't-edit-only', fileNumber: 4, patientName: 'A B', dateJalali: today,
    serviceName: 'Before', serviceCode: 'T-1', toothNumber: 16, time: '10:00',
    doctorId: 'doc-1', doctorName: 'Doctor', assistantId: 'as-1', assistantName: 'Assistant',
    notes: 'before', grossAmount: 900, insuranceShare: 200, patientShare: 700,
    discount: 0, netPayable: 700, secretAuditField: 'must remain',
  };
  const projection = {
    id: stored.id, fileNumber: stored.fileNumber, patientName: stored.patientName,
    dateJalali: stored.dateJalali, serviceName: 'After', serviceCode: stored.serviceCode,
    toothNumber: stored.toothNumber, time: stored.time, doctorId: stored.doctorId,
    doctorName: stored.doctorName, assistantId: stored.assistantId,
    assistantName: stored.assistantName, notes: 'after',
  };
  const edited = JSON.parse(mergeTreatments([stored], [projection], {
    role: 'assistant', permissions: ['edit_treatments'],
  }, undefined, today));
  assert.equal(edited[0].serviceName, 'After');
  assert.equal(edited[0].notes, 'after');
  assert.equal(edited[0].grossAmount, 900);
  assert.equal(edited[0].insuranceShare, 200);
  assert.equal(edited[0].netPayable, 700);
  assert.equal(edited[0].secretAuditField, 'must remain');

  assert.throws(() => mergeTreatments([stored], [{
    ...projection, serviceName: 'Tampered',
  }], { role: 'assistant', permissions: ['delete_treatments'] }, undefined, today), /ویرایش درمان/);

  const ordinary = {
    ...stored, id: 't-delete-only', insuranceShare: 0, patientShare: 900,
    grossAmount: 900, netPayable: 900, insurerId: undefined,
  };
  const deleted = JSON.parse(mergeTreatments([ordinary], [], {
    role: 'assistant', permissions: ['delete_treatments'],
  }, undefined, today));
  assert.deepEqual(deleted, []);

  assert.throws(() => mergeTreatments([stored], [], {
    role: 'assistant', permissions: ['edit_treatments'],
  }, undefined, today), /حذف درمان ثبت‌شده/);
});

test('operation-only treatment projections preserve hidden and historical rows without exposing them', () => {
  const today = '1405/08/29';
  const stored = [
    { id: 't-visible', fileNumber: 4, dateJalali: today, serviceName: 'Visible', notes: 'before' },
    { id: 't-old', fileNumber: 4, dateJalali: '1405/08/28', serviceName: 'Old', notes: 'old' },
    { id: 't-hidden', fileNumber: 4, dateJalali: today, serviceName: 'Hidden', isHiddenFromReception: true, notes: 'secret' },
  ];
  const projection = [{
    id: 't-visible', fileNumber: 4, dateJalali: today,
    serviceName: 'Visible', notes: 'after',
  }];
  const merged = JSON.parse(mergeTreatments(stored, projection, {
    role: 'assistant', permissions: ['edit_treatments'],
  }, undefined, today));
  assert.deepEqual(merged.map(row => row.id), ['t-visible', 't-old', 't-hidden']);
  assert.equal(merged[0].notes, 'after');
  assert.equal(merged[1].notes, 'old');
  assert.equal(merged[2].notes, 'secret');
});


test('treatment financial editor can read the minimal treatment projection without view_treatments', () => {
  const today = '1405/08/29';
  const stored = [{
    id: 't-financial-only', fileNumber: 4, dateJalali: today,
    serviceName: 'Service', serviceCode: 'T-1', toothNumber: 16,
    grossAmount: 900, insuranceShare: 0, patientShare: 900,
    discount: 0, netPayable: 900, notes: 'note',
  }];
  const result = JSON.parse(sanitizeTreatmentList(stored, {
    role: 'accountant', permissions: ['edit_treatment_financials', 'view_financial_balance'],
  }, today));
  assert.equal(result.length, 1);
  assert.equal(result[0].grossAmount, 900);
  assert.equal(result[0].serviceName, 'Service');
});


test('appointment action-only updates preserve patient contact and audit fields omitted from their projection', () => {
  const existing = [appointment({
    id: 'a-operation-only', fileNumber: 12, patientName: 'Patient',
    patientPhone: '09120000000', doctorId: 'doc-1', doctorName: 'Doctor',
    reason: 'Before', createdBy: 'Reception', followUpBy: 'Manager',
  })];
  const projection = [{
    id: 'a-operation-only', fileNumber: 12, patientName: 'Patient',
    doctorId: 'doc-1', doctorName: 'Doctor', dateJalali: '1405/08/20',
    time: '11:00', reason: 'After', status: 'registered',
  }];
  const edited = JSON.parse(mergeAppointments(existing, projection, {
    role: 'assistant', permissions: ['edit_appointments'],
  }));
  assert.equal(edited[0].time, '11:00');
  assert.equal(edited[0].reason, 'After');
  assert.equal(edited[0].patientPhone, '09120000000');
  assert.equal(edited[0].createdBy, 'Reception');
  assert.equal(edited[0].followUpBy, 'Manager');
});


test('edit_patients opens an editable demographic projection without granting general record fields', () => {
  const source = patient({
    firstName: 'Editable', lastName: 'Patient',
    fatherName: 'Father', mobile: '09120000000', phone: '02100000000',
    address: 'Editable address', job: 'Job',
    nationalId: '1234567890', insuranceNumber: 'INS-PRIVATE',
    drugAllergies: 'Private allergy', balance: 500000,
    referralLetters: [{ id: 'ref-private', number: 'R-1' }],
  });
  const [editable] = JSON.parse(sanitizePatientList([source], {
    role: 'assistant', permissions: ['access_patients_page', 'edit_patients'],
  }));
  assert.equal(editable.id, source.id);
  assert.equal(editable.firstName, 'Editable');
  assert.equal(editable.lastName, 'Patient');
  assert.equal(editable.fatherName, 'Father');
  assert.equal(editable.mobile, '09120000000');
  assert.equal(editable.address, 'Editable address');
  assert.equal(editable.nationalId, '');
  assert.equal(editable.insuranceNumber, undefined);
  assert.equal(editable.drugAllergies, undefined);
  assert.equal(editable.referralLetters, undefined);
  assert.equal(editable.balance, 0);
});

test('delete_patients receives only file identity needed to select a record for archive', () => {
  const source = patient({
    id: 'p-delete-only', fileNumber: 88, firstName: 'Archive', lastName: 'Only',
    mobile: '09120000000', nationalId: '1234567890',
    insuranceNumber: 'INS-PRIVATE', balance: 700000,
  });
  const [selected] = JSON.parse(sanitizePatientList([source], {
    role: 'assistant', permissions: ['access_patients_page', 'delete_patients'],
  }));
  assert.deepEqual(selected, {
    id: 'p-delete-only', fileNumber: 88, firstName: 'Archive', lastName: 'Only', isActive: true,
  });
});


test("payment edit/delete grants receive only today's receipt rows and matching minimal patient rows", () => {
  const today = '1405/08/29';
  const payments = [
    { id: 'today-1', receiptNumber: 10, fileNumber: 1, patientName: 'Today Patient',
      grossAmount: 100, discount: 0, netAmount: 100, cashAmount: 100, cardAmount: 0,
      paymentMethod: 'نقدی', dateJalali: today, time: '10:00', notes: '',
      createdBy: 'Cashier' },
    { id: 'old-1', receiptNumber: 9, fileNumber: 2, patientName: 'Old Patient',
      grossAmount: 200, discount: 0, netAmount: 200, cashAmount: 200, cardAmount: 0,
      paymentMethod: 'نقدی', dateJalali: '1405/08/28', time: '10:00', notes: '',
      createdBy: 'Cashier' },
  ];
  const editOnly = { role: 'accountant', permissions: ['access_payments_page', 'edit_payments'] };
  const deleteOnly = { role: 'accountant', permissions: ['access_payments_page', 'delete_payments'] };
  assert.deepEqual(JSON.parse(sanitizePaymentList(payments, editOnly, today)), [payments[0]]);
  assert.deepEqual(JSON.parse(sanitizePaymentList(payments, deleteOnly, today)), [payments[0]]);

  const patients = [
    patient({ id: 'p-today', fileNumber: 1, firstName: 'Today', lastName: 'Patient', balance: 500, installmentBalance: 50 }),
    patient({ id: 'p-old', fileNumber: 2, firstName: 'Old', lastName: 'Patient', balance: 900, installmentBalance: 90 }),
    patient({ id: 'p-no-payment', fileNumber: 3, firstName: 'No', lastName: 'Payment', balance: 700 }),
  ];
  const projected = JSON.parse(sanitizePatientList(patients, editOnly, payments, today));
  assert.equal(projected.length, 1);
  assert.equal(projected[0].fileNumber, 1);
  assert.equal(projected[0].firstName, 'Today');
  assert.equal(projected[0].balance, 0);
  assert.equal(projected[0].installmentBalance, 0);
  assert.equal(projected[0].insuranceNumber, undefined);
  assert.equal(projected[0].nationalId, undefined);
});


test('restricted patient projections preserve inactive and unrelated records during linked payment or treatment writes', () => {
  const inactivePatient = patient({
    id: 'p-inactive-hidden', fileNumber: 2, firstName: 'Inactive',
    isActive: false, balance: 700, installmentBalance: 100,
  });
  const selectedPatient = patient({
    id: 'p-selected', fileNumber: 1, firstName: 'Selected',
    balance: 300, installmentBalance: 0,
  });
  const result = JSON.parse(mergePatientUpdates(
    [selectedPatient, inactivePatient],
    [{ ...selectedPatient, lastVisitJalali: '1405/08/29' }],
    { role: 'receptionist', permissions: ['access_treatments_page', 'create_treatments'] },
  ));
  assert.equal(result.length, 2);
  assert.equal(result.find(item => item.id === 'p-inactive-hidden').isActive, false);
  assert.equal(result.find(item => item.id === 'p-inactive-hidden').balance, 700);
  assert.equal(result.find(item => item.id === 'p-selected').lastVisitJalali, '1405/08/29');
});

test('full patient collection readers cannot omit any stored patient row', () => {
  const one = patient({ id: 'p-one', fileNumber: 1 });
  const two = patient({ id: 'p-two', fileNumber: 2 });
  assert.throws(
    () => mergePatientUpdates([one, two], [one], {
      role: 'assistant', permissions: ['access_patients_page', 'view_patients', 'view_patient_search'],
    }),
    /حذف کامل پرونده بیمار/,
  );
});


test('financial-only treatment editors receive the matching patient ledger balance without patient-record details', () => {
  const record = patient({
    id: 'patient-financial-treatment', fileNumber: 71,
    nationalId: '1234567890', balance: 650000,
    insuranceNumber: 'INS-PRIVATE', drugAllergies: 'Private allergy',
    notes: 'Private notes',
  });
  const financialEditor = {
    role: 'accountant',
    permissions: ['access_treatments_page', 'edit_treatment_financials', 'view_financial_balance'],
  };
  const today = getCurrentJalaliDateTehran();
  const [projected] = JSON.parse(sanitizePatientList([record], financialEditor, undefined, today, [
    { id: 't-financial-editor', fileNumber: 71, dateJalali: today, isHiddenFromReception: false, isInsuranceOnly: false, serviceRole: 'performed' },
  ]));
  assert.equal(projected.id, record.id);
  assert.equal(projected.fileNumber, 71);
  assert.equal(projected.balance, 650000);
  assert.equal(projected.nationalId, undefined);
  assert.equal(projected.insuranceNumber, undefined);
  assert.equal(projected.drugAllergies, undefined);
  assert.equal(projected.notes, undefined);

  assert.deepEqual(JSON.parse(sanitizePatientList([record], {
    role: 'accountant',
    permissions: ['access_treatments_page', 'edit_treatment_financials'],
  })), []);
});


test("treatment action-only users receive only patients tied to today's ordinary treatment rows", () => {
  const today = getCurrentJalaliDateTehran();
  const patients = [
    patient({ id: 'p-edit-1', fileNumber: 71, firstName: 'Editable', balance: 200 }),
    patient({ id: 'p-edit-2', fileNumber: 72, firstName: 'Historical', balance: 400 }),
    patient({ id: 'p-edit-3', fileNumber: 73, firstName: 'Hidden', balance: 600 }),
  ];
  const treatments = [
    { id: 't-edit-today', fileNumber: 71, dateJalali: today, isHiddenFromReception: false, isInsuranceOnly: false, serviceRole: 'performed' },
    { id: 't-edit-old', fileNumber: 72, dateJalali: '1400/01/01', isHiddenFromReception: false, isInsuranceOnly: false, serviceRole: 'performed' },
    { id: 't-edit-hidden', fileNumber: 73, dateJalali: today, isHiddenFromReception: true, isInsuranceOnly: false, serviceRole: 'performed' },
  ];
  const editOnly = { role: 'doctor', permissions: ['access_treatments_page', 'edit_treatments'] };
  const result = JSON.parse(sanitizePatientList(patients, editOnly, undefined, today, treatments));
  assert.deepEqual(result.map(patient => patient.fileNumber), [71]);
  assert.equal(result[0].balance, undefined);

  const financialOnly = {
    role: 'accountant',
    permissions: ['access_treatments_page', 'edit_treatment_financials', 'view_financial_balance'],
  };
  const financialResult = JSON.parse(sanitizePatientList(patients, financialOnly, undefined, today, treatments));
  assert.deepEqual(financialResult.map(patient => patient.fileNumber), [71]);
  assert.equal(financialResult[0].balance, 200);
  assert.equal(financialResult[0].nationalId, undefined);
  assert.equal(financialResult[0].insuranceNumber, undefined);

  const noLedgerView = {
    role: 'accountant', permissions: ['access_treatments_page', 'edit_treatment_financials'],
  };
  assert.deepEqual(JSON.parse(sanitizePatientList(patients, noLedgerView, undefined, today, treatments)), []);
});


test('treatment creators receive legacy referral usage from performed treatment share without treatment history', () => {
  const claims = [{
    id: 'claim-legacy', fileNumber: 22, insurerId: 'ins-1',
    referralLetterId: 'ref-legacy', treatmentId: 'billing-line',
    claimedAmount: 1000, submissionStatus: 'unsubmitted',
  }, {
    id: 'claim-modern', fileNumber: 22, insurerId: 'ins-1',
    referralLetterId: 'ref-legacy', treatmentId: 'billing-line-2',
    claimedAmount: 900, expectedInsuranceAmount: 540,
  }];
  const treatments = [{
    id: 'billing-line', fileNumber: 22, serviceRole: 'insurance_claim',
    parentTreatmentId: 'performed-line', insuranceShare: 0,
  }, {
    id: 'performed-line', fileNumber: 22, serviceRole: 'performed',
    insuranceShare: 630,
  }, {
    id: 'billing-line-2', fileNumber: 22, serviceRole: 'insurance_claim',
    parentTreatmentId: 'performed-line-2',
  }, {
    id: 'performed-line-2', fileNumber: 22, serviceRole: 'performed',
    insuranceShare: 540,
  }];
  const [legacy, modern] = JSON.parse(sanitizeClaimList(claims, {
    role: 'doctor', permissions: ['access_treatments_page', 'create_treatments'],
  }, treatments));
  assert.equal(legacy.expectedInsuranceAmount, 630);
  assert.equal(modern.expectedInsuranceAmount, 540);
  for (const row of [legacy, modern]) {
    assert.equal(row.patientName, undefined);
    assert.equal(row.status, undefined);
    assert.equal(row.submissionStatus, undefined);
    assert.equal(row.createdBy, undefined);
  }
});


test('medical history updates are allowed with edit-only grant', () => {
  const original = [patient({
    drugAllergies: 'Old allergy', chronicDiseases: 'Old condition',
    currentMedications: 'Old medication', imagingHandedToReception: false,
  })];
  const edited = patient({
    drugAllergies: 'New allergy', chronicDiseases: 'New condition',
    currentMedications: 'New medication', imagingHandedToReception: true,
  });
  const [saved] = JSON.parse(mergePatientUpdates(original, [edited], {
    role: 'assistant', permissions: ['access_patients_page', 'open_patient_record', 'edit_patient_medical_history'],
  }));
  assert.equal(saved.drugAllergies, 'New allergy');
  assert.equal(saved.chronicDiseases, 'New condition');
  assert.equal(saved.currentMedications, 'New medication');
  assert.equal(saved.imagingHandedToReception, true);
});

test('treatment creators do not receive historical treatment counts without a history-view or operation grant', () => {
  assert.equal(canReadTreatmentHistory({ role: 'doctor', permissions: ['create_treatments'] }), false);
  assert.equal(canReadTreatmentHistory({ role: 'doctor', permissions: ['view_treatments'] }), true);
  assert.equal(canReadTreatmentHistory({ role: 'doctor', permissions: ['edit_treatments'] }), true);
  assert.equal(canReadTreatmentHistory({ role: 'doctor', permissions: ['delete_treatments'] }), true);
  assert.equal(canReadTreatmentHistory({ role: 'doctor', permissions: ['edit_treatment_financials'] }), false);
  assert.equal(canReadTreatmentHistory({ role: 'doctor', permissions: ['edit_treatment_financials', 'view_financial_balance'] }), true);
  assert.equal(canReadTreatmentHistory({ role: 'manager', permissions: [] }), true);
});
