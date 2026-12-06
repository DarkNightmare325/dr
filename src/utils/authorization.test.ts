import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessPatientRecords, canViewInsuranceWorklist, canViewInsuranceReferralPatients, canViewInsuranceReceipts, canAccessClinicModule, hasPermission, isKnownPermission, canAssignPermission, getPermissionAssignmentRestriction, normalizePermissionTreeSelection, togglePermissionTreeSelection, hasCompletePermissionTreeSelection, ACTIVE_PERMISSION_ORDER, canViewHiddenTreatments, canManageHiddenTreatments, canManageInstallments, canViewAllInstallments, canRecordInstallmentPayment, redactInstallmentPlanForRestrictedPayment, canAccessDocumentsModule, canPrintDocumentTemplate, canViewDocumentTemplate, filterClinicActivityForUser, filterPatientUpdatesByPermission, filterPatientCreationFieldsByPermission, canManageClinicBackup, sanitizeUserForClient, redactPatientForPermission, exposeRecordsToClient, redactTreatmentForPermission, redactStaffForPermission, canReadStaffCollection, filterStaffListForPermission, canReadPayrollShiftData, redactShiftForPayroll, filterPayrollDiscountPayments, projectPaymentRecordsForPermission, canViewPatientAccountBalances, filterTreatmentsForUser } from './authorization';
import type { InstallmentPlan, Permission, Patient, User } from '../types';
type TestPermissionSubject = { role: User['role']; permissions: Permission[] };

test('installment payments and plan downpayments do not require ordinary payment creation', () => {
  const installmentPayer: TestPermissionSubject = {
    role: 'receptionist', permissions: ['pay_installments'],
  };
  const planCreator: TestPermissionSubject = {
    role: 'receptionist', permissions: ['create_installment_plans'],
  };
  const ordinaryPaymentCreator: TestPermissionSubject = {
    role: 'receptionist', permissions: ['create_payments'],
  };
  assert.equal(canRecordInstallmentPayment(installmentPayer), true);
  assert.equal(canRecordInstallmentPayment(ordinaryPaymentCreator), false);
  assert.equal(canManageInstallments(planCreator), true);
  assert.equal(canManageInstallments(ordinaryPaymentCreator), false);
});

test('patient-scoped installment permissions never imply clinic-wide installment access', () => {
  assert.equal(canAssignPermission('view_patient_installments'), true);
  assert.equal(canAssignPermission('create_installment_plans'), true);
  assert.equal(canAssignPermission('pay_installments'), true);
  assert.equal(canAssignPermission('edit_installment_plans'), true);
  const scoped = normalizePermissionTreeSelection(['pay_installments']);
  assert.ok(scoped.includes('view_patient_installments'));
  assert.ok(scoped.includes('pay_installments'));
  assert.equal(scoped.includes('view_installments'), false);
  assert.equal(canViewAllInstallments({ role: 'receptionist', permissions: scoped }), false);
  const clinicWide = normalizePermissionTreeSelection(['void_installment_plans']);
  assert.ok(clinicWide.includes('view_installments'));
  assert.equal(canViewAllInstallments({ role: 'accountant', permissions: clinicWide }), true);
});

test('inventory entry is separate from export and inventory mutation permissions', () => {
  const exporter: TestPermissionSubject = { role: 'accountant', permissions: ['export_inventory'] };
  assert.equal(canAccessClinicModule(exporter, 'inventory'), false);
  assert.equal(canAssignPermission('export_inventory'), false);
  assert.equal(canViewDocumentTemplate(exporter, 'treatment_sheet'), false);
  const pageEntry: TestPermissionSubject = { role: 'accountant', permissions: ['access_inventory_page'] };
  assert.equal(canAccessClinicModule(pageEntry, 'inventory'), true);
  assert.equal(canAssignPermission('access_inventory_page'), false);
  assert.equal(canAssignPermission('access_inventory_page', 'accountant'), true);
  assert.equal(getPermissionAssignmentRestriction('access_inventory_page'), 'role-restricted');
});

test('insurance actions do not open modules; each insurance module has a dedicated entry grant', () => {
  for (const permission of (['view_insurance_services', 'create_insurance_services', 'edit_insurance_services', 'delete_insurance_services', 'approve_insurance_services'] as const)) {
    assert.equal(canAccessClinicModule({ role: 'insurance_manager', permissions: [permission] }, 'insurance'), false, permission);
    assert.equal(canAccessClinicModule({ role: 'insurance_manager', permissions: [permission] }, 'insurance_services'), false, permission);
  }
  assert.equal(canAccessClinicModule({ role: 'insurance_manager', permissions: ['access_insurance_page'] }, 'insurance'), true);
  assert.equal(canAccessClinicModule({ role: 'insurance_manager', permissions: ['access_insurance_services_page'] }, 'insurance_services'), true);
});

test('view_documents grants read-only previews only when the source data is also authorized', () => {
  const documentOnly: TestPermissionSubject = { role: 'receptionist', permissions: ['view_documents'] };
  assert.equal(canAccessDocumentsModule(documentOnly), false);
  assert.equal(canViewDocumentTemplate(documentOnly, 'treatment_sheet'), false);
  assert.equal(canPrintDocumentTemplate(documentOnly, 'treatment_sheet'), false);

  const previewOnly: TestPermissionSubject = { role: 'receptionist', permissions: ['view_documents', 'view_patients', 'view_treatments', 'view_financial_balance'] };
  assert.equal(canAccessDocumentsModule(previewOnly), false);
  assert.equal(canViewDocumentTemplate(previewOnly, 'treatment_sheet'), true);
  assert.equal(canPrintDocumentTemplate(previewOnly, 'treatment_sheet'), false);
  assert.equal(canViewDocumentTemplate(previewOnly, 'appointment_card'), false);

  const printer: TestPermissionSubject = { role: 'receptionist', permissions: ['print_documents', 'print_treatments', 'view_patients', 'view_treatments', 'view_financial_balance'] };
  assert.equal(canAccessDocumentsModule(printer), false);
  assert.equal(canAccessDocumentsModule({ role: 'assistant', permissions: ['access_documents_page'] }), true);
  assert.equal(canAccessClinicModule({ role: 'assistant', permissions: ['access_settings_page'] }, 'settings'), true);
  assert.equal(canAccessClinicModule({ role: 'assistant', permissions: ['manage_settings'] }, 'settings'), false);
  assert.equal(canViewDocumentTemplate(printer, 'treatment_sheet'), true);
  assert.equal(canPrintDocumentTemplate(printer, 'treatment_sheet'), true);
});

test('insurance report preview and print require patient, insurance, treatment and financial access', () => {
  const insuranceOnly: TestPermissionSubject = { role: 'insurance_manager', permissions: ['view_patients', 'view_insurance', 'view_documents', 'print_documents', 'print_insurance_services'] };
  assert.equal(canViewDocumentTemplate(insuranceOnly, 'insurance_report_form'), false);
  assert.equal(canPrintDocumentTemplate(insuranceOnly, 'insurance_report_form'), false);

  const missingFinance: TestPermissionSubject = { role: 'insurance_manager', permissions: ['view_patients', 'view_insurance', 'view_treatments', 'view_documents', 'print_documents', 'print_insurance_services'] };
  assert.equal(canViewDocumentTemplate(missingFinance, 'insurance_report_form'), false);
  assert.equal(canPrintDocumentTemplate(missingFinance, 'insurance_report_form'), false);

  const previewOnly: TestPermissionSubject = { role: 'insurance_manager', permissions: ['view_patients', 'view_insurance', 'view_treatments', 'view_financial_balance', 'view_documents'] };
  assert.equal(canViewDocumentTemplate(previewOnly, 'insurance_report_form'), true);
  assert.equal(canPrintDocumentTemplate(previewOnly, 'insurance_report_form'), false);

  const printer: TestPermissionSubject = { role: 'insurance_manager', permissions: ['view_patients', 'view_insurance', 'view_treatments', 'view_financial_balance', 'print_documents', 'print_insurance_services'] };
  assert.equal(canViewDocumentTemplate(printer, 'insurance_report_form'), true);
  assert.equal(canPrintDocumentTemplate(printer, 'insurance_report_form'), true);
});

test('patient page entry requires its dedicated menu permission, independently from data operations', () => {
  const pageAccess: TestPermissionSubject = { role: 'doctor', permissions: ['access_patients_page'] };
  assert.equal(canAccessClinicModule(pageAccess, 'patients'), true);

  for (const permission of ([
    'view_patients', 'view_all_patients', 'create_patients', 'edit_patients',
    'view_treatments', 'create_treatments', 'edit_treatments',
  ] as const)) {
    const user: TestPermissionSubject = { role: 'doctor', permissions: [permission] };
    assert.equal(canAccessClinicModule(user, 'patients'), false, permission);
  }

  for (const permission of (['edit_treatments', 'delete_treatments', 'edit_treatment_financials'] as const)) {
    const user: TestPermissionSubject = { role: 'doctor', permissions: [permission] };
    assert.equal(canAccessClinicModule(user, 'treatments'), false, permission);
    assert.equal(canAccessPatientRecords(user), false, permission);
  }
  assert.equal(hasPermission({ role: 'doctor', permissions: ['view_patient_search'] }, 'view_patient_search'), true);
  assert.equal(hasPermission({ role: 'doctor', permissions: ['view_patient_list'] }, 'view_patient_list'), true);
  assert.equal(hasPermission({ role: 'doctor', permissions: ['open_patient_record'] }, 'open_patient_record'), true);

  for (const permission of (['view_hidden_treatments', 'view_insurance_only_treatments', 'manage_hidden_treatments'] as const)) {
    const user = { role: 'doctor', permissions: [permission] };
    assert.equal(canAccessClinicModule(user, 'patients'), false, permission);
    assert.equal(canAccessClinicModule(user, 'treatments'), false, permission);
  }
  assert.equal(canAccessClinicModule({ role: 'doctor', permissions: ['access_treatments_page'] }, 'treatments'), true);
  assert.equal(canAccessClinicModule({ role: 'doctor', permissions: ['view_treatments'] }, 'treatments'), false);
  assert.equal(canAccessClinicModule({ role: 'doctor', permissions: ['create_treatments'] }, 'treatments'), false);
});

test('hidden-treatment management is explicit and independent from insurance viewing', () => {
  assert.equal(canManageHiddenTreatments({ role: 'manager', permissions: [] }), true);
  assert.equal(canManageHiddenTreatments({ role: 'receptionist', permissions: ['view_insurance'] }), false);
  assert.equal(canManageHiddenTreatments({ role: 'accountant', permissions: ['view_insurance'] }), false);
  assert.equal(canManageHiddenTreatments({ role: 'doctor', permissions: ['manage_hidden_treatments'] }), true);
});

test('implemented treatment page and its CRUD operations are independently assignable', () => {
  for (const permission of [
    'access_treatments_page', 'view_treatments', 'create_treatments', 'edit_treatments',
    'delete_treatments', 'view_insurance_only_treatments', 'create_insurance_only_treatments',
    'edit_insurance_only_treatments', 'view_dental_chart', 'edit_dental_chart', 'print_dental_chart',
  ]) assert.equal(canAssignPermission(permission, ['view_insurance_only_treatments', 'create_insurance_only_treatments', 'edit_insurance_only_treatments'].includes(permission) ? 'doctor' : undefined), true, permission);

  assert.equal(canAccessClinicModule({ role: 'doctor', permissions: ['access_treatments_page'] }, 'treatments'), true);
  assert.equal(canAccessClinicModule({ role: 'doctor', permissions: ['view_treatments'] }, 'treatments'), false);
  const createTreatment = normalizePermissionTreeSelection(['create_treatments']);
  assert.ok(createTreatment.includes('access_treatments_page'));
  assert.ok(createTreatment.includes('create_treatments'));
  assert.equal(createTreatment.includes('view_treatments'), false);
  const editTreatment = normalizePermissionTreeSelection(['edit_treatments']);
  assert.ok(editTreatment.includes('access_treatments_page'));
  assert.ok(editTreatment.includes('edit_treatments'));
  assert.equal(editTreatment.includes('view_treatments'), false);
});

test('only implemented delegable permissions can be assigned to staff accounts', () => {
  assert.equal(canAssignPermission('access_patients_page'), true);
  assert.equal(canAssignPermission('view_patient_search'), true);
  assert.equal(canAssignPermission('create_patients'), true);
  assert.equal(canAssignPermission('manage_features'), false);
  assert.equal(canAssignPermission('manage_features', 'tech_admin'), true);
  assert.equal(canAssignPermission('manage_features', 'assistant'), false);
  assert.equal(getPermissionAssignmentRestriction('manage_features', 'assistant'), 'role-restricted');
  assert.equal(canAssignPermission('access_dashboard_page', 'doctor'), true);
  assert.equal(canAssignPermission('access_appointments_page'), true);
  assert.equal(canAssignPermission('access_treatments_page'), true);
  assert.equal(canAssignPermission('access_inventory_page', 'assistant'), true);
  assert.equal(canAssignPermission('view_treatments'), true);
  assert.equal(canAssignPermission('create_treatments'), true);
  assert.equal(canAssignPermission('create_insurance_only_treatments', 'doctor'), true);
  for (const permission of ['access_dashboard_page', 'view_dashboard', 'view_hidden_treatments', 'manage_hidden_treatments', 'view_insurance_only_treatments', 'create_insurance_only_treatments', 'edit_insurance_only_treatments']) {
    assert.equal(canAssignPermission(permission, 'receptionist'), false, permission);
    assert.equal(getPermissionAssignmentRestriction(permission, 'receptionist'), 'role-restricted', permission);
  }
  assert.equal(hasPermission({ role: 'receptionist', permissions: ['access_dashboard_page', 'view_dashboard'] }, 'access_dashboard_page'), false);
  assert.equal(hasPermission({ role: 'receptionist', permissions: ['access_dashboard_page', 'view_dashboard'] }, 'view_dashboard'), false);
  assert.equal(canAssignPermission('create_users'), false);
  assert.equal(canAssignPermission('manage_settings'), false);
  assert.equal(canAssignPermission('manage_accounting'), false);
  assert.equal(canAssignPermission('record_audit_events'), false);
  assert.equal(canAssignPermission('unknown_permission'), false);
  assert.equal(getPermissionAssignmentRestriction('create_users'), 'manager-only');
  assert.equal(getPermissionAssignmentRestriction('manage_settings'), 'manager-only');
  assert.equal(getPermissionAssignmentRestriction('manage_accounting'), 'unavailable');
  for (const permission of ['view_insurance_services', 'create_insurance_services', 'edit_insurance_services', 'delete_insurance_services', 'approve_insurance_services']) {
    assert.equal(canAssignPermission(permission), false, permission + ' is inactive until the insurance page is rebuilt');
  }
  assert.equal(getPermissionAssignmentRestriction('record_audit_events'), 'system-only');
});

test('view_users exposes the directory without exposing other users permission grants', () => {
  const user = {
    id: 'employee-2',
    username: 'staff',
    fullName: 'کارمند نمونه',
    role: 'doctor',
    roleTitle: 'دندان‌پزشک',
    isActive: true,
    permissions: ['view_financial_balance', 'edit_treatments'],
    passwordHash: 'never-send-this',
  } as unknown as User;
  const directoryOnly = sanitizeUserForClient(user, false);
  assert.deepEqual(directoryOnly.permissions, []);
  assert.equal(Object.hasOwn(directoryOnly, 'passwordHash'), false);
  const managerDirectory = sanitizeUserForClient(user, true);
  assert.deepEqual(managerDirectory.permissions, user.permissions);
});

test('feature supervisors can enter settings without inheriting general settings administration', () => {
  const supervisor: Pick<User, 'role' | 'permissions'> = {
    role: 'tech_admin', permissions: ['manage_features'],
  };
  assert.equal(canAccessClinicModule(supervisor, 'settings'), true);
  assert.equal(hasPermission(supervisor, 'manage_features'), true);
  assert.equal(hasPermission(supervisor, 'manage_settings'), false);
  assert.equal(hasPermission(supervisor, 'view_users'), false);
});

test('manager retains full operational access', () => {
  assert.equal(hasPermission({ role: 'manager', permissions: [] }, 'create_payments'), true);
});

test('users can perform only explicitly granted actions', () => {
  assert.equal(hasPermission({ role: 'receptionist', permissions: ['create_appointments'] }, 'create_appointments'), true);
  assert.equal(hasPermission({ role: 'receptionist', permissions: ['create_appointments'] }, 'manage_expenses'), false);
});

test('technical administrators do not inherit financial permissions', () => {
  assert.equal(hasPermission({ role: 'tech_admin', permissions: ['manage_features', 'view_audit'] }, 'view_accounting'), false);
  assert.equal(hasPermission({ role: 'tech_admin', permissions: ['manage_features', 'view_audit'] }, 'create_payments'), false);
});


test('restricted reception access can record installment payments but cannot manage plans', () => {
  const receptionist: Pick<User, 'role' | 'permissions'> = { role: 'receptionist', permissions: ['manage_installments_restricted', 'create_payments'] };
  assert.equal(canRecordInstallmentPayment(receptionist), true);
  assert.equal(canManageInstallments(receptionist), false);
});

test('restricted payment view exposes only unpaid balances and hides schedule and plan metadata', () => {
  const plan: InstallmentPlan = {
    id: 'plan-1', planNumber: 321, fileNumber: 17, patientName: 'بیمار نمونه',
    totalAmount: 9000, downpayment: 1000, installmentCount: 3,
    firstDueDateJalali: '1405/08/01', status: 'active', notes: 'یادداشت محرمانه',
    createdBy: 'مدیر', createdAtJalali: '1405/07/01',
    installments: [
      { id: 'i1', installmentIndex: 1, dueDateJalali: '1405/08/01', amount: 3000, paidAmount: 1000, status: 'partial', paidDateJalali: '1405/08/01' },
      { id: 'i2', installmentIndex: 2, dueDateJalali: '1405/09/01', amount: 3000, paidAmount: 0, status: 'unpaid' },
      { id: 'i3', installmentIndex: 3, dueDateJalali: '1405/10/01', amount: 3000, paidAmount: 3000, status: 'paid', paidDateJalali: '1405/10/01' },
    ],
  };
  const projected = redactInstallmentPlanForRestrictedPayment(plan);
  assert.equal(projected.id, 'plan-1');
  assert.equal(projected.fileNumber, 17);
  assert.equal(projected.patientName, 'بیمار نمونه');
  assert.equal(projected.totalAmount, 0);
  assert.equal(projected.planNumber, 0);
  assert.equal(projected.firstDueDateJalali, '');
  assert.equal(projected.createdBy, '');
  assert.equal(projected.notes, undefined);
  assert.equal(projected.installments.length, 2);
  assert.deepEqual(projected.installments.map((item) => ({
    id: item.id, amount: item.amount, paidAmount: item.paidAmount,
    status: item.status, dueDate: item.dueDateJalali,
  })), [
    { id: 'i1', amount: 3000, paidAmount: 1000, status: 'unpaid', dueDate: '' },
    { id: 'i2', amount: 3000, paidAmount: 0, status: 'unpaid', dueDate: '' },
  ]);
  const deletionProjection = redactInstallmentPlanForRestrictedPayment(plan, true);
  assert.deepEqual(deletionProjection.installments.map(item => item.id), ['i1', 'i2', 'i3']);
  assert.equal(deletionProjection.installments[2].status, 'paid');
});

test('creating installment plans does not grant permission to pay installments', () => {
  assert.equal(canRecordInstallmentPayment({ role: 'receptionist', permissions: ['create_installment_plans', 'create_payments'] }), false);
  assert.equal(canRecordInstallmentPayment({ role: 'receptionist', permissions: ['pay_installments', 'create_payments'] }), true);
  assert.equal(canRecordInstallmentPayment({ role: 'receptionist', permissions: ['manage_installments_restricted', 'create_payments'] }), true);
  assert.equal(canRecordInstallmentPayment({ role: 'manager', permissions: [] }), true);
});

test('installment management follows explicit permissions regardless of job title', () => {
  assert.equal(canManageInstallments({ role: 'accountant', permissions: [] }), false);
  assert.equal(canManageInstallments({ role: 'accountant', permissions: ['manage_installments'] }), true);
  assert.equal(canManageInstallments({ role: 'tech_admin', permissions: [] }), false);
  assert.equal(canManageInstallments({ role: 'tech_admin', permissions: ['manage_installments'] }), true);
});


test('financial reports require explicit accounting permission', () => {
  assert.equal(hasPermission({ role: 'receptionist', permissions: ['view_reports'] }, 'view_accounting'), false);
  assert.equal(hasPermission({ role: 'accountant', permissions: ['view_reports', 'view_accounting'] }, 'view_accounting'), true);
  assert.equal(hasPermission({ role: 'manager', permissions: [] }, 'view_accounting'), true);
});


test('patient financial and payment details require their dedicated permissions', () => {
  const receptionist: Pick<User, 'role' | 'permissions'> = { role: 'receptionist', permissions: ['view_patients', 'view_payments'] };
  const doctor: Pick<User, 'role' | 'permissions'> = { role: 'doctor', permissions: ['view_patients', 'view_treatments'] };
  assert.equal(hasPermission(receptionist, 'view_financial_balance'), false);
  assert.equal(hasPermission(receptionist, 'view_payments'), true);
  assert.equal(hasPermission(doctor, 'view_financial_balance'), false);
  assert.equal(hasPermission(doctor, 'view_payments'), false);
});


test('patient clinical and insurance details require dedicated permissions', () => {
  const receptionist: Pick<User, 'role' | 'permissions'> = { role: 'receptionist', permissions: ['view_patients', 'view_appointments', 'view_payments'] };
  const doctor: Pick<User, 'role' | 'permissions'> = { role: 'doctor', permissions: ['view_patients', 'view_treatments', 'view_appointments'] };
  assert.equal(hasPermission(receptionist, 'view_treatments'), false);
  assert.equal(hasPermission(receptionist, 'view_insurance'), false);
  assert.equal(hasPermission(doctor, 'view_treatments'), true);
  assert.equal(hasPermission(doctor, 'view_insurance'), false);
});


test('document printing requires patient access and permission for the selected data type', () => {
  const printerOnly: Pick<User, 'role' | 'permissions'> = {
    role: 'receptionist',
    permissions: ['print_documents'],
  };
  const appointmentReceptionist: Pick<User, 'role' | 'permissions'> = {
    role: 'receptionist',
    permissions: ['print_documents', 'print_appointments', 'view_patients', 'view_appointments'],
  };
  const treatmentPrinterWithoutFinance: Pick<User, 'role' | 'permissions'> = {
    role: 'receptionist',
    permissions: ['print_documents', 'print_treatments', 'view_patients', 'view_treatments'],
  };
  const treatmentPrinterWithFinance: Pick<User, 'role' | 'permissions'> = {
    role: 'receptionist',
    permissions: ['print_documents', 'print_treatments', 'view_patients', 'view_treatments', 'view_financial_balance'],
  };
  assert.equal(canAccessDocumentsModule(printerOnly), false);
  assert.equal(canAccessDocumentsModule({ role: 'receptionist', permissions: ['view_documents', 'view_appointments'] }), false);
  assert.equal(canAccessDocumentsModule({ role: 'receptionist', permissions: ['print_appointments', 'view_appointments'] }), false);
  assert.equal(canPrintDocumentTemplate(printerOnly, 'insurance_list'), false);
  assert.equal(canAccessDocumentsModule(appointmentReceptionist), false);
  assert.equal(canPrintDocumentTemplate(appointmentReceptionist, 'appointment_card'), true);
  assert.equal(canPrintDocumentTemplate(treatmentPrinterWithoutFinance, 'treatment_sheet'), false);
  assert.equal(canPrintDocumentTemplate(treatmentPrinterWithFinance, 'treatment_sheet'), true);
  assert.equal(canPrintDocumentTemplate(appointmentReceptionist, 'treatment_sheet'), false);
  assert.equal(canPrintDocumentTemplate(appointmentReceptionist, 'insurance_list'), false);
  assert.equal(canPrintDocumentTemplate({ role: 'manager', permissions: [] }, 'insurance_list'), true);
});


test('discounts require a dedicated permission for non-manager users', () => {
  assert.equal(hasPermission({ role: 'receptionist', permissions: ['create_payments'] }, 'manage_discounts'), false);
  assert.equal(hasPermission({ role: 'receptionist', permissions: ['create_payments', 'manage_discounts'] }, 'manage_discounts'), true);
  assert.equal(hasPermission({ role: 'manager', permissions: [] }, 'manage_discounts'), true);
});

test('zero-receipt permission does not grant general discount authority', () => {
  const receptionist: Pick<User, 'role' | 'permissions'> = {
    role: 'receptionist',
    permissions: ['create_payments', 'create_zero_discount_receipts'],
  };
  assert.equal(hasPermission(receptionist, 'create_zero_discount_receipts'), true);
  assert.equal(hasPermission(receptionist, 'manage_discounts'), false);
});

test('viewing the complete patient list does not grant access to full national IDs', () => {
  const receptionist: Pick<User, 'role' | 'permissions'> = {
    role: 'receptionist',
    permissions: ['view_patients', 'view_all_patients'],
  };
  assert.equal(hasPermission(receptionist, 'view_all_patients'), true);
  assert.equal(hasPermission(receptionist, 'view_national_id'), false);
  const authorized: Pick<User, 'role' | 'permissions'> = {
    role: 'receptionist',
    permissions: ['view_patients', 'view_national_id'],
  };
  assert.equal(hasPermission(authorized, 'view_national_id'), true);
});


test('patient edits cannot change protected fields without their dedicated permissions', () => {
  const receptionist: Pick<User, 'role' | 'permissions'> = {
    role: 'receptionist',
    permissions: ['edit_patients'],
  };
  const requested = {
    firstName: 'نام جدید',
    nationalId: '0012345678',
    insuranceExpiry: '1406/01/01',
    drugAllergies: 'حساسیت دارویی',
    chronicDiseases: 'بیماری زمینه‌ای',
    currentMedications: 'دارو',
    imagingHandedToReception: true,
    notes: 'یادداشت محرمانه',
  };
  assert.deepEqual(
    filterPatientUpdatesByPermission(receptionist, requested),
    { firstName: 'نام جدید' },
  );
});

test('organization payer is retained while the removed unit field is ignored', () => {
  const user: Pick<User, 'role' | 'permissions'> = { role: 'receptionist', permissions: ['edit_patients'] };
  const requested = { organizationName: 'وزارت نمونه', organizationUnitName: 'منطقه ۲' };
  assert.deepEqual(filterPatientUpdatesByPermission(user, requested), { organizationName: 'وزارت نمونه' });
});

test('field-level patient edits are allowed only with the matching data permissions', () => {
  const clinicalAndInsuranceUser: Pick<User, 'role' | 'permissions'> = {
    role: 'doctor',
    permissions: ['edit_patients', 'view_national_id', 'view_insurance', 'view_treatments', 'edit_patient_medical_history'],
  };
  const requested = {
    firstName: 'نام جدید',
    nationalId: '0012345678',
    insuranceNumber: 'POL-100',
    insuranceExpiry: '1406/01/01',
    drugAllergies: 'حساسیت دارویی',
    chronicDiseases: 'بیماری زمینه‌ای',
    currentMedications: 'دارو',
    imagingHandedToReception: true,
    notes: 'یادداشت محرمانه',
  };
  assert.deepEqual(filterPatientUpdatesByPermission(clinicalAndInsuranceUser, requested), requested);
  assert.deepEqual(
    filterPatientUpdatesByPermission(
      { role: 'manager', permissions: [] },
      requested,
    ),
    requested,
  );
});


test('only the manager can export or restore the complete clinic dataset', () => {
  assert.equal(canManageClinicBackup({ role: 'manager', permissions: [] }), true);
  assert.equal(canManageClinicBackup({ role: 'tech_admin', permissions: ['manage_settings'] }), false);
  assert.equal(canManageClinicBackup({ role: 'accountant', permissions: ['view_accounting'] }), false);
  assert.equal(canManageClinicBackup(null), false);
});

test('patient creation excludes clinical and insurance details without their permissions', () => {
  const receptionist: Pick<User, 'role' | 'permissions'> = {
    role: 'receptionist',
    permissions: ['create_patients'],
  };
  const requested = {
    nationalId: '0012345678',
    firstName: 'نام',
    lastName: 'خانوادگی',
    gender: '' as const,
    mobile: '09120000000',
    primaryDoctorId: 'doctor-1',
    primaryDoctorName: 'پزشک',
    imagingHandedToReception: true,
    insuranceNumber: 'POL-100',
    drugAllergies: 'حساسیت',
    notes: 'یادداشت پزشکی',
  };
  assert.deepEqual(
    filterPatientCreationFieldsByPermission(receptionist, requested),
    {
      nationalId: '0012345678',
      firstName: 'نام',
      lastName: 'خانوادگی',
      gender: '',
      mobile: '09120000000',
      primaryDoctorId: 'doctor-1',
      primaryDoctorName: 'پزشک',
    },
  );
});


test('user projections never expose stored password hashes', () => {
  const safe = sanitizeUserForClient({
    id: 'user-1',
    username: 'reception',
    fullName: 'پذیرش',
    role: 'receptionist',
    roleTitle: 'پذیرش',
    permissions: ['view_patients'],
    isActive: true,
    passwordHash: 'pbkdf2$secret-hash',
  });
  assert.equal(Object.hasOwn(safe, 'passwordHash'), false);
  assert.equal(safe.username, 'reception');
});

test('patient projections hide national ID, insurance, clinical and financial details by default', () => {
  const basePatient = {
    id: 'patient-1',
    fileNumber: 1001,
    nationalId: '0012345678',
    firstName: 'بیمار',
    lastName: 'آزمایشی',
    fatherName: 'پدر',
    birthDateJalali: '1370/01/01',
    gender: 'مرد' as const,
    phone: '02100000000',
    mobile: '09120000000',
    address: 'نشانی',
    job: 'کارمند',
    education: 'دانشگاه',
    maritalStatus: 'متأهل',
    acquaintance: 'معرف',
    referrer: 'معرف',
    primaryDoctorId: 'doctor-1',
    primaryDoctorName: 'دکتر',
    insuranceExpiry: '1406/01/01',
    drugAllergies: 'حساسیت',
    chronicDiseases: 'بیماری',
    currentMedications: 'دارو',
    imagingHandedToReception: true,
    registrationDateJalali: '1405/01/01',
    lastVisitJalali: '1405/01/02',
    balance: 250000,
    installmentBalance: 125000,
    isActive: true,
    notes: 'یادداشت پزشکی',
  };
  const receptionist = redactPatientForPermission(
    { role: 'receptionist', permissions: ['view_appointments'] },
    basePatient,
  );
  assert.equal(receptionist.nationalId, '**********');
  assert.equal(receptionist.mobile, '09120000000');
  assert.equal(receptionist.address, undefined);
  assert.equal(receptionist.drugAllergies, undefined);
  assert.equal(receptionist.balance, 0);
  assert.equal(receptionist.installmentBalance, 0);

  const balanceViewer = redactPatientForPermission(
    { role: 'receptionist', permissions: ['view_patients', 'view_patient_payment_balance'] },
    basePatient,
  );
  assert.equal(balanceViewer.balance, 250000);
  assert.equal(balanceViewer.installmentBalance, 125000);

  const doctor = redactPatientForPermission(
    { role: 'doctor', permissions: ['view_patients', 'view_treatments', 'view_national_id', 'view_patient_medical_history'] },
    basePatient,
  );
  assert.equal(doctor.nationalId, '0012345678');
  assert.equal(doctor.drugAllergies, 'حساسیت');
  assert.equal(doctor.balance, 0);

  const treatmentCreator = redactPatientForPermission(
    { role: 'doctor', permissions: ['create_treatments'] },
    basePatient,
  );
  assert.equal(treatmentCreator.drugAllergies, 'حساسیت');
  assert.equal(treatmentCreator.chronicDiseases, 'بیماری');
  assert.equal(treatmentCreator.currentMedications, 'دارو');
  assert.equal(treatmentCreator.imagingHandedToReception, true);
  assert.equal(treatmentCreator.notes, undefined);
  assert.equal(treatmentCreator.balance, 0);
  assert.equal(treatmentCreator.insuranceExpiry, undefined);

  const manager = redactPatientForPermission({ role: 'manager', permissions: [] }, basePatient);
  assert.deepEqual(manager, basePatient);
});


test('clinic records are never exposed before a fully authorized session is ready', () => {
  const records = [{ id: 'patient-1', name: 'اطلاعات محرمانه' }];
  assert.deepEqual(exposeRecordsToClient(false, records), []);
  assert.strictEqual(exposeRecordsToClient(true, records), records);
});


test('clinical treatment access does not expose payment and insurance amounts', () => {
  const treatment = {
    id: 't1', fileNumber: 1001, patientName: 'بیمار', doctorId: 'd1', doctorName: 'دکتر',
    serviceCode: 'S1', serviceName: 'درمان', toothNumber: 16, dateJalali: '1405/08/18',
    time: '09:00', grossAmount: 100000, insuranceShare: 30000, patientShare: 70000,
    discount: 10000, netPayable: 60000, tariffVersion: '1', createdBy: 'دکتر', createdAtJalali: '1405/08/18',
  };
  const doctor = redactTreatmentForPermission({ role: 'doctor', permissions: ['view_treatments'] }, treatment);
  assert.equal(doctor.serviceName, 'درمان');
  assert.equal(doctor.grossAmount, 0);
  assert.equal(doctor.insuranceShare, 0);
  assert.equal(doctor.netPayable, 0);
  assert.equal(redactTreatmentForPermission({ role: 'manager', permissions: [] }, treatment).netPayable, 60000);
});

test('staff directory access does not reveal payroll or bank details', () => {
  const staff = {
    id: 's1', fullName: 'پرسنل', nationalId: '0012345678', phone: '09120000000',
    role: 'assistant' as const, payModel: 'hourly' as const, baseRate: 250000,
    overtimeRate: 350000, status: 'active' as const, startDateJalali: '1405/01/01',
    doctorCommissionRate: undefined, bankInfo: 'شماره حساب محرمانه', payrollAdjustments: [],
  };
  const receptionist = redactStaffForPermission({ role: 'receptionist', permissions: ['view_staff'] }, staff);
  assert.equal(receptionist.baseRate, 0);
  assert.equal(receptionist.bankInfo, undefined);
  assert.equal(receptionist.overtimeRate, undefined);
  const payrollOnly = redactStaffForPermission({ role: 'accountant', permissions: ['manage_payroll_adjustments'] }, staff);
  assert.equal(payrollOnly.baseRate, 250000);
  assert.equal(payrollOnly.bankInfo, undefined);
  assert.deepEqual(payrollOnly.payrollAdjustments, staff.payrollAdjustments);
  assert.equal(redactStaffForPermission({ role: 'manager', permissions: [] }, staff).baseRate, 250000);
  const payrollAuthorized = redactStaffForPermission({ role: 'accountant', permissions: ['manage_payroll_adjustments'] }, staff);
  assert.equal(payrollAuthorized.baseRate, 250000);
  assert.deepEqual(payrollAuthorized.payrollAdjustments, []);
});


test('opening a patient record requires page entry and its dedicated record permission', () => {
  assert.equal(canAccessPatientRecords(null), false);
  assert.equal(canAccessPatientRecords({ role: 'tech_admin', permissions: ['manage_features', 'view_audit'] }), false);
  assert.equal(canAccessPatientRecords({ role: 'receptionist', permissions: ['access_patients_page'] }), false);
  assert.equal(canAccessPatientRecords({ role: 'receptionist', permissions: ['view_patients'] }), false);
  assert.equal(canAccessPatientRecords({ role: 'receptionist', permissions: ['access_patients_page', 'view_patients'] }), false);
  assert.equal(canAccessPatientRecords({ role: 'receptionist', permissions: ['access_patients_page', 'open_patient_record'] }), true);
  assert.equal(canAccessPatientRecords({ role: 'manager', permissions: [] }), true);
  const unrelatedGrants = [
    ['view_appointments'], ['view_all_patients'], ['edit_patients'], ['create_patients'],
    ['view_hidden_treatments'], ['manage_hidden_treatments'], ['view_insurance_only_treatments'],
    ['view_national_id'], ['view_treatments'], ['view_dental_chart'], ['edit_dental_chart'],
    ['create_treatments'], ['create_appointments'], ['create_payments'], ['create_installment_plans'],
    ['delete_payments'], ['view_staff'], ['view_accounting'],
  ];
  for (const permissions of unrelatedGrants) {
    assert.equal(canAccessPatientRecords({ role: 'receptionist', permissions }), false, permissions.join(','));
  }
});

test('unknown permissions are denied and manager has every registered permission', async () => {
 const registry=(await import('../../shared/permission-registry.json')).default;
 const manager={role:'manager',permissions:[]} as unknown as User;
 const receptionist={role:'receptionist',permissions:['view_patients']} as unknown as User;
 const doctor={role:'doctor',permissions:['view_treatments']} as unknown as User;
 const insuranceManager={role:'insurance_manager',permissions:['view_insurance']} as unknown as User;
 for(const permission of Object.keys(registry.permissions))assert.equal(hasPermission(manager,permission as keyof typeof registry.permissions),true);
 assert.equal(hasPermission(receptionist,'view_patients'),true);assert.equal(canAssignPermission('view_patients'),true);assert.equal(isKnownPermission('delete_patients'),true);assert.equal(canAssignPermission('delete_patients'),true);
 assert.equal(hasPermission(doctor,'view_treatments'),true);assert.equal(hasPermission(doctor,'view_payments'),false);
 assert.equal(hasPermission(insuranceManager,'view_insurance'),true);assert.equal(isKnownPermission('unknown_permission'),false);
 assert.equal(hasPermission(manager,'unknown_permission' as keyof typeof registry.permissions),false);
});

test('hidden-treatment view requires view_treatments and view_hidden_treatments; manage does not reveal records', () => {
  assert.equal(canViewHiddenTreatments({ role: 'manager', permissions: [] }), true);
  assert.equal(canViewHiddenTreatments({ role: 'receptionist', permissions: ['view_treatments'] }), false);
  assert.equal(canViewHiddenTreatments({ role: 'doctor', permissions: ['view_hidden_treatments'] }), false);
  assert.equal(canViewHiddenTreatments({ role: 'doctor', permissions: ['manage_hidden_treatments'] }), false);
  assert.equal(canViewHiddenTreatments({ role: 'doctor', permissions: ['view_treatments', 'view_hidden_treatments'] }), true);
  assert.equal(canManageHiddenTreatments({ role: 'doctor', permissions: ['view_treatments', 'view_hidden_treatments'] }), false);
  assert.equal(canManageHiddenTreatments({ role: 'doctor', permissions: ['manage_hidden_treatments'] }), true);
});


test('claim submitters get referral patient context without insurance receipt access', () => {
  const submitter: Pick<User, 'role' | 'permissions'> = {
    role: 'insurance_manager', permissions: ['submit_insurance_claims'],
  };
  assert.equal(canAccessPatientRecords(submitter), false);
  assert.equal(canViewInsuranceWorklist(submitter), true);
  assert.equal(canViewInsuranceReferralPatients(submitter), true);
  assert.equal(canViewInsuranceReceipts(submitter), false);
});

test('insurance approvers can read claim decisions and receipt totals without referral-patient access', () => {
  const approver: Pick<User, 'role' | 'permissions'> = {
    role: 'insurance_manager', permissions: ['approve_insurance'],
  };
  assert.equal(canViewInsuranceWorklist(approver), true);
  assert.equal(canViewInsuranceReceipts(approver), true);
  assert.equal(canViewInsuranceReferralPatients(approver), false);
  assert.equal(canAccessPatientRecords(approver), false);

  const receiver: Pick<User, 'role' | 'permissions'> = {
    role: 'insurance_manager', permissions: ['receive_insurance_payments'],
  };
  assert.equal(canViewInsuranceWorklist(receiver), true);
  assert.equal(canViewInsuranceReceipts(receiver), true);
  assert.equal(canViewInsuranceReferralPatients(receiver), false);
  assert.equal(canAccessPatientRecords(receiver), false);
});

test('report print and export grants do not open or expose reports without view_reports', () => {
  const printOnly: Pick<User, 'role' | 'permissions'> = {
    role: 'assistant', permissions: ['print_reports'],
  };
  const exportOnly: Pick<User, 'role' | 'permissions'> = {
    role: 'assistant', permissions: ['export_reports'],
  };
  const viewer: Pick<User, 'role' | 'permissions'> = {
    role: 'assistant', permissions: ['view_reports'],
  };
  assert.equal(canAccessClinicModule(printOnly, 'reports'), false);
  assert.equal(canAccessClinicModule(exportOnly, 'reports'), false);
  assert.equal(canAccessClinicModule(viewer, 'reports'), false);
  assert.equal(canAccessClinicModule({ role: 'assistant', permissions: ['access_reports_page'] }, 'reports'), true);
  assert.equal(hasPermission(printOnly, 'view_reports'), false);
  assert.equal(hasPermission(exportOnly, 'view_reports'), false);
});

test('report action visibility does not grant report workspace entry or expose report sources', () => {
  const reportViewer: Pick<User, 'role' | 'permissions'> = {
    role: 'assistant', permissions: ['view_reports'],
  };
  assert.equal(canAccessClinicModule(reportViewer, 'reports'), false);
  assert.equal(hasPermission(reportViewer, 'view_accounting'), false);
  assert.equal(hasPermission(reportViewer, 'view_patients'), false);
});

test('insurance payment receivers get claim and receipt worklists without referral patient context', () => {
  const receiver: Pick<User, 'role' | 'permissions'> = {
    role: 'insurance_manager', permissions: ['receive_insurance_payments'],
  };
  assert.equal(canViewInsuranceWorklist(receiver), true);
  assert.equal(canViewInsuranceReferralPatients(receiver), false);
  assert.equal(canViewInsuranceReceipts(receiver), true);
});
 
test('accounting readers can reconcile redacted insurance receipts without opening the claim worklist', () => {
  const accountant: Pick<User, 'role' | 'permissions'> = {
    role: 'accountant', permissions: ['view_accounting'],
  };
  assert.equal(canViewInsuranceWorklist(accountant), false);
  assert.equal(canViewInsuranceReceipts(accountant), true);
  assert.equal(canViewInsuranceReferralPatients(accountant), false);
});

test('claim submitters may update referral fields through the dedicated workflow grant', () => {
  const submitter: Pick<User, 'role' | 'permissions'> = {
    role: 'insurance_manager', permissions: ['submit_insurance_claims'],
  };
  const updates = {
    referralLetters: [{
      id: 'ref-1',
      number: 'R-1',
      insurerId: 'ins-1',
      insurerName: 'Insurer',
      dateJalali: '1405/08/29',
      createdAtJalali: '1405/08/29',
      preOpPhotoReceived: true,
    }],
  };
  assert.deepEqual(filterPatientUpdatesByPermission(submitter, updates), updates);
});


test('referral letters can be viewed, created and edited with independent permissions', () => {
  const patient = {
    id: 'p-ref', fileNumber: 41, nationalId: '1234567890', firstName: 'A', lastName: 'B', gender: '', mobile: '',
    primaryDoctorId: '', primaryDoctorName: '', imagingHandedToReception: false, registrationDateJalali: '1405/08/29',
    lastVisitJalali: '', balance: 0, isActive: true,
    insuranceNumber: 'INS-SECRET',
    referralLetters: [{ id: 'ref-1', number: 'R-1', insurerId: 'i-1', insurerName: 'Insurer', dateJalali: '1405/08/29' }],
  } as unknown as import('../types').Patient;
  const readOnly: Pick<User, 'role' | 'permissions'> = { role: 'receptionist', permissions: normalizePermissionTreeSelection(['view_referral_letters']) };
  const creator: Pick<User, 'role' | 'permissions'> = { role: 'receptionist', permissions: normalizePermissionTreeSelection(['create_referral_letters']) };
  const editor: Pick<User, 'role' | 'permissions'> = { role: 'receptionist', permissions: normalizePermissionTreeSelection(['edit_referral_letters']) };
  for (const user of [readOnly, creator, editor]) {
    const projected = redactPatientForPermission(user, patient);
    assert.equal(projected.referralLetters?.[0].number, 'R-1');
    assert.equal(projected.insuranceNumber, undefined);
    assert.equal(projected.nationalId, '**********');
    assert.equal(canAccessPatientRecords(user), true);
  }
  assert.deepEqual(filterPatientUpdatesByPermission(readOnly, { referralLetters: [] }), {});
  assert.deepEqual(filterPatientUpdatesByPermission(creator, { referralLetters: [] }), { referralLetters: [] });
  assert.deepEqual(filterPatientUpdatesByPermission(editor, { referralLetters: [] }), { referralLetters: [] });
});

test('tariff administration cannot open insurance worklists or referral/receipt data', () => {
  const tariffAdmin: Pick<User, 'role' | 'permissions'> = {
    role: 'accountant', permissions: ['manage_tariffs'],
  };
  assert.equal(canAccessPatientRecords(tariffAdmin), false);
  assert.equal(canViewInsuranceWorklist(tariffAdmin), false);
  assert.equal(canViewInsuranceReferralPatients(tariffAdmin), false);
  assert.equal(canViewInsuranceReceipts(tariffAdmin), false);
});


test('tariff administration does not reveal patient insurance or referral-letter details', () => {
  const patient = {
    id: 'p-1', fileNumber: 1, nationalId: '1234567890', firstName: 'A', lastName: 'B',
    gender: '', mobile: '', primaryDoctorId: '', primaryDoctorName: '',
    imagingHandedToReception: false, registrationDateJalali: '1405/08/29',
    lastVisitJalali: '', balance: 0, isActive: true,
    insuranceNumber: 'INS-1',
    referralLetters: [{
      id: 'ref-1', insurerId: 'ins-1', insurerName: 'Insurer', number: 'R-1',
      dateJalali: '1405/08/29', createdAtJalali: '1405/08/29',
    }],
  } as unknown as import('../types').Patient;
  const projection = redactPatientForPermission({
    role: 'accountant', permissions: ['manage_tariffs'],
  }, patient);
  assert.equal(projection.insuranceNumber, undefined);
  assert.equal(projection.referralLetters, undefined);
});

test('clinic-wide activity lists show only today unless all-history permission is granted', () => {
  const records = [
    { id: 'old', dateJalali: '۱۴۰۵/۰۸/۱۹' },
    { id: 'today', dateJalali: '1405/08/20' },
  ];
  const receptionist: Pick<User, 'role' | 'permissions'> = { role: 'receptionist', permissions: ['view_treatments'] };
  const manager: Pick<User, 'role' | 'permissions'> = { role: 'manager', permissions: [] };
  assert.deepEqual(filterClinicActivityForUser(receptionist, records, 'view_all_treatments', '۱۴۰۵/۰۸/۲۰').map((item) => item.id), ['today']);
  assert.deepEqual(filterClinicActivityForUser(manager, records, 'view_all_treatments', '1405/08/20').map((item) => item.id), ['old', 'today']);
  assert.deepEqual(filterClinicActivityForUser(receptionist, records, 'view_all_payments', '1405/08/20').map((item) => item.id), ['today']);
});


test('operational personnel selectors are least-privilege and separate from the staff directory', () => {
  const roster = [
    {
      id: 'doctor-1', fullName: 'پزشک یک', nationalId: '0012345678', phone: '09120000001',
      role: 'doctor', payModel: 'fixed', baseRate: 900000, status: 'active', startDateJalali: '1405/01/01',
      bankInfo: 'doctor-bank', notes: 'doctor HR note',
    },
    {
      id: 'assistant-1', fullName: 'دستیار یک', nationalId: '0012345679', phone: '09120000002',
      role: 'assistant', payModel: 'hourly', baseRate: 300000, status: 'active', startDateJalali: '1405/01/01',
      bankInfo: 'assistant-bank', notes: 'assistant HR note',
    },
    {
      id: 'receptionist-1', fullName: 'پذیرش یک', nationalId: '0012345680', phone: '09120000003',
      role: 'receptionist', payModel: 'fixed', baseRate: 500000, status: 'active', startDateJalali: '1405/01/01',
      bankInfo: 'reception-bank', notes: 'reception HR note',
    },
  ] as unknown as import('../types').Staff[];

  const patientCreator = filterStaffListForPermission(
    { role: 'receptionist', permissions: ['create_patients'] }, roster,
  );
  assert.deepEqual(patientCreator.map(item => item.id), ['doctor-1']);
  assert.equal(patientCreator[0].phone, '');
  assert.equal(patientCreator[0].nationalId, '');
  assert.equal(patientCreator[0].baseRate, 0);

  const patientEditor = filterStaffListForPermission(
    { role: 'receptionist', permissions: ['edit_patients'] }, roster,
  );
  assert.deepEqual(patientEditor.map(item => item.id), ['doctor-1']);
  assert.equal(patientEditor[0].bankInfo, undefined);

  const appointmentOnly = filterStaffListForPermission(
    { role: 'receptionist', permissions: ['view_appointments'] }, roster,
  );
  assert.deepEqual(appointmentOnly.map(item => item.id), ['doctor-1']);
  assert.equal(appointmentOnly[0].fullName, 'پزشک یک');
  assert.equal(appointmentOnly[0].phone, '');
  assert.equal(appointmentOnly[0].nationalId, '');
  assert.equal(appointmentOnly[0].baseRate, 0);
  assert.equal(appointmentOnly[0].bankInfo, undefined);

  const treatmentOnly = filterStaffListForPermission(
    { role: 'doctor', permissions: ['create_treatments'] }, roster,
  );
  assert.deepEqual(treatmentOnly.map(item => item.id), ['doctor-1', 'assistant-1']);
  assert.equal(treatmentOnly.every(item => item.phone === '' && item.nationalId === '' && item.baseRate === 0), true);

  const shiftOnly = filterStaffListForPermission(
    { role: 'assistant', permissions: ['view_shifts'] }, roster,
  );
  assert.deepEqual(shiftOnly.map(item => item.id), ['doctor-1', 'assistant-1']);
  assert.equal(shiftOnly.every(item => item.phone === '' && item.baseRate === 0), true);

  const inactiveRoster = [...roster, {
    id: 'doctor-inactive', fullName: 'پزشک غیرفعال', nationalId: '', phone: '',
    role: 'doctor', payModel: 'fixed', baseRate: 0, status: 'inactive', startDateJalali: '',
  } as unknown as import('../types').Staff];
  assert.deepEqual(
    filterStaffListForPermission({ role: 'receptionist', permissions: ['view_appointments'] }, inactiveRoster).map(item => item.id),
    ['doctor-1'],
  );

  const discountOnly = filterStaffListForPermission(
    { role: 'receptionist', permissions: ['manage_discounts'] }, roster,
  );
  assert.deepEqual(discountOnly.map(item => item.id), ['assistant-1', 'receptionist-1']);
  assert.equal(discountOnly.some(item => item.role === 'doctor'), false);

  const doctorSettlement = filterStaffListForPermission(
    { role: 'accountant', permissions: ['settle_doctors'] }, roster,
  );
  assert.deepEqual(doctorSettlement.map(item => item.id), ['doctor-1']);
  assert.equal(doctorSettlement[0].baseRate, 900000);
  assert.equal(doctorSettlement[0].bankInfo, 'doctor-bank');
  assert.equal(doctorSettlement[0].phone, '');
  assert.equal(doctorSettlement[0].notes, undefined);

  const directory = filterStaffListForPermission(
    { role: 'receptionist', permissions: ['view_staff'] }, roster,
  );
  assert.equal(directory.length, 3);
  assert.equal(directory[0].phone, '09120000001');
  assert.equal(directory[0].nationalId, '');
  assert.equal(directory[0].baseRate, 0);
  assert.equal(directory[0].notes, undefined);

  assert.deepEqual(filterStaffListForPermission(
    { role: 'receptionist', permissions: ['view_payments'] }, roster,
  ), []);
  assert.deepEqual(filterStaffListForPermission(
    { role: 'receptionist', permissions: ['create_staff'] }, roster,
  ), []);
  assert.equal(canReadStaffCollection({ role: 'receptionist', permissions: ['create_staff'] }), false);
  assert.equal(canReadStaffCollection({ role: 'receptionist', permissions: ['create_appointments'] }), true);
  assert.equal(canReadStaffCollection({ role: 'receptionist', permissions: ['view_payments'] }), false);
  assert.equal(canReadStaffCollection({ role: 'accountant', permissions: ['view_accounting'] }), false);
});


test('payroll-only shift visibility includes calculation inputs but hides shift-management details', () => {
  const shift = {
    id: 'shift-1', staffId: 'staff-1', staffName: 'پرسنل یک', dateJalali: '1405/01/02',
    startTime: '08:00', endTime: '16:00', doctorIds: ['doctor-1'], doctorNames: ['پزشک یک'],
    shiftUnits: 2, presence: 'present', overtimeHours: 1.5, createdBy: 'مدیر',
    notes: 'یادداشت محرمانه',
  } as import('../types').StaffShift;

  const payrollUser = { role: 'accountant', permissions: ['view_payroll'] } as const;
  assert.equal(canReadPayrollShiftData(payrollUser), true);
  const payrollShift = redactShiftForPayroll(payrollUser, shift);
  assert.equal(payrollShift.staffId, 'staff-1');
  assert.equal(payrollShift.startTime, '08:00');
  assert.equal(payrollShift.endTime, '16:00');
  assert.equal(payrollShift.shiftUnits, 2);
  assert.equal(payrollShift.presence, 'present');
  assert.equal(payrollShift.overtimeHours, 1.5);
  assert.deepEqual(payrollShift.doctorIds, []);
  assert.deepEqual(payrollShift.doctorNames, []);
  assert.equal(payrollShift.createdBy, '');
  assert.equal(payrollShift.notes, undefined);

  const shiftViewer = { role: 'assistant', permissions: ['view_shifts'] } as const;
  assert.equal(canReadPayrollShiftData(shiftViewer), false);
  assert.deepEqual(redactShiftForPayroll(shiftViewer, shift), shift);
});


test('payroll users receive only the payment fields needed for salary deductions', () => {
  const rows = [
    {
      id: 'employee-discount', receiptNumber: 55, fileNumber: 10, patientName: 'بیمار محرمانه',
      grossAmount: 900000, discount: 50000, discountCategory: 'employee' as const,
      discountEmployeeId: 'staff-1', discountEmployeeName: 'پرسنل یک', discountDeductFromSalary: true,
      netAmount: 850000, cashAmount: 850000, cardAmount: 0, paymentMethod: 'نقدی',
      dateJalali: '1405/08/29', time: '10:00', trackingNumber: 'private-tracking', notes: 'یادداشت خصوصی',
    },
    {
      id: 'doctor-discount', receiptNumber: 56, fileNumber: 11, patientName: 'بیمار دیگر',
      grossAmount: 700000, discount: 30000, discountCategory: 'doctor' as const,
      discountDoctorId: 'doctor-1', netAmount: 670000, cashAmount: 670000, cardAmount: 0,
      paymentMethod: 'کارت', dateJalali: '1405/08/29', time: '11:00',
    },
    {
      id: 'ordinary-receipt', receiptNumber: 57, fileNumber: 12, patientName: 'بیمار سوم',
      grossAmount: 600000, discount: 0, netAmount: 600000, cashAmount: 600000, cardAmount: 0,
      paymentMethod: 'کارت', dateJalali: '1405/08/29', time: '12:00',
    },
  ] as unknown as import('../types').PaymentRecord[];

  const payroll = filterPayrollDiscountPayments(
    { role: 'accountant', permissions: ['view_payroll'] }, rows,
  );
  assert.deepEqual(payroll.map(item => item.id), ['employee-discount', 'doctor-discount']);
  assert.equal(payroll[0].discountEmployeeId, 'staff-1');
  assert.equal(payroll[0].discountDeductFromSalary, true);
  assert.equal(payroll[1].discountDoctorId, 'doctor-1');
  for (const item of payroll) {
    assert.equal(item.patientName, '');
    assert.equal(item.fileNumber, 0);
    assert.equal(item.receiptNumber, 0);
    assert.equal(item.grossAmount, 0);
    assert.equal(item.netAmount, 0);
    assert.equal(item.paymentMethod, '');
    assert.equal(item.trackingNumber, undefined);
    assert.equal(item.notes, undefined);
  }

  const settlement = filterPayrollDiscountPayments(
    { role: 'accountant', permissions: ['settle_doctors'] }, rows,
  );
  assert.deepEqual(settlement.map(item => item.id), ['doctor-discount']);
  assert.equal(settlement[0].discountEmployeeId, undefined);
  assert.equal(settlement[0].discountDeductFromSalary, undefined);
});


test('payment projection combines today receipts with historical payroll-only deductions', () => {
  const rows = [
    {
      id: 'today-receipt', receiptNumber: 60, fileNumber: 1, patientName: 'Patient Today',
      grossAmount: 500000, discount: 0, netAmount: 500000, cashAmount: 500000, cardAmount: 0,
      paymentMethod: 'کارت', dateJalali: '1405/08/29', time: '10:00',
    },
    {
      id: 'history-employee-discount', receiptNumber: 61, fileNumber: 2, patientName: 'Private Patient',
      grossAmount: 700000, discount: 40000, discountCategory: 'employee' as const,
      discountEmployeeId: 'staff-2', discountDeductFromSalary: true,
      netAmount: 660000, cashAmount: 660000, cardAmount: 0, paymentMethod: 'نقدی',
      dateJalali: '1405/08/28', time: '11:00',
    },
    {
      id: 'history-ordinary-payment', receiptNumber: 62, fileNumber: 3, patientName: 'Older Patient',
      grossAmount: 300000, discount: 0, netAmount: 300000, cashAmount: 300000, cardAmount: 0,
      paymentMethod: 'نقدی', dateJalali: '1405/08/28', time: '12:00',
    },
  ] as unknown as import('../types').PaymentRecord[];

  const dailyAndPayroll = projectPaymentRecordsForPermission(
    { role: 'accountant', permissions: ['view_payments', 'view_payroll'] },
    rows,
    '۱۴۰۵/۰۸/۲۹',
  );
  assert.deepEqual(dailyAndPayroll.map(item => item.id), ['today-receipt', 'history-employee-discount']);
  assert.equal(dailyAndPayroll[0].patientName, 'Patient Today');
  assert.equal(dailyAndPayroll[1].patientName, '');
  assert.equal(dailyAndPayroll[1].fileNumber, 0);
  assert.equal(dailyAndPayroll[1].discountDeductFromSalary, true);

  const payrollOnly = projectPaymentRecordsForPermission(
    { role: 'accountant', permissions: ['view_payroll'] }, rows, '1405/08/29',
  );
  assert.deepEqual(payrollOnly.map(item => item.id), ['history-employee-discount']);
  assert.equal(payrollOnly[0].patientName, '');

  const allHistory = projectPaymentRecordsForPermission(
    { role: 'accountant', permissions: ['view_all_payments'] }, rows, '1405/08/29',
  );
  assert.deepEqual(allHistory, rows);
  const deleteOnly = projectPaymentRecordsForPermission(
    { role: 'accountant', permissions: ['delete_payments'] }, rows, '۱۴۰۵/۰۸/۲۹',
  );
  assert.deepEqual(deleteOnly.map(item => item.id), ['today-receipt']);

  // Receptionists are limited to the currently opened patient and never receive
  // clinic-wide payroll deductions, even if stale grants remain on an old account.
  const receptionistWithoutPatient = projectPaymentRecordsForPermission(
    { role: 'receptionist', permissions: ['view_payments', 'view_patient_payment_balance', 'view_payroll'] },
    rows, '۱۴۰۵/۰۸/۲۹',
  );
  assert.deepEqual(receptionistWithoutPatient, []);
  const receptionistPatientPayments = projectPaymentRecordsForPermission(
    { role: 'receptionist', permissions: ['view_payments', 'view_patient_payment_balance', 'view_payroll'] },
    rows, '۱۴۰۵/۰۸/۲۹', 1,
  );
  assert.deepEqual(receptionistPatientPayments.map(item => item.id), ['today-receipt']);
});


test('treatment creation can read referral cap inputs without revealing policy identity or patient balance', () => {
  const patient = {
    id: 'p-treatment', fileNumber: 15, nationalId: '1234567890', firstName: 'A', lastName: 'B',
    gender: '', mobile: '', primaryDoctorId: '', primaryDoctorName: '',
    imagingHandedToReception: false, registrationDateJalali: '1405/08/29',
    lastVisitJalali: '', balance: 900000, isActive: true,
    insuranceNumber: 'SECRET-POLICY', insuranceExpiry: '1406/01/01',
    referralLetters: [{
      id: 'ref-treatment', insurerId: 'ins-1', insurerName: 'Insurer One', number: 'R-10',
      dateJalali: '1405/08/29', franchisePercent: 30, insuranceCapAmount: 1500000,
      preOpPhotoReceived: true, createdAtJalali: '1405/08/29',
    }],
  } as unknown as import('../types').Patient;

  const scoped = redactPatientForPermission({ role: 'doctor', permissions: ['create_treatments'] }, patient);
  assert.equal(scoped.insuranceNumber, undefined);
  assert.equal(scoped.insuranceExpiry, undefined);
  assert.equal(scoped.balance, 0);
  assert.deepEqual(scoped.referralLetters, [{
    id: 'ref-treatment', insurerId: 'ins-1', insurerName: 'Insurer One', number: 'R-10',
    dateJalali: '1405/08/29', franchisePercent: 30, insuranceCapAmount: 1500000,
    createdAtJalali: '1405/08/29',
  }]);
});


test('doctor and assistant selector grants never reveal the staff directory or open staff management', () => {
  const roster = [
    { id: 'doctor-1', fullName: 'پزشک یک', nationalId: '0012345678', phone: '09120000001', role: 'doctor', payModel: 'fixed', baseRate: 900000, status: 'active', startDateJalali: '1405/01/01', bankInfo: 'private-bank' },
    { id: 'assistant-1', fullName: 'دستیار یک', nationalId: '0012345679', phone: '09120000002', role: 'assistant', payModel: 'hourly', baseRate: 300000, status: 'active', startDateJalali: '1405/01/01' },
    { id: 'receptionist-1', fullName: 'پذیرش یک', nationalId: '0012345680', phone: '09120000003', role: 'receptionist', payModel: 'fixed', baseRate: 500000, status: 'active', startDateJalali: '1405/01/01' },
  ] as unknown as import('../types').Staff[];

  const doctorPicker = { role: 'receptionist', permissions: ['select_doctors'] } as const;
  const doctorsOnly = filterStaffListForPermission(doctorPicker, roster);
  assert.deepEqual(doctorsOnly.map(item => item.id), ['doctor-1']);
  assert.equal(doctorsOnly[0].fullName, 'پزشک یک');
  assert.equal(doctorsOnly[0].phone, '');
  assert.equal(doctorsOnly[0].nationalId, '');
  assert.equal(doctorsOnly[0].baseRate, 0);
  assert.equal(doctorsOnly[0].bankInfo, undefined);
  assert.equal(canReadStaffCollection(doctorPicker), true);
  assert.equal(canAccessClinicModule(doctorPicker, 'staff'), false);

  const assistantPicker = { role: 'doctor', permissions: ['select_assistants'] } as const;
  const assistantsOnly = filterStaffListForPermission(assistantPicker, roster);
  assert.deepEqual(assistantsOnly.map(item => item.id), ['assistant-1']);
  assert.equal(assistantsOnly[0].phone, '');
  assert.equal(assistantsOnly[0].nationalId, '');
  assert.equal(assistantsOnly[0].baseRate, 0);
  assert.equal(canAccessClinicModule(assistantPicker, 'staff'), false);

  assert.equal(canAccessClinicModule({ role: 'receptionist', permissions: ['view_staff'] }, 'staff'), false);
  assert.equal(canAccessClinicModule({ role: 'receptionist', permissions: ['access_staff_page'] }, 'staff'), true);
});


test('payment-only patient balance permission does not grant accounting or full patient access', () => {
  const user = { role: 'receptionist', permissions: ['create_payments', 'view_patient_payment_balance'] } as const;
  const patient = {
    id: 'balance-only-patient', fileNumber: 72, nationalId: '0012345678',
    firstName: 'نام', lastName: 'بیمار', gender: 'زن', address: 'نشانی محرمانه',
    mobile: '09120000000', balance: 425000, installmentBalance: 138000, isActive: true,
  } as unknown as import('../types').Patient;

  const projected = redactPatientForPermission(user, patient);
  assert.equal(projected.balance, 425000);
  assert.equal(projected.installmentBalance, 138000);
  assert.equal(canViewPatientAccountBalances(user), true);
  assert.equal(canViewPatientAccountBalances({ role: 'receptionist', permissions: ['view_patients'] }), false);
  assert.equal(projected.address, undefined);
  assert.equal(projected.mobile, '');
  assert.equal(projected.nationalId, '**********');
  assert.equal(hasPermission(user, 'view_financial_balance'), false);
  assert.equal(canAccessClinicModule(user, 'payments'), false);
  assert.equal(canAccessClinicModule({ role: 'receptionist', permissions: ['access_payments_page'] }, 'payments'), true);
  assert.equal(canAccessClinicModule(user, 'accounting'), false);
  assert.equal(canAccessClinicModule(user, 'patients'), false);
});


test('receptionists cannot access the dashboard even when a stale grant remains', () => {
  const receptionist: TestPermissionSubject = {
    role: 'receptionist',
    permissions: ['view_dashboard', 'view_patients', 'access_patients_page'],
  };
  assert.equal(hasPermission(receptionist, 'view_dashboard'), false);
  assert.equal(canAccessClinicModule(receptionist, 'dashboard'), false);
  assert.equal(canAccessClinicModule({ role: 'assistant', permissions: ['access_dashboard_page'] }, 'dashboard'), true);
  assert.equal(canAccessClinicModule(receptionist, 'patients'), true);
});


test('receptionists with the new role grant can see full patient national IDs', () => {
  const receptionist: TestPermissionSubject = {
    role: 'receptionist',
    permissions: ['view_patients', 'view_national_id'],
  };
  const patient = {
    id: 'national-id-patient',
    fileNumber: 19,
    nationalId: '0012345678',
    firstName: 'نام',
    lastName: 'بیمار',
    gender: 'زن',
    isActive: true,
    balance: 0,
  } as unknown as import('../types').Patient;

  assert.equal(redactPatientForPermission(receptionist, patient).nationalId, '0012345678');
});

test('patient medical history view and edit operations remain independent from treatment history permissions', () => {
  const patient = {
    id: 'medical-1', fileNumber: 12, nationalId: '0012345678', firstName: 'نمونه', lastName: 'بیمار',
    gender: 'زن', mobile: '09120000000', primaryDoctorId: 'doc-1', primaryDoctorName: 'پزشک',
    registrationDateJalali: '1405/01/01', lastVisitJalali: '1405/01/01', balance: 0, isActive: true,
    drugAllergies: 'پنی‌سیلین', chronicDiseases: 'دیابت', currentMedications: 'دارو',
    imagingHandedToReception: true,
  } as unknown as import('../types').Patient;
  const noMedicalAccess = { role: 'assistant', permissions: ['view_patients'] } as const;
  const medicalViewer = { role: 'assistant', permissions: ['view_patients', 'view_patient_medical_history'] } as const;
  const medicalEditorOnly = { role: 'assistant', permissions: ['view_patients', 'edit_patient_medical_history'] } as const;
  const medicalEditor = { role: 'assistant', permissions: ['view_patients', 'view_patient_medical_history', 'edit_patient_medical_history'] } as const;

  assert.equal(redactPatientForPermission(noMedicalAccess, patient).drugAllergies, undefined);
  assert.equal(redactPatientForPermission(medicalViewer, patient).drugAllergies, 'پنی‌سیلین');
  assert.equal(redactPatientForPermission(medicalEditor, patient).chronicDiseases, 'دیابت');
  const attemptedEdit = { drugAllergies: 'آسپرین', chronicDiseases: 'فشار خون' };
  assert.deepEqual(filterPatientUpdatesByPermission(medicalViewer, attemptedEdit), {});
  assert.deepEqual(filterPatientUpdatesByPermission(medicalEditorOnly, attemptedEdit), attemptedEdit);
  assert.deepEqual(filterPatientUpdatesByPermission(medicalEditor, attemptedEdit), attemptedEdit);
  assert.deepEqual(filterPatientCreationFieldsByPermission(medicalViewer, attemptedEdit), {});
  assert.deepEqual(filterPatientCreationFieldsByPermission(medicalEditorOnly, attemptedEdit), attemptedEdit);
  assert.deepEqual(filterPatientCreationFieldsByPermission(medicalEditor, attemptedEdit), attemptedEdit);
});

test('referral view and create/edit/delete operations are independent', () => {
  const referralPatient = {
    id: 'referral-1', fileNumber: 21, nationalId: '0012345678', firstName: 'نمونه', lastName: 'بیمار',
    gender: 'زن', mobile: '09120000000', primaryDoctorId: 'doc-1', primaryDoctorName: 'پزشک',
    registrationDateJalali: '1405/01/01', lastVisitJalali: '1405/01/01', balance: 0, isActive: true,
    referralLetters: [{ id: 'letter-1', insurerId: 'ins-1', insurerName: 'بیمه', number: '123', dateJalali: '1405/01/01', createdAtJalali: '1405/01/01' }],
  } as unknown as import('../types').Patient;
  const actionOnly = { role: 'assistant', permissions: ['create_referral_letters', 'edit_referral_letters', 'delete_referral_letters'] } as const;
  const viewer = { role: 'assistant', permissions: ['view_referral_letters'] } as const;
  const editor = { role: 'assistant', permissions: ['edit_referral_letters'] } as const;
  assert.equal(redactPatientForPermission(actionOnly, referralPatient).referralLetters?.length, 1);
  assert.equal(redactPatientForPermission(viewer, referralPatient).referralLetters?.length, 1);
  assert.deepEqual(filterPatientUpdatesByPermission(actionOnly, { referralLetters: [] }).referralLetters, []);
  assert.equal(filterPatientUpdatesByPermission(viewer, { referralLetters: [] }).referralLetters, undefined);
  assert.deepEqual(filterPatientUpdatesByPermission(editor, { referralLetters: [] }).referralLetters, []);
});


test('active permission tree contains unique permission IDs', () => {
  assert.equal(new Set(ACTIVE_PERMISSION_ORDER).size, ACTIVE_PERMISSION_ORDER.length);
});

test('hierarchical permission selection adds ancestors and removing a parent clears descendants', () => {
  const nested = normalizePermissionTreeSelection(['edit_referral_letters']);
  const toggledFromEmpty = togglePermissionTreeSelection([], 'edit_referral_letters');
  assert.deepEqual(toggledFromEmpty, nested);
  assert.equal(hasCompletePermissionTreeSelection(nested), true);
  assert.deepEqual(nested, [
    'access_patients_page',
    'open_patient_record',
    'view_referral_letters',
    'edit_referral_letters',
  ]);
  assert.ok(nested.includes('open_patient_record'));
  assert.ok(nested.includes('view_referral_letters'));
  assert.ok(nested.includes('edit_referral_letters'));
  const withoutRecord = togglePermissionTreeSelection(nested, 'open_patient_record');
  assert.deepEqual(withoutRecord, ['access_patients_page']);
  assert.equal(hasCompletePermissionTreeSelection(['edit_referral_letters']), false);
});

test('patient search access does not require open-record access and keeps the result projection limited', () => {
  const patient = {
    id: 'search-only-patient', fileNumber: 41, nationalId: '0012345678',
    firstName: 'آزمایشی', lastName: 'جستجو', gender: 'زن', mobile: '09120000000',
    primaryDoctorId: 'doc-1', primaryDoctorName: 'پزشک', isActive: true,
  } as unknown as import('../types').Patient;
  const searchOnly = {
    role: 'assistant',
    permissions: ['access_patients_page', 'view_patients', 'view_patient_search'],
  } as const;
  assert.equal(canAccessPatientRecords(searchOnly), false);
  const projected = redactPatientForPermission(searchOnly, patient);
  assert.equal(projected.firstName, 'آزمایشی');
  assert.notEqual(projected.nationalId, '0012345678');
});


test('form operations grant their containing page but do not imply unrelated view permissions', () => {
  const cases: Array<[Permission, Permission, Permission[]]> = [
    ['create_tariffs', 'access_insurance_page', ['view_tariffs', 'view_insurance']],
    ['create_installment_plans', 'access_payments_page', ['view_payments', 'view_patient_installments']],
    ['create_expenses', 'access_accounting_page', ['view_accounting', 'view_expenses']],
    ['create_shifts', 'access_staff_page', ['view_staff', 'view_shifts']],
    ['approve_insurance', 'access_insurance_page', ['view_insurance']],
    ['approve_payments', 'access_payments_page', ['view_payments']],
  ];
  for (const [action, page, views] of cases) {
    const selected = normalizePermissionTreeSelection([action]);
    assert.ok(selected.includes(page), action);
    for (const view of views) assert.equal(selected.includes(view), false, action + ' -> ' + view);
  }
});


test('edit-only patient access exposes editable demographics but keeps other form data permissioned', () => {
  const patient = {
    id: 'p-edit-only', fileNumber: 18, nationalId: '1234567890',
    firstName: 'Edit', lastName: 'Only', fatherName: 'Father',
    birthDateJalali: '1370/01/01', gender: 'زن', phone: '02112345678',
    mobile: '09121234567', address: 'Private address', job: 'Job',
    education: 'University', maritalStatus: 'متأهل', acquaintance: 'معرف',
    referrer: 'معرف', primaryDoctorId: 'doctor-1', primaryDoctorName: 'دکتر',
    insuranceNumber: 'INS-PRIVATE', insuranceExpiry: '1406/01/01',
    drugAllergies: 'Private allergy', chronicDiseases: 'Private condition',
    currentMedications: 'Private medication', imagingHandedToReception: true,
    registrationDateJalali: '1405/01/01', lastVisitJalali: '1405/01/02',
    balance: 500000, installmentBalance: 250000, isActive: true,
    notes: 'Private note',
  } as import('../types').Patient;
  const projected = redactPatientForPermission({
    role: 'assistant', permissions: ['edit_patients'],
  }, patient);
  assert.equal(projected.firstName, 'Edit');
  assert.equal(projected.lastName, 'Only');
  assert.equal(projected.fatherName, 'Father');
  assert.equal(projected.address, 'Private address');
  assert.equal(projected.nationalId, '**********');
  assert.equal(projected.insuranceNumber, undefined);
  assert.equal(projected.drugAllergies, undefined);
  assert.equal(projected.notes, undefined);
  assert.equal(projected.balance, 0);
});


test('patient subform edit permissions do not require their matching view grants', () => {
  const patient = {
    id: 'p-subform', fileNumber: 17, firstName: 'Subform', lastName: 'Only',
    nationalId: '1234567890', phone: '02111111111', address: 'Private address',
    balance: 900000, drugAllergies: 'Allergy', chronicDiseases: 'Condition',
    dentalChart: [{ toothNumber: 11, surfaces: ['O'] }],
    referralLetters: [{ id: 'ref-1', number: 'R-1', insurerId: 'ins-1', insurerName: 'Insurer' }],
  } as unknown as Patient;
  const medical = redactPatientForPermission({
    role: 'assistant', permissions: ['edit_patient_medical_history'],
  }, patient);
  assert.equal(medical.drugAllergies, 'Allergy');
  assert.equal(medical.phone, undefined);
  assert.equal(medical.address, undefined);
  const dental = redactPatientForPermission({
    role: 'assistant', permissions: ['edit_dental_chart'],
  }, patient);
  assert.deepEqual(dental.dentalChart, patient.dentalChart);
  const referral = redactPatientForPermission({
    role: 'assistant', permissions: ['edit_referral_letters'],
  }, patient);
  assert.equal(referral.referralLetters?.[0].number, 'R-1');
});


test('receptionist treatment projection excludes hidden and insurance-only rows', () => {
  const rows = [
    { id: 'normal', fileNumber: 1, isHiddenFromReception: false, isInsuranceOnly: false },
    { id: 'hidden', fileNumber: 1, isHiddenFromReception: true, isInsuranceOnly: false },
    { id: 'insurance-only', fileNumber: 1, isHiddenFromReception: false, isInsuranceOnly: true },
    { id: 'other-patient', fileNumber: 2, isHiddenFromReception: false, isInsuranceOnly: false },
    { id: 'both', fileNumber: 1, isHiddenFromReception: true, isInsuranceOnly: true },
  ];
  assert.deepEqual(filterTreatmentsForUser({ role: 'receptionist', permissions: ['view_treatments'] }, rows, 1).map(row => row.id), ['normal']);
  assert.deepEqual(filterTreatmentsForUser({ role: 'receptionist', permissions: ['view_treatments'] }, rows).map(row => row.id), []);
  const receptionistWithHistory = { role: 'receptionist', permissions: ['view_treatments', 'view_all_treatments'] };
  assert.deepEqual(filterTreatmentsForUser(receptionistWithHistory, rows).map(row => row.id), ['normal', 'other-patient']);
  const twelveClinicTreatments = Array.from({ length: 12 }, (_, index) => ({
    id: 'clinic-treatment-' + index, fileNumber: index + 1, isHiddenFromReception: false, isInsuranceOnly: false,
  }));
  assert.deepEqual(
    filterTreatmentsForUser(receptionistWithHistory, twelveClinicTreatments).map(row => row.id),
    twelveClinicTreatments.slice(0, 10).map(row => row.id),
  );
  assert.deepEqual(filterTreatmentsForUser({ role: 'doctor', permissions: ['view_treatments'] }, rows).map(row => row.id), ['normal', 'insurance-only', 'other-patient']);
  assert.deepEqual(filterTreatmentsForUser({ role: 'doctor', permissions: ['view_treatments', 'view_hidden_treatments'] }, rows).map(row => row.id), ['normal', 'hidden', 'insurance-only', 'other-patient', 'both']);
});


test('receptionist sees full selected-patient payment history and a ten-item clinic feed', () => {
  const rows = [
    { id: 'old-patient-1', fileNumber: 1, dateJalali: '1405/07/01' },
    { id: 'today-patient-1', fileNumber: 1, dateJalali: '1405/08/20' },
    { id: 'today-patient-2', fileNumber: 2, dateJalali: '1405/08/20' },
  ] as any[];
  const receptionist = { role: 'receptionist', permissions: ['view_payments', 'view_patient_payment_balance'] };
  assert.deepEqual(projectPaymentRecordsForPermission(receptionist, rows, '1405/08/20').map(item => item.id), []);
  assert.deepEqual(projectPaymentRecordsForPermission({ role: 'receptionist', permissions: ['view_payments'] }, rows, '1405/08/20', 1), []);
  assert.deepEqual(projectPaymentRecordsForPermission(receptionist, rows, '1405/08/20', 1).map(item => item.id), ['old-patient-1', 'today-patient-1']);
  const receptionistWithClinicHistory = {
    role: 'receptionist',
    permissions: ['view_payments', 'view_patient_payment_balance', 'view_all_payments'],
  };
  assert.deepEqual(projectPaymentRecordsForPermission(receptionistWithClinicHistory, rows, '1405/08/20').map(item => item.id),
    ['old-patient-1', 'today-patient-1', 'today-patient-2']);
  const twelveClinicReceipts = Array.from({ length: 12 }, (_, index) => ({ id: 'clinic-receipt-' + index, fileNumber: index + 1 })) as any[];
  assert.deepEqual(
    projectPaymentRecordsForPermission(receptionistWithClinicHistory, twelveClinicReceipts, '1405/08/20').map(item => item.id),
    twelveClinicReceipts.slice(0, 10).map(item => item.id),
  );
});
