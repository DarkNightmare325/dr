'use strict';

const { getFormChangeEvents, hasFormOperationPermission, hasKeyPermission } = require('./storage-permissions.cjs');
const { mergeSafeUserUpdates } = require('./user-management.cjs');
const { MANAGER_PERMISSIONS } = require('./auth-service.cjs');
const {
  mergeRestrictedInstallmentPlanUpdates,
  getRestrictedInstallmentBalanceDeltas,
  getRestrictedInstallmentPaymentDeltas,
  getDeletedInstallmentReceiptDeltas,
  mergeInstallmentPlanUpdates,
  getInstallmentBalanceDeltas,
  validateRestrictedInstallmentReceipts,
  getCurrentJalaliDateTehran,
  mergeTreatments,
  validateReferralInsuranceCapTreatmentUpdates,
  mergeClaims,
  mergePayments,
  mergeAppointments,
  mergeInsurers,
  mergeTariffs,
  mergeExpenses,
  mergeStaffUpdates,
  mergeInsuranceReceipts,
  mergeDoctorCommissionPayments,
  mergeSafeAuditUpdates,
  createFinancialAuditEvents,
  createTreatmentFinancialAuditEvents,
  calculatePatientBalanceDeltas,
  mergePatientUpdates,
  validateInsuranceClaimReceipts,
  mergeInventoryUpdates,
} = require('./storage-authorization.cjs');

function createClinicStorageSetManyHandler({
  requireStorage,
  restrictedInstallmentSelectionBySender,
  preserveWorkDaySnapshot,
  afterSuccessfulWrite = () => {},
}) {
  return (event, values) => {
  const { store, session } = requireStorage(event);
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('ساختار درخواست ذخیره‌سازی معتبر نیست.');
  const domainAuthorizedFormKeys = new Set([
    'patients', 'appointments', 'treatments', 'payments', 'installment_plans',
    'insurers', 'tariffs', 'claims', 'insurance_receipts', 'expenses',
    'staff', 'inventory', 'inventory_tx', 'doctor_commission_payments',
    'users', 'audit',
  ]);
  for (const key of Object.keys(values)) {
    const changes = getFormChangeEvents(key, store.getItem(key), values[key]);
    // Rich mergers enforce row-level rules. This preflight ensures a caller cannot
    // reach an unrelated domain merger through a crafted direct IPC payload.
    if (domainAuthorizedFormKeys.has(key)) {
      const explicitChanges = changes.filter(change => change.source !== 'omitted');
      if (explicitChanges.length && (key === 'payments' || key === 'claims')) {
        // These two collections have per-record operations (installment receipts
        // and treatment-linked claim rows); a broad module-write check would
        // reject legitimate linked workflows or fail to distinguish receipt types.
        for (const change of explicitChanges) {
          if (!hasFormOperationPermission(session, key, change.operation, change.record)) {
            throw new Error('مجوز مستقل برای عملیات «' + change.operation + '» در بخش «' + key + '» وجود ندارد.');
          }
        }
        continue;
      }
      if (explicitChanges.length && !hasKeyPermission(session, key, 'write')) {
        // Financial workflows may write only the patient ledger fields. The
        // Main patient merger validates every balance/date delta against the
        // matching persisted treatment, payment, installment or claim.
        const ledgerFields = new Set(['balance', 'installmentBalance', 'lastVisitJalali']);
        const ledgerOnlyPatientProjection = key === 'patients' && explicitChanges.length > 0 &&
          explicitChanges.every(change => change.operation === 'update' && change.previous && change.record &&
            Object.keys(change.record)
              .filter(field => JSON.stringify(change.previous[field]) !== JSON.stringify(change.record[field]))
              .every(field => ledgerFields.has(field)));
        const permissions = new Set(session.permissions || []);
        const linkedLedgerWorkflow = [
          'create_payments', 'edit_payments', 'delete_payments', 'approve_payments',
          'pay_installments', 'create_installment_plans',
          'create_treatments', 'edit_treatments', 'edit_treatment_financials',
          'submit_insurance_claims', 'approve_insurance', 'receive_insurance_payments',
        ].some(permission => permissions.has(permission));
        if (!(ledgerOnlyPatientProjection && linkedLedgerWorkflow)) {
          throw new Error('مجوز لازم برای تغییر بخش «' + key + '» وجود ندارد.');
        }
      }
      continue;
    }
    for (const change of changes) {
      // Omitted rows are not an instruction by themselves: restricted readers
      // submit projections. The collection merger below decides whether an
      // omission is a permitted deletion or a hidden record that must be kept.
      if (change.source === 'omitted') continue;
      if (!hasFormOperationPermission(session, key, change.operation, change.record)) {
        const operationLabel = change.operation === 'create' ? 'ایجاد' : change.operation === 'update' ? 'ویرایش' : 'حذف';
        throw new Error('مجوز ' + operationLabel + ' در فرم «' + key + '» وجود ندارد.');
      }
    }
  }
  let installmentBalanceDeltas = new Map();
  let restrictedInstallmentPaymentDeltas = new Map();
  let restrictedInstallmentValidationPayments;
  let installmentPlanNumbers = [];
  const restrictedInstallmentSession = session.role !== 'manager' &&
    !session.permissions.includes('manage_installments') &&
    (session.permissions.includes('manage_installments_restricted') || session.permissions.includes('pay_installments') || session.permissions.includes('delete_payments'));
  if (Object.prototype.hasOwnProperty.call(values, 'installment_plans') && restrictedInstallmentSession) {
    const selectedFileNumber = restrictedInstallmentSelectionBySender.get(event.sender.id);
    const incoming = typeof values.installment_plans === 'string' ? values.installment_plans : JSON.stringify(values.installment_plans);
    const incomingRows = JSON.parse(incoming);
    const existingPlans = store.getItem('installment_plans');
    const existingRows = JSON.parse(existingPlans || '[]');
    const existingPlanIds = new Set(existingRows.map(plan => plan.id));
    const newPlanRows = incomingRows.filter(plan => !existingPlanIds.has(plan.id));
    const existingPlanUpdates = incomingRows.filter(plan => existingPlanIds.has(plan.id));
    const existingPayments = store.getItem('payments');
    const incomingPayments = Object.prototype.hasOwnProperty.call(values, 'payments') ? values.payments : existingPayments;
    const deletedInstallmentDeltas = getDeletedInstallmentReceiptDeltas(
      existingPayments, incomingPayments, session, selectedFileNumber, getCurrentJalaliDateTehran(), existingPlans, incoming,
    );

    if (newPlanRows.length && session.permissions.includes('create_installment_plans')) {
      const updatedExistingPlans = mergeRestrictedInstallmentPlanUpdates(
        existingPlans, JSON.stringify(existingPlanUpdates), session, selectedFileNumber, deletedInstallmentDeltas,
      );
      restrictedInstallmentPaymentDeltas = getRestrictedInstallmentPaymentDeltas(
        existingPlans, JSON.stringify(existingPlanUpdates), session, selectedFileNumber, deletedInstallmentDeltas,
      );
      const mergedPlans = mergeInstallmentPlanUpdates(
        updatedExistingPlans, JSON.stringify(newPlanRows), session, store.getItem('users'),
        store.getItem('patients'), new Date(), deletedInstallmentDeltas,
      );
      const mergedPlanRows = JSON.parse(mergedPlans);
      installmentPlanNumbers = mergedPlanRows
        .filter(plan => !existingPlanIds.has(plan.id))
        .map(plan => ({ id: plan.id, planNumber: plan.planNumber }));
      const planNumberById = new Map(installmentPlanNumbers.map(item => [item.id, item.planNumber]));
      if (Object.prototype.hasOwnProperty.call(values, 'payments')) {
        const payments = typeof values.payments === 'string' ? JSON.parse(values.payments) : values.payments;
        const assignedPayments = payments.map(payment => {
          const assignedNumber = payment.installmentPaymentKind === 'downpayment'
            ? planNumberById.get(payment.installmentPlanId) : undefined;
          return assignedNumber === undefined ? payment : {
            ...payment,
            notes: 'پیش‌پرداخت طرح اقساط ' + assignedNumber,
          };
        });
        values = { ...values, payments: assignedPayments };
        const newPlanIds = new Set(newPlanRows.map(plan => plan.id));
        restrictedInstallmentValidationPayments = assignedPayments.filter(payment =>
          !(payment.installmentPaymentKind === 'downpayment' && newPlanIds.has(payment.installmentPlanId))
        );
      } else {
        restrictedInstallmentValidationPayments = incomingPayments;
      }
      values = { ...values, installment_plans: mergedPlans };
      installmentBalanceDeltas = getInstallmentBalanceDeltas(existingPlans, mergedPlans, deletedInstallmentDeltas);
    } else {
      const mergedPlans = mergeRestrictedInstallmentPlanUpdates(
        existingPlans, incoming, session, selectedFileNumber, deletedInstallmentDeltas,
      );
      values = { ...values, installment_plans: mergedPlans };
      installmentBalanceDeltas = getRestrictedInstallmentBalanceDeltas(
        existingPlans, incoming, session, selectedFileNumber, deletedInstallmentDeltas,
      );
      restrictedInstallmentPaymentDeltas = getRestrictedInstallmentPaymentDeltas(
        existingPlans, incoming, session, selectedFileNumber, deletedInstallmentDeltas,
      );
    }
    if (installmentBalanceDeltas.size && !Object.prototype.hasOwnProperty.call(values, 'patients')) {
      throw new Error('به‌روزرسانی مانده اقساط باید همراه با پرونده بیمار ذخیره شود.');
    }
  } else if (Object.prototype.hasOwnProperty.call(values, 'installment_plans')) {
    const incoming = typeof values.installment_plans === 'string' ? values.installment_plans : JSON.stringify(values.installment_plans);
    const existingPlans = store.getItem('installment_plans');
    const existingPayments = store.getItem('payments');
    const incomingPayments = Object.prototype.hasOwnProperty.call(values, 'payments') ? values.payments : existingPayments;
    const deletedInstallmentDeltas = getDeletedInstallmentReceiptDeltas(
      existingPayments, incomingPayments, session, null, getCurrentJalaliDateTehran(), existingPlans, incoming,
    );
    const existingPlanIds = new Set(JSON.parse(existingPlans || '[]').map(plan => plan.id));
    const merged = mergeInstallmentPlanUpdates(
      existingPlans, incoming, session, store.getItem('users'), store.getItem('patients'), new Date(), deletedInstallmentDeltas,
    );
    const mergedPlanRows = JSON.parse(merged);
    installmentPlanNumbers = mergedPlanRows
      .filter(plan => !existingPlanIds.has(plan.id))
      .map(plan => ({ id: plan.id, planNumber: plan.planNumber }));
    const planNumberById = new Map(installmentPlanNumbers.map(item => [item.id, item.planNumber]));
    if (planNumberById.size && Object.prototype.hasOwnProperty.call(values, 'payments')) {
      const payments = typeof values.payments === 'string' ? JSON.parse(values.payments) : values.payments;
      values = { ...values, payments: payments.map(payment => {
        const assignedNumber = payment.installmentPaymentKind === 'downpayment'
          ? planNumberById.get(payment.installmentPlanId) : undefined;
        return assignedNumber === undefined ? payment : {
          ...payment,
          notes: 'پیش‌پرداخت طرح اقساط ' + assignedNumber,
        };
      }) };
    }
    values = { ...values, installment_plans: merged };
    installmentBalanceDeltas = getInstallmentBalanceDeltas(existingPlans, merged, deletedInstallmentDeltas);
    if (installmentBalanceDeltas.size && !Object.prototype.hasOwnProperty.call(values, 'patients')) {
      throw new Error('تغییر مانده اقساط باید همراه با پرونده بیمار در یک تراکنش ثبت شود.');
    }
  }
  if (restrictedInstallmentSession && (installmentBalanceDeltas.size || Object.prototype.hasOwnProperty.call(values, 'payments'))) {
    validateRestrictedInstallmentReceipts(
      store.getItem('payments'), restrictedInstallmentValidationPayments ?? values.payments,
      restrictedInstallmentPaymentDeltas,
    );
  }

  if (Object.prototype.hasOwnProperty.call(values || {}, 'workday')) {
    const incoming = typeof values.workday === 'string' ? JSON.parse(values.workday) : values.workday;
    values = { ...values, workday: preserveWorkDaySnapshot(store, incoming, session) };
  }

  if (Object.prototype.hasOwnProperty.call(values, 'inventory') ||
      Object.prototype.hasOwnProperty.call(values, 'inventory_tx')) {
    const inventoryResult = mergeInventoryUpdates(
      store.getItem('inventory'),
      values.inventory ?? store.getItem('inventory'),
      store.getItem('inventory_tx'),
      values.inventory_tx ?? store.getItem('inventory_tx'),
      session,
      store.getItem('users'),
    );
    values = {
      ...values,
      inventory: inventoryResult.inventory,
      inventory_tx: inventoryResult.inventoryTransactions,
    };
  }

  // Normalize financial records in Main before trusting any matching patient-ledger update.
  const premergedFinancialKeys = new Set();
  for (const [key, merger] of [['treatments', mergeTreatments], ['payments', mergePayments], ['claims', mergeClaims]]) {
    if (!Object.prototype.hasOwnProperty.call(values, key)) continue;
    const incoming = typeof values[key] === 'string' ? values[key] : JSON.stringify(values[key]);
    const merged = key === 'treatments'
      ? merger(store.getItem(key), incoming, session, store.getItem('users'))
      : key === 'claims'
        ? merger(store.getItem(key), incoming, session, values.treatments ?? store.getItem('treatments'), store.getItem('users'))
        : key === 'payments'
          ? merger(store.getItem(key), incoming, session, getCurrentJalaliDateTehran(), store.getItem('users'),
              store.getItem('installment_plans'), values.installment_plans ?? store.getItem('installment_plans'))
          : merger(store.getItem(key), incoming, session);
    values = { ...values, [key]: merged };
    premergedFinancialKeys.add(key);
  }

  if (Object.prototype.hasOwnProperty.call(values, 'treatments')) {
    validateReferralInsuranceCapTreatmentUpdates(
      store.getItem('treatments'),
      values.treatments,
      store.getItem('patients'),
      store.getItem('claims'),
    );
  }

  const patientBalanceDeltas = calculatePatientBalanceDeltas(
    store.getItem('treatments'), values.treatments ?? store.getItem('treatments'),
    store.getItem('payments'), values.payments ?? store.getItem('payments'),
    store.getItem('claims'), values.claims ?? store.getItem('claims'),
    store.getItem('installment_plans'), values.installment_plans ?? store.getItem('installment_plans'),
    session, getCurrentJalaliDateTehran(),
  );
  if (patientBalanceDeltas.size && !Object.prototype.hasOwnProperty.call(values, 'patients')) {
    throw new Error('تغییر مانده بدهی باید همراه با سند مالی و پرونده بیمار در یک تراکنش ذخیره شود.');
  }

  if (Object.prototype.hasOwnProperty.call(values, 'patients')) {
    const incoming = typeof values.patients === 'string' ? values.patients : JSON.stringify(values.patients);
    values = { ...values, patients: mergePatientUpdates(
      store.getItem('patients'), incoming, session, installmentBalanceDeltas, patientBalanceDeltas,
      store.getItem('staff'),
      store.getItem('insurers'),
    ) };
  }
  for (const [key, merger] of [
    ['appointments', mergeAppointments],
    ['insurers', mergeInsurers],
    ['tariffs', mergeTariffs],
    ['expenses', mergeExpenses],
    ['treatments', mergeTreatments],
    ['payments', mergePayments],
    ['staff', mergeStaffUpdates],
    ['claims', mergeClaims],
    ['insurance_receipts', mergeInsuranceReceipts],
    ['doctor_commission_payments', mergeDoctorCommissionPayments],
  ]) {
    if (premergedFinancialKeys.has(key)) continue;
    if (Object.prototype.hasOwnProperty.call(values, key)) {
      const incoming = typeof values[key] === 'string' ? values[key] : JSON.stringify(values[key]);
      let mergedValue;
      if (key === 'treatments' || key === 'staff') {
        mergedValue = merger(store.getItem(key), incoming, session, store.getItem('users'));
      } else if (key === 'insurers') {
        mergedValue = merger(store.getItem(key), incoming, session);
      } else if (key === 'tariffs') {
        mergedValue = merger(store.getItem(key), incoming, session,
          values.insurers ?? store.getItem('insurers'),
          values.treatments ?? store.getItem('treatments'));
      } else if (key === 'expenses') {
        mergedValue = merger(store.getItem(key), incoming, session,
          store.getItem('users'),
          values.options ?? store.getItem('options'),
          values.workday ?? store.getItem('workday'));
      } else if (key === 'insurance_receipts') {
        mergedValue = merger(store.getItem(key), incoming, session,
          values.claims ?? store.getItem('claims'),
          values.treatments ?? store.getItem('treatments'),
          store.getItem('users'),
          store.getItem('claims'),
          store.getItem('treatments'));
      } else if (key === 'doctor_commission_payments') {
        mergedValue = merger(store.getItem(key), incoming, session, store.getItem('users'));
      } else {
        mergedValue = merger(store.getItem(key), incoming, session);
      }
      values = { ...values, [key]: mergedValue };
    }
  }
  if (Object.prototype.hasOwnProperty.call(values, 'users')) {
    const incoming = typeof values.users === 'string' ? JSON.parse(values.users) : values.users;
    values = { ...values, users: mergeSafeUserUpdates(store.getItem('users'), incoming, session, MANAGER_PERMISSIONS) };
  }
  let auditRecords = null;
  if (Object.prototype.hasOwnProperty.call(values || {}, 'audit')) {
    const incoming = typeof values.audit === 'string' ? JSON.parse(values.audit) : values.audit;
    auditRecords = JSON.parse(mergeSafeAuditUpdates(store.getItem('audit'), incoming, session, store.getItem('users')));
    values = { ...values, audit: JSON.stringify(auditRecords) };
  }
  if (Object.prototype.hasOwnProperty.call(values, 'claims') || Object.prototype.hasOwnProperty.call(values, 'insurance_receipts')) {
    validateInsuranceClaimReceipts(
      values.claims ?? store.getItem('claims'),
      values.insurance_receipts ?? store.getItem('insurance_receipts'),
      values.treatments ?? store.getItem('treatments'),
      {
        receiptsRaw: store.getItem('insurance_receipts'),
        claimsRaw: store.getItem('claims'),
        treatmentsRaw: store.getItem('treatments'),
      },
    );
  }
  const previousFinancialState = {};
  const nextFinancialState = {};
  for (const key of ['payments', 'claims', 'insurance_receipts', 'installment_plans',
    'expenses', 'doctor_commission_payments', 'doctor_payroll_payments', 'staff']) {
    previousFinancialState[key] = store.getItem(key);
    nextFinancialState[key] = Object.prototype.hasOwnProperty.call(values, key) ? values[key] : store.getItem(key);
  }
  const generatedFinancialEvents = createFinancialAuditEvents(
    previousFinancialState, nextFinancialState, session, store.getItem('users'),
  );
  const generatedTreatmentEvents = Object.prototype.hasOwnProperty.call(values, 'treatments')
    ? createTreatmentFinancialAuditEvents(
        store.getItem('treatments'), values.treatments, session, store.getItem('users'),
      )
    : [];
  if (generatedFinancialEvents.length || generatedTreatmentEvents.length) {
    const currentAudit = auditRecords || JSON.parse(store.getItem('audit') || '[]');
    values = { ...values, audit: JSON.stringify([...generatedFinancialEvents, ...generatedTreatmentEvents, ...currentAudit]) };
  }
  try {
    store.setMany(values);
    afterSuccessfulWrite(store);
  } catch (error) {
    const originalCode = String(error?.code || '');
    const message = String(error?.message || '');
    let code = 'WRITE_REJECTED';
    if (/SQLITE_(?:CORRUPT|NOTADB)/i.test(originalCode) ||
        /database disk image is malformed|file is not a database|database corruption/i.test(message)) {
      code = 'STORAGE_CORRUPT';
    } else if (/SQLITE_(?:IOERR|FULL|READONLY|CANTOPEN|PROTOCOL|BUSY|LOCKED)/i.test(originalCode) ||
        /^(?:EIO|ENOSPC|EROFS|EACCES|EPERM)$/.test(originalCode)) {
      code = 'STORAGE_UNAVAILABLE';
    }
    const classified = new Error(message || 'ذخیره اطلاعات در پایگاه داده انجام نشد.');
    classified.code = code;
    throw classified;
  }
  return { ok: true, installmentPlanNumbers };
  };
}

function createClinicStorageSetManyIpcHandler(options) {
  const handler = createClinicStorageSetManyHandler(options);
  return (event, values) => {
    try {
      return handler(event, values);
    } catch (error) {
      const code = ['STORAGE_CORRUPT', 'STORAGE_UNAVAILABLE'].includes(error?.code)
        ? error.code
        : 'WRITE_REJECTED';
      return {
        ok: false,
        code,
        error: String(error?.message || 'درخواست ذخیره‌سازی انجام نشد.'),
      };
    }
  };
}

module.exports = { createClinicStorageSetManyHandler, createClinicStorageSetManyIpcHandler };
