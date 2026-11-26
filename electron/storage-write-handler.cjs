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
  appendSafeAuditUpdates,
  createFinancialAuditEvents,
  createTreatmentFinancialAuditEvents,
  calculatePatientBalanceDeltas,
  mergePatientUpdates,
  validateInsuranceClaimReceipts,
  mergeInventoryUpdates,
} = require('./storage-authorization.cjs');


function parseInventoryTransactionPatch(value) {
  let data = value;
  if (typeof value === 'string') {
    try { data = JSON.parse(value); } catch { throw new Error('ساختار تغییرات افزایشی گردش انبار معتبر نیست.'); }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      !Array.isArray(data.upsert) || data.upsert.length < 1 || data.upsert.length > 200 ||
      Object.keys(data).some(key => key !== 'upsert')) throw new Error('ساختار تغییرات افزایشی گردش انبار معتبر نیست.');
  const ids = new Set();
  for (const record of data.upsert) {
    if (!record || typeof record !== 'object' || Array.isArray(record) ||
        typeof record.id !== 'string' || !record.id.trim() || record.id.length > 128 || ids.has(record.id)) {
      throw new Error('شناسه گردش انبار در تغییرات افزایشی معتبر یا یکتا نیست.');
    }
    ids.add(record.id);
  }
  return { upsert: data.upsert };
}

function parseActivityPatch(value) {
  const data = typeof value === 'string' ? JSON.parse(value) : value;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('ساختار تغییرات محدود درمان و پرداخت معتبر نیست.');
  }
  const result = {};
  for (const [key, patch] of Object.entries(data)) {
    if (!['appointments', 'treatments', 'payments'].includes(key) || !patch || typeof patch !== 'object' ||
        Array.isArray(patch) || !Array.isArray(patch.upsert) || !Array.isArray(patch.deleteIds) ||
        patch.upsert.length > 500 || patch.deleteIds.length > 500 ||
        (key === 'appointments' && patch.deleteIds.length > 0)) {
      throw new Error('فهرست تغییرات محدود درمان یا پرداخت معتبر نیست.');
    }
    const upsertIds = new Set();
    for (const record of patch.upsert) {
      if (!record || typeof record !== 'object' || Array.isArray(record) ||
          typeof record.id !== 'string' || !record.id.trim() || record.id.length > 128 ||
          upsertIds.has(record.id)) {
        throw new Error('شناسه رکورد ارسالی درمان یا پرداخت معتبر یا یکتا نیست.');
      }
      upsertIds.add(record.id);
    }
    const deleteIds = new Set();
    for (const id of patch.deleteIds) {
      if (typeof id !== 'string' || !id.trim() || id.length > 128 ||
          deleteIds.has(id) || upsertIds.has(id)) {
        throw new Error('شناسه حذف درمان یا پرداخت معتبر نیست یا هم‌زمان ویرایش شده است.');
      }
      deleteIds.add(id);
    }
    result[key] = { upsert: patch.upsert, deleteIds: [...deleteIds] };
  }
  if (!Object.keys(result).length) throw new Error('هیچ تغییر معتبری برای ثبت ارسال نشده است.');
  return result;
}

function parseIncomingRows(value, label) {
  if (value === undefined) return [];
  let parsed = value;
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value); } catch { throw new Error('فهرست «' + label + '» معتبر نیست.'); }
  }
  if (!Array.isArray(parsed)) throw new Error('فهرست «' + label + '» معتبر نیست.');
  return parsed;
}


function normalizePayrollPaymentProjection(previous, submitted, session) {
  if (!previous || !submitted || session.role === 'manager' ||
      !(session.permissions || []).includes('approve_payroll') ||
      previous.discountCategory !== 'employee' ||
      typeof submitted.discountDeductFromSalary !== 'boolean') return submitted;
  const allowedFields = new Set([
    'id', 'dateJalali', 'discount', 'discountCategory',
    'discountEmployeeId', 'discountDoctorId', 'discountDeductFromSalary',
  ]);
  if (Object.keys(submitted).some(field => !allowedFields.has(field)) ||
      submitted.id !== previous.id ||
      submitted.dateJalali !== previous.dateJalali ||
      submitted.discount !== previous.discount ||
      submitted.discountCategory !== previous.discountCategory ||
      submitted.discountEmployeeId !== previous.discountEmployeeId ||
      submitted.discountDoctorId !== previous.discountDoctorId) {
    return submitted;
  }
  return { ...previous, discountDeductFromSalary: submitted.discountDeductFromSalary };
}

function normalizeActivityChanges({
  store, rawChanges, values, session, usersRaw, today, selectedFileNumber,
}) {
  const changes = parseActivityPatch(rawChanges);
  const normalized = {};
  const rowChanges = {
    appointments: { before: [], after: [] },
    treatments: { before: [], after: [] },
    payments: { before: [], after: [] },
  };
  const incomingPlans = parseIncomingRows(values.installment_plans, 'طرح‌های اقساط');
  const submittedTreatmentById = new Map(
    (changes.treatments?.upsert || []).map(record => [record.id, record]),
  );
  const normalizedTreatmentById = new Map();
  const treatmentNormalizationInProgress = new Set();
  const normalizeTreatmentUpsert = (submitted, knownPrevious) => {
    const cached = normalizedTreatmentById.get(submitted.id);
    if (cached) return cached;
    if (treatmentNormalizationInProgress.has(submitted.id)) {
      throw new Error('ارتباط درمان اصلی و ردیف مالی بیمه معتبر نیست.');
    }
    treatmentNormalizationInProgress.add(submitted.id);
    try {
      const previous = knownPrevious === undefined
        ? store.getActivityRecord('treatments', submitted.id)
        : knownPrevious;
      const parentSubmitted = submitted.serviceRole === 'insurance_claim'
        ? submittedTreatmentById.get(submitted.parentTreatmentId)
        : null;
      const parent = parentSubmitted
        ? normalizeTreatmentUpsert(parentSubmitted)
        : submitted.serviceRole === 'insurance_claim'
          ? store.getActivityRecord('treatments', submitted.parentTreatmentId)
          : null;
      const mergedRows = JSON.parse(mergeTreatments(
        JSON.stringify(previous ? [previous] : []),
        JSON.stringify([submitted]),
        session,
        usersRaw,
        today,
        JSON.stringify(parent ? [parent] : []),
      ));
      if (!Array.isArray(mergedRows) || mergedRows.length !== 1) {
        throw new Error('تغییر رکورد «treatments» پس از اعتبارسنجی قابل ثبت نیست.');
      }
      normalizedTreatmentById.set(submitted.id, mergedRows[0]);
      return mergedRows[0];
    } finally {
      treatmentNormalizationInProgress.delete(submitted.id);
    }
  };

  for (const key of ['appointments', 'treatments', 'payments']) {
    const patch = changes[key];
    if (!patch) continue;
    const upsert = [];
    const before = [];
    const after = [];
    for (const submitted of patch.upsert) {
      const previous = store.getActivityRecord(key, submitted.id);
      const normalizedSubmitted = key === 'payments'
        ? normalizePayrollPaymentProjection(previous, submitted, session)
        : submitted;
      const oldRows = previous ? [previous] : [];
      let oldPlansRaw;
      let nextPlansRaw;
      if (key === 'payments') {
        const linkedPlanId = submitted.installmentPlanId || previous?.installmentPlanId;
        if (linkedPlanId) {
          const oldPlan = store.getClinicRecord('installment_plans', linkedPlanId);
          const submittedPlan = incomingPlans.find(plan => plan.id === linkedPlanId);
          const nextPlan = submittedPlan || oldPlan;
          oldPlansRaw = JSON.stringify(oldPlan ? [oldPlan] : []);
          nextPlansRaw = JSON.stringify(nextPlan ? [nextPlan] : []);
        }
      }
      const mergedRows = key === 'appointments'
        ? JSON.parse(mergeAppointments(JSON.stringify(oldRows), JSON.stringify([normalizedSubmitted]), session))
        : key === 'treatments'
          ? [normalizeTreatmentUpsert(submitted, previous)]
          : JSON.parse(mergePayments(
              JSON.stringify(oldRows), JSON.stringify([normalizedSubmitted]), session, today, usersRaw,
              oldPlansRaw, nextPlansRaw,
            ));
      if (!Array.isArray(mergedRows) || mergedRows.length !== 1) {
        throw new Error('تغییر رکورد «' + key + '» پس از اعتبارسنجی قابل ثبت نیست.');
      }
      const record = mergedRows[0];
      if (previous) before.push(previous);
      after.push(record);
      upsert.push(record);
    }
    const deleteIds = [];
    for (const id of patch.deleteIds) {
      const previous = store.getActivityRecord(key, id);
      if (!previous) throw new Error('سابقه موردنظر برای حذف در دیتابیس پیدا نشد.');
      if (key === 'appointments') {
        throw new Error('حذف سخت نوبت مجاز نیست؛ از بایگانی نوبت استفاده کنید.');
      } else if (key === 'treatments') {
        if (store.isTreatmentLinkedToClaim(id)) {
          throw new Error('درمانی که به سند مطالبه بیمه متصل است قابل حذف نیست.');
        }
        mergeTreatments(JSON.stringify([previous]), '[]', session, usersRaw, today);
      } else {
        let oldPlansRaw;
        let nextPlansRaw;
        const linkedPlanId = previous.installmentPlanId;
        if (linkedPlanId) {
          const oldPlan = store.getClinicRecord('installment_plans', linkedPlanId);
          const submittedPlan = incomingPlans.find(plan => plan.id === linkedPlanId);
          const nextPlan = submittedPlan || oldPlan;
          oldPlansRaw = JSON.stringify(oldPlan ? [oldPlan] : []);
          nextPlansRaw = JSON.stringify(nextPlan ? [nextPlan] : []);
        }
        mergePayments(
          JSON.stringify([previous]), '[]', session, today, usersRaw,
          oldPlansRaw, nextPlansRaw,
        );
        if (session.role !== 'manager' && Number.isSafeInteger(selectedFileNumber)) {
          const oldPlan = linkedPlanId ? store.getClinicRecord('installment_plans', linkedPlanId) : null;
          const submittedPlan = linkedPlanId ? incomingPlans.find(plan => plan.id === linkedPlanId) : null;
          const nextPlan = submittedPlan || oldPlan;
          getDeletedInstallmentReceiptDeltas(
            JSON.stringify([previous]), '[]', session, selectedFileNumber, today,
            oldPlansRaw, nextPlansRaw,
          );
        }
      }
      before.push(previous);
      deleteIds.push(id);
    }
    normalized[key] = { upsert, deleteIds };
    rowChanges[key] = { before, after };
  }

  for (const record of rowChanges.treatments.after) {
    const previous = store.getActivityRecord('treatments', record.id);
    if (previous) {
      validateReferralInsuranceCapTreatmentUpdates(
        JSON.stringify([previous]), JSON.stringify([record]), '[]', '[]',
      );
      continue;
    }
    if (!record.insurerId) {
      validateReferralInsuranceCapTreatmentUpdates('[]', JSON.stringify([record]), '[]', '[]');
      continue;
    }
    const patient = store.getPatientByFileNumber(record.fileNumber);
    const referralLetters = Array.isArray(patient?.referralLetters) ? patient.referralLetters : [];
    const referral = referralLetters[referralLetters.length - 1];
    const capContext = referral
      ? store.getReferralInsuranceCapContext(record.fileNumber, record.insurerId, referral)
      : { claims: [], treatments: [] };
    validateReferralInsuranceCapTreatmentUpdates(
      JSON.stringify(capContext.treatments),
      JSON.stringify([record]),
      JSON.stringify(patient ? [patient] : []),
      JSON.stringify(capContext.claims),
    );
  }

  return { changes: normalized, rowChanges };
}

function assertActivityCollectionUsesPatch(key, store) {
  if (key !== 'appointments' && key !== 'treatments' && key !== 'payments') return;
  if (!store || typeof store.isCollectionInitialized !== 'function') {
    throw new Error('وضعیت دیتابیس برای بررسی مسیر ذخیره درمان و پرداخت در دسترس نیست.');
  }
  if (store.isCollectionInitialized(key)) {
    throw new Error('فهرست کامل درمان و پرداخت پس از مقداردهی اولیه قابل ذخیره نیست؛ فقط تغییرات رکوردی و اتمیک مجاز است.');
  }
}

function parseAuditPatch(value) {
  let data = value;
  if (typeof value === 'string') {
    try { data = JSON.parse(value); } catch { throw new Error('ساختار تغییرات افزایشی گزارش ممیزی معتبر نیست.'); }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      !Array.isArray(data.upsert) || data.upsert.length < 1 || data.upsert.length > 5000 ||
      Object.keys(data).some(key => key !== 'upsert')) throw new Error('ساختار تغییرات افزایشی گزارش ممیزی معتبر نیست.');
  const ids = new Set();
  for (const row of data.upsert) {
    if (!row || typeof row !== 'object' || Array.isArray(row) ||
        typeof row.id !== 'string' || !row.id.trim() || row.id.length > 128 || ids.has(row.id)) {
      throw new Error('شناسه رویداد ممیزی در تغییرات افزایشی معتبر یا یکتا نیست.');
    }
    ids.add(row.id);
  }
  return { upsert: data.upsert };
}

function createClinicStorageSetManyHandler({
  requireStorage,
  restrictedInstallmentSelectionBySender,
  preserveWorkDaySnapshot,
  afterSuccessfulWrite = () => {},
}) {
  return (event, values) => {
  const { store, session } = requireStorage(event);
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error('ساختار درخواست ذخیره‌سازی معتبر نیست.');
  const auditPatchWrite = Object.prototype.hasOwnProperty.call(values, 'audit_changes');
  if (auditPatchWrite) {
    if (Object.prototype.hasOwnProperty.call(values, 'audit')) throw new Error('ارسال هم‌زمان فهرست کامل و تغییرات افزایشی ممیزی مجاز نیست.');
    values = { ...values, audit_changes: parseAuditPatch(values.audit_changes) };
  }
  const inventoryTransactionPatchWrite = Object.prototype.hasOwnProperty.call(values, 'inventory_tx_changes');
  if (inventoryTransactionPatchWrite) {
    if (Object.prototype.hasOwnProperty.call(values, 'inventory_tx')) {
      throw new Error('ارسال هم‌زمان فهرست کامل و تغییرات افزایشی گردش انبار مجاز نیست.');
    }
    values = { ...values, inventory_tx_changes: parseInventoryTransactionPatch(values.inventory_tx_changes) };
  }

  const patientPatchWrite = Object.prototype.hasOwnProperty.call(values, 'patient_changes');
  if (patientPatchWrite) {
    if (Object.prototype.hasOwnProperty.call(values, 'patients')) {
      throw new Error('ارسال هم‌زمان فهرست کامل و تغییرات محدود بیماران مجاز نیست.');
    }
    let patch = values.patient_changes;
    if (typeof patch === 'string') {
      try { patch = JSON.parse(patch); } catch { throw new Error('ساختار تغییرات محدود بیماران معتبر نیست.'); }
    }
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) ||
        !Array.isArray(patch.upsert) || !patch.upsert.length || patch.upsert.length > 200 ||
        Object.keys(patch).some(key => key !== 'upsert')) {
      throw new Error('ساختار تغییرات محدود بیماران معتبر نیست.');
    }
    values = { ...values, patient_changes: { upsert: patch.upsert } };
  }
  const insuranceReceiptPatchWrite = Object.prototype.hasOwnProperty.call(values, 'insurance_receipt_changes');
  if (insuranceReceiptPatchWrite) {
    if (Object.prototype.hasOwnProperty.call(values, 'insurance_receipts')) {
      throw new Error('ارسال هم‌زمان فهرست کامل و تغییرات محدود وصول بیمه مجاز نیست.');
    }
    let patch = values.insurance_receipt_changes;
    if (typeof patch === 'string') {
      try { patch = JSON.parse(patch); } catch { throw new Error('ساختار تغییرات محدود رسیدهای بیمه معتبر نیست.'); }
    }
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) ||
        !Array.isArray(patch.upsert) || !patch.upsert.length || patch.upsert.length > 200 ||
        Object.keys(patch).some(key => key !== 'upsert')) {
      throw new Error('ساختار تغییرات محدود رسیدهای بیمه معتبر نیست.');
    }
    const ids = new Set();
    for (const receipt of patch.upsert) {
      if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) ||
          typeof receipt.id !== 'string' || !receipt.id.trim() || receipt.id.length > 128 || ids.has(receipt.id)) {
        throw new Error('شناسه رسید وصول بیمه در تغییرات محدود معتبر یا یکتا نیست.');
      }
      ids.add(receipt.id);
    }
    values = { ...values, insurance_receipt_changes: { upsert: patch.upsert } };
  }
  const expensePatchWrite = Object.prototype.hasOwnProperty.call(values, 'expense_changes');
  if (expensePatchWrite) {
    if (Object.prototype.hasOwnProperty.call(values, 'expenses')) {
      throw new Error('ارسال هم‌زمان فهرست کامل و تغییرات محدود هزینه‌ها مجاز نیست.');
    }
    let patch = values.expense_changes;
    if (typeof patch === 'string') {
      try { patch = JSON.parse(patch); } catch { throw new Error('ساختار تغییرات محدود هزینه‌ها معتبر نیست.'); }
    }
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) ||
        !Array.isArray(patch.upsert) || !patch.upsert.length || patch.upsert.length > 200 ||
        Object.keys(patch).some(key => key !== 'upsert')) {
      throw new Error('ساختار تغییرات محدود هزینه‌ها معتبر نیست.');
    }
    const ids = new Set();
    for (const expense of patch.upsert) {
      if (!expense || typeof expense !== 'object' || Array.isArray(expense) ||
          typeof expense.id !== 'string' || !expense.id.trim() || expense.id.length > 128 || ids.has(expense.id)) {
        throw new Error('شناسه هزینه در تغییرات محدود معتبر یا یکتا نیست.');
      }
      ids.add(expense.id);
    }
    values = { ...values, expense_changes: { upsert: patch.upsert } };
  }
  const activityPatchWrite = Object.prototype.hasOwnProperty.call(values, 'activity_changes');
  let activityRowChanges = {
    appointments: { before: [], after: [] },
    treatments: { before: [], after: [] },
    payments: { before: [], after: [] },
  };
  if (activityPatchWrite) {
    if (Object.prototype.hasOwnProperty.call(values, 'appointments') ||
        Object.prototype.hasOwnProperty.call(values, 'treatments') ||
        Object.prototype.hasOwnProperty.call(values, 'payments')) {
      throw new Error('ارسال فهرست کامل همراه با تغییرات رکوردی نوبت، درمان یا پرداخت مجاز نیست.');
    }
    const normalized = normalizeActivityChanges({
      store,
      rawChanges: values.activity_changes,
      values,
      session,
      usersRaw: store.getItem('users'),
      today: getCurrentJalaliDateTehran(),
      selectedFileNumber: restrictedInstallmentSelectionBySender.get(event.sender.id),
    });
    values = { ...values, activity_changes: normalized.changes };
    activityRowChanges = normalized.rowChanges;
  }

  const domainAuthorizedFormKeys = new Set([
    'patients', 'appointments', 'treatments', 'payments', 'installment_plans',
    'insurers', 'tariffs', 'claims', 'insurance_receipts', 'expenses',
    'staff', 'inventory', 'inventory_tx', 'doctor_commission_payments',
    'users', 'audit',
  ]);
  for (const key of Object.keys(values)) {
    if (key === 'activity_changes' || key === 'patient_changes' || key === 'insurance_receipt_changes' || key === 'expense_changes' || key === 'audit_changes' || key === 'inventory_tx_changes') continue;
    const changes = getFormChangeEvents(key, store.getItem(key), values[key]);
    // Rich mergers enforce row-level rules. This preflight ensures a caller cannot
    // reach an unrelated domain merger through a crafted direct IPC payload.
    if (domainAuthorizedFormKeys.has(key)) {
      const explicitChanges = changes.filter(change => change.source !== 'omitted');
      if (explicitChanges.length && (key === 'payments' || key === 'claims')) {
        // Per-record checks keep payment operations independent. A treatment creator
        // may add only the claim generated by its newly-created linked treatment pair,
        // and may round-trip an unchanged redacted projection of an older claim.
        const treatmentOnlyClaimGrant = key === 'claims' &&
          (session.permissions || []).includes('create_treatments');
        let newTreatmentsById = null;
        if (treatmentOnlyClaimGrant) {
          const parseRows = value => {
            const parsed = typeof value === 'string' ? JSON.parse(value) : value;
            return Array.isArray(parsed) ? parsed : [];
          };
          const submittedTreatments = activityPatchWrite
            ? (values.activity_changes?.treatments?.upsert || [])
            : Object.prototype.hasOwnProperty.call(values, 'treatments')
              ? parseRows(values.treatments) : [];
          const existingIds = new Set(submittedTreatments
            .filter(treatment => store.getActivityRecord('treatments', treatment?.id))
            .map(treatment => treatment.id));
          newTreatmentsById = new Map(submittedTreatments
            .filter(treatment => treatment && typeof treatment.id === 'string' && !existingIds.has(treatment.id))
            .map(treatment => [treatment.id, treatment]));
        }
        const isNewLinkedTreatmentClaim = claim => {
          if (!claim || typeof claim.treatmentId !== 'string' ||
              !Number.isSafeInteger(claim.fileNumber) ||
              typeof claim.insurerId !== 'string' || !claim.insurerId ||
              typeof claim.referralLetterId !== 'string' || !claim.referralLetterId) return false;
          const billing = newTreatmentsById?.get(claim.treatmentId);
          const parent = billing?.parentTreatmentId
            ? newTreatmentsById?.get(billing.parentTreatmentId) : null;
          if (!billing || billing.serviceRole !== 'insurance_claim' || !parent) return false;
          return billing.fileNumber === claim.fileNumber &&
            parent.fileNumber === claim.fileNumber &&
            billing.insurerId === claim.insurerId &&
            parent.insurerId === claim.insurerId &&
            billing.referralLetterId === claim.referralLetterId &&
            parent.referralLetterId === claim.referralLetterId;
        };
        const isUnchangedRedactedClaimProjection = change => {
          if (!change.previous || !change.record) return false;
          const submittedFields = Object.keys(change.record)
            .filter(field => change.record[field] !== undefined);
          const previousFields = Object.keys(change.previous)
            .filter(field => change.previous[field] !== undefined);
          return submittedFields.length < previousFields.length &&
            submittedFields.every(field =>
              Object.prototype.hasOwnProperty.call(change.previous, field) &&
              JSON.stringify(change.record[field]) === JSON.stringify(change.previous[field]));
        };
        for (const change of explicitChanges) {
          if (treatmentOnlyClaimGrant && key === 'claims') {
            const permissions = new Set(session.permissions || []);
            const hasDedicatedClaimWorkflow = [
              'submit_insurance_claims', 'approve_insurance', 'receive_insurance_payments',
            ].some(permission => permissions.has(permission));
            if (change.operation === 'create' && !hasDedicatedClaimWorkflow) {
              if (isNewLinkedTreatmentClaim(change.record)) continue;
              throw new Error('ثبت سند بیمه فقط همراه با درمان جدید و مرتبط یا با مجوز مستقل بیمه مجاز است.');
            }
            if (change.operation === 'update' && !hasDedicatedClaimWorkflow) {
              if (isUnchangedRedactedClaimProjection(change)) continue;
              throw new Error('برای ویرایش مستقل سند بیمه، مجوز مستقل لازم است.');
            }
          }
          if (hasFormOperationPermission(session, key, change.operation, change.record)) continue;
          if (key === 'claims' && treatmentOnlyClaimGrant) {
            throw new Error('برای ثبت یا ویرایش مستقل سند بیمه، مجوز مستقل لازم است.');
          }
          if (key === 'claims') {
            throw new Error('مجوز لازم برای تغییر بخش «claims» وجود ندارد.');
          }
          throw new Error('مجوز مستقل برای عملیات «' + change.operation + '» در بخش «' + key + '» وجود ندارد.');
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
    const existingPayments = activityPatchWrite
      ? JSON.stringify(activityRowChanges.payments.before)
      : store.getItem('payments');
    const incomingPayments = activityPatchWrite
      ? JSON.stringify(activityRowChanges.payments.after)
      : Object.prototype.hasOwnProperty.call(values, 'payments') ? values.payments : existingPayments;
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
      if (Object.prototype.hasOwnProperty.call(values, 'payments') || activityPatchWrite && values.activity_changes?.payments) {
        const payments = activityPatchWrite
          ? (values.activity_changes?.payments?.upsert || [])
          : typeof values.payments === 'string' ? JSON.parse(values.payments) : values.payments;
        const assignedPayments = payments.map(payment => {
          const assignedNumber = payment.installmentPaymentKind === 'downpayment'
            ? planNumberById.get(payment.installmentPlanId) : undefined;
          return assignedNumber === undefined ? payment : {
            ...payment,
            notes: 'پیش‌پرداخت طرح اقساط ' + assignedNumber,
          };
        });
        if (activityPatchWrite) {
          values = { ...values, activity_changes: {
            ...values.activity_changes,
            payments: { ...values.activity_changes.payments, upsert: assignedPayments },
          } };
          activityRowChanges.payments.after = assignedPayments;
        } else {
          values = { ...values, payments: assignedPayments };
        }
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
    if (installmentBalanceDeltas.size && !Object.prototype.hasOwnProperty.call(values, 'patients') && !patientPatchWrite) {
      throw new Error('به‌روزرسانی مانده اقساط باید همراه با پرونده بیمار ذخیره شود.');
    }
  } else if (Object.prototype.hasOwnProperty.call(values, 'installment_plans')) {
    const incoming = typeof values.installment_plans === 'string' ? values.installment_plans : JSON.stringify(values.installment_plans);
    const existingPlans = store.getItem('installment_plans');
    const existingPayments = activityPatchWrite
      ? JSON.stringify(activityRowChanges.payments.before)
      : store.getItem('payments');
    const incomingPayments = activityPatchWrite
      ? JSON.stringify(activityRowChanges.payments.after)
      : Object.prototype.hasOwnProperty.call(values, 'payments') ? values.payments : existingPayments;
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
    if (planNumberById.size &&
        (Object.prototype.hasOwnProperty.call(values, 'payments') || activityPatchWrite && values.activity_changes?.payments)) {
      const payments = activityPatchWrite
        ? (values.activity_changes?.payments?.upsert || [])
        : typeof values.payments === 'string' ? JSON.parse(values.payments) : values.payments;
      const assignedPayments = payments.map(payment => {
        const assignedNumber = payment.installmentPaymentKind === 'downpayment'
          ? planNumberById.get(payment.installmentPlanId) : undefined;
        return assignedNumber === undefined ? payment : {
          ...payment,
          notes: 'پیش‌پرداخت طرح اقساط ' + assignedNumber,
        };
      });
      if (activityPatchWrite) {
        values = { ...values, activity_changes: {
          ...values.activity_changes,
          payments: { ...values.activity_changes.payments, upsert: assignedPayments },
        } };
        activityRowChanges.payments.after = assignedPayments;
      } else {
        values = { ...values, payments: assignedPayments };
      }
    }
    values = { ...values, installment_plans: merged };
    installmentBalanceDeltas = getInstallmentBalanceDeltas(existingPlans, merged, deletedInstallmentDeltas);
    if (installmentBalanceDeltas.size && !Object.prototype.hasOwnProperty.call(values, 'patients') && !patientPatchWrite) {
      throw new Error('تغییر مانده اقساط باید همراه با پرونده بیمار در یک تراکنش ثبت شود.');
    }
  }
  if (restrictedInstallmentSession && (installmentBalanceDeltas.size || Object.prototype.hasOwnProperty.call(values, 'payments') || activityPatchWrite && Boolean(values.activity_changes?.payments))) {
    validateRestrictedInstallmentReceipts(
      activityPatchWrite ? JSON.stringify(activityRowChanges.payments.before) : store.getItem('payments'),
      restrictedInstallmentValidationPayments ?? (activityPatchWrite ? JSON.stringify(activityRowChanges.payments.after) : values.payments),
      restrictedInstallmentPaymentDeltas,
    );
  }

  if (Object.prototype.hasOwnProperty.call(values || {}, 'workday')) {
    const incoming = typeof values.workday === 'string' ? JSON.parse(values.workday) : values.workday;
    values = { ...values, workday: preserveWorkDaySnapshot(store, incoming, session) };
  }

  if (Object.prototype.hasOwnProperty.call(values, 'inventory') ||
      Object.prototype.hasOwnProperty.call(values, 'inventory_tx') ||
      inventoryTransactionPatchWrite) {
    const fullTransactionWrite = Object.prototype.hasOwnProperty.call(values, 'inventory_tx');
    const transactionRows = inventoryTransactionPatchWrite
      ? values.inventory_tx_changes.upsert
      : fullTransactionWrite ? parseIncomingRows(values.inventory_tx, 'گردش‌های انبار') : [];
    if (inventoryTransactionPatchWrite &&
        transactionRows.some(record => store.getClinicRecord('inventory_tx', record.id))) {
      throw new Error('شناسه گردش انبار قبلاً ثبت شده است؛ سوابق قبلی قابل بازنویسی نیستند.');
    }
    const inventoryResult = mergeInventoryUpdates(
      store.getItem('inventory'),
      values.inventory ?? store.getItem('inventory'),
      fullTransactionWrite ? store.getItem('inventory_tx') : '[]',
      JSON.stringify(transactionRows),
      session,
      store.getItem('users'),
      { partialTransactions: inventoryTransactionPatchWrite },
    );
    values = {
      ...values,
      inventory: inventoryResult.inventory,
      ...(inventoryTransactionPatchWrite
        ? { inventory_tx_changes: { upsert: JSON.parse(inventoryResult.inventoryTransactions) } }
        : fullTransactionWrite ? { inventory_tx: inventoryResult.inventoryTransactions } : {}),
    };
  }

  // Activity patches contain only changed rows. Let server-side mergers see all
  // authoritative rows so hidden, untouched history is preserved rather than
  // misclassified as deleted. This does not grant any additional write rights.
  const needsClaimTreatmentContext = Object.prototype.hasOwnProperty.call(values, 'claims') ||
    Object.prototype.hasOwnProperty.call(values, 'insurance_receipts') || insuranceReceiptPatchWrite;
  const claimLinkedTreatments = [];
  if (needsClaimTreatmentContext) {
    if (!activityPatchWrite) {
      const linkedById = new Map();
      for (const treatment of store.getTreatmentsForClaims()) {
        linkedById.set(treatment.id, treatment);
      }
      const submittedTreatmentRows = Object.prototype.hasOwnProperty.call(values, 'treatments')
        ? parseIncomingRows(values.treatments, 'درمان‌ها')
        : [];
      const submittedTreatmentById = new Map(submittedTreatmentRows.map(treatment => [treatment.id, treatment]));
      const collectLinkedTreatment = treatmentId => {
        if (typeof treatmentId !== 'string' || !treatmentId.trim()) return;
        const billing = submittedTreatmentById.get(treatmentId) ||
          linkedById.get(treatmentId) ||
          store.getClinicRecord('treatments', treatmentId);
        if (!billing) return;
        linkedById.set(billing.id, billing);
        if (typeof billing.parentTreatmentId !== 'string' || !billing.parentTreatmentId.trim()) return;
        const parent = submittedTreatmentById.get(billing.parentTreatmentId) ||
          linkedById.get(billing.parentTreatmentId) ||
          store.getClinicRecord('treatments', billing.parentTreatmentId);
        if (parent) linkedById.set(parent.id, parent);
      };
      if (Object.prototype.hasOwnProperty.call(values, 'claims')) {
        const submittedClaims = parseIncomingRows(values.claims, 'اسناد بیمه');
        for (const claim of submittedClaims) {
          if (!store.getClinicRecord('claims', claim.id)) collectLinkedTreatment(claim.treatmentId);
        }
      }
      if (Object.prototype.hasOwnProperty.call(values, 'insurance_receipts')) {
        const submittedReceipts = parseIncomingRows(values.insurance_receipts, 'رسیدهای بیمه');
        for (const receipt of submittedReceipts) {
          if (!store.getClinicRecord('insurance_receipts', receipt.id)) collectLinkedTreatment(receipt.treatmentId);
        }
      }
      if (insuranceReceiptPatchWrite) {
        for (const receipt of values.insurance_receipt_changes.upsert) collectLinkedTreatment(receipt.treatmentId);
      }
      claimLinkedTreatments.push(...linkedById.values());
    } else {
      const treatmentById = new Map();
      for (const treatment of activityRowChanges.treatments.after) treatmentById.set(treatment.id, treatment);
      const collectLinkedTreatment = treatmentId => {
        if (typeof treatmentId !== 'string' || !treatmentId.trim()) return;
        let billing = treatmentById.get(treatmentId) || store.getClinicRecord('treatments', treatmentId);
        if (!billing) return;
        treatmentById.set(billing.id, billing);
        if (typeof billing.parentTreatmentId === 'string' && billing.parentTreatmentId.trim()) {
          const parent = treatmentById.get(billing.parentTreatmentId) ||
            store.getClinicRecord('treatments', billing.parentTreatmentId);
          if (parent) treatmentById.set(parent.id, parent);
        }
      };
      if (Object.prototype.hasOwnProperty.call(values, 'claims')) {
        const submittedClaims = parseIncomingRows(values.claims, 'اسناد بیمه');
        for (const claim of submittedClaims) {
          if (!store.getClinicRecord('claims', claim.id)) collectLinkedTreatment(claim.treatmentId);
        }
      }
      if (Object.prototype.hasOwnProperty.call(values, 'insurance_receipts')) {
        const submittedReceipts = parseIncomingRows(values.insurance_receipts, 'رسیدهای بیمه');
        for (const receipt of submittedReceipts) {
          if (!store.getClinicRecord('insurance_receipts', receipt.id)) collectLinkedTreatment(receipt.treatmentId);
        }
      }
      if (insuranceReceiptPatchWrite) {
        for (const receipt of values.insurance_receipt_changes.upsert) collectLinkedTreatment(receipt.treatmentId);
      }
      claimLinkedTreatments.push(...treatmentById.values());
    }
  }

  // Normalize financial records in Main before trusting any matching patient-ledger update.
  const premergedFinancialKeys = new Set();
  for (const [key, merger] of [['treatments', mergeTreatments], ['payments', mergePayments], ['claims', mergeClaims]]) {
    if (!Object.prototype.hasOwnProperty.call(values, key)) continue;
    const incoming = typeof values[key] === 'string' ? values[key] : JSON.stringify(values[key]);
    const merged = key === 'treatments'
      ? merger(store.getItem(key), incoming, session, store.getItem('users'))
      : key === 'claims'
        ? merger(store.getItem(key), incoming, session, JSON.stringify(claimLinkedTreatments), store.getItem('users'))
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

  const changedClaimOldRows = Object.prototype.hasOwnProperty.call(values, 'claims')
    ? store.getItem('claims') : '[]';
  const changedClaimNextRows = Object.prototype.hasOwnProperty.call(values, 'claims')
    ? values.claims : '[]';
  const oldPlanRows = Object.prototype.hasOwnProperty.call(values, 'installment_plans')
    ? store.getItem('installment_plans')
    : JSON.stringify([...new Map(activityRowChanges.payments.before
        .map(payment => payment.installmentPlanId)
        .filter(Boolean)
        .map(id => [id, store.getClinicRecord('installment_plans', id)] )
        .filter(([, plan]) => Boolean(plan)).map(([id, plan]) => [id, plan])).values()]);
  const nextPlanRows = Object.prototype.hasOwnProperty.call(values, 'installment_plans')
    ? values.installment_plans : oldPlanRows;
  const hasBalanceAffectingChanges =
    ['treatments', 'payments', 'claims', 'installment_plans'].some(key =>
      Object.prototype.hasOwnProperty.call(values, key)) ||
    ['treatments', 'payments'].some(key =>
      activityRowChanges[key].before.length > 0 || activityRowChanges[key].after.length > 0);
  const patientBalanceDeltas = hasBalanceAffectingChanges
    ? calculatePatientBalanceDeltas(
        activityPatchWrite ? JSON.stringify(activityRowChanges.treatments.before) : store.getItem('treatments'),
        activityPatchWrite ? JSON.stringify(activityRowChanges.treatments.after) : values.treatments ?? store.getItem('treatments'),
        activityPatchWrite ? JSON.stringify(activityRowChanges.payments.before) : store.getItem('payments'),
        activityPatchWrite ? JSON.stringify(activityRowChanges.payments.after) : values.payments ?? store.getItem('payments'),
        changedClaimOldRows,
        changedClaimNextRows,
        oldPlanRows,
        nextPlanRows,
        session, getCurrentJalaliDateTehran(),
      )
    : new Map();
  if (patientBalanceDeltas.size && !Object.prototype.hasOwnProperty.call(values, 'patients') && !patientPatchWrite) {
    throw new Error('تغییر مانده بدهی باید همراه با سند مالی و پرونده بیمار در یک تراکنش ذخیره شود.');
  }

  if (patientPatchWrite) {
    const incomingRows = values.patient_changes.upsert;
    const incomingIds = incomingRows.map(record => record?.id).filter(id => typeof id === 'string');
    const existingRows = incomingIds.length ? store.getPatientsByIds(incomingIds) : [];
    const nextFileNumber = store.getMaximumPatientFileNumber() + 1;
    const merged = mergePatientUpdates(
      JSON.stringify(existingRows),
      JSON.stringify(incomingRows),
      session,
      installmentBalanceDeltas,
      patientBalanceDeltas,
      store.getItem('staff'),
      store.getItem('insurers'),
      {
        partialCollection: true,
        nextFileNumber,
        isNationalIdTaken: (nationalId, excludeRecordId) =>
          store.getPatientCreationMetadata(nationalId, excludeRecordId).duplicateNationalId,
      },
    );
    values = { ...values, patient_changes: { upsert: JSON.parse(merged) } };
  } else if (Object.prototype.hasOwnProperty.call(values, 'patients')) {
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
        const insurersForTariffValidation = values.insurers ?? store.getItem('insurers');
        mergedValue = merger(
          store.getItem(key),
          incoming,
          session,
          insurersForTariffValidation,
          '[]',
          (tariff, insurers) => store.hasTreatmentUsingTariff({
            ...tariff,
            insuranceName: insurers.find(insurer => insurer.id === tariff.insuranceId)?.name,
          }),
        );
      } else if (key === 'expenses') {
        mergedValue = merger(store.getItem(key), incoming, session,
          store.getItem('users'),
          values.options ?? store.getItem('options'),
          values.workday ?? store.getItem('workday'));
      } else if (key === 'insurance_receipts') {
        mergedValue = merger(store.getItem(key), incoming, session,
          values.claims ?? store.getItem('claims'),
          JSON.stringify(claimLinkedTreatments),
          store.getItem('users'),
          store.getItem('claims'),
          JSON.stringify(claimLinkedTreatments));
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
  if (auditPatchWrite) {
    const additions = appendSafeAuditUpdates(values.audit_changes.upsert, session, store.getItem('users'));
    values = { ...values, audit_changes: { upsert: additions } };
  }
  if (insuranceReceiptPatchWrite) {
    const submittedReceipts = values.insurance_receipt_changes.upsert;
    const claimIds = [...new Set(submittedReceipts.map(receipt => receipt.claimId))];
    if (claimIds.some(id => typeof id !== 'string' || !id.trim() || id.length > 128)) {
      throw new Error('شناسه مطالبه در رسیدهای وصول بیمه معتبر نیست.');
    }
    const claimsSource = Object.prototype.hasOwnProperty.call(values, 'claims')
      ? parseIncomingRows(values.claims, 'اسناد بیمه')
      : claimIds.map(id => store.getClinicRecord('claims', id)).filter(Boolean);
    const claimsById = new Map(claimsSource.map(claim => [claim.id, claim]));
    const claimRows = claimIds.map(id => claimsById.get(id)).filter(Boolean);
    if (claimRows.length !== claimIds.length) {
      throw new Error('مطالبه مرتبط با یکی از رسیدهای وصول بیمه در پایگاه داده پیدا نشد.');
    }
    for (const receipt of submittedReceipts) {
      if (store.getInsuranceReceiptById(receipt.id)) {
        throw new Error('شناسه رسید وصول بیمه قبلاً ثبت شده است؛ رسیدهای ثبت‌شده قابل ویرایش یا بازنویسی نیستند.');
      }
    }

    const linkedRows = store.getTreatmentsForClaims(claimIds);
    const linkedById = new Map(linkedRows.map(treatment => [treatment.id, treatment]));
    for (const treatment of claimLinkedTreatments) linkedById.set(treatment.id, treatment);
    const linkedTreatments = [...linkedById.values()];
    const normalizedReceipts = JSON.parse(mergeInsuranceReceipts(
      '[]',
      JSON.stringify(submittedReceipts),
      session,
      JSON.stringify(claimRows),
      JSON.stringify(linkedTreatments),
      store.getItem('users'),
      JSON.stringify(claimRows),
      JSON.stringify(linkedTreatments),
    ));

    const addedByClaim = new Map();
    for (const receipt of normalizedReceipts) {
      const next = (addedByClaim.get(receipt.claimId) || 0) + receipt.amount;
      if (!Number.isSafeInteger(next)) throw new Error('مجموع وصول جدید مطالبه بیمه از محدوده عددی امن خارج است.');
      addedByClaim.set(receipt.claimId, next);
    }
    for (const [claimId, addedAmount] of addedByClaim) {
      const claim = claimsById.get(claimId);
      if (!claim || claim.isClosed === true || claim.submissionStatus !== 'submitted' ||
          !Number.isSafeInteger(claim.acceptedAmount) || claim.acceptedAmount < 0 ||
          !Number.isSafeInteger(claim.rejectedAmount) || claim.rejectedAmount < 0) {
        throw new Error('مطالبه برای ثبت وصول معتبر یا در وضعیت ارسال‌شده و باز نیست.');
      }
      const rejectedReceivable = claim.isInsuranceOnly === true ||
        claim.managerDecision === undefined || claim.managerDecision === 'remain_receivable'
        ? claim.rejectedAmount : 0;
      const due = claim.acceptedAmount + rejectedReceivable;
      const alreadyReceived = store.getInsuranceReceiptTotalByClaim(claimId);
      if (!Number.isSafeInteger(due) || due < 0 ||
          !Number.isSafeInteger(alreadyReceived + addedAmount) ||
          alreadyReceived + addedAmount > due) {
        throw new Error('مجموع وصول ثبت‌شده و جدید از سقف مجاز مطالبه بیمه بیشتر است.');
      }
    }
    values = { ...values, insurance_receipt_changes: { upsert: normalizedReceipts } };
  }

  if (expensePatchWrite) {
    const submittedExpenses = values.expense_changes.upsert;
    for (const expense of submittedExpenses) {
      if (store.getClinicRecord('expenses', expense.id)) {
        throw new Error('شناسه هزینه قبلاً ثبت شده است؛ هزینه‌های ثبت‌شده قابل بازنویسی نیستند.');
      }
    }
    const legacyCommissionExpenses = [];
    const ordinaryExpenses = [];
    for (const expense of submittedExpenses) {
      const legacyMatch = typeof expense.id === 'string'
        ? /^exp_commission_(.+)$/.exec(expense.id)
        : null;
      if (!legacyMatch) {
        ordinaryExpenses.push(expense);
        continue;
      }
      const sourcePayment = store.getClinicRecord('doctor_commission_payments', legacyMatch[1]);
      if (!sourcePayment || !Number.isSafeInteger(sourcePayment.amount) || sourcePayment.amount <= 0) {
        throw new Error('سند تسویه قدیمی برای مهاجرت هزینه پیدا نشد.');
      }
      const expectedExpense = {
        id: 'exp_commission_' + sourcePayment.id,
        dateJalali: sourcePayment.paidAtJalali.split(' - ')[0] || getCurrentJalaliDateTehran(),
        category: 'تسویه کارانه پزشکان',
        amount: sourcePayment.amount,
        method: sourcePayment.method || 'روش پرداخت ثبت نشده (سوابق قدیمی)',
        description: 'پرداخت کارانه ' + sourcePayment.doctorName + ' برای دوره ' + sourcePayment.periodKey + ' (مهاجرت سوابق)',
        createdBy: sourcePayment.paidBy || 'سیستم',
      };
      if (JSON.stringify(expense) !== JSON.stringify(expectedExpense)) {
        throw new Error('هزینه مهاجرتی با سند تسویه اصلی مطابقت ندارد.');
      }
      if (session.role !== 'manager' &&
          !['settle_doctors', 'create_payroll_payments'].some(permission => (session.permissions || []).includes(permission))) {
        throw new Error('مجوز مهاجرت سند تسویه قدیمی به دفتر هزینه وجود ندارد.');
      }
      legacyCommissionExpenses.push(expectedExpense);
    }

    let normalizedExpenses = [...legacyCommissionExpenses];
    if (ordinaryExpenses.length) {
      const normalizedOrdinary = JSON.parse(mergeExpenses(
        '[]',
        JSON.stringify(ordinaryExpenses),
        session,
        store.getItem('users'),
        values.options ?? store.getItem('options'),
        values.workday ?? store.getItem('workday'),
        getCurrentJalaliDateTehran(),
      ));
      normalizedExpenses.push(...normalizedOrdinary);
    }
    values = { ...values, expense_changes: { upsert: normalizedExpenses } };
  }

  if (Object.prototype.hasOwnProperty.call(values, 'insurance_receipts')) {
    validateInsuranceClaimReceipts(
      values.claims ?? store.getItem('claims'),
      values.insurance_receipts,
      JSON.stringify(claimLinkedTreatments),
      {
        receiptsRaw: store.getItem('insurance_receipts'),
        claimsRaw: store.getItem('claims'),
        treatmentsRaw: JSON.stringify(claimLinkedTreatments),
      },
    );
  } else if (Object.prototype.hasOwnProperty.call(values, 'claims')) {
    // Claim ceiling edits are checked against one SQL group aggregate, not by
    // hydrating the complete append-only insurance receipt ledger.
    const totals = new Map(
      store.getInsuranceClaimAccountingSummary().receiptTotalsByClaim.map(row => [row.claimId, row.received]),
    );
    const nextClaims = parseIncomingRows(values.claims, 'اسناد بیمه');
    for (const claim of nextClaims) {
      const previous = store.getClinicRecord('claims', claim.id);
      const dueFieldsChanged = !previous ||
        previous.acceptedAmount !== claim.acceptedAmount ||
        previous.rejectedAmount !== claim.rejectedAmount ||
        previous.managerDecision !== claim.managerDecision ||
        previous.isInsuranceOnly !== claim.isInsuranceOnly;
      if (!dueFieldsChanged) continue;
      const accepted = Number.isSafeInteger(claim.acceptedAmount) && claim.acceptedAmount >= 0 ? claim.acceptedAmount : 0;
      const rejected = Number.isSafeInteger(claim.rejectedAmount) && claim.rejectedAmount >= 0 ? claim.rejectedAmount : 0;
      const due = accepted + (claim.isInsuranceOnly === true ||
        claim.managerDecision === undefined || claim.managerDecision === 'remain_receivable' ? rejected : 0);
      const received = totals.get(claim.id) || 0;
      if (!Number.isSafeInteger(due) || due < 0 || received > due) {
        throw new Error('وصول ثبت‌شده بیمه نمی‌تواند از سقف جدید مطالبه بیشتر باشد.');
      }
    }
  }
  const previousFinancialState = {};
  const nextFinancialState = {};
  for (const key of ['payments', 'claims', 'insurance_receipts', 'installment_plans',
    'expenses', 'doctor_commission_payments', 'doctor_payroll_payments', 'staff']) {
    if (activityPatchWrite && key === 'payments') {
      previousFinancialState[key] = JSON.stringify(activityRowChanges.payments.before);
      nextFinancialState[key] = JSON.stringify(activityRowChanges.payments.after);
    } else if (insuranceReceiptPatchWrite && key === 'insurance_receipts') {
      previousFinancialState[key] = '[]';
      nextFinancialState[key] = JSON.stringify(values.insurance_receipt_changes.upsert);
    } else if (expensePatchWrite && key === 'expenses') {
      previousFinancialState[key] = '[]';
      nextFinancialState[key] = JSON.stringify(values.expense_changes.upsert);
    } else if (Object.prototype.hasOwnProperty.call(values, key)) {
      previousFinancialState[key] = store.getItem(key);
      nextFinancialState[key] = values[key];
    }
  }
  const generatedFinancialEvents = Object.keys(previousFinancialState).length
    ? createFinancialAuditEvents(previousFinancialState, nextFinancialState, session, store.getItem('users'))
    : [];
  const generatedTreatmentEvents = activityPatchWrite
    ? createTreatmentFinancialAuditEvents(
        JSON.stringify(activityRowChanges.treatments.before),
        JSON.stringify(activityRowChanges.treatments.after),
        session, store.getItem('users'),
      )
    : Object.prototype.hasOwnProperty.call(values, 'treatments')
      ? createTreatmentFinancialAuditEvents(
          store.getItem('treatments'), values.treatments, session, store.getItem('users'),
        )
      : [];
  if (generatedFinancialEvents.length || generatedTreatmentEvents.length) {
    const generatedEvents = [...generatedFinancialEvents, ...generatedTreatmentEvents];
    if (Object.prototype.hasOwnProperty.call(values, 'audit')) {
      const currentAudit = auditRecords || JSON.parse(values.audit || '[]');
      values = { ...values, audit: JSON.stringify([...generatedEvents, ...currentAudit]) };
    } else {
      values = { ...values, audit_changes: { upsert: [...generatedEvents, ...(values.audit_changes?.upsert || [])] } };
    }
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

module.exports = { createClinicStorageSetManyHandler, createClinicStorageSetManyIpcHandler, assertActivityCollectionUsesPatch };
