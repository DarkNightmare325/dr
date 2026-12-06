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

function sumSafeIntegerAmounts(values) {
  let total = 0;
  for (const value of values) {
    if (!Number.isSafeInteger(value) || value < 0) return null;
    total += value;
    if (!Number.isSafeInteger(total)) return null;
  }
  return total;
}
function sanitizePatientList(raw, session, paymentsRaw, today = getCurrentJalaliDateTehran(), treatmentsRaw) {
  const patients = parsePatientArray(raw, 'فهرست بیماران ذخیره‌شده');
  const permissions = new Set(session?.permissions || []);
  const manager = session?.role === 'manager';
  const canViewPatients = manager || permissions.has('view_patients') || permissions.has('edit_patients');
  const canViewAppointments = manager || ['view_appointments', 'create_appointments', 'edit_appointments', 'cancel_appointments', 'delete_appointments', 'approve_appointments']
    .some(permission => permissions.has(permission));
  const canViewNationalId = manager || permissions.has('view_national_id');
  const canViewInsurance = manager || permissions.has('view_insurance');
  const canSubmitInsuranceClaims = manager || permissions.has('submit_insurance_claims');
  const canViewReferralLetters = manager || permissions.has('view_referral_letters');
  const canManageReferralLetters = manager || ['create_referral_letters', 'edit_referral_letters', 'delete_referral_letters']
    .some(permission => permissions.has(permission));
  const canAccessReferralLetters = canViewReferralLetters || canManageReferralLetters;
  const canViewTreatmentReferralLimits = manager || permissions.has('create_treatments') || permissions.has('edit_treatments');
  const canViewTreatments = manager || permissions.has('view_treatments') || permissions.has('view_all_treatments');
  const canViewTreatmentSafetyInfo = manager || permissions.has('view_patient_medical_history') || permissions.has('edit_patient_medical_history');
  const canViewDentalChart = manager || permissions.has('view_dental_chart');
  const canViewFinancialBalance = manager || permissions.has('view_financial_balance');
  const canViewPaymentBalance = manager || permissions.has('view_patient_payment_balance');
  const canViewPatientContext = manager || permissions.has('view_patients') || permissions.has('edit_patients');
  const canSelectPatientForPaymentAction = !canViewPatientContext &&
    permissions.has('access_payments_page') &&
    (permissions.has('edit_payments') || permissions.has('delete_payments'));
  if (canSelectPatientForPaymentAction) {
    const paymentRows = paymentsRaw == null ? [] : parseRecordArray(paymentsRaw, 'فهرست پرداخت‌ها برای دسترسی عملیاتی');
    const paymentFileNumbers = new Set(paymentRows
      .filter(payment => normalizeJalaliDate(payment.dateJalali) === today && Number.isSafeInteger(payment.fileNumber))
      .map(payment => payment.fileNumber));
    return JSON.stringify(patients.filter(patient => paymentFileNumbers.has(patient.fileNumber)).map(patient => ({
      id: patient.id,
      fileNumber: patient.fileNumber,
      firstName: patient.firstName,
      lastName: patient.lastName,
      isActive: patient.isActive !== false,
      balance: 0,
      installmentBalance: 0,
    })));
  }
  const canSelectPatientForDeletion = !canViewPatientContext &&
    permissions.has('access_patients_page') && permissions.has('delete_patients');
  if (canSelectPatientForDeletion) {
    return JSON.stringify(patients.filter(patient => patient.isActive !== false).map(patient => ({
      id: patient.id,
      fileNumber: patient.fileNumber,
      firstName: patient.firstName,
      lastName: patient.lastName,
      isActive: true,
    })));
  }
  const canSelectPatientForTreatment = !canViewPatientContext &&
    permissions.has('access_treatments_page') &&
    (['create_treatments', 'edit_treatments', 'delete_treatments'].some(permission => permissions.has(permission)) ||
      (permissions.has('edit_treatment_financials') && canViewFinancialBalance));
  if (canSelectPatientForTreatment) {
    const canCreateTreatment = permissions.has('create_treatments');
    const operationOnlyTreatmentUser = !canCreateTreatment;
    const treatmentRows = treatmentsRaw == null ? [] : parseRecordArray(treatmentsRaw, 'درمان‌های مرتبط با دسترسی عملیاتی');
    const treatmentFileNumbers = new Set(treatmentRows
      .filter(treatment => normalizeJalaliDate(treatment.dateJalali) === today &&
        treatment.isHiddenFromReception !== true && treatment.isInsuranceOnly !== true &&
        treatment.serviceRole !== 'insurance_claim')
      .map(treatment => treatment.fileNumber));
    // Creation users need a selector for any active patient. Edit/delete-only
    // users receive only patients attached to today's ordinary treatment rows.
    const eligiblePatients = patients.filter(patient => patient.isActive !== false &&
      (!operationOnlyTreatmentUser || treatmentFileNumbers.has(patient.fileNumber)));
    // Expose only identity, primary-doctor routing, and latest referral terms;
    // never expose contact, national ID, medical history or insurance numbers.
    return JSON.stringify(eligiblePatients.map(patient => ({
      id: patient.id,
      fileNumber: patient.fileNumber,
      firstName: patient.firstName,
      lastName: patient.lastName,
      primaryDoctorId: patient.primaryDoctorId,
      primaryDoctorName: patient.primaryDoctorName,
      isActive: true,
      ...(canViewFinancialBalance ? { balance: patient.balance } : {}),
      referralLetters: canViewTreatmentReferralLimits && Array.isArray(patient.referralLetters) && patient.referralLetters.length
        ? [{
            id: patient.referralLetters[patient.referralLetters.length - 1].id,
            insurerId: patient.referralLetters[patient.referralLetters.length - 1].insurerId,
            insurerName: patient.referralLetters[patient.referralLetters.length - 1].insurerName,
            number: patient.referralLetters[patient.referralLetters.length - 1].number,
            dateJalali: patient.referralLetters[patient.referralLetters.length - 1].dateJalali,
            franchisePercent: patient.referralLetters[patient.referralLetters.length - 1].franchisePercent,
            insuranceCapAmount: patient.referralLetters[patient.referralLetters.length - 1].insuranceCapAmount,
          }]
        : undefined,
    })));
  }
  if (!canViewPatientContext && permissions.has('create_patients')) {
    // A creator needs file-number history only. No names, contact, IDs, balances,
    // insurance data or clinical details are sent for existing patients.
    return JSON.stringify(patients.map(patient => ({
      id: patient.id,
      fileNumber: patient.fileNumber,
      isActive: patient.isActive !== false,
    })));
  }
  const canOpenPatientRecord = manager ||
    (permissions.has('access_patients_page') &&
      (permissions.has('open_patient_record') || permissions.has('edit_patients')));
  if (!canViewPatientContext && canOpenPatientRecord) {
    // Opening an individual record for a granted subform does not grant
    // general patient-data viewing. Only explicitly authorized fields are returned.
    return JSON.stringify(patients.map(patient => ({
      id: patient.id,
      fileNumber: patient.fileNumber,
      firstName: patient.firstName,
      lastName: patient.lastName,
      isActive: patient.isActive !== false,
      ...(canViewNationalId ? { nationalId: patient.nationalId } : {}),
      ...(canViewTreatmentSafetyInfo ? {
        drugAllergies: patient.drugAllergies,
        chronicDiseases: patient.chronicDiseases,
        currentMedications: patient.currentMedications,
        imagingHandedToReception: patient.imagingHandedToReception,
      } : {}),
      ...(canViewDentalChart ? { dentalChart: patient.dentalChart } : {}),
      ...(canAccessReferralLetters
        ? { referralLetters: patient.referralLetters }
        : canSubmitInsuranceClaims && Array.isArray(patient.referralLetters)
          ? { referralLetters: patient.referralLetters.map(letter => ({
              id: letter.id,
              preOpPhotoReceived: letter.preOpPhotoReceived,
              postOpPhotoReceived: letter.postOpPhotoReceived,
              cbctPhotoReceived: letter.cbctPhotoReceived,
            })) }
          : {}),
      ...(canViewInsurance ? {
        insuranceType: patient.insuranceType,
        insuranceNumber: patient.insuranceNumber,
        insuranceExpiry: patient.insuranceExpiry,
      } : {}),
      balance: canViewFinancialBalance || canViewPaymentBalance ? patient.balance : 0,
      installmentBalance: canViewFinancialBalance ? patient.installmentBalance : 0,
      ...(canViewTreatments ? { notes: patient.notes } : {}),
    })));
  }
  if (!canViewPatientContext) return JSON.stringify([]);
  if (!canOpenPatientRecord) {
    return JSON.stringify(patients.map(patient => ({
      id: patient.id,
      fileNumber: patient.fileNumber,
      nationalId: '',
      firstName: patient.firstName,
      lastName: patient.lastName,
      mobile: patient.mobile || '',
      primaryDoctorName: patient.primaryDoctorName,
      lastVisitJalali: patient.lastVisitJalali || '',
      isActive: patient.isActive !== false,
    })));
  }

  // Renderer-side filtering is not a security boundary: redact sensitive patient
  // fields here, before the Main Process sends records across the IPC bridge.
  return JSON.stringify(patients.map(patient => ({
    ...patient,
    ...(canViewDentalChart ? {} : { dentalChart: undefined }),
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
    referralLetters: canViewReferralLetters || canManageReferralLetters
      ? patient.referralLetters
      : canSubmitInsuranceClaims && Array.isArray(patient.referralLetters)
        ? patient.referralLetters.map(letter => ({
            id: letter.id,
            preOpPhotoReceived: letter.preOpPhotoReceived,
            postOpPhotoReceived: letter.postOpPhotoReceived,
            cbctPhotoReceived: letter.cbctPhotoReceived,
          }))
        : canViewTreatmentReferralLimits && Array.isArray(patient.referralLetters)
          ? patient.referralLetters.map(letter => ({
              id: letter.id,
              insurerId: letter.insurerId,
              insurerName: letter.insurerName,
              number: letter.number,
              dateJalali: letter.dateJalali,
              franchisePercent: letter.franchisePercent,
              insuranceCapAmount: letter.insuranceCapAmount,
              createdAtJalali: letter.createdAtJalali,
            }))
          : undefined,
    drugAllergies: canViewTreatmentSafetyInfo ? patient.drugAllergies : undefined,
    chronicDiseases: canViewTreatmentSafetyInfo ? patient.chronicDiseases : undefined,
    currentMedications: canViewTreatmentSafetyInfo ? patient.currentMedications : undefined,
    imagingHandedToReception: canViewTreatmentSafetyInfo ? patient.imagingHandedToReception : false,
    notes: canViewTreatments ? patient.notes : undefined,
    balance: canViewFinancialBalance || canViewPaymentBalance ? patient.balance : 0,
    installmentBalance: manager
      ? patient.installmentBalance
      : canViewFinancialBalance || canViewPaymentBalance
        ? (patient.installmentBalance ?? 0)
        : 0,
  })));
}


function mergeInstallmentPlanUpdates(existingRaw, incomingRaw, session, usersRaw, patientsRaw, now = new Date(), deletedInstallmentReceiptDeltas = new Map()) {
  const existing = parseRecordArray(existingRaw, 'طرح‌های اقساط ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'طرح‌های اقساط ارسالی');
  const before = recordMap(existing, 'طرح قسط');
  const after = recordMap(incoming, 'طرح قسط');
  const patients = parsePatientArray(patientsRaw, 'پرونده‌های مرتبط با طرح اقساط');
  const patientsByFile = new Map(patients.map(patient => [patient.fileNumber, patient]));
  const users = parseRecordArray(usersRaw, 'حساب‌های کاربری ذخیره‌شده');
  const actor = users.find(user => user.id === session.userId && user.isActive === true);
  const manager = session.role === 'manager';
  const permissions = new Set(session.permissions || []);
  const newRows = incoming.filter(plan => !before.has(plan.id)).sort((a, b) => a.planNumber - b.planNumber);
  let expectedPlanNumber = existing.reduce((maximum, plan) =>
    Number.isSafeInteger(plan.planNumber) ? Math.max(maximum, plan.planNumber) : maximum, 200);

  const validInitialPlan = (plan, patient) => {
    if (!plan || typeof plan !== 'object' || Array.isArray(plan) ||
        typeof plan.id !== 'string' || !plan.id.trim() || plan.id.length > 128 ||
        !Number.isSafeInteger(plan.planNumber) || plan.planNumber <= 0 ||
        !Number.isSafeInteger(plan.fileNumber) || plan.fileNumber <= 0 ||
        !patient || patient.isActive === false ||
        !Number.isSafeInteger(plan.totalAmount) || plan.totalAmount <= 0 ||
        !Number.isSafeInteger(plan.downpayment) || plan.downpayment < 0 || plan.downpayment >= plan.totalAmount ||
        !Number.isSafeInteger(plan.installmentCount) || plan.installmentCount < 2 || plan.installmentCount > 20 ||
        !isValidMainJalaliDate(plan.firstDueDateJalali) ||
        plan.status !== 'active' || plan.balanceTransferred !== true ||
        !Array.isArray(plan.installments) || plan.installments.length !== plan.installmentCount ||
        (plan.notes !== undefined && (typeof plan.notes !== 'string' || plan.notes.length > 1000))) return false;
    const ids = new Set();
    const indexes = new Set();
    let total = 0;
    for (const item of plan.installments) {
      if (!item || typeof item !== 'object' || Array.isArray(item) ||
          typeof item.id !== 'string' || !item.id.trim() || item.id.length > 128 || ids.has(item.id) ||
          !Number.isSafeInteger(item.installmentIndex) || item.installmentIndex < 1 ||
          item.installmentIndex > plan.installmentCount || indexes.has(item.installmentIndex) ||
          !Number.isSafeInteger(item.amount) || item.amount <= 0 ||
          item.paidAmount !== 0 || item.status !== 'unpaid' || item.paidDateJalali !== undefined ||
          !isValidMainJalaliDate(item.dueDateJalali)) return false;
      ids.add(item.id);
      indexes.add(item.installmentIndex);
      total += item.amount;
      if (!Number.isSafeInteger(total)) return false;
    }
    if (indexes.size !== plan.installmentCount || total !== plan.totalAmount - plan.downpayment) return false;
    const ordered = [...plan.installments].sort((a, b) => a.installmentIndex - b.installmentIndex);
    if (normalizeJalaliDate(ordered[0].dueDateJalali) !== normalizeJalaliDate(plan.firstDueDateJalali) ||
        ordered.some((item, index) => index > 0 &&
          normalizeJalaliDate(item.dueDateJalali) <= normalizeJalaliDate(ordered[index - 1].dueDateJalali))) return false;
    if (patient.balance !== undefined &&
        (!Number.isSafeInteger(patient.balance) || patient.balance < plan.totalAmount)) return false;
    return true;
  };

  const accepted = new Map();
  const allocatedPlanTotalsByFile = new Map();
  for (const plan of newRows) {
    expectedPlanNumber += 1;
    if (!Number.isSafeInteger(expectedPlanNumber)) {
      throw new Error('شماره طرح اقساط از محدوده عددی مجاز خارج شده است.');
    }
    const patient = patientsByFile.get(plan.fileNumber);
    if (!manager && !permissions.has('create_installment_plans') && !permissions.has('manage_installments')) {
      throw new Error('برای ایجاد طرح اقساط مجوز مستقل لازم است.');
    }
    if (!validInitialPlan(plan, patient)) {
      throw new Error('مبلغ، پیش‌پرداخت، تعداد، سررسید یا ساختار اولیه طرح اقساط معتبر نیست.');
    }
    const allocatedTotal = (allocatedPlanTotalsByFile.get(plan.fileNumber) || 0) + plan.totalAmount;
    if (!Number.isSafeInteger(allocatedTotal) || allocatedTotal > patient.balance) {
      throw new Error('مجموع طرح‌های جدید از مانده بدهی پرونده بیمار بیشتر است.');
    }
    allocatedPlanTotalsByFile.set(plan.fileNumber, allocatedTotal);
    if (!actor) throw new Error('حساب ثبت‌کننده ایجاد طرح اقساط معتبر نیست.');
    accepted.set(plan.id, {
      ...plan,
      planNumber: expectedPlanNumber,
      patientName: [patient.firstName, patient.lastName].filter(Boolean).join(' '),
      createdBy: actor.fullName,
      createdAtJalali: getCurrentJalaliDateTehran(now),
    });
  }

  const normalized = incoming.map(plan => {
    const previous = before.get(plan.id);
    if (!previous) return accepted.get(plan.id);
    const changedFields = [...new Set([...Object.keys(previous), ...Object.keys(plan)])].filter(field =>
      JSON.stringify(stable(previous[field])) !== JSON.stringify(stable(plan[field]))
    );
    if (!changedFields.length) return previous;
    if (previous.fileNumber !== plan.fileNumber) throw new Error('انتقال طرح اقساط به پرونده دیگر مجاز نیست.');
    const hasReceiptDeletion = [...deletedInstallmentReceiptDeltas.keys()].some(key => JSON.parse(key)[0] === previous.id);
    if (previous.status === 'voided' || (previous.status === 'completed' && !hasReceiptDeletion)) throw new Error('طرح بسته‌شده یا تکمیل‌شده قابل تغییر مجدد نیست.');
    const mutable = new Set(['status', 'installments']);
    if (changedFields.some(field => !mutable.has(field))) {
      throw new Error('مشخصات و مبالغ پایه طرح اقساط پس از ثبت قابل تغییر نیست.');
    }
    if (plan.status === 'voided') {
      if (!manager && !permissions.has('void_installment_plans') && !permissions.has('manage_installments')) {
        throw new Error('برای لغو طرح اقساط مجوز مستقل لازم است.');
      }
      if (changedFields.some(field => field !== 'status') ||
          JSON.stringify(stable(previous.installments)) !== JSON.stringify(stable(plan.installments))) {
        throw new Error('لغو طرح فقط با حفظ کامل سوابق اقساط مجاز است.');
      }
      const outstanding = (previous.installments || []).reduce((sum, item) => {
        if (!Number.isSafeInteger(item.amount) || !Number.isSafeInteger(item.paidAmount) ||
            item.paidAmount < 0 || item.paidAmount > item.amount) return NaN;
        return sum + item.amount - item.paidAmount;
      }, 0);
      if (!Number.isSafeInteger(outstanding) || outstanding <= 0) {
        throw new Error('لغو طرح فقط در صورت وجود مانده معتبر امکان‌پذیر است.');
      }
      return { ...previous, status: 'voided' };
    }
    if (plan.status !== 'active' && plan.status !== 'completed') {
      throw new Error('وضعیت طرح اقساط معتبر نیست.');
    }
    if (!Array.isArray(plan.installments) || plan.installments.length !== previous.installments.length) {
      throw new Error('حذف یا افزودن قسط به طرح ثبت‌شده مجاز نیست.');
    }
    const oldItems = recordMap(previous.installments || [], 'قسط');
    const nextItems = recordMap(plan.installments, 'قسط');
    if (nextItems.size !== oldItems.size) throw new Error('تغییر تعداد اقساط ثبت‌شده مجاز نیست.');
    let paymentChanged = false;
    const mergedItems = [];
    for (const oldItem of previous.installments || []) {
      const nextItem = nextItems.get(oldItem.id);
      if (!nextItem) throw new Error('حذف قسط از طرح ثبت‌شده مجاز نیست.');
      if (oldItem.installmentIndex !== nextItem.installmentIndex ||
          oldItem.dueDateJalali !== nextItem.dueDateJalali || oldItem.amount !== nextItem.amount) {
        throw new Error('شناسه، سررسید و مبلغ پایه قسط پس از ثبت قابل تغییر نیست.');
      }
      if (!Number.isSafeInteger(oldItem.amount) || oldItem.amount <= 0 ||
          !Number.isSafeInteger(oldItem.paidAmount) || oldItem.paidAmount < 0 || oldItem.paidAmount > oldItem.amount ||
          !Number.isSafeInteger(nextItem.paidAmount) || nextItem.paidAmount < 0 || nextItem.paidAmount > oldItem.amount) {
        throw new Error('مبلغ پرداخت‌شده قسط خارج از محدوده مجاز است.');
      }
      const paymentDelta = nextItem.paidAmount - oldItem.paidAmount;
      const installmentKey = JSON.stringify([plan.id, oldItem.id]);
      if (paymentDelta < 0) {
        const deletion = deletedInstallmentReceiptDeltas.get(installmentKey);
        if (!deletion || deletion.fileNumber !== plan.fileNumber || deletion.amount !== -paymentDelta || (!manager && !permissions.has('delete_payments'))) throw new Error('کاهش مبلغ پرداخت‌شده فقط در برابر حذف رسید معتبر همان قسط و با مجوز حذف پرداخت مجاز است.');
      }
      const allowedItemFields = new Set(['paidAmount', 'status', 'paidDateJalali']);
      const unexpectedItemChange = [...new Set([...Object.keys(oldItem), ...Object.keys(nextItem)])].some(field => !allowedItemFields.has(field) && JSON.stringify(stable(oldItem[field])) !== JSON.stringify(stable(nextItem[field])));
      if (unexpectedItemChange || (paymentDelta === 0 && JSON.stringify(stable(oldItem)) !== JSON.stringify(stable(nextItem)))) throw new Error('تغییر وضعیت یا تاریخ قسط بدون دریافت یا حذف رسید معتبر مجاز نیست.');
      if (paymentDelta > 0) paymentChanged = true;
      const status = nextItem.paidAmount === oldItem.amount ? 'paid' : nextItem.paidAmount > 0 ? 'partial' : 'unpaid';
      if (nextItem.status !== status) throw new Error('وضعیت قسط با مبلغ پرداخت‌شده آن مطابقت ندارد.');
      const paidDateJalali = paymentDelta > 0 ? getCurrentJalaliDateTehran(now) : nextItem.paidAmount > 0 ? (oldItem.paidDateJalali || nextItem.paidDateJalali) : undefined;
      mergedItems.push({ ...oldItem, paidAmount: nextItem.paidAmount, status, ...(paidDateJalali ? { paidDateJalali } : { paidDateJalali: undefined }) });
    }
    if (paymentChanged && !manager && !permissions.has('pay_installments') &&
        !permissions.has('manage_installments_restricted') && !permissions.has('manage_installments')) {
      throw new Error('برای ثبت پرداخت قسط مجوز مستقل لازم است.');
    }
    const allPaid = mergedItems.every(item => item.paidAmount === item.amount);
    const expectedStatus = allPaid ? 'completed' : 'active';
    if (plan.status !== expectedStatus) throw new Error('وضعیت طرح باید از وضعیت واقعی اقساط محاسبه شود.');
    return { ...previous, installments: mergedItems, status: expectedStatus };
  });

  const canSeeAllPlans = manager || permissions.has('manage_installments') || permissions.has('view_all_installments');
  for (const [id, previous] of before) {
    if (after.has(id)) continue;
    if (canSeeAllPlans) throw new Error('حذف فیزیکی طرح اقساط مجاز نیست؛ طرح باید با سابقه ابطال شود.');
    // A create-only account never receives the clinic-wide plan collection. Preserve every hidden row.
    normalized.push(previous);
  }
  return JSON.stringify(normalized);
}

function getInstallmentBalanceDeltas(existingRaw, incomingRaw, deletedInstallmentReceiptDeltas = new Map()) {
  const existing = parseRecordArray(existingRaw, 'طرح‌های اقساط ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'طرح‌های اقساط ارسالی');
  const before = recordMap(existing, 'طرح قسط');
  const deltas = new Map();
  const add = (fileNumber, delta) => {
    if (!Number.isSafeInteger(fileNumber) || fileNumber <= 0 || !Number.isSafeInteger(delta)) {
      throw new Error('تغییر مانده اقساط برای اتصال به پرونده معتبر نیست.');
    }
    const next = (deltas.get(fileNumber) || 0) + delta;
    if (!Number.isSafeInteger(next)) throw new Error('تغییر مجموع مانده اقساط از محدوده عددی مجاز خارج است.');
    if (next) deltas.set(fileNumber, next);
    else deltas.delete(fileNumber);
  };
  for (const plan of incoming) {
    const previous = before.get(plan.id);
    if (!previous) {
      if (plan.balanceTransferred === true) add(plan.fileNumber, -(plan.totalAmount - plan.downpayment));
      continue;
    }
    if (previous.status !== 'voided' && plan.status === 'voided' && previous.balanceTransferred === true) {
      const outstanding = (previous.installments || []).reduce((sum, item) => sum + item.amount - item.paidAmount, 0);
      add(plan.fileNumber, outstanding);
      continue;
    }
    const oldItems = recordMap(previous.installments || [], 'قسط');
    for (const item of plan.installments || []) {
      const oldItem = oldItems.get(item.id);
      const paidDelta = item.paidAmount - (oldItem?.paidAmount || 0);
      if (paidDelta < 0) {
        const deletion = deletedInstallmentReceiptDeltas.get(JSON.stringify([plan.id, item.id]));
        if (!deletion || deletion.fileNumber !== plan.fileNumber || deletion.amount !== -paidDelta) throw new Error('افزایش مانده اقساط فقط در برابر حذف رسید معتبر همان قسط مجاز است.');
        add(plan.fileNumber, paidDelta);
      } else if (paidDelta > 0) add(plan.fileNumber, paidDelta);
    }
  }
  return deltas;
}

function calculatePatientBalanceDeltas(
  existingTreatmentsRaw, nextTreatmentsRaw,
  existingPaymentsRaw, nextPaymentsRaw,
  existingClaimsRaw, nextClaimsRaw,
  existingPlansRaw, nextPlansRaw,
  session = { role: 'manager', permissions: [] },
  today = getCurrentJalaliDateTehran(),
) {
  const deltas = new Map();
  const add = (fileNumber, delta) => {
    if (!Number.isSafeInteger(fileNumber) || fileNumber <= 0 || !Number.isSafeInteger(delta)) {
      throw new Error('اطلاعات ارتباط عملیات مالی با پرونده بیمار معتبر نیست.');
    }
    if (delta === 0) return;
    const next = (deltas.get(fileNumber) || 0) + delta;
    if (!Number.isSafeInteger(next)) throw new Error('مجموع تغییرات مانده بیمار از محدوده عددی مجاز خارج است.');
    if (next === 0) deltas.delete(fileNumber);
    else deltas.set(fileNumber, next);
  };
  const oldTreatments = parseRecordArray(existingTreatmentsRaw, 'درمان‌های ذخیره‌شده');
  const newTreatments = parseRecordArray(nextTreatmentsRaw, 'درمان‌های ارسالی');
  const oldTreatmentMap = recordMap(oldTreatments, 'درمان');
  const newTreatmentMap = recordMap(newTreatments, 'درمان');
  for (const [id, next] of newTreatmentMap) {
    const previous = oldTreatmentMap.get(id);
    if (previous && previous.fileNumber !== next.fileNumber) {
      throw new Error('انتقال سابقه درمان به پرونده دیگر مجاز نیست.');
    }
    const previousAmount = previous && previous.serviceRole !== 'insurance_claim'
      ? (previous.netPayable ?? previous.patientShare ?? 0) : 0;
    const nextAmount = next.serviceRole !== 'insurance_claim'
      ? (next.netPayable ?? next.patientShare ?? 0) : 0;
    if (!Number.isSafeInteger(previousAmount) || previousAmount < 0 ||
        !Number.isSafeInteger(nextAmount) || nextAmount < 0) {
      throw new Error('مبلغ درمان برای محاسبه مانده بیمار معتبر نیست.');
    }
    if (nextAmount !== previousAmount) add(next.fileNumber, nextAmount - previousAmount);
  }
  for (const [id, previous] of oldTreatmentMap) {
    if (newTreatmentMap.has(id) || previous.serviceRole === 'insurance_claim') continue;
    const removedAmount = previous.netPayable ?? previous.patientShare ?? 0;
    if (!Number.isSafeInteger(removedAmount) || removedAmount < 0) {
      throw new Error('مبلغ درمان حذف‌شده برای محاسبه مانده بیمار معتبر نیست.');
    }
    add(previous.fileNumber, -removedAmount);
  }

  const oldPlans = parseRecordArray(existingPlansRaw, 'طرح‌های اقساط ذخیره‌شده');
  const newPlans = parseRecordArray(nextPlansRaw, 'طرح‌های اقساط ارسالی');
  const oldPlanMap = recordMap(oldPlans, 'طرح قسط');
  const newPlanMap = recordMap(newPlans, 'طرح قسط');
  const deletedInstallmentReceiptDeltas = getDeletedInstallmentReceiptDeltas(existingPaymentsRaw, nextPaymentsRaw, session, null, today, existingPlansRaw, nextPlansRaw);
  const installmentPaidDeltas = new Map();

  for (const plan of newPlans) {
    const previous = oldPlanMap.get(plan.id);
    if (previous && previous.fileNumber !== plan.fileNumber) {
      throw new Error('انتقال طرح اقساط به پرونده دیگر مجاز نیست.');
    }
    const previousItems = recordMap(previous?.installments || [], 'قسط');
    const nextItems = recordMap(plan.installments || [], 'قسط');

    for (const item of nextItems.values()) {
      const oldItem = previousItems.get(item.id);
      if (previous && !oldItem) throw new Error('افزودن قسط جدید به طرح ثبت‌شده مجاز نیست.');
      const previousPaid = oldItem?.paidAmount ?? 0;
      if (!Number.isSafeInteger(previousPaid) || previousPaid < 0 ||
          !Number.isSafeInteger(item.paidAmount) || item.paidAmount < 0 || item.paidAmount > item.amount ||
          !Number.isSafeInteger(item.amount) || item.amount <= 0 ||
          (oldItem && item.amount !== oldItem.amount)) {
        throw new Error('مبلغ پرداخت‌شده یا مبلغ پایه قسط معتبر نیست.');
      }
      if (item.paidAmount < previousPaid) {
        const deletion = deletedInstallmentReceiptDeltas.get(JSON.stringify([plan.id, item.id]));
        if (!deletion || deletion.fileNumber !== plan.fileNumber || deletion.amount !== previousPaid - item.paidAmount) throw new Error('کاهش پرداخت‌شده قسط باید دقیقاً با رسید حذف‌شده همان قسط مطابقت داشته باشد.');
      }
      if (item.paidAmount > previousPaid) {
        const delta = item.paidAmount - previousPaid;
        if (!Number.isSafeInteger(plan.fileNumber) || plan.fileNumber <= 0 || !Number.isSafeInteger(delta)) {
          throw new Error('افزایش پرداخت قسط برای اتصال به طرح و پرونده معتبر نیست.');
        }
        const installmentKey = JSON.stringify([plan.id, item.id]);
        const previousDelta = installmentPaidDeltas.get(installmentKey);
        if (previousDelta && previousDelta.fileNumber !== plan.fileNumber) {
          throw new Error('ارتباط قسط با پرونده بیمار معتبر نیست.');
        }
        installmentPaidDeltas.set(installmentKey, {
          fileNumber: plan.fileNumber,
          amount: (previousDelta?.amount || 0) + delta,
        });
      }
    }
    if (previous) {
      for (const oldItemId of previousItems.keys()) {
        if (!nextItems.has(oldItemId)) throw new Error('حذف قسط از طرح ثبت‌شده مجاز نیست.');
      }
    }

    if (previous && previous.balanceTransferred !== plan.balanceTransferred) {
      throw new Error('وضعیت انتقال مانده طرح اقساط پس از ثبت قابل تغییر نیست.');
    }
    if (!previous && plan.balanceTransferred === true) {
      if (!Number.isSafeInteger(plan.totalAmount) || plan.totalAmount <= 0 ||
          !Number.isSafeInteger(plan.downpayment) || plan.downpayment < 0 || plan.downpayment >= plan.totalAmount) {
        throw new Error('مبلغ انتقالی طرح اقساط معتبر نیست.');
      }
      add(plan.fileNumber, -plan.totalAmount);
    } else if (previous && previous.balanceTransferred === true &&
        previous.status !== 'voided' && plan.status === 'voided') {
      const outstanding = (previous.installments || []).reduce((sum, item) => {
        if (!Number.isSafeInteger(item.amount) || item.amount < 0 ||
            !Number.isSafeInteger(item.paidAmount) || item.paidAmount < 0 || item.paidAmount > item.amount) {
          throw new Error('مانده اقساط طرح برای لغو معتبر نیست.');
        }
        return sum + item.amount - item.paidAmount;
      }, 0);
      if (!Number.isSafeInteger(outstanding)) throw new Error('مانده طرح اقساط از محدوده عددی مجاز خارج است.');
      add(plan.fileNumber, outstanding);
    }
  }
  for (const oldPlan of oldPlans) {
    if (!new Map(newPlans.map(plan => [plan.id, plan])).has(oldPlan.id)) {
      throw new Error('حذف مستقیم طرح اقساط مجاز نیست؛ طرح باید با سابقه ابطال شود.');
    }
  }

  const oldPayments = parseRecordArray(existingPaymentsRaw, 'پرداخت‌های ذخیره‌شده');
  const newPayments = parseRecordArray(nextPaymentsRaw, 'پرداخت‌های ارسالی');
  const oldPaymentMap = recordMap(oldPayments, 'رسید پرداخت');
  const newPaymentMap = recordMap(newPayments, 'رسید پرداخت');
  const installmentReceiptTotals = new Map();
  const downpaymentReceiptTotals = new Map();
  for (const payment of newPayments) {
    const previousPayment = oldPaymentMap.get(payment.id);
    if (previousPayment) {
      if (previousPayment.fileNumber !== payment.fileNumber) {
        throw new Error('انتقال رسید پرداخت به پرونده دیگر مجاز نیست.');
      }
      const previousAmount = previousPayment.isFullDiscountZeroReceipt === true
        ? previousPayment.discount : previousPayment.netAmount + previousPayment.discount;
      const nextAmount = payment.isFullDiscountZeroReceipt === true
        ? payment.discount : payment.netAmount + payment.discount;
      if (!Number.isSafeInteger(previousAmount) || previousAmount < 0 ||
          !Number.isSafeInteger(nextAmount) || nextAmount < 0) {
        throw new Error('مبلغ رسید ویرایش‌شده برای محاسبه مانده بیمار معتبر نیست.');
      }
      add(payment.fileNumber, previousAmount - nextAmount);
      continue;
    }
    const kind = payment.installmentPaymentKind;
    const isInstallmentReceipt = typeof payment.notes === 'string' && payment.notes.includes('پرداخت قسط');
    const isDownpaymentReceipt = typeof payment.notes === 'string' && payment.notes.includes('پیش‌پرداخت طرح اقساط');
    const hasInstallmentLink = payment.installmentPlanId !== undefined || payment.installmentId !== undefined;
    if (kind === 'downpayment') {
      if (!isDownpaymentReceipt || typeof payment.installmentPlanId !== 'string' || !payment.installmentPlanId.trim() ||
          payment.installmentId !== undefined || !Number.isSafeInteger(payment.fileNumber) || payment.fileNumber <= 0 ||
          !Number.isSafeInteger(payment.grossAmount) || payment.grossAmount <= 0 ||
          !Number.isSafeInteger(payment.discount) || payment.discount !== 0 ||
          !Number.isSafeInteger(payment.netAmount) || payment.netAmount <= 0 ||
          !Number.isSafeInteger(payment.cashAmount) || payment.cashAmount < 0 ||
          !Number.isSafeInteger(payment.cardAmount) || payment.cardAmount < 0 ||
          payment.grossAmount !== payment.netAmount || payment.cashAmount + payment.cardAmount !== payment.netAmount ||
          payment.isFullDiscountZeroReceipt === true) {
        throw new Error('رسید پیش‌پرداخت باید به طرح معتبر و بدون تخفیف متصل باشد.');
      }
      const linkedPlan = newPlanMap.get(payment.installmentPlanId);
      if (!linkedPlan || oldPlanMap.has(linkedPlan.id) || linkedPlan.balanceTransferred !== true ||
          linkedPlan.fileNumber !== payment.fileNumber || linkedPlan.downpayment <= 0) {
        throw new Error('رسید پیش‌پرداخت باید به طرح جدید همان پرونده متصل باشد.');
      }
      const total = (downpaymentReceiptTotals.get(linkedPlan.id) || 0) + payment.netAmount;
      if (!Number.isSafeInteger(total)) throw new Error('مجموع پیش‌پرداخت از محدوده عددی مجاز خارج است.');
      downpaymentReceiptTotals.set(linkedPlan.id, total);
      continue;
    }
    if (kind === 'installment' || isInstallmentReceipt || hasInstallmentLink) {
      if ((kind !== undefined && kind !== 'installment') || !isInstallmentReceipt ||
          typeof payment.installmentPlanId !== 'string' || !payment.installmentPlanId.trim() ||
          typeof payment.installmentId !== 'string' || !payment.installmentId.trim() ||
          !Number.isSafeInteger(payment.fileNumber) || payment.fileNumber <= 0 ||
          !Number.isSafeInteger(payment.grossAmount) || payment.grossAmount <= 0 ||
          !Number.isSafeInteger(payment.discount) || payment.discount !== 0 ||
          !Number.isSafeInteger(payment.netAmount) || payment.netAmount <= 0 ||
          !Number.isSafeInteger(payment.cashAmount) || payment.cashAmount < 0 ||
          !Number.isSafeInteger(payment.cardAmount) || payment.cardAmount < 0 ||
          payment.grossAmount !== payment.netAmount || payment.cashAmount + payment.cardAmount !== payment.netAmount ||
          payment.isFullDiscountZeroReceipt === true) {
        throw new Error('رسید پرداخت قسط باید شناسه طرح و قسط صحیح، بدون تخفیف و با مبلغ دریافتی معتبر داشته باشد.');
      }
      const installmentKey = JSON.stringify([payment.installmentPlanId, payment.installmentId]);
      const expected = installmentPaidDeltas.get(installmentKey);
      if (!expected || expected.fileNumber !== payment.fileNumber) {
        throw new Error('رسید پرداخت قسط باید به همان طرح، همان قسط و همان پرونده متصل باشد.');
      }
      const total = (installmentReceiptTotals.get(installmentKey) || 0) + payment.netAmount;
      if (!Number.isSafeInteger(total)) throw new Error('مجموع رسید قسط از محدوده عددی مجاز خارج است.');
      installmentReceiptTotals.set(installmentKey, total);
      continue;
    }
    const amount = payment.isFullDiscountZeroReceipt === true ? payment.discount : payment.netAmount + payment.discount;
    if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('مبلغ رسید برای محاسبه مانده بیمار معتبر نیست.');
    add(payment.fileNumber, -amount);
  }
  const paymentPermissions = new Set(session?.permissions || []);
  const paymentManager = !session || session.role === 'manager';
  const canSeeAllPayments = paymentManager || paymentPermissions.has('view_all_payments');
  const canSeeTodayPayments = canSeeAllPayments || ['view_payments', 'edit_payments', 'delete_payments'].some(permission => paymentPermissions.has(permission));
  const canSeePayment = payment => canSeeTodayPayments &&
    (canSeeAllPayments || normalizeJalaliDate(payment.dateJalali) === today);
  for (const [id, previousPayment] of oldPaymentMap) {
    if (newPaymentMap.has(id) || !canSeePayment(previousPayment)) continue;
    if (!paymentManager && !paymentPermissions.has('delete_payments')) {
      throw new Error('حذف رسید پرداخت مجاز نیست؛ مجوز مستقل حذف پرداخت لازم است.');
    }
    const note = String(previousPayment.notes || '');
    const linked = previousPayment.installmentPaymentKind !== undefined || previousPayment.installmentPlanId !== undefined || previousPayment.installmentId !== undefined || note.includes('پرداخت قسط') || note.includes('پیش‌پرداخت طرح اقساط');
    if (linked) {
      const deletion = deletedInstallmentReceiptDeltas.get(JSON.stringify([previousPayment.installmentPlanId, previousPayment.installmentId]));
      if (!deletion || deletion.fileNumber !== previousPayment.fileNumber || previousPayment.installmentPaymentKind !== 'installment' || !note.includes('پرداخت قسط')) throw new Error('حذف رسید اقساط یا پیش‌پرداخت بدون اصلاح دقیق همان قسط مجاز نیست.');
      continue;
    }
    const restoredAmount = previousPayment.isFullDiscountZeroReceipt === true ? previousPayment.discount : previousPayment.netAmount + previousPayment.discount;
    if (!Number.isSafeInteger(restoredAmount) || restoredAmount <= 0) throw new Error('مبلغ رسید حذف‌شده برای اصلاح مانده بیمار معتبر نیست.');
    add(previousPayment.fileNumber, restoredAmount);
  }
  const installmentKeys = new Set([...installmentPaidDeltas.keys(), ...installmentReceiptTotals.keys()]);
  for (const installmentKey of installmentKeys) {
    const expected = installmentPaidDeltas.get(installmentKey);
    if (!expected || installmentReceiptTotals.get(installmentKey) !== expected.amount) {
      throw new Error('رسید پرداخت قسط باید دقیقاً با افزایش پرداخت همان قسط در همان طرح مطابقت داشته باشد.');
    }
  }
  for (const plan of newPlans) {
    if (oldPlanMap.has(plan.id) || plan.balanceTransferred !== true) continue;
    if ((downpaymentReceiptTotals.get(plan.id) || 0) !== plan.downpayment) {
      throw new Error('رسید پیش‌پرداخت باید دقیقاً با مبلغ پیش‌پرداخت طرح اقساط مطابقت داشته باشد.');
    }
  }
  for (const planId of downpaymentReceiptTotals.keys()) {
    if (!newPlanMap.has(planId)) throw new Error('پیش‌پرداخت به طرح اقساط جدید معتبر متصل نیست.');
  }

  const oldClaims = parseRecordArray(existingClaimsRaw, 'اسناد بیمه ذخیره‌شده');
  const newClaims = parseRecordArray(nextClaimsRaw, 'اسناد بیمه ارسالی');
  const oldClaimMap = recordMap(oldClaims, 'سند بیمه');
  const patientCharge = claim => claim?.decisionAppliedToPatient === true && claim?.isInsuranceOnly !== true
    ? (claim.rejectedAmount || 0) : 0;
  for (const claim of newClaims) {
    const previous = oldClaimMap.get(claim.id);
    if (previous && previous.fileNumber !== claim.fileNumber) {
      throw new Error('انتقال سند بیمه به پرونده دیگر مجاز نیست.');
    }
    const previousCharge = patientCharge(previous);
    const nextCharge = patientCharge(claim);
    if (!Number.isSafeInteger(previousCharge) || previousCharge < 0 ||
        !Number.isSafeInteger(nextCharge) || nextCharge < 0) {
      throw new Error('مبلغ کسورات بیمه برای محاسبه مانده بیمار معتبر نیست.');
    }
    if (nextCharge !== previousCharge) add(claim.fileNumber, nextCharge - previousCharge);
  }
  return deltas;
}


function mergeReferralMaterialUpdates(previousRaw, incomingRaw) {
  if (!Array.isArray(previousRaw) || !Array.isArray(incomingRaw) || previousRaw.length !== incomingRaw.length) return null;
  const fields = new Set(['preOpPhotoReceived', 'postOpPhotoReceived', 'cbctPhotoReceived']);
  let changed = false;
  const merged = [];
  for (let index = 0; index < previousRaw.length; index += 1) {
    const previous = previousRaw[index];
    const proposed = incomingRaw[index];
    if (!previous || !proposed || typeof previous !== 'object' || typeof proposed !== 'object' ||
        previous.id !== proposed.id) return null;
    const next = { ...previous };
    for (const key of Object.keys(proposed)) {
      if (fields.has(key)) {
        if (proposed[key] !== undefined && typeof proposed[key] !== 'boolean') return null;
        if (proposed[key] !== undefined && proposed[key] !== previous[key]) {
          next[key] = proposed[key];
          changed = true;
        }
        continue;
      }
      // Missing fields are allowed in a redacted renderer projection; submitted
      // non-checklist values must still exactly match the authoritative record.
      if (!Object.prototype.hasOwnProperty.call(previous, key) ||
          JSON.stringify(stable(previous[key])) !== JSON.stringify(stable(proposed[key]))) return null;
    }
    merged.push(next);
  }
  return changed ? merged : null;
}

function mergePatientUpdates(existingRaw, incomingRaw, session, authorizedInstallmentBalanceDeltas = new Map(), authorizedPatientBalanceDeltas = new Map(), staffRaw, insurersRaw) {
  const canViewReferralLetters = session.role === 'manager' || session.permissions.includes('view_referral_letters');
  const canManageReferralLetters = session.role === 'manager' ||
    ['create_referral_letters', 'edit_referral_letters', 'delete_referral_letters'].some(permission => session.permissions.includes(permission));
  const canAccessReferralLetters = canViewReferralLetters || canManageReferralLetters ||
    session.role === 'manager' || session.permissions.includes('submit_insurance_claims');
  const existing = parsePatientArray(existingRaw, 'فهرست بیماران ذخیره‌شده');
  const incoming = parsePatientArray(incomingRaw, 'فهرست بیماران ارسالی');
  const staffRows = staffRaw === undefined || staffRaw === null
    ? null
    : parseRecordArray(staffRaw, 'فهرست پرسنل برای اعتبارسنجی پزشک معالج');
  const insurerRows = insurersRaw === undefined || insurersRaw === null
    ? null
    : parseRecordArray(insurersRaw, 'فهرست بیمه‌ها برای اعتبارسنجی معرفی‌نامه');

  const normalizeNationalId = value => normalizeJalaliDate(String(value ?? '')).trim();
  const isValidNationalId = value => {
    const normalized = normalizeNationalId(value);
    if (!/^\d{10}$/.test(normalized) || /^(\d)\1{9}$/.test(normalized)) return false;
    let checksum = 0;
    for (let index = 0; index < 9; index += 1) {
      checksum += Number(normalized[index]) * (10 - index);
    }
    const remainder = checksum % 11;
    const checkDigit = Number(normalized[9]);
    return remainder < 2 ? checkDigit === remainder : checkDigit === 11 - remainder;
  };
  const findActiveDoctor = doctorId => staffRows?.find(member =>
    member.id === doctorId && member.role === 'doctor' && member.status === 'active'
  ) || null;

  const existingById = new Map();
  for (const patient of existing) {
    if (!patient || typeof patient.id !== 'string' || !patient.id || existingById.has(patient.id)) throw new Error('شناسه یکی از پرونده‌های ذخیره‌شده معتبر نیست.');
    existingById.set(patient.id, patient);
  }

  // New patient records must be assigned the next sequential file numbers,
  // use a unique valid national ID, and reference an active doctor in Main.
  if (staffRows) {
    const issuedNumbers = existing.map(patient => patient.fileNumber);
    if (issuedNumbers.some(number => !Number.isSafeInteger(number) || number <= 0)) {
      throw new Error('شماره یکی از پرونده‌های موجود معتبر نیست؛ ایجاد پرونده جدید متوقف شد.');
    }
    let expectedFileNumber = issuedNumbers.length ? Math.max(...issuedNumbers) + 1 : 1;
    const usedNationalIds = new Set(existing
      .map(patient => normalizeNationalId(patient.nationalId))
      .filter(value => /^\d{10}$/.test(value)));
    const newRecords = incoming
      .filter(patient => patient && typeof patient.id === 'string' && !existingById.has(patient.id))
      .sort((left, right) => (left.fileNumber || 0) - (right.fileNumber || 0));

    for (const candidate of newRecords) {
      if (!Number.isSafeInteger(candidate.fileNumber) || candidate.fileNumber !== expectedFileNumber) {
        throw new Error('شماره پرونده جدید باید دقیقاً به ترتیب بعد از آخرین شماره صادرشده باشد.');
      }
      expectedFileNumber += 1;

      const nationalId = normalizeNationalId(candidate.nationalId);
      if (!isValidNationalId(nationalId)) throw new Error('کد ملی پرونده جدید معتبر نیست.');
      if (usedNationalIds.has(nationalId)) throw new Error('این کد ملی قبلاً برای پرونده دیگری ثبت شده است.');
      usedNationalIds.add(nationalId);

      if (!candidate.firstName?.trim() || !candidate.lastName?.trim() ||
          !isValidMainJalaliDate(candidate.birthDateJalali) ||
          !['مرد', 'زن'].includes(candidate.gender) ||
          !candidate.phone?.trim() || !candidate.mobile?.trim() || !candidate.address?.trim()) {
        throw new Error('نام، نام خانوادگی، تاریخ تولد، جنسیت، تلفن ثابت، تلفن همراه و آدرس برای ایجاد پرونده الزامی است.');
      }
      const doctor = findActiveDoctor(candidate.primaryDoctorId);
      if (!doctor) throw new Error('پزشک معالج باید یک پزشک فعال و معتبر از فهرست مطب باشد.');
      candidate.primaryDoctorName = doctor.fullName;
      candidate.nationalId = nationalId;
    }
  }

  const incomingIds = new Set();
  const normalized = incoming.map(patient => {
    if (!patient || typeof patient !== 'object' || Array.isArray(patient) || typeof patient.id !== 'string' || !patient.id || incomingIds.has(patient.id)) {
      throw new Error('شناسه پرونده ارسالی معتبر یا یکتا نیست.');
    }
    incomingIds.add(patient.id);
    const previous = existingById.get(patient.id);
    const canUpdateVisit = session.role === 'manager' || session.permissions.includes('create_treatments');
    if (!previous) {
      if (!session.permissions.includes('create_patients') && session.role !== 'manager') throw new Error('برای ایجاد پرونده بیمار مجوز لازم را ندارید.');
      const candidate = { ...patient };
      if (candidate.isActive === false) {
        throw new Error('پرونده جدید باید فعال ایجاد شود؛ غیرفعال‌سازی یا حذف پرونده مجاز نیست.');
      }
      // Enforce field-level write permissions even when a caller bypasses the UI.
      if (session.role !== 'manager' && !session.permissions.includes('edit_dental_chart')) delete candidate.dentalChart;
      // A creator must submit a valid national ID, but does not gain permission
      // to read other patients' national IDs after the record is stored.
      if (session.role !== 'manager' && !session.permissions.includes('view_insurance')) {
        for (const field of ['insuranceNumber', 'insuranceExpiry']) delete candidate[field];
      }
      // A new patient record is not an alternate route for creating referral letters.
      // Letters must be added through the dedicated, validated referral workflow after
      // the patient exists, regardless of a caller's insurer-view permission.
      if (session.role !== 'manager') delete candidate.referralLetters;
      if (session.role !== 'manager' && !session.permissions.includes('edit_patient_medical_history')) {
        for (const field of ['drugAllergies', 'chronicDiseases', 'currentMedications', 'imagingHandedToReception']) delete candidate[field];
      }
      if (session.role !== 'manager' && !session.permissions.includes('view_treatments')) delete candidate.notes;
      if (session.role !== 'manager') {
        candidate.balance = 0;
        candidate.installmentBalance = 0;
      }
      if (!canUpdateVisit) candidate.lastVisitJalali = '';
      return candidate;
    }
    const candidate = { ...previous, ...patient };
    if (staffRows) {
      if (candidate.fileNumber !== previous.fileNumber) {
        throw new Error('شماره پرونده پس از ایجاد قابل تغییر نیست.');
      }
      const nextNationalId = normalizeNationalId(candidate.nationalId);
      const previousNationalId = normalizeNationalId(previous.nationalId);
      if ((session.role === 'manager' || session.permissions.includes('view_national_id')) && nextNationalId !== previousNationalId) {
        if (!isValidNationalId(nextNationalId)) throw new Error('کد ملی جدید پرونده معتبر نیست.');
        if (existing.some(record => record.id !== previous.id &&
            normalizeNationalId(record.nationalId) === nextNationalId)) {
          throw new Error('این کد ملی قبلاً برای پرونده دیگری ثبت شده است.');
        }
      }
      if (candidate.primaryDoctorId !== previous.primaryDoctorId ||
          candidate.primaryDoctorName !== previous.primaryDoctorName) {
        const doctor = findActiveDoctor(candidate.primaryDoctorId);
        if (!doctor) throw new Error('پزشک معالج باید یک پزشک فعال و معتبر از فهرست مطب باشد.');
        candidate.primaryDoctorName = doctor.fullName;
      }
    }
    if (session.role !== 'manager' && !session.permissions.includes('edit_dental_chart')) {
      if (Object.prototype.hasOwnProperty.call(patient, 'dentalChart') &&
          JSON.stringify(stable(patient.dentalChart)) !== JSON.stringify(stable(previous.dentalChart))) {
        throw new Error('برای ویرایش چارت دندان مجوز مستقل لازم است.');
      }
      candidate.dentalChart = previous.dentalChart;
    }
    if (session.role !== 'manager' && !session.permissions.includes('view_national_id')) candidate.nationalId = previous.nationalId;
    if (session.role !== 'manager' && !session.permissions.includes('view_insurance')) {
      for (const field of ['insuranceNumber', 'insuranceExpiry']) {
        if (Object.prototype.hasOwnProperty.call(previous, field)) candidate[field] = previous[field];
        else delete candidate[field];
      }
    }
    if (session.role !== 'manager' &&
        !session.permissions.includes('view_patient_medical_history') &&
        !session.permissions.includes('edit_patient_medical_history')) {
      for (const field of ['drugAllergies', 'chronicDiseases', 'currentMedications', 'imagingHandedToReception']) {
        if (Object.prototype.hasOwnProperty.call(previous, field)) candidate[field] = previous[field];
        else delete candidate[field];
      }
    }
    if (session.role !== 'manager' && !session.permissions.includes('view_treatments')) {
      if (Object.prototype.hasOwnProperty.call(previous, 'notes')) candidate.notes = previous.notes;
      else delete candidate.notes;
    }
    if (session.role !== 'manager' && !canAccessReferralLetters) {
      const explicitlyChanged = Object.prototype.hasOwnProperty.call(patient, 'referralLetters') &&
        JSON.stringify(stable(patient.referralLetters)) !== JSON.stringify(stable(previous.referralLetters));
      if (explicitlyChanged) {
        const oldLetters = Array.isArray(previous.referralLetters) ? previous.referralLetters : [];
        const newLetters = Array.isArray(patient.referralLetters) ? patient.referralLetters : [];
        if (newLetters.length > oldLetters.length && !session.permissions.includes('create_referral_letters')) {
          throw new Error('برای ثبت معرفی‌نامه مجوز مستقل لازم است.');
        }
        if (newLetters.length < oldLetters.length && !session.permissions.includes('delete_referral_letters')) {
          throw new Error('برای حذف معرفی‌نامه مجوز مستقل لازم است.');
        }
        if (!session.permissions.includes('edit_referral_letters')) {
          throw new Error('برای ویرایش معرفی‌نامه مجوز مستقل لازم است.');
        }
      }
      if (Object.prototype.hasOwnProperty.call(previous, 'referralLetters')) candidate.referralLetters = previous.referralLetters;
      else delete candidate.referralLetters;
    }

    // Reconcile debt and installment balances from Main-derived deltas. When the
    // Renderer has no ledger-view grant, only the known zero/delta projection is trusted;
    // a patient editor may also send an unrelated hidden projection, which is ignored.
    let invalidDebtBalanceProjection = false;
    let invalidInstallmentBalanceProjection = false;
    if (session.role !== 'manager') {
      const canViewPatientLedgerBalances = session.permissions.includes('view_financial_balance') ||
        session.permissions.includes('view_patient_payment_balance');
      const canEditPatientDemographics = session.permissions.includes('edit_patients');
      const hasIncomingBalance = Object.prototype.hasOwnProperty.call(patient, 'balance');
      const patientBalanceDelta = authorizedPatientBalanceDeltas.get(previous.fileNumber);
      const previousBalance = previous.balance ?? 0;
      const expectedBalance = patientBalanceDelta === undefined
        ? previousBalance : previousBalance + patientBalanceDelta;
      if (!Number.isSafeInteger(previousBalance) || !Number.isSafeInteger(expectedBalance)) {
        throw new Error('مانده بدهی ذخیره‌شده یا تغییر محاسبه‌شده معتبر نیست.');
      }
      const redactedBalancePlaceholder = !canViewPatientLedgerBalances && hasIncomingBalance &&
        (patient.balance === 0 || (patientBalanceDelta !== undefined && patient.balance === patientBalanceDelta));
      const unchangedBalanceWithoutDelta = patientBalanceDelta === undefined &&
        hasIncomingBalance && patient.balance === previousBalance;
      const ignoredHiddenBalanceForPatientEdit = !canViewPatientLedgerBalances &&
        canEditPatientDemographics && patientBalanceDelta === undefined;
      if (hasIncomingBalance && patient.balance !== expectedBalance &&
          !redactedBalancePlaceholder && !unchangedBalanceWithoutDelta &&
          !ignoredHiddenBalanceForPatientEdit) {
        invalidDebtBalanceProjection = true;
      }
      if (patientBalanceDelta !== undefined) {
        candidate.balance = expectedBalance;
      } else if (!canViewPatientLedgerBalances) {
        if (Object.prototype.hasOwnProperty.call(previous, 'balance')) candidate.balance = previous.balance;
        else delete candidate.balance;
      }

      const hasIncomingInstallmentBalance = Object.prototype.hasOwnProperty.call(patient, 'installmentBalance');
      const installmentBalanceDelta = authorizedInstallmentBalanceDeltas.get(previous.fileNumber);
      const previousInstallmentBalance = previous.installmentBalance ?? 0;
      const expectedInstallmentBalance = installmentBalanceDelta === undefined
        ? previousInstallmentBalance : Math.max(0, previousInstallmentBalance - installmentBalanceDelta);
      if (!Number.isSafeInteger(previousInstallmentBalance) || !Number.isSafeInteger(expectedInstallmentBalance)) {
        throw new Error('مانده اقساط ذخیره‌شده یا تغییر محاسبه‌شده معتبر نیست.');
      }
      const redactedInstallmentPlaceholder = !canViewPatientLedgerBalances &&
        hasIncomingInstallmentBalance && patient.installmentBalance === 0;
      const unchangedInstallmentWithoutDelta = installmentBalanceDelta === undefined &&
        hasIncomingInstallmentBalance && patient.installmentBalance === previousInstallmentBalance;
      const ignoredHiddenInstallmentForPatientEdit = !canViewPatientLedgerBalances &&
        canEditPatientDemographics && installmentBalanceDelta === undefined;
      if (hasIncomingInstallmentBalance && patient.installmentBalance !== expectedInstallmentBalance &&
          !redactedInstallmentPlaceholder && !unchangedInstallmentWithoutDelta &&
          !ignoredHiddenInstallmentForPatientEdit) {
        invalidInstallmentBalanceProjection = true;
      }
      if (installmentBalanceDelta !== undefined) {
        candidate.installmentBalance = expectedInstallmentBalance;
      } else if (!canViewPatientLedgerBalances) {
        if (Object.prototype.hasOwnProperty.call(previous, 'installmentBalance')) candidate.installmentBalance = previous.installmentBalance;
        else delete candidate.installmentBalance;
      }
    }

    const changed = new Set([...Object.keys(previous), ...Object.keys(candidate)].filter(key =>
      JSON.stringify(stable(previous[key])) !== JSON.stringify(stable(candidate[key]))
    ));
    const isArchiveTransition = previous.isActive !== false && candidate.isActive === false;
    if (isArchiveTransition) {
      if (session.role !== 'manager' && !session.permissions.includes('delete_patients')) {
        throw new Error('برای حذف یا بایگانی پرونده بیمار مجوز مستقل لازم است.');
      }
      if ([...changed].some(field => field !== 'isActive')) {
        throw new Error('بایگانی پرونده باید به‌تنهایی انجام شود؛ هم‌زمان اطلاعات پرونده را تغییر ندهید.');
      }
    }
    const medicalHistoryFields = new Set(['drugAllergies', 'chronicDiseases', 'currentMedications', 'imagingHandedToReception']);
    const medicalHistoryChanges = Array.from(changed).some(key => medicalHistoryFields.has(key));
    const demographicChanges = Array.from(changed).some(key =>
      key !== 'balance' && key !== 'installmentBalance' && key !== 'lastVisitJalali' &&
      key !== 'isActive' && key !== 'dentalChart' && key !== 'referralLetters' && !medicalHistoryFields.has(key)
    );
    const referralMaterialsOnly = changed.size === 1 && changed.has('referralLetters') &&
      (session.role === 'manager' || session.permissions.includes('submit_insurance_claims'));
    const referralLetterManagementOnly = changed.size === 1 && changed.has('referralLetters') && canManageReferralLetters;
    if (changed.has('referralLetters') && session.role !== 'manager') {
      const previousLetters = Array.isArray(previous.referralLetters) ? previous.referralLetters : [];
      const nextLetters = Array.isArray(candidate.referralLetters) ? candidate.referralLetters : null;
      if (!nextLetters) throw new Error('فهرست معرفی‌نامه‌های ارسالی معتبر نیست.');
      const canUpdateMaterials = session.permissions.includes('submit_insurance_claims');
      const materialUpdates = canUpdateMaterials ? mergeReferralMaterialUpdates(previousLetters, nextLetters) : null;
      if (materialUpdates) {
        candidate.referralLetters = materialUpdates;
      } else if (canUpdateMaterials && !canManageReferralLetters) {
        candidate.referralLetters = previousLetters;
      } else {
        const previousIds = new Set(previousLetters.map(letter => letter.id));
        const nextIds = new Set(nextLetters.map(letter => letter.id));
        const addedCount = nextLetters.filter(letter => !previousIds.has(letter.id)).length;
        const removedCount = previousLetters.filter(letter => !nextIds.has(letter.id)).length;
        const prefixPreserved = nextLetters.length === previousLetters.length + 1 &&
          previousLetters.every((letter, index) => JSON.stringify(stable(letter)) === JSON.stringify(stable(nextLetters[index])));
        const removedIndex = previousLetters.findIndex(letter => !nextIds.has(letter.id));
        const removalPreserved = removedCount === 1 && addedCount === 0 &&
          nextLetters.length === previousLetters.length - 1 && removedIndex >= 0 &&
          nextLetters.every((letter, index) => JSON.stringify(stable(letter)) === JSON.stringify(stable(previousLetters[index < removedIndex ? index : index + 1])));
        if (addedCount === 1 && removedCount === 0 && prefixPreserved) {
          if (!session.permissions.includes('create_referral_letters')) throw new Error('برای ثبت معرفی‌نامه مجوز مستقل لازم است.');
          const letter = nextLetters[nextLetters.length - 1];
          const selectedInsurer = insurerRows?.find(insurer => insurer.id === letter?.insurerId && insurer.isActive === true);
          const allowedKeys = new Set(['id','insurerId','insurerName','number','dateJalali','franchisePercent','insuranceCapAmount','createdAtJalali']);
          if (!letter || typeof letter !== 'object' || Object.keys(letter).some(key => !allowedKeys.has(key)) ||
              typeof letter.id !== 'string' || !letter.id.trim() || previousLetters.some(item => item.id === letter.id) ||
              typeof letter.insurerId !== 'string' || !letter.insurerId.trim() ||
              typeof letter.insurerName !== 'string' || !letter.insurerName.trim() ||
              (!selectedInsurer || selectedInsurer.name?.trim() !== letter.insurerName.trim()) ||
              typeof letter.number !== 'string' || !letter.number.trim() || !isValidMainJalaliDate(letter.dateJalali) ||
              typeof letter.franchisePercent !== 'number' || !Number.isFinite(letter.franchisePercent) || letter.franchisePercent < 0 || letter.franchisePercent > 100 ||
              !Number.isSafeInteger(letter.insuranceCapAmount) || letter.insuranceCapAmount <= 0 ||
              (letter.createdAtJalali !== undefined && typeof letter.createdAtJalali !== 'string')) {
            throw new Error('مشخصات معرفی‌نامه جدید معتبر نیست.');
          }
        } else if (removalPreserved) {
          if (!session.permissions.includes('delete_referral_letters')) throw new Error('برای حذف معرفی‌نامه مجوز مستقل لازم است.');
          candidate.referralLetters = nextLetters;
        } else if (addedCount === 0 && removedCount === 0 && nextLetters.length === previousLetters.length) {
          if (!session.permissions.includes('edit_referral_letters')) throw new Error('برای ویرایش معرفی‌نامه مجوز مستقل لازم است.');
          const changedIndexes = previousLetters.map((letter, index) =>
            JSON.stringify(stable(letter)) === JSON.stringify(stable(nextLetters[index])) ? -1 : index
          ).filter(index => index >= 0);
          if (changedIndexes.length !== 1) throw new Error('فقط ویرایش یک معرفی‌نامه در هر بار مجاز است.');
          const index = changedIndexes[0], beforeLetter = previousLetters[index], afterLetter = nextLetters[index];
          const identityFields = ['id','insurerId','insurerName','number','dateJalali','createdAtJalali'];
          const editableFields = new Set(['franchisePercent', 'insuranceCapAmount']);
          const unexpectedFieldChanges = beforeLetter && afterLetter && (
            Object.keys(beforeLetter).some(field => !editableFields.has(field) && JSON.stringify(stable(beforeLetter[field])) !== JSON.stringify(stable(afterLetter[field]))) ||
            Object.keys(afterLetter).some(field => !Object.prototype.hasOwnProperty.call(beforeLetter, field) && !editableFields.has(field))
          );
          if (!beforeLetter || !afterLetter || unexpectedFieldChanges || identityFields.some(field => beforeLetter[field] !== afterLetter[field]) ||
              (beforeLetter.franchisePercent === afterLetter.franchisePercent && beforeLetter.insuranceCapAmount === afterLetter.insuranceCapAmount) ||
              (afterLetter.franchisePercent !== beforeLetter.franchisePercent &&
                (typeof afterLetter.franchisePercent !== 'number' || !Number.isFinite(afterLetter.franchisePercent) || afterLetter.franchisePercent < 0 || afterLetter.franchisePercent > 100)) ||
              (afterLetter.insuranceCapAmount !== beforeLetter.insuranceCapAmount &&
                (!Number.isSafeInteger(afterLetter.insuranceCapAmount) || afterLetter.insuranceCapAmount <= 0))) {
            throw new Error('ویرایش معرفی‌نامه فقط به فرانشیز و سقف تعهد محدود است.');
          }
        } else {
          throw new Error('حذف، جابه‌جایی، افزودن یا تغییر هم‌زمان چند معرفی‌نامه از این مسیر مجاز نیست.');
        }
      }
    }
    if (demographicChanges && session.role !== 'manager' && !session.permissions.includes('edit_patients')) {
      throw new Error('برای ویرایش پرونده بیمار، مجوز مستقل ویرایش اطلاعات اصلی پرونده لازم است.');
    }
    if (medicalHistoryChanges && session.role !== 'manager' && !session.permissions.includes('edit_patient_medical_history')) {
      throw new Error('برای ویرایش سوابق پزشکی مجوز مستقل لازم است.');
    }
    if (invalidDebtBalanceProjection) {
      throw new Error('تغییر مانده بدهی/مالی فقط در برابر عملیات مالی معتبر (پرداخت معتبر، درمان ثبت‌شده یا تصمیم بیمه‌ای) و هم‌زمان مجاز است.');
    }
    if (invalidInstallmentBalanceProjection) {
      throw new Error('تغییر مانده اقساط فقط در برابر پرداخت معتبر همان پرونده و با تغییر دقیق محاسبه‌شده مجاز است.');
    }
    if (changed.has('balance') && session.role !== 'manager') {
      const authorizedDelta = authorizedPatientBalanceDeltas.get(previous.fileNumber);
      const expectedBalance = (previous.balance || 0) + (authorizedDelta || 0);
      if (authorizedDelta === undefined || candidate.balance !== expectedBalance) {
        throw new Error('تغییر مانده بدهی/مالی فقط در برابر عملیات مالی معتبر (پرداخت معتبر، درمان ثبت‌شده یا تصمیم بیمه‌ای) و هم‌زمان مجاز است.');
      }
    }
    if (changed.has('installmentBalance') && session.role !== 'manager') {
      const delta = authorizedInstallmentBalanceDeltas.get(previous.fileNumber) || 0;
      const expectedBalance = Math.max(0, (previous.installmentBalance || 0) - delta);
      if (!delta || candidate.installmentBalance !== expectedBalance) {
        throw new Error('تغییر مانده اقساط فقط در برابر پرداخت معتبر همان پرونده مجاز است.');
      }
    }
    if (changed.has('lastVisitJalali') && !canUpdateVisit) {
      throw new Error('برای تغییر تاریخ آخرین مراجعه مجوز لازم را ندارید.');
    }
    const isReactivation = previous.isActive === false && candidate.isActive === true;
    if (isReactivation && session.role !== 'manager') {
      throw new Error('فعال‌سازی مجدد پرونده از این مسیر مجاز نیست.');
    }
    return candidate;
  });
  for (const [fileNumber, delta] of authorizedInstallmentBalanceDeltas) {
    const previous = existing.find(patient => patient.fileNumber === fileNumber);
    const next = normalized.find(patient => patient.fileNumber === fileNumber);
    const expectedBalance = previous ? Math.max(0, (previous.installmentBalance || 0) - delta) : null;
    if (!previous || !next || !delta || next.installmentBalance !== expectedBalance) {
      throw new Error('مانده اقساط باید دقیقاً مطابق پرداخت معتبر همان پرونده به‌روزرسانی شود.');
    }
  }
  if (session.role !== 'manager') {
    for (const [fileNumber, delta] of authorizedPatientBalanceDeltas) {
      const previous = existing.find(patient => patient.fileNumber === fileNumber);
      const next = normalized.find(patient => patient.fileNumber === fileNumber);
      const expectedBalance = previous ? (previous.balance || 0) + delta : delta;
      if (!next || next.balance !== expectedBalance) {
        throw new Error('مانده بدهی باید دقیقاً مطابق عملیات مالی معتبر به‌روزرسانی شود.');
      }
    }
  }
  const hasCompletePatientCollection = session.role === 'manager' ||
    session.permissions.includes('view_patients') || session.permissions.includes('create_patients');
  const hasDeleteGrant = session.role !== 'manager' && session.permissions.includes('delete_patients');
  for (const patient of existing) {
    if (incomingIds.has(patient.id)) continue;
    if (hasCompletePatientCollection || hasDeleteGrant) {
      throw new Error('حذف کامل پرونده بیمار از پایگاه داده مطلقاً مجاز نیست.');
    }
    // Scoped users submit partial projections; omitted rows are preserved.
    normalized.push(patient);
  }
  return JSON.stringify(normalized);
}

function parseRecordArray(value, label) {
  return parsePatientArray(value, label);
}
function normalizeJalaliDate(value) {
  return typeof value === 'string' ? value.trim()
    .replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))) : '';
}
function getCurrentJalaliDateTehran(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', {
    timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = type => parts.find(item => item.type === type)?.value || '';
  return [part('year').padStart(4, '0'), part('month').padStart(2, '0'), part('day').padStart(2, '0')].join('/');
}
function sanitizeAppointmentList(raw, session) {
  const appointments = parseRecordArray(raw, 'فهرست نوبت‌های ذخیره‌شده')
    .filter(appointment => appointment.isDeleted !== true);
  const permissions = new Set(session?.permissions || []);
  const manager = session?.role === 'manager';
  const hasPatientRecordContext = manager ||
    (permissions.has('access_patients_page') && permissions.has('view_patients') && permissions.has('open_patient_record'));
  const canReadPatientDetails = manager ||
    (permissions.has('view_appointments') &&
      (permissions.has('access_appointments_page') || hasPatientRecordContext));
  if (canReadPatientDetails) return JSON.stringify(appointments);

  const canOperate = ['edit_appointments', 'cancel_appointments', 'delete_appointments', 'approve_appointments']
    .some(permission => permissions.has(permission));
  if (canOperate) {
    // Action-only users receive the appointment fields they need to edit,
    // cancel or archive a row, but not private contact or audit metadata.
    return JSON.stringify(appointments.map(appointment => ({
      id: appointment.id,
      fileNumber: appointment.fileNumber,
      patientName: appointment.patientName,
      doctorId: appointment.doctorId,
      doctorName: appointment.doctorName,
      dateJalali: appointment.dateJalali,
      time: appointment.time,
      durationMinutes: appointment.durationMinutes,
      reason: appointment.reason,
      amount: appointment.amount,
      status: appointment.status,
      followUp: appointment.followUp,
      isDeleted: appointment.isDeleted,
    })));
  }

  if (!permissions.has('create_appointments')) return JSON.stringify([]);
  return JSON.stringify(appointments.map(appointment => ({
    ...appointment,
    fileNumber: undefined,
    patientName: '',
    patientPhone: '',
    reason: '',
    amount: undefined,
    followUp: undefined,
    followUpBy: undefined,
    createdBy: '',
    cancelReason: undefined,
  })));
}

function sanitizeTreatmentList(raw, session, today = getCurrentJalaliDateTehran()) {
  const treatments = parseRecordArray(raw, 'فهرست درمان‌های ذخیره‌شده');
  const permissions = new Set(session?.permissions || []);
  const manager = session?.role === 'manager';
  const canViewStandard = manager || permissions.has('view_treatments');
  const canOperateStandard = manager || permissions.has('edit_treatments') || permissions.has('delete_treatments') ||
    (permissions.has('edit_treatment_financials') && permissions.has('view_financial_balance'));
  const canViewAll = manager || (canViewStandard && permissions.has('view_all_treatments'));
  const canViewHidden = manager || (canViewStandard && permissions.has('view_hidden_treatments'));
  const canViewInsuranceOnly = manager || (canViewStandard && permissions.has('view_insurance_only_treatments'));
  const canReadTreatmentRows = canViewStandard || canOperateStandard;
  if (!canReadTreatmentRows) return JSON.stringify([]);
  const operationOnly = !canViewStandard && canOperateStandard;
  const visibleByDate = canViewAll ? treatments : treatments.filter(treatment => normalizeJalaliDate(treatment.dateJalali) === today);
  const canViewFinancials = manager || permissions.has('view_financial_balance');
  const visibleTreatments = visibleByDate.filter(treatment => {
    const hidden = treatment.isHiddenFromReception === true;
    const insuranceOnly = treatment.isInsuranceOnly === true || treatment.serviceRole === 'insurance_claim';
    if (hidden && !canViewHidden) return false;
    if (insuranceOnly && !canViewInsuranceOnly) return false;
    return canReadTreatmentRows;
  });
  return JSON.stringify(visibleTreatments.map(treatment => {
    if (operationOnly) {
      // Edit/delete users receive only the current-day fields needed to identify
      // and operate on ordinary treatment rows. The view grant remains separate.
      const isInsuranceProtected = Boolean(
        treatment.insurerId || (treatment.insuranceName && treatment.insuranceName !== 'آزاد') ||
        treatment.isFreeByZeroFranchise || treatment.isInsuranceOnly ||
        (treatment.insuranceShare || 0) > 0 || treatment.insuranceClaimBaseAmount
      );
      const safe = {
        id: treatment.id,
        fileNumber: treatment.fileNumber,
        patientName: treatment.patientName,
        doctorId: treatment.doctorId,
        doctorName: treatment.doctorName,
        assistantId: treatment.assistantId,
        assistantName: treatment.assistantName,
        serviceCode: treatment.serviceCode,
        serviceName: treatment.serviceName,
        toothNumber: treatment.toothNumber,
        dateJalali: treatment.dateJalali,
        time: treatment.time,
        notes: treatment.notes,
        // A non-identifying sentinel keeps insurance-backed rows protected from
        // ordinary deletion and financial editing without disclosing insurer IDs.
        insurerId: isInsuranceProtected ? '__protected__' : undefined,
      };
      if (canViewFinancials) {
        for (const field of ['grossAmount', 'insuranceShare', 'patientShare', 'discount', 'discountReason', 'netPayable']) {
          if (treatment[field] !== undefined) safe[field] = treatment[field];
        }
      }
      return safe;
    }
    const safe = { ...treatment };
    if (!canViewHidden) delete safe.isHiddenFromReception;
    if (!canViewInsuranceOnly) delete safe.isInsuranceOnly;
    if (!canViewFinancials) {
      safe.grossAmount = 0;
      safe.insuranceShare = 0;
      safe.patientShare = 0;
      safe.discount = 0;
      safe.discountReason = undefined;
      safe.netPayable = 0;
      safe.isFullySettled = undefined;
      for (const field of [
        'referralInsuranceCapAmount', 'referralInsuranceUsedBefore',
        'referralInsuranceRemainingBefore', 'insuranceShareBeforeCap',
        'referralCapExcessToPatient', 'referralCapOverrunConfirmed',
      ]) delete safe[field];
    }
    return safe;
  }));
}
function sanitizePaymentList(raw, session, today = getCurrentJalaliDateTehran()) {
  const payments = parseRecordArray(raw, 'فهرست پرداخت‌های ذخیره‌شده');
  const permissions = new Set(session?.permissions || []);
  const manager = session?.role === 'manager';
  const canViewAll = manager ||
    permissions.has('view_all_payments') || permissions.has('view_accounting');
  const hasPatientRecordContext = manager ||
    (permissions.has('access_patients_page') && permissions.has('view_patients') && permissions.has('open_patient_record'));
  const canViewToday = manager ||
    (permissions.has('view_payments') &&
      (permissions.has('access_payments_page') || hasPatientRecordContext));
  const canOperateToday = permissions.has('access_payments_page') &&
    (permissions.has('edit_payments') || permissions.has('delete_payments'));
  if (canViewAll) return JSON.stringify(payments);
  if (!canViewToday && canOperateToday) {
    return JSON.stringify(payments.filter(payment => normalizeJalaliDate(payment.dateJalali) === today));
  }

  // Payroll users may need employee/doctor discount deductions to calculate
  // net payroll, but must not receive patient receipt or payment details.
  const canViewStaffPayroll = [
    'view_payroll', 'manage_payroll_adjustments', 'create_payroll_payments', 'edit_payroll', 'approve_payroll',
  ].some(permission => permissions.has(permission));
  const canSettleDoctors = permissions.has('settle_doctors');
  const canViewPayroll = canViewStaffPayroll || canSettleDoctors;
  const payrollDiscounts = canViewPayroll
    ? payments
      .filter(payment => payment.discount > 0 && (
        canViewStaffPayroll
          ? (payment.discountCategory === 'employee' || payment.discountCategory === 'doctor' || !payment.discountCategory)
          : (payment.discountCategory === 'doctor' || !payment.discountCategory)
      ))
      .map(payment => ({
        id: payment.id,
        dateJalali: payment.dateJalali,
        discount: payment.discount,
        discountCategory: payment.discountCategory,
        discountEmployeeId: canViewStaffPayroll ? payment.discountEmployeeId : undefined,
        discountDoctorId: payment.discountDoctorId,
        discountDeductFromSalary: canViewStaffPayroll ? payment.discountDeductFromSalary : undefined,
      }))
    : [];

  if (canViewToday) {
    const todayPayments = payments.filter(payment => normalizeJalaliDate(payment.dateJalali) === today);
    if (!canViewPayroll) return JSON.stringify(todayPayments);
    // Today remains visible under view_payments; older history is reduced to
    // the exact deduction inputs needed by payroll calculations.
    const historicalDeductions = payrollDiscounts.filter(payment =>
      normalizeJalaliDate(payment.dateJalali) !== today
    );
    return JSON.stringify([...todayPayments, ...historicalDeductions]);
  }
  return JSON.stringify(payrollDiscounts);
}

function sanitizeInsuranceReceiptList(raw, session) {
  const receipts = parseRecordArray(raw, 'دریافت‌های بیمه ذخیره‌شده');
  const permissions = new Set(session?.permissions || []);
  const manager = session?.role === 'manager';
  const hasAny = items => manager || items.some(permission => permissions.has(permission));
  const canViewFullInsuranceReceipts = hasAny(['view_insurance']);
  if (canViewFullInsuranceReceipts) return JSON.stringify(receipts);

  const canViewInsuranceReceipts = hasAny(['receive_insurance_payments', 'approve_insurance']);
  if (canViewInsuranceReceipts) {
    // Review and receipt-entry workflows need reconciliation totals, not the
    // patient's identity or free-text notes. Patient details belong to the
    // separate referral-patient permission scope.
    return JSON.stringify(receipts.map(receipt => ({
      id: receipt.id,
      claimId: receipt.claimId,
      doctorId: receipt.doctorId,
      doctorName: receipt.doctorName,
      insurerId: receipt.insurerId,
      insurerName: receipt.insurerName,
      amount: receipt.amount,
      dateJalali: receipt.dateJalali,
      method: receipt.method,
      trackingNumber: receipt.trackingNumber,
      createdBy: receipt.createdBy,
    })));
  }

  const canViewAccountingReceipts = hasAny(['view_accounting']);
  const canViewPayroll = hasAny([
    'view_payroll', 'settle_doctors', 'manage_payroll_adjustments',
    'create_payroll_payments', 'edit_payroll', 'approve_payroll',
  ]);
  if (!canViewAccountingReceipts && !canViewPayroll) return JSON.stringify([]);

  // Accounting and payroll readers only need amounts, dates, insurer/doctor
  // references and reconciliation metadata. Patient names, file numbers and
  // free-text notes never cross the IPC boundary for these scopes.
  return JSON.stringify(receipts.map(receipt => ({
    id: receipt.id,
    claimId: receipt.claimId,
    doctorId: receipt.doctorId,
    doctorName: receipt.doctorName,
    insurerId: canViewAccountingReceipts ? receipt.insurerId : undefined,
    insurerName: canViewAccountingReceipts ? receipt.insurerName : undefined,
    amount: receipt.amount,
    dateJalali: receipt.dateJalali,
    method: canViewAccountingReceipts ? receipt.method : undefined,
    trackingNumber: canViewAccountingReceipts ? receipt.trackingNumber : undefined,
    createdBy: canViewAccountingReceipts ? receipt.createdBy : undefined,
  })));
}

function sanitizeInstallmentPlanList(raw, session) {
  const plans = parseRecordArray(raw, 'طرح‌های اقساط ذخیره‌شده');
  const permissions = new Set(session?.permissions || []);
  const canViewAll = session?.role === 'manager' || permissions.has('view_installments') || permissions.has('view_all_installments') || permissions.has('manage_installments');
  // A restricted payment grant is not a clinic-wide read grant. Patient-scoped
  // reads must use a dedicated Main-process operation; never return every plan.
  return JSON.stringify(canViewAll ? plans : []);
}

const TREATMENT_FINANCIAL_FIELDS = Object.freeze([
  'amount', 'grossAmount', 'finalAmount', 'finalPrice', 'discountAmount', 'insuranceAmount', 'patientAmount', 'insuranceShare', 'patientShare', 'discount', 'discountReason',
  'netPayable', 'isFullySettled', 'isFullDiscount', 'franchisePercent',
  'franchiseAmount', 'insuranceCapAmount', 'insuranceClaimBaseAmount', 'insuranceClaimTariffVersion',
  'referralInsuranceCapAmount', 'referralInsuranceUsedBefore', 'referralInsuranceRemainingBefore',
  'insuranceShareBeforeCap', 'referralCapExcessToPatient', 'referralCapOverrunConfirmed',
  'performedTariffId', 'tariffVersion', 'isInsuranceOnly', 'isFreeByZeroFranchise', 'serviceRole',
]);

function isTreatmentFinancialField(field) {
  return TREATMENT_FINANCIAL_FIELDS.includes(field) || /(?:amount|price|discount|share|payable|settled|tariff)/i.test(field);
}

const TREATMENT_NONNEGATIVE_AMOUNT_FIELDS = Object.freeze([
  'amount', 'grossAmount', 'finalAmount', 'finalPrice', 'discountAmount',
  'insuranceAmount', 'patientAmount', 'insuranceShare', 'patientShare',
  'discount', 'netPayable', 'franchiseAmount', 'insuranceCapAmount',
  'insuranceClaimBaseAmount', 'referralInsuranceCapAmount', 'referralInsuranceUsedBefore',
  'referralInsuranceRemainingBefore', 'insuranceShareBeforeCap', 'referralCapExcessToPatient',
]);
function validateTreatmentFinancialValues(treatment, changedFields = null) {
  const shouldValidate = field => !changedFields || changedFields.has(field);
  for (const field of TREATMENT_NONNEGATIVE_AMOUNT_FIELDS) {
    if (!shouldValidate(field)) continue;
    const value = treatment[field];
    if (value !== undefined && value !== null && (!Number.isSafeInteger(value) || value < 0)) {
      throw new Error('مقدار مالی درمان نامعتبر است: ' + field);
    }
  }
  for (const field of ['franchisePercent', 'discountPercent']) {
    if (!shouldValidate(field)) continue;
    const value = treatment[field];
    if (value !== undefined && value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100)) {
      throw new Error('درصد مالی درمان باید بین صفر تا صد باشد: ' + field);
    }
  }
  if (shouldValidate('discountReason') && treatment.discountReason !== undefined && treatment.discountReason !== null &&
      (typeof treatment.discountReason !== 'string' || treatment.discountReason.length > 500)) {
    throw new Error('علت تخفیف درمان معتبر نیست.');
  }
  for (const field of ['isFullySettled', 'isFullDiscount', 'isInsuranceOnly', 'isFreeByZeroFranchise', 'referralCapOverrunConfirmed']) {
    if (!shouldValidate(field)) continue;
    if (treatment[field] !== undefined && typeof treatment[field] !== 'boolean') {
      throw new Error('وضعیت مالی درمان معتبر نیست: ' + field);
    }
  }
}

function createTreatmentFinancialAuditEvents(existingRaw, incomingRaw, session, usersRaw, now = new Date()) {
  const existing = parseRecordArray(existingRaw, 'درمان‌های ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'درمان‌های ارسالی');
  const before = recordMap(existing, 'درمان');
  const after = recordMap(incoming, 'درمان');
  const users = parseRecordArray(usersRaw, 'حساب‌های کاربری ذخیره‌شده');
  const actor = users.find(user => user.id === session.userId && user.isActive !== false);
  if (!actor) throw new Error('حساب ثبت‌کننده گزارش مالی معتبر نیست.');
  const timestampJalali = getCurrentJalaliDateTehran(now) + ' - ' +
    new Intl.DateTimeFormat('fa-IR-u-nu-latn', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(now);
  const events = [];
  for (const [id, next] of after) {
    const previous = before.get(id);
    const changedFields = previous
      ? [...new Set([...Object.keys(previous), ...Object.keys(next)])].filter(field =>
          isTreatmentFinancialField(field) && JSON.stringify(stable(previous[field])) !== JSON.stringify(stable(next[field])))
      : Object.keys(next).filter(isTreatmentFinancialField);
    if (!changedFields.length) continue;
    const previousValues = Object.fromEntries(changedFields.map(field => [field, previous && previous[field] !== undefined ? previous[field] : null]));
    const newValues = Object.fromEntries(changedFields.map(field => [field, next[field] === undefined ? null : next[field]]));
    events.push({
      id: require('node:crypto').randomUUID(),
      actorId: session.userId,
      actorName: actor.fullName,
      treatmentId: id,
      module: 'درمان',
      action: previous ? 'ویرایش اطلاعات مالی درمان' : 'ثبت درمان با اطلاعات مالی',
      target: id,
      timestampJalali,
      occurredAtUtc: now.toISOString(),
      changedFields,
      previousValues,
      newValues,
      outcome: 'success',
      details: 'اطلاعات مالی درمان تغییر کرد.',
    });
  }
  return events;
}


function createFinancialAuditEvents(previousState, nextState, session, usersRaw, now = new Date()) {
  const previous = previousState || {};
  const next = nextState || {};
  const actorUsers = parseRecordArray(usersRaw, 'حساب‌های کاربری ذخیره‌شده');
  const events = [];
  const timestampJalali = getCurrentJalaliDateTehran(now) + ' - ' +
    new Intl.DateTimeFormat('fa-IR-u-nu-latn', {
      timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit',
      second: '2-digit', hourCycle: 'h23',
    }).format(now);

  const rows = (state, key, label) => parseRecordArray(state[key], label);
  const scalarFields = (record, fields) => fields.filter(field =>
    record && Object.prototype.hasOwnProperty.call(record, field) &&
    (record[field] === null || ['string', 'number', 'boolean'].includes(typeof record[field]))
  );
  const addEvent = (module, action, target, beforeRecord, afterRecord, fields, details) => {
    const changedFields = fields.filter(field =>
      JSON.stringify(stable(beforeRecord?.[field])) !== JSON.stringify(stable(afterRecord?.[field]))
    );
    if (!changedFields.length) return;
    const previousValues = Object.fromEntries(changedFields.map(field => [
      field, beforeRecord?.[field] === undefined ? null : beforeRecord[field],
    ]));
    const newValues = Object.fromEntries(changedFields.map(field => [
      field, afterRecord?.[field] === undefined ? null : afterRecord[field],
    ]));
    events.push({
      id: require('node:crypto').randomUUID(),
      actorId: session.userId,
      actorName: '',
      module,
      action,
      target: String(target || '').slice(0, 160),
      details,
      timestampJalali,
      occurredAtUtc: now.toISOString(),
      changedFields,
      previousValues,
      newValues,
      outcome: 'success',
    });
  };
  const diffCollection = (key, label, config) => {
    const before = recordMap(rows(previous, key, label), label);
    const after = recordMap(rows(next, key, label), label);
    for (const [id, record] of after) {
      const old = before.get(id);
      if (!old) {
        addEvent(config.module, config.createdAction, id, null, record,
          scalarFields(record, config.fields), config.createdDetails);
        continue;
      }
      const changed = config.fields.filter(field =>
        JSON.stringify(stable(old[field])) !== JSON.stringify(stable(record[field]))
      );
      if (!changed.length) continue;
      const action = config.updatedAction ? config.updatedAction(old, record, changed) : config.createdAction;
      addEvent(config.module, action, id, old, record, changed, config.updatedDetails || config.createdDetails);
    }
    if (config.deletedAction) {
      for (const [id, record] of before) {
        if (after.has(id)) continue;
        const deletedFields = (config.deletedFields || config.fields)
          .filter(field => Object.prototype.hasOwnProperty.call(record, field));
        addEvent(config.module, config.deletedAction, id, record, null,
          deletedFields, config.deletedDetails || config.deletedAction);
      }
    }
  };

  diffCollection('payments', 'رسید پرداخت', {
    module: 'پرداخت',
    createdAction: 'ثبت رسید دریافت وجه',
    updatedAction: (_old, _record, changed) => changed.includes('discountDeductFromSalary')
      ? 'تعیین تکلیف کسر تخفیف کارکنان از حقوق'
      : changed.some(field => ['grossAmount', 'netAmount', 'cashAmount', 'cardAmount'].includes(field))
        ? 'اصلاح مبلغ رسید پرداخت' : 'اصلاح اطلاعات رسید پرداخت',
    fields: ['receiptNumber', 'fileNumber', 'grossAmount', 'discount', 'netAmount',
      'cashAmount', 'cardAmount', 'paymentMethod', 'trackingNumber', 'dateJalali', 'time',
      'notes', 'discountReason', 'discountCategory', 'discountDeductFromSalary',
      'installmentPlanId', 'installmentId', 'installmentPaymentKind'],
    createdDetails: 'رسید دریافت وجه در Main Process ثبت شد.',
    updatedDetails: 'اصلاح مجاز رسید پرداخت در Main Process ثبت شد.',
    deletedAction: 'حذف رسید پرداخت',
    deletedDetails: 'رسید پرداخت با مجوز مستقل حذف شد؛ اثر مالی آن در مانده پرونده منعکس شد.',
  });

  diffCollection('claims', 'سند بیمه', {
    module: 'بیمه',
    createdAction: 'ایجاد مطالبه بیمه',
    updatedAction: (_old, _record, changed) => {
      if (changed.some(field => ['isClosed', 'closedAtJalali', 'closedBy'].includes(field))) return 'بستن مطالبه بیمه';
      if (changed.some(field => ['acceptedAmount', 'rejectedAmount', 'managerDecision',
        'decisionAppliedToPatient', 'decisionNotes', 'decisionDateJalali', 'status'].includes(field))) return 'ثبت نتیجه رسیدگی و تصمیم مالی بیمه';
      if (changed.some(field => ['preOpPhotoReceived', 'postOpPhotoReceived', 'cbctPhotoReceived'].includes(field))) return 'به‌روزرسانی چک‌لیست مدارک بیمه';
      if (changed.some(field => ['submissionStatus', 'submissionBatchNo', 'submissionDateJalali', 'submittedBy'].includes(field))) return 'ارسال مطالبه بیمه';
      return 'به‌روزرسانی مطالبه بیمه';
    },
    fields: ['fileNumber', 'treatmentId', 'insurerId', 'claimedAmount', 'expectedInsuranceAmount',
      'acceptedAmount', 'rejectedAmount', 'managerDecision', 'decisionAppliedToPatient',
      'decisionDateJalali', 'submissionStatus', 'submissionBatchNo', 'submissionDateJalali',
      'submittedBy', 'preOpPhotoReceived', 'postOpPhotoReceived', 'cbctPhotoReceived',
      'status', 'isClosed', 'closedAtJalali', 'closedBy'],
    createdDetails: 'مطالبه بیمه در Main Process ثبت شد.',
    updatedDetails: 'وضعیت یا اطلاعات مالی مطالبه بیمه در Main Process تغییر کرد.',
  });

  diffCollection('insurance_receipts', 'رسید وصول بیمه', {
    module: 'بیمه',
    createdAction: 'ثبت وصول وجه بیمه',
    fields: ['claimId', 'treatmentId', 'fileNumber', 'insurerId', 'amount',
      'dateJalali', 'method', 'trackingNumber', 'createdBy'],
    createdDetails: 'رسید وصول بیمه پس از اعتبارسنجی ارتباط و سقف مطالبه ثبت شد.',
  });

  diffCollection('expenses', 'هزینه', {
    module: 'حسابداری',
    createdAction: 'ثبت هزینه',
    fields: ['dateJalali', 'category', 'amount', 'method', 'description', 'createdBy'],
    createdDetails: 'هزینه در Main Process ثبت شد.',
  });

  diffCollection('doctor_commission_payments', 'تسویه کارانه پزشک', {
    module: 'حسابداری',
    createdAction: 'ثبت تسویه کارانه پزشک',
    fields: ['doctorId', 'doctorName', 'periodType', 'periodKey', 'amount',
      'paidAtJalali', 'paidBy', 'method', 'note'],
    createdDetails: 'سند تسویه کارانه پزشک ثبت شد.',
  });

  diffCollection('doctor_payroll_payments', 'پرداخت حقوق پزشک', {
    module: 'حسابداری',
    createdAction: 'ثبت پرداخت حقوق پزشک',
    fields: ['doctorId', 'doctorName', 'periodKey', 'paidAtJalali', 'paidBy',
      'method', 'purpose', 'allocations'],
    createdDetails: 'پرداخت حقوق پزشک در Main Process ثبت شد.',
  });

  const oldPlans = recordMap(rows(previous, 'installment_plans', 'طرح‌های اقساط'), 'طرح قسط');
  const newPlans = recordMap(rows(next, 'installment_plans', 'طرح‌های اقساط'), 'طرح قسط');
  for (const [planId, plan] of newPlans) {
    const oldPlan = oldPlans.get(planId);
    if (!oldPlan) {
      addEvent('اقساط', 'ایجاد طرح اقساط', planId, null, plan,
        scalarFields(plan, ['planNumber', 'fileNumber', 'totalAmount', 'downpayment', 'installmentCount',
          'firstDueDateJalali', 'status', 'balanceTransferred', 'createdBy', 'createdAtJalali', 'notes']),
        'طرح اقساط در Main Process ثبت شد.');
    } else if (oldPlan.status !== 'voided' && plan.status === 'voided') {
      addEvent('اقساط', 'ابطال طرح اقساط', planId, oldPlan, plan, ['status'],
        'طرح اقساط با حفظ سابقه و محاسبه مانده ابطال شد.');
    }
    if (!oldPlan) continue;
    const oldItems = recordMap(oldPlan.installments || [], 'قسط');
    const newItems = recordMap(plan.installments || [], 'قسط');
    for (const [installmentId, item] of newItems) {
      const oldItem = oldItems.get(installmentId);
      if (!oldItem) continue;
      const changed = ['paidAmount', 'status', 'paidDateJalali'].filter(field =>
        JSON.stringify(stable(oldItem[field])) !== JSON.stringify(stable(item[field]))
      );
      if (changed.length) {
        addEvent('اقساط', 'ثبت پرداخت قسط', String(planId) + '/' + installmentId,
          oldItem, item, changed, 'پرداخت قسط به شناسه همان طرح و همان قسط متصل شد.');
      }
    }
  }

  const oldStaff = recordMap(rows(previous, 'staff', 'پرسنل'), 'پرسنل');
  const newStaff = recordMap(rows(next, 'staff', 'پرسنل'), 'پرسنل');
  for (const [staffId, staff] of newStaff) {
    const old = oldStaff.get(staffId);
    if (!old) continue;
    for (const [collection, module, createdAction, fieldList] of [
      ['payrollAdjustments', 'حقوق پرسنل', 'ثبت قلم فیش حقوقی',
        ['category', 'direction', 'dateJalali', 'amount', 'reason', 'createdBy', 'deductFromSalary']],
      ['payrollPayments', 'حقوق پرسنل', 'ثبت واریز حقوق پرسنل',
        ['periodKey', 'amount', 'paidAtJalali', 'paidBy', 'method', 'note']],
    ]) {
      const oldRows = recordMap(Array.isArray(old[collection]) ? old[collection] : [], 'سابقه حقوق');
      const newRows = recordMap(Array.isArray(staff[collection]) ? staff[collection] : [], 'سابقه حقوق');
      for (const [recordId, record] of newRows) {
        const oldRecord = oldRows.get(recordId);
        const changed = oldRecord
          ? fieldList.filter(field => JSON.stringify(stable(oldRecord[field])) !== JSON.stringify(stable(record[field])))
          : scalarFields(record, fieldList);
        if (!changed.length) continue;
        const action = oldRecord && changed.includes('deductFromSalary')
          ? 'تأیید کسر از حقوق' : createdAction;
        addEvent(module, action, String(staffId) + '/' + recordId,
          oldRecord || null, record, changed, 'سابقه حقوق پرسنل در Main Process تغییر کرد.');
      }
    }
  }

  if (!events.length) return events;
  const actor = actorUsers.find(user => user.id === session?.userId && user.isActive);
  if (!actor) throw new Error('حساب ثبت‌کننده گزارش مالی معتبر نیست.');
  return events.map(event => ({ ...event, actorName: actor.fullName }));
}

function prepareTreatmentUpdateWithAudit(existingTreatmentsRaw, incomingTreatmentsRaw, session, usersRaw, existingAuditRaw, now = new Date()) {
  // Validate the authenticated Main actor before evaluating renderer-supplied
  // treatment data so an invalid/spoofed actor cannot probe later validation paths.
  const authenticatedUsers = parseRecordArray(usersRaw, 'حساب‌های کاربری ذخیره‌شده');
  const authenticatedActor = authenticatedUsers.find(user =>
    user.id === session?.userId && user.isActive !== false
  );
  if (!authenticatedActor) throw new Error('حساب ثبت‌کننده گزارش مالی معتبر نیست.');
  // A single-key write has no companion renderer state to disambiguate financial
  // redaction. Reject attempted non-redacted financial edits from users who cannot
  // read those fields; mergeTreatments still preserves zeroed UI placeholders on
  // ordinary metadata updates.
  const existingRows = parseRecordArray(existingTreatmentsRaw, 'درمان‌های ذخیره‌شده');
  const incomingRows = parseRecordArray(incomingTreatmentsRaw, 'درمان‌های ارسالی');
  const before = recordMap(existingRows, 'درمان');
  const canReadFinancials = session?.role === 'manager' ||
    (session?.permissions || []).includes('view_financial_balance');
  if (!canReadFinancials) {
    for (const next of incomingRows) {
      const previous = before.get(next.id);
      if (!previous) continue;
      const changedFinancialFields = [...new Set([...Object.keys(previous), ...Object.keys(next)])].filter(field =>
        isTreatmentFinancialField(field) && field !== 'isInsuranceOnly' &&
        JSON.stringify(stable(previous[field])) !== JSON.stringify(stable(next[field]))
      );
      const containsNonRedactedValue = changedFinancialFields.some(field => {
        const value = next[field];
        return value !== undefined && value !== null && value !== '' && value !== false && value !== 0;
      });
      if (containsNonRedactedValue) {
        throw new Error('برای تغییر اطلاعات مالی درمان، دسترسی مشاهده و مجوز مستقل اطلاعات مالی لازم است.');
      }
    }
  }
  const treatments = mergeTreatments(existingTreatmentsRaw, incomingTreatmentsRaw, session, usersRaw, getCurrentJalaliDateTehran(now));
  const financialEvents = createTreatmentFinancialAuditEvents(
    existingTreatmentsRaw, treatments, session, usersRaw, now,
  );
  const existingAudit = parseRecordArray(existingAuditRaw, 'گزارش ممیزی ذخیره‌شده');
  return {
    treatments,
    audit: JSON.stringify([...financialEvents, ...existingAudit]),
  };
}

function mergeSafeAuditUpdates(existingRaw, incoming, session, usersRaw, now = new Date()) {
  if (!Array.isArray(incoming)) throw new Error('گزارش ممیزی معتبر نیست.');
  const existing = parseRecordArray(existingRaw, 'گزارش ممیزی ذخیره‌شده');
  const existingIds = new Set(existing.map(entry => entry.id));
  const users = parseRecordArray(usersRaw, 'حساب‌های کاربری ذخیره‌شده');
  const actor = users.find(user => user.id === session.userId && user.isActive);
  if (!actor) throw new Error('حساب ثبت‌کننده گزارش ممیزی معتبر نیست.');
  const timestampJalali = getCurrentJalaliDateTehran(now) + ' - ' +
    new Intl.DateTimeFormat('fa-IR-u-nu-latn', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(now);
  const additions = [];
  const seen = new Set(existingIds);
  for (const entry of incoming) {
    // The renderer echoes the complete audit collection whenever any clinic state
    // changes. Financial audit rows are created by Main and intentionally contain
    // reserved fields. Existing IDs are immutable history, not new client events:
    // ignore them before validating the shape of genuinely new renderer entries.
    if (entry && typeof entry === 'object' && !Array.isArray(entry) &&
        typeof entry.id === 'string' && existingIds.has(entry.id)) {
      continue;
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
        typeof entry.id !== 'string' || !entry.id || entry.id.length > 128 ||
        typeof entry.module !== 'string' || !entry.module || entry.module.length > 100 ||
        typeof entry.action !== 'string' || !entry.action || entry.action.length > 160 ||
        (entry.outcome !== 'success' && entry.outcome !== 'failure') ||
        (entry.details !== undefined && (typeof entry.details !== 'string' || entry.details.length > 3000)) ||
        (entry.target !== undefined && (typeof entry.target !== 'string' || entry.target.length > 160)) ||
        (entry.reason !== undefined && (typeof entry.reason !== 'string' || entry.reason.length > 1000)) ||
        entry.treatmentId !== undefined || entry.changedFields !== undefined ||
        entry.previousValues !== undefined || entry.newValues !== undefined ||
        entry.occurredAtUtc !== undefined ||
        typeof entry.action === 'string' && (entry.action.trim().includes('اطلاعات مالی درمان') || entry.action.trim().includes('ثبت درمان با اطلاعات مالی'))) {
      throw new Error('ساختار رویداد ممیزی جدید معتبر نیست یا شامل فیلدهای رزروشده است.');
    }
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    additions.push({
      id: entry.id,
      actorId: session.userId,
      actorName: actor.fullName,
      module: entry.module,
      action: entry.action,
      target: entry.target,
      details: entry.details,
      outcome: entry.outcome,
      reason: entry.reason,
      timestampJalali,
      occurredAtUtc: now.toISOString(),
    });
  }
  return JSON.stringify([...additions, ...existing]);
}

function getPatientInstallmentAccess(session) {
  const permissions = new Set(session?.permissions || []);
  const canViewAll = session?.role === 'manager' ||
    permissions.has('view_installments') ||
    permissions.has('view_all_installments') ||
    permissions.has('manage_installments');
  // Keep this list aligned with PATIENT_RECORD_ACCESS_PERMISSIONS in the
  // renderer: these grants can select a patient, but do not grant clinic-wide
  // installment visibility by themselves.
  const canViewPatient = session?.role === 'manager' || [
    'view_patients', 'view_all_patients', 'edit_patients', 'view_financial_balance',
    'view_referral_letters', 'create_referral_letters', 'edit_referral_letters',
    'view_appointments', 'create_appointments', 'edit_appointments', 'cancel_appointments',
    'delete_appointments', 'approve_appointments',
    'view_treatments', 'view_all_treatments', 'view_hidden_treatments', 'manage_hidden_treatments',
    'create_treatments', 'edit_treatments', 'delete_treatments', 'edit_treatment_financials',
    'view_insurance_only_treatments', 'create_insurance_only_treatments', 'edit_insurance_only_treatments',
    'view_dental_chart', 'edit_dental_chart',
    'view_payments', 'create_payments', 'edit_payments', 'delete_payments', 'approve_payments',
    'create_installment_plans', 'edit_installment_plans', 'void_installment_plans',
    'manage_installments', 'manage_installments_restricted', 'view_patient_installments',
    'view_installments', 'view_all_installments', 'pay_installments', 'approve_installments',
    'view_insurance', 'submit_insurance_claims',
    'manage_discounts',
  ].some(permission => permissions.has(permission));
  const canViewRestricted = !canViewAll && canViewPatient &&
    ['view_patient_installments', 'manage_installments_restricted', 'pay_installments', 'create_installment_plans', 'delete_payments']
      .some(permission => permissions.has(permission));
  return { canViewAll, canViewRestricted };
}

function sanitizeRestrictedInstallmentPlans(raw, fileNumber, patientName = '', includePatientDetails = false) {
  const plans = parseRecordArray(raw, 'طرح‌های اقساط ذخیره‌شده');
  const selectedPatientPlans = plans.filter(plan => plan.fileNumber === fileNumber && plan.status !== 'voided');

  if (includePatientDetails) {
    // The caller is bound to one selected patient. Reveal that patient's plan
    // and installment status, but never expose receipts, creator identity or
    // notes, and never return plans for another patient.
    return JSON.stringify(selectedPatientPlans.map(plan => ({
      id: plan.id,
      planNumber: plan.planNumber,
      fileNumber: plan.fileNumber,
      patientName,
      totalAmount: plan.totalAmount,
      downpayment: plan.downpayment,
      installmentCount: plan.installmentCount,
      firstDueDateJalali: plan.firstDueDateJalali,
      status: plan.status,
      installments: (Array.isArray(plan.installments) ? plan.installments : [])
        .filter(item => Number.isSafeInteger(item.amount) && Number.isSafeInteger(item.paidAmount))
        .map(item => ({
          id: item.id,
          installmentIndex: item.installmentIndex,
          dueDateJalali: item.dueDateJalali,
          amount: item.amount,
          paidAmount: item.paidAmount,
          status: item.paidAmount >= item.amount ? 'paid' : item.paidAmount > 0 ? 'partial' : 'unpaid',
        })),
      createdBy: '',
      createdAtJalali: '',
    })));
  }

  return JSON.stringify(selectedPatientPlans
    .filter(plan => plan.status !== 'completed' && Array.isArray(plan.installments) &&
      plan.installments.some(item => Number.isSafeInteger(item.amount) && Number.isSafeInteger(item.paidAmount) && item.amount > item.paidAmount))
    .map(plan => ({
      id: plan.id, planNumber: 0, fileNumber: plan.fileNumber, patientName,
      totalAmount: 0, downpayment: 0, installmentCount: 0, firstDueDateJalali: '',
      status: 'active',
      installments: (Array.isArray(plan.installments) ? plan.installments : [])
        .filter(item => Number.isSafeInteger(item.amount) && Number.isSafeInteger(item.paidAmount) && item.amount > item.paidAmount)
        .map(item => ({
          id: item.id, installmentIndex: item.installmentIndex, dueDateJalali: item.dueDateJalali,
          amount: item.amount, paidAmount: item.paidAmount,
           status: item.paidAmount >= item.amount ? 'paid' : item.paidAmount > 0 ? 'partial' : 'unpaid',
        })),
      createdBy: '', createdAtJalali: '',
    })));
}
function getRestrictedInstallmentBalanceDeltas(existingRaw, incomingRaw, session, selectedFileNumber, deletedInstallmentReceiptDeltas = new Map()) {
  const existing = parseRecordArray(existingRaw, 'طرح‌های اقساط ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'طرح‌های اقساط ارسالی');
  mergeRestrictedInstallmentPlanUpdates(existing, incoming, session, selectedFileNumber, deletedInstallmentReceiptDeltas);
  const before = recordMap(existing, 'طرح قسط');
  const deltas = new Map();
  for (const plan of incoming) {
    const previous = before.get(plan.id);
    if (!previous || plan.fileNumber !== selectedFileNumber) continue;
    const previousItems = recordMap(previous.installments || [], 'قسط');
    for (const item of plan.installments || []) {
      const old = previousItems.get(item.id);
      const delta = item.paidAmount - (old?.paidAmount || 0);
      if (delta < 0) {
        const deletion = deletedInstallmentReceiptDeltas.get(JSON.stringify([plan.id, item.id]));
        if (!deletion || deletion.fileNumber !== plan.fileNumber || deletion.amount !== -delta) throw new Error('افزایش مانده اقساط فقط در برابر حذف رسید معتبر همان قسط مجاز است.');
        deltas.set(plan.fileNumber, (deltas.get(plan.fileNumber) || 0) + delta);
      } else if (delta > 0) deltas.set(plan.fileNumber, (deltas.get(plan.fileNumber) || 0) + delta);
    }
  }
  return deltas;
}

function getRestrictedInstallmentPaymentDeltas(existingRaw, incomingRaw, session, selectedFileNumber, deletedInstallmentReceiptDeltas = new Map()) {
  const existing = parseRecordArray(existingRaw, 'طرح‌های اقساط ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'طرح‌های اقساط ارسالی');
  mergeRestrictedInstallmentPlanUpdates(existing, incoming, session, selectedFileNumber, deletedInstallmentReceiptDeltas);
  const before = recordMap(existing, 'طرح قسط');
  const deltas = new Map();
  for (const plan of incoming) {
    const previous = before.get(plan.id);
    if (!previous || plan.fileNumber !== selectedFileNumber) continue;
    const previousItems = recordMap(previous.installments || [], 'قسط');
    for (const item of plan.installments || []) {
      const old = previousItems.get(item.id);
      const delta = item.paidAmount - (old?.paidAmount || 0);
      if (delta <= 0) continue;
      if (!Number.isSafeInteger(delta) || !Number.isSafeInteger(plan.fileNumber) || plan.fileNumber <= 0) {
        throw new Error('افزایش پرداخت قسط برای اتصال به طرح و پرونده معتبر نیست.');
      }
      deltas.set(JSON.stringify([plan.id, item.id]), { fileNumber: plan.fileNumber, amount: delta });
    }
  }
  return deltas;
}

function validateRestrictedInstallmentReceipts(existingPaymentsRaw, incomingPaymentsRaw, installmentDeltas) {
  const deltas = installmentDeltas instanceof Map ? installmentDeltas : new Map();
  if (incomingPaymentsRaw === undefined || incomingPaymentsRaw === null) {
    if (deltas.size) throw new Error('ثبت پرداخت قسط بدون رسید دریافت وجه مجاز نیست.');
    return true;
  }
  const existing = parseRecordArray(existingPaymentsRaw, 'پرداخت‌های ذخیره‌شده');
  const incoming = parseRecordArray(incomingPaymentsRaw, 'پرداخت‌های ارسالی');
  const before = recordMap(existing, 'رسید پرداخت');
  const totals = new Map();
  for (const payment of incoming) {
    if (before.has(payment.id)) continue;
    const hasInstallmentLink = payment.installmentPlanId !== undefined || payment.installmentId !== undefined;
    const isInstallmentReceipt = typeof payment.notes === 'string' && payment.notes.includes('پرداخت قسط');
    if (!hasInstallmentLink && !isInstallmentReceipt) continue;
    if (!isInstallmentReceipt || typeof payment.installmentPlanId !== 'string' || !payment.installmentPlanId.trim() ||
        typeof payment.installmentId !== 'string' || !payment.installmentId.trim() ||
        !Number.isSafeInteger(payment.fileNumber) || payment.fileNumber <= 0 ||
        !Number.isSafeInteger(payment.grossAmount) || payment.grossAmount <= 0 ||
        !Number.isSafeInteger(payment.discount) || payment.discount !== 0 ||
        !Number.isSafeInteger(payment.netAmount) || payment.netAmount <= 0 ||
        !Number.isSafeInteger(payment.cashAmount) || payment.cashAmount < 0 ||
        !Number.isSafeInteger(payment.cardAmount) || payment.cardAmount < 0 ||
        payment.grossAmount !== payment.netAmount ||
        payment.cashAmount + payment.cardAmount !== payment.netAmount) {
      throw new Error('رسید پرداخت قسط باید شناسه طرح و قسط صحیح، بدون تخفیف و با مبلغ دریافتی معتبر داشته باشد.');
    }
    const installmentKey = JSON.stringify([payment.installmentPlanId, payment.installmentId]);
    const expected = deltas.get(installmentKey);
    if (!expected || expected.fileNumber !== payment.fileNumber) {
      throw new Error('رسید پرداخت قسط باید به همان طرح، همان قسط و همان پرونده متصل باشد.');
    }
    const total = (totals.get(installmentKey) || 0) + payment.netAmount;
    if (!Number.isSafeInteger(total)) throw new Error('مجموع رسید قسط از محدوده عددی مجاز خارج است.');
    totals.set(installmentKey, total);
  }
  const keys = new Set([...deltas.keys(), ...totals.keys()]);
  for (const key of keys) {
    const expected = deltas.get(key);
    if (!expected) throw new Error('رسید پرداخت قسط باید به همان طرح، همان قسط و همان پرونده متصل باشد.');
    if (!totals.has(key)) throw new Error('ثبت پرداخت قسط بدون رسید دریافت وجه مجاز نیست.');
    if (totals.get(key) !== expected.amount) {
      throw new Error('مبلغ رسید پرداخت قسط باید دقیقاً با افزایش پرداخت همان قسط در همان طرح مطابقت داشته باشد.');
    }
  }
  return true;
}

function assertSingleInstallmentWriteAllowed() {
  throw new Error('هر تغییر طرح اقساط باید همراه با پرونده، رسید و گزارش ممیزی در مسیر ذخیره‌سازی اتمیک ثبت شود.');
}

function mergeRestrictedInstallmentPlanUpdates(existingRaw, incomingRaw, session, selectedFileNumber, deletedInstallmentReceiptDeltas = new Map()) {
  const canPay = session.permissions.includes('manage_installments_restricted') || session.permissions.includes('pay_installments');
  const canDeleteReceipts = session.permissions.includes('delete_payments') && deletedInstallmentReceiptDeltas.size > 0;
  const existing = parseRecordArray(existingRaw, 'طرح‌های اقساط ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'طرح‌های اقساط ارسالی');
  const before = recordMap(existing, 'طرح قسط');
  const changedIncoming = incoming.filter(plan => {
    const previous = before.get(plan.id);
    if (!previous || !Array.isArray(plan.installments)) return true;
    const previousItems = recordMap(previous.installments || [], 'قسط');
    if (plan.installments.length !== previousItems.size) return true;
    return plan.installments.some(item => {
      const old = previousItems.get(item.id);
      return !old || item.paidAmount !== old.paidAmount;
    });
  });
  if (changedIncoming.length === 0) return JSON.stringify(existing);
  if (!canPay && !canDeleteReceipts) throw new Error(session.permissions.includes('delete_payments') ? 'مجوز حذف رسید اجازه ثبت پرداخت قسط جدید را نمی‌دهد.' : 'برای تغییر اقساط، مجوز محدود اقساط (ثبت پرداخت یا حذف رسید) لازم است.');
  if (!Number.isSafeInteger(selectedFileNumber) || selectedFileNumber <= 0) {
    throw new Error('پرونده انتخاب‌شده برای پرداخت قسط معتبر نیست.');
  }
  const updates = new Map();
  for (const plan of changedIncoming) {
    if (plan.fileNumber !== selectedFileNumber) throw new Error('پرداخت قسط خارج از پرونده انتخاب‌شده مجاز نیست.');
    const previous = before.get(plan.id);
    if (!previous || previous.fileNumber !== selectedFileNumber) throw new Error('طرح قسط انتخاب‌شده معتبر نیست.');
    if (!Array.isArray(plan.installments)) throw new Error('اقساط ارسالی معتبر نیستند.');
    const previousItems = recordMap(previous.installments || [], 'قسط');
    const hasReceiptDeletion = [...deletedInstallmentReceiptDeltas.keys()].some(key => JSON.parse(key)[0] === previous.id);
    if (previous.status === 'voided' || (previous.status === 'completed' && !hasReceiptDeletion)) {
      for (const item of plan.installments) {
        const old = previousItems.get(item.id);
        if (!old || old.installmentIndex !== item.installmentIndex || old.amount !== item.amount || old.paidAmount !== item.paidAmount) {
          throw new Error('طرح بسته‌شده قابل تغییر نیست.');
        }
      }
      continue;
    }
    const seenInstallments = new Set();
    const nextItems = new Map();
    for (const item of plan.installments) {
      const old = previousItems.get(item.id);
      if (seenInstallments.has(item.id)) throw new Error('شناسه قسط در درخواست تکراری است.');
      seenInstallments.add(item.id);
      if (!old || !Number.isSafeInteger(old.amount) || old.amount <= 0 ||
          !Number.isSafeInteger(old.paidAmount) || old.paidAmount < 0 || old.paidAmount > old.amount ||
          old.installmentIndex !== item.installmentIndex || old.amount !== item.amount ||
          !Number.isSafeInteger(item.paidAmount) || item.paidAmount < 0 || item.paidAmount > old.amount) {
        throw new Error('اطلاعات قسط خارج از محدوده پرداخت مجاز است.');
      }
      const paymentDelta = item.paidAmount - old.paidAmount;
      if (paymentDelta > 0 && !canPay) {
        throw new Error('مجوز حذف رسید اجازه ثبت پرداخت قسط جدید را نمی‌دهد.');
      }
      if (paymentDelta < 0) {
        const deletion = deletedInstallmentReceiptDeltas.get(JSON.stringify([plan.id, item.id]));
        if (!session.permissions.includes('delete_payments') || !deletion || deletion.fileNumber !== selectedFileNumber || deletion.fileNumber !== plan.fileNumber || deletion.amount !== -paymentDelta) throw new Error('کاهش مبلغ قسط فقط در برابر حذف رسید معتبر همان پرونده و قسط مجاز است.');
      }
      const paymentIncreased = paymentDelta > 0;
      const status = item.paidAmount >= old.amount ? 'paid' : item.paidAmount > 0 ? 'partial' : 'unpaid';
      const { paidDateJalali: _oldPaidDate, ...oldWithoutPaidDate } = old;
      nextItems.set(item.id, {
        ...oldWithoutPaidDate,
        paidAmount: item.paidAmount,
        status,
        ...(paymentIncreased
          ? { paidDateJalali: getCurrentJalaliDateTehran() }
          : item.paidAmount > 0 && old.paidDateJalali ? { paidDateJalali: old.paidDateJalali } : {}),
      });
    }
    const mergedInstallments = (previous.installments || []).map(item => nextItems.get(item.id) || item);
    updates.set(plan.id, { ...previous, installments: mergedInstallments, status: mergedInstallments.every(item => item.paidAmount === item.amount) ? 'completed' : 'active' });
  }
  return JSON.stringify(existing.map(plan => updates.get(plan.id) || plan));
}

function sanitizeStaffList(raw, session) {
  const staff = parseRecordArray(raw, 'فهرست پرسنل ذخیره‌شده');
  const permissions = new Set(session?.permissions || []);
  const manager = session?.role === 'manager';
  const hasAny = items => manager || items.some(permission => permissions.has(permission));

  const canViewDirectory = hasAny(['view_staff', 'manage_staff', 'edit_staff', 'delete_staff']);
  const canViewAllPayroll = hasAny([
    'view_payroll', 'manage_payroll_adjustments', 'create_payroll_payments', 'edit_payroll', 'approve_payroll',
  ]);
  const canSettleDoctors = hasAny(['settle_doctors']);
  const canViewShiftRoster = hasAny([
    'view_shifts', 'create_shifts', 'edit_shifts', 'manage_shifts', 'delete_shifts', 'approve_shifts',
  ]);
  const canSelectDoctors = hasAny([
    'select_doctors', 'create_patients', 'edit_patients',
    'view_appointments', 'create_appointments', 'edit_appointments', 'cancel_appointments', 'delete_appointments', 'approve_appointments',
    'view_treatments', 'view_all_treatments', 'create_treatments', 'edit_treatments',
    'view_insurance_only_treatments', 'create_insurance_only_treatments', 'edit_insurance_only_treatments',
    'view_reports',
  ]) || canSettleDoctors;
  const canSelectAssistants = hasAny([
    'select_assistants', 'view_treatments', 'view_all_treatments', 'create_treatments', 'edit_treatments',
  ]);
  const canSelectDiscountRecipients = hasAny(['manage_discounts']);

  const visible = staff.filter(member =>
    manager ||
    canViewDirectory ||
    canViewAllPayroll ||
    (canViewShiftRoster && (member.role === 'doctor' || member.role === 'assistant')) ||
    (member.role === 'doctor' && canSelectDoctors && member.status === 'active') ||
    (member.role === 'assistant' && canSelectAssistants && member.status === 'active') ||
    (member.role !== 'doctor' && canSelectDiscountRecipients && member.status === 'active')
  );

  return JSON.stringify(visible.map(member => {
    if (manager) return member;

    const isScopedDoctorSettlement = canSettleDoctors && member.role === 'doctor';
    if (!canViewDirectory && !canViewAllPayroll && !isScopedDoctorSettlement) {
      // Selection-only projection: provider/employee identity, never HR or payroll data.
      return {
        id: member.id,
        fullName: member.fullName,
        nationalId: '',
        phone: '',
        role: member.role,
        payModel: 'fixed',
        baseRate: 0,
        status: member.status,
        startDateJalali: '',
      };
    }

    const canViewPayroll = canViewAllPayroll || isScopedDoctorSettlement;
    const canViewBankInfo = permissions.has('view_payroll') || permissions.has('edit_payroll') || isScopedDoctorSettlement;
    const canViewNationalId = permissions.has('view_national_id');
    const canViewStaffContact = permissions.has('view_staff') || permissions.has('edit_staff') || permissions.has('manage_staff');
    const canManageStaff = permissions.has('manage_staff');
    return {
      ...member,
      nationalId: canViewNationalId ? member.nationalId : '',
      ...(Object.prototype.hasOwnProperty.call(member, 'phone')
        ? { phone: canViewStaffContact ? member.phone : '' }
        : {}),
      notes: canManageStaff ? member.notes : undefined,
      payModel: canViewPayroll ? member.payModel : 'fixed',
      baseRate: canViewPayroll ? member.baseRate : 0,
      overtimeRate: canViewPayroll ? member.overtimeRate : undefined,
      doctorCommissionRate: canViewPayroll ? member.doctorCommissionRate : undefined,
      doctorCommissionRates: canViewPayroll ? member.doctorCommissionRates : undefined,
      doctorCommissionRateHistory: canViewPayroll ? member.doctorCommissionRateHistory : undefined,
      insuranceCommissionBasis: canViewPayroll ? member.insuranceCommissionBasis : undefined,
      doctorCommissionSchedules: canViewPayroll ? member.doctorCommissionSchedules : undefined,
      bankInfo: canViewBankInfo ? member.bankInfo : undefined,
      payrollAdjustments: canViewPayroll ? member.payrollAdjustments : undefined,
      payrollPayments: canViewPayroll ? member.payrollPayments : undefined,
    };
  }));
}

function sanitizeShiftList(raw, session) {
  const shifts = parseRecordArray(raw, 'فهرست شیفت‌های ذخیره‌شده');
  const permissions = new Set(session?.permissions || []);
  const manager = session?.role === 'manager';
  const hasAny = items => manager || items.some(permission => permissions.has(permission));
  const canViewFullShiftDetails = hasAny([
    'view_shifts', 'create_shifts', 'edit_shifts', 'manage_shifts', 'delete_shifts', 'approve_shifts',
  ]);
  if (manager || canViewFullShiftDetails) return JSON.stringify(shifts);

  const canViewPayrollInputs = hasAny([
    'view_payroll', 'manage_payroll_adjustments', 'create_payroll_payments', 'edit_payroll', 'approve_payroll',
  ]);
  if (!canViewPayrollInputs) return JSON.stringify([]);

  // Payroll needs attendance hours, shift units and presence only. Doctor
  // assignments, creator identity and private notes remain shift-module data.
  return JSON.stringify(shifts.map(shift => ({
    ...shift,
    doctorIds: [],
    doctorNames: [],
    createdBy: '',
    notes: undefined,
  })));
}

function sanitizeTariffList(raw, session) {
  const tariffs = parseRecordArray(raw, 'فهرست تعرفه‌های ذخیره‌شده');
  const permissions = new Set(session?.permissions || []);
  const manager = session?.role === 'manager';
  const canViewFullTariffs = manager || [
    'view_tariffs', 'manage_tariffs',
    'create_tariffs', 'edit_tariffs', 'delete_tariffs', 'approve_tariffs',
  ].some(permission => permissions.has(permission));
  if (canViewFullTariffs) return JSON.stringify(tariffs);

  const canViewInsuranceServices = [
    'view_insurance_services', 'create_insurance_services', 'edit_insurance_services', 'delete_insurance_services', 'approve_insurance_services',
  ].some(permission => permissions.has(permission));
  if (canViewInsuranceServices) {
    return JSON.stringify(tariffs.map(tariff => ({
      id: tariff.id, insuranceId: tariff.insuranceId, tariffType: tariff.tariffType,
      serviceCode: tariff.serviceCode, serviceName: tariff.serviceName,
      freePrice: tariff.freePrice, contractPrice: tariff.contractPrice,
      insuranceShare: tariff.insuranceShare, patientShare: tariff.patientShare,
      version: tariff.version, validFromJalali: tariff.validFromJalali, isActive: tariff.isActive,
    })));
  }

  const canUseTreatmentTariffs = permissions.has('create_treatments') || permissions.has('edit_treatments');
  if (!canUseTreatmentTariffs) return JSON.stringify([]);

  // Treatment entry needs active service codes and prices, not inactive tariff
  // history or tariff-administration metadata.
  return JSON.stringify(tariffs
    .filter(tariff => tariff.isActive !== false)
    .map(tariff => ({
      id: tariff.id,
      insuranceId: tariff.insuranceId,
      tariffType: tariff.tariffType,
      serviceCode: tariff.serviceCode,
      serviceName: tariff.serviceName,
      freePrice: tariff.freePrice,
      contractPrice: tariff.contractPrice,
      version: tariff.version,
      isActive: true,
    })));
}

function sanitizeInsurerList(raw, session) {
  const insurers = parseRecordArray(raw, 'فهرست شرکت‌های بیمه ذخیره‌شده');
  const permissions = new Set(session?.permissions || []);
  const fullDetails = session?.role === 'manager' ||
    [
      'view_insurance',
      'create_insurance', 'edit_insurance', 'delete_insurance', 'approve_insurance',
    ].some(permission => permissions.has(permission));
  if (fullDetails) return JSON.stringify(insurers);

  const insuranceWorkflowReference = [
    'submit_insurance_claims', 'receive_insurance_payments',
  ].some(permission => permissions.has(permission));
  if (insuranceWorkflowReference) {
    return JSON.stringify(insurers
      .filter(insurer => insurer.isActive === true)
      .map(insurer => ({
        id: insurer.id,
        name: insurer.name,
        isActive: true,
        contractNumber: '',
        validityJalali: '',
        capAmount: undefined,
        notes: undefined,
      })));
  }

  const referenceOnly = [
    'manage_tariffs', 'create_tariffs', 'edit_tariffs', 'delete_tariffs', 'approve_tariffs',
    'approve_insurance',
    'view_insurance_services', 'create_insurance_services', 'edit_insurance_services',
    'delete_insurance_services', 'approve_insurance_services',
    'create_referral_letters', 'create_treatments', 'edit_treatments',
  ].some(permission => permissions.has(permission));
  if (referenceOnly) {
    return JSON.stringify(insurers
      .filter(insurer => insurer.isActive === true)
      .map(insurer => ({ id: insurer.id, name: insurer.name, isActive: true })));
  }

  return JSON.stringify(insurers.map(insurer => ({
    ...insurer, contractNumber: '', validityJalali: '',
    capAmount: undefined, notes: undefined,
  })));
}

function sanitizeClaimList(raw, session, treatmentsRaw) {
  const claims = parseRecordArray(raw, 'فهرست اسناد بیمه ذخیره‌شده');
  const permissions = new Set(session?.permissions || []);
  const manager = session?.role === 'manager';
  const canViewFullClaims = manager || [
    'view_insurance', 'submit_insurance_claims', 'approve_insurance',
  ].some(permission => permissions.has(permission));
  const canReceiveClaimsOnly = !manager &&
    permissions.has('receive_insurance_payments') &&
    !permissions.has('view_insurance') &&
    !permissions.has('submit_insurance_claims') &&
    !permissions.has('approve_insurance');
  if (canReceiveClaimsOnly) {
    return JSON.stringify(claims.map(claim => ({
      id: claim.id,
      fileNumber: claim.fileNumber,
      patientName: claim.patientName,
      insurerId: claim.insurerId,
      insurerName: claim.insurerName,
      treatmentId: claim.treatmentId,
      serviceName: claim.serviceName,
      letterOfIntroNumber: claim.letterOfIntroNumber,
      claimedAmount: claim.claimedAmount,
      expectedInsuranceAmount: claim.expectedInsuranceAmount,
      grossTreatmentAmount: claim.grossTreatmentAmount,
      acceptedAmount: claim.acceptedAmount,
      rejectedAmount: claim.rejectedAmount,
      status: claim.status,
      submissionStatus: claim.submissionStatus,
      managerDecision: claim.managerDecision,
      isInsuranceOnly: claim.isInsuranceOnly,
      isClosed: claim.isClosed,
    })));
  }
  // Treatment entry needs only referral usage totals. Do not expose claim workflow,
  // patient identity, uploaded documents or settlement decisions to treatment creators.
  if (!canViewFullClaims && permissions.has('create_treatments')) {
    const treatments = treatmentsRaw == null
      ? []
      : parseRecordArray(treatmentsRaw, 'درمان‌های پیوندشده برای محاسبه سقف معرفی‌نامه');
    const treatmentsById = new Map(treatments.map(treatment => [treatment.id, treatment]));
    return JSON.stringify(claims.map(claim => {
      let expectedInsuranceAmount = claim.expectedInsuranceAmount;
      if (expectedInsuranceAmount === undefined || expectedInsuranceAmount === null) {
        const linkedTreatment = treatmentsById.get(claim.treatmentId);
        const performedTreatment = linkedTreatment?.serviceRole === 'insurance_claim' && linkedTreatment.parentTreatmentId
          ? treatmentsById.get(linkedTreatment.parentTreatmentId)
          : linkedTreatment;
        expectedInsuranceAmount = performedTreatment?.insuranceShare ?? claim.claimedAmount;
      }
      return {
        id: claim.id,
        fileNumber: claim.fileNumber,
        insurerId: claim.insurerId,
        referralLetterId: claim.referralLetterId,
        letterOfIntroNumber: claim.letterOfIntroNumber,
        letterOfIntroDateJalali: claim.letterOfIntroDateJalali,
        treatmentId: claim.treatmentId,
        claimedAmount: claim.claimedAmount,
        expectedInsuranceAmount,
      };
    }));
  }
  if (!canViewFullClaims) return JSON.stringify([]);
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
  const permissions = new Set(session.permissions || []);
  const operationOnly = session.role !== 'manager' && !permissions.has('view_appointments') &&
    ['edit_appointments', 'cancel_appointments', 'delete_appointments', 'approve_appointments']
      .some(permission => permissions.has(permission));
  for (const [id, submitted] of after) {
    const previous = before.get(id);
    const next = previous && operationOnly ? { ...previous, ...submitted } : submitted;
    if (previous && operationOnly) after.set(id, next);
    if (!previous) {
      if (!session.permissions.includes('create_appointments') && session.role !== 'manager') throw new Error('برای ثبت نوبت مجوز لازم را ندارید.');
      continue;
    }
    if (previous.isDeleted === true) {
      if (JSON.stringify(stable(previous)) !== JSON.stringify(stable(next))) {
        throw new Error('نوبت حذف‌شده قابل ویرایش یا بازیابی نیست.');
      }
      continue;
    }
    if (JSON.stringify(stable(previous)) === JSON.stringify(stable(next))) continue;
    const changed = new Set([...Object.keys(previous), ...Object.keys(next)].filter(key =>
      JSON.stringify(stable(previous[key])) !== JSON.stringify(stable(next[key]))
    ));
    const cancellationOnly = next.status === 'cancelled' && previous.status !== 'cancelled' &&
      Array.from(changed).every(key => key === 'status' || key === 'cancelReason');
    const deletionOnly = next.isDeleted === true && previous.isDeleted !== true &&
      Array.from(changed).every(key => key === 'isDeleted');
    const required = cancellationOnly ? 'cancel_appointments' : deletionOnly ? 'delete_appointments' : 'edit_appointments';
    if (!session.permissions.includes(required) && session.role !== 'manager') throw new Error(cancellationOnly
      ? 'برای لغو نوبت مجوز لازم را ندارید.' : 'برای ویرایش نوبت مجوز لازم را ندارید.');
  }

  // The renderer's read projection intentionally omits soft-deleted appointments.
  // Preserve those tombstones when it sends its visible snapshot back for an
  // unrelated create/edit; never interpret their omission as a physical delete.
  const omittedTombstones = [];
  for (const [id, previous] of before) {
    if (after.has(id)) continue;
    if (previous.isDeleted === true) {
      omittedTombstones.push(previous);
      continue;
    }
    throw new Error('حذف مستقیم نوبت مجاز نیست؛ از لغو نوبت استفاده کنید.');
  }
  return JSON.stringify([...after.values(), ...omittedTombstones]);
}
function mergeTreatments(existingRaw, incomingRaw, session, usersRaw, today = getCurrentJalaliDateTehran()) {
  const existing = parseRecordArray(existingRaw, 'درمان‌های ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'درمان‌های ارسالی');
  const before = recordMap(existing, 'درمان');
  const after = recordMap(incoming, 'درمان');
  const manager = session.role === 'manager';
  const permissions = new Set(session.permissions || []);
  const canViewStandard = manager || permissions.has('view_treatments');
  const canOperateStandard = manager || permissions.has('edit_treatments') || permissions.has('delete_treatments') ||
    (permissions.has('edit_treatment_financials') && permissions.has('view_financial_balance'));
  const canViewAll = manager || (canViewStandard && permissions.has('view_all_treatments'));
  const canViewHidden = manager || (canViewStandard && permissions.has('view_hidden_treatments'));
  const canViewInsuranceOnly = manager || permissions.has('view_insurance_only_treatments');
  const canViewToday = canViewStandard || canOperateStandard;
  const operationOnly = !canViewStandard && canOperateStandard;
  const canViewFinancials = manager || permissions.has('view_financial_balance');
  const isInsuranceOnlyRecord = treatment => treatment.isInsuranceOnly === true || treatment.serviceRole === 'insurance_claim';
  const canSeeExistingTreatment = treatment => {
    if (!canViewToday || (!canViewAll && normalizeJalaliDate(treatment.dateJalali) !== today)) return false;
    const hidden = treatment.isHiddenFromReception === true;
    const insuranceOnly = isInsuranceOnlyRecord(treatment);
    if (hidden && !canViewHidden) return false;
    if (insuranceOnly && !canViewInsuranceOnly) return false;
    return canViewStandard || canOperateStandard;
  };
  const users = usersRaw === undefined ? [] : parseRecordArray(usersRaw, 'حساب‌های کاربری ذخیره‌شده');
  const actor = users.find(user => user.id === session.userId && user.isActive);
  const now = new Date();
  const createdAtJalali = getCurrentJalaliDateTehran(now) + ' - ' +
    new Intl.DateTimeFormat('fa-IR-u-nu-latn', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(now);
  const normalized = incoming.map(incomingRecord => {
    const previous = before.get(incomingRecord.id);
    // Operation-only users send a deliberately narrow row projection. Merge it
    // onto the authoritative previous row so omitted confidential fields are
    // preserved rather than interpreted as blank edits.
    const next = previous
      ? (operationOnly ? { ...previous, ...incomingRecord } : { ...incomingRecord })
      : incomingRecord;
    // Creation metadata is server-owned. Older renderer projections and edit forms
    // may omit it; omission must preserve the stored values, not look like tampering.
    if (previous) {
      for (const field of ['createdBy', 'createdAtJalali']) {
        if (!Object.prototype.hasOwnProperty.call(incomingRecord, field)) {
          if (Object.prototype.hasOwnProperty.call(previous, field)) next[field] = previous[field];
          else delete next[field];
        }
      }
    }
    if (operationOnly && previous && incomingRecord.insurerId === '__protected__') {
      // The view-only protection sentinel is never persisted as an insurer ID.
      next.insurerId = previous.insurerId;
    }
    if (session.role === 'receptionist') {
      // Receptionists may register ordinary insured treatments, but protected
      // hidden/insurance-only modes remain unavailable even if a legacy or
      // manually-added flag grant exists on the account.
      for (const field of ['isHiddenFromReception', 'isInsuranceOnly']) {
        if (!previous) {
          if (incomingRecord[field] === true) {
            throw new Error('حساب پذیرش اجازه ثبت درمان با وضعیت مخفی یا مطالبه صرفاً بیمه‌ای را ندارد.');
          }
          continue;
        }
        if (Object.prototype.hasOwnProperty.call(incomingRecord, field) &&
            Boolean(incomingRecord[field]) !== Boolean(previous[field])) {
          throw new Error('حساب پذیرش اجازه تغییر وضعیت مخفی یا مطالبه صرفاً بیمه‌ای درمان را ندارد.');
        }
        if (Object.prototype.hasOwnProperty.call(previous, field)) next[field] = previous[field];
        else delete next[field];
      }
    }
    // Financial values are redacted to zero for users without read access. Preserve
    // the authoritative stored values during unrelated edits; never accept renderer
    // placeholders or attempted financial changes from a user who cannot view them.
    if (previous && !canViewFinancials) {
      for (const field of new Set([...Object.keys(previous), ...Object.keys(next)])) {
        if (!isTreatmentFinancialField(field) || field === 'isInsuranceOnly') continue;
        if (Object.prototype.hasOwnProperty.call(previous, field)) next[field] = previous[field];
        else delete next[field];
      }
    }
    if (!previous) {
      validateTreatmentFinancialValues(next);
      if (!manager && !permissions.has('create_treatments')) {
        throw new Error('برای ثبت درمان، مجوز مستقل ایجاد درمان لازم است.');
      }
      if (next.serviceRole !== undefined && !['performed', 'insurance_claim'].includes(next.serviceRole)) {
        throw new Error('نوع نقش خدمت درمانی معتبر نیست.');
      }
      if (next.serviceRole === 'insurance_claim' && !next.parentTreatmentId) {
        throw new Error('ردیف مالی بیمه باید به درمان اصلی متصل باشد.');
      }
      if (next.isInsuranceOnly === true && next.serviceRole !== 'insurance_claim' &&
          !manager && (!permissions.has('view_insurance_only_treatments') || !permissions.has('create_insurance_only_treatments'))) {
        throw new Error('برای ثبت خدمت صرفاً بیمه‌ای مجوز مستقل لازم است.');
      }
      if (next.isInsuranceOnly === true && next.serviceRole !== 'insurance_claim' &&
          (!next.insurerId || !next.referralLetterId || !next.insuranceClaimServiceName?.trim() ||
            !next.insuranceClaimServiceCode?.trim() || next.discount !== 0 || next.netPayable !== 0)) {
        throw new Error('خدمت صرفاً بیمه‌ای باید به معرفی‌نامه معتبر متصل باشد و مبلغ قابل دریافت از بیمار نداشته باشد.');
      }
      if (next.isHiddenFromReception && !manager && (!permissions.has('view_treatments') || !permissions.has('view_hidden_treatments') || !permissions.has('manage_hidden_treatments'))) {
        throw new Error('برای ثبت درمان مخفی مجوز مستقل لازم است.');
      }
      if (usersRaw !== undefined && !actor) throw new Error('حساب ثبت‌کننده درمان معتبر نیست.');
      return usersRaw !== undefined ? { ...next, createdBy: actor.fullName, createdAtJalali } : next;
    }
    if (!canSeeExistingTreatment(previous)) {
      throw new Error('ویرایش این سابقه درمان خارج از محدوده مشاهده مجاز است.');
    }
    const changed = new Set([...Object.keys(previous), ...Object.keys(next)].filter(key =>
      JSON.stringify(stable(previous[key])) !== JSON.stringify(stable(next[key]))));
    if (!changed.size) return next;
    if (changed.has('createdBy') || changed.has('createdAtJalali')) throw new Error('تغییر ثبت‌کننده یا زمان ثبت درمان از مسیر ویرایش مجاز نیست.');
    if (previous.serviceRole === 'insurance_claim') {
      throw new Error('ردیف مالی بیمه از مسیر ویرایش مستقیم قابل تغییر نیست.');
    }
    for (const field of ['id', 'fileNumber', 'serviceRole', 'parentTreatmentId']) {
      if (changed.has(field)) throw new Error('هویت و ارتباط درمان ثبت‌شده قابل تغییر نیست.');
    }
    if (changed.has('isInsuranceOnly') && !manager &&
        (!permissions.has('view_insurance_only_treatments') || !permissions.has('edit_insurance_only_treatments'))) {
      throw new Error('برای تغییر وضعیت خدمت صرفاً بیمه‌ای مجوز مستقل ویرایش لازم است.');
    }
    if (changed.has('isInsuranceOnly') && (!next.insurerId || !next.referralLetterId || !next.insuranceClaimServiceName?.trim() ||
        !next.insuranceClaimServiceCode?.trim() || next.isFreeByZeroFranchise ||
        (next.isInsuranceOnly === true && (next.discount !== 0 || next.netPayable !== 0)))) {
      throw new Error('تغییر وضعیت خدمت صرفاً بیمه‌ای فقط برای درمان بیمه‌ای معتبر و بدون دریافت از بیمار مجاز است.');
    }
    if (changed.has('isHiddenFromReception') && !manager &&
        (!canViewStandard || !permissions.has('view_hidden_treatments') || !permissions.has('manage_hidden_treatments'))) {
      throw new Error('برای تغییر وضعیت مخفی بودن درمان مجوز مستقل لازم است.');
    }
    const financialChanges = [...changed].filter(field => isTreatmentFinancialField(field) && field !== 'isInsuranceOnly');
    if (financialChanges.length) validateTreatmentFinancialValues(next, new Set(financialChanges));
    if (financialChanges.length && !manager &&
        (!permissions.has('view_financial_balance') || !permissions.has('edit_treatment_financials'))) {
      throw new Error('برای ویرایش مبالغ درمان، مجوز مشاهده اطلاعات مالی و مجوز مستقل ویرایش لازم است.');
    }
    const nonFinancialChanges = [...changed].filter(field =>
      !isTreatmentFinancialField(field) && field !== 'isHiddenFromReception' && field !== 'isInsuranceOnly');
    if (nonFinancialChanges.length && !manager && !session.permissions.includes('edit_treatments')) {
      throw new Error('برای ویرایش درمان (فیلدهای غیرمالی) مجوز لازم را ندارید.');
    }
    return next;
  });
  for (const [id, previous] of before) {
    if (!after.has(id) && canSeeExistingTreatment(previous)) {
      if (!manager && !permissions.has('delete_treatments')) throw new Error('برای حذف درمان ثبت‌شده مجوز مستقل لازم است.');
      if (previous.serviceRole === 'insurance_claim' || previous.insurerId || (previous.insuranceName && previous.insuranceName !== 'آزاد') || previous.isFreeByZeroFranchise ||
          previous.isInsuranceOnly || (previous.insuranceShare || 0) > 0 || previous.insuranceClaimBaseAmount) {
        throw new Error('درمان بیمه‌ای یا مرتبط با اسناد مطالبه از مسیر حذف عادی قابل حذف نیست.');
      }
    }
  }
  for (const treatment of normalized) {
    if ((treatment.isInsuranceOnly === true || treatment.isFreeByZeroFranchise === true) && treatment.netPayable !== 0) {
      throw new Error('خدمت صرفاً بیمه‌ای یا با فرانشیز صفر نباید مانده قابل‌پرداخت برای بیمار ایجاد کند.');
    }
  }
  const normalizedById = new Map(normalized.map(treatment => [treatment.id, treatment]));
  for (const treatment of normalized) {
    if (treatment.serviceRole !== 'insurance_claim') continue;
    const parent = normalizedById.get(treatment.parentTreatmentId) || before.get(treatment.parentTreatmentId);
    if (!parent || parent.serviceRole !== 'performed' ||
        parent.fileNumber !== treatment.fileNumber ||
        parent.patientName !== treatment.patientName ||
        parent.insuranceClaimServiceCode !== treatment.serviceCode ||
        parent.insuranceClaimServiceName !== treatment.serviceName ||
        parent.insuranceClaimBaseAmount !== treatment.insuranceClaimBaseAmount ||
        treatment.grossAmount !== 0 || treatment.insuranceShare !== 0 ||
        treatment.patientShare !== 0 || treatment.discount !== 0 || treatment.netPayable !== 0) {
      throw new Error('ردیف مالی بیمه باید به درمان اصلی معتبر متصل باشد و مبلغ مستقلی نداشته باشد.');
    }
  }
  // Only records visible to this session can be removed. Keep omitted historical,
  // hidden, or insurance-only rows intact for restricted readers.
  const merged = existing
    .filter(previous => after.has(previous.id) || !canSeeExistingTreatment(previous))
    .map(previous => normalizedById.get(previous.id) || previous);
  for (const treatment of normalized) if (!before.has(treatment.id)) merged.push(treatment);
  return JSON.stringify(merged);
}
function validateReferralInsuranceCapTreatmentUpdates(existingTreatmentsRaw, incomingTreatmentsRaw, patientsRaw, existingClaimsRaw) {
  const existing = parseRecordArray(existingTreatmentsRaw, 'درمان‌های ذخیره‌شده');
  const incoming = parseRecordArray(incomingTreatmentsRaw, 'درمان‌های ارسالی');
  const patients = parseRecordArray(patientsRaw, 'پرونده‌های ذخیره‌شده');
  const claims = parseRecordArray(existingClaimsRaw, 'اسناد بیمه ذخیره‌شده');
  const existingById = recordMap(existing, 'درمان');
  const existingTreatmentById = existingById;
  const immutableCapFields = [
    'referralInsuranceCapAmount', 'referralInsuranceUsedBefore',
    'referralInsuranceRemainingBefore', 'insuranceShareBeforeCap',
    'referralCapExcessToPatient', 'referralCapOverrunConfirmed',
  ];

  for (const treatment of incoming) {
    const previous = existingById.get(treatment.id);
    if (previous) {
      for (const field of immutableCapFields) {
        if (JSON.stringify(stable(previous[field])) !== JSON.stringify(stable(treatment[field]))) {
          throw new Error('گزارش محاسبه سقف معرفی‌نامه پس از ثبت قابل تغییر نیست.');
        }
      }
      continue;
    }
    if (treatment.serviceRole === 'insurance_claim' || !treatment.insurerId) continue;

    const patient = patients.find(record =>
      record.fileNumber === treatment.fileNumber && record.isActive !== false
    );
    const referralLetters = Array.isArray(patient?.referralLetters) ? patient.referralLetters : [];
    const referral = referralLetters[referralLetters.length - 1];
    if (!referral || referral.id !== treatment.referralLetterId || referral.insurerId !== treatment.insurerId) {
      throw new Error('درمان بیمه‌ای باید به آخرین معرفی‌نامه معتبر همان پرونده متصل باشد.');
    }

    if (referral.insuranceCapAmount === undefined || referral.insuranceCapAmount === null) {
      if (immutableCapFields.some(field => treatment[field] !== undefined)) {
        throw new Error('برای معرفی‌نامه بدون سقف، ارسال داده‌های محاسبه سقف مجاز نیست.');
      }
      continue;
    }

    const capAmount = referral.insuranceCapAmount;
    const grossAmount = treatment.grossAmount;
    const insuranceBaseAmount = treatment.insuranceClaimBaseAmount;
    const franchisePercent = referral.franchisePercent;
    if (!Number.isSafeInteger(capAmount) || capAmount < 0 || capAmount === Number.MAX_SAFE_INTEGER ||
        !Number.isSafeInteger(grossAmount) || grossAmount <= 0 ||
        !Number.isSafeInteger(insuranceBaseAmount) || insuranceBaseAmount <= 0 ||
        insuranceBaseAmount > grossAmount ||
        typeof franchisePercent !== 'number' || !Number.isFinite(franchisePercent) ||
        franchisePercent < 0 || franchisePercent > 100 ||
        treatment.franchisePercent !== franchisePercent) {
      throw new Error('اطلاعات پایه محاسبه سقف معرفی‌نامه معتبر نیست.');
    }
    const linkedClaims = claims.filter(claim =>
      claim.fileNumber === treatment.fileNumber &&
      claim.insurerId === treatment.insurerId &&
      (claim.referralLetterId
        ? claim.referralLetterId === referral.id
        : claim.letterOfIntroNumber === referral.number &&
          claim.letterOfIntroDateJalali === referral.dateJalali)
    );
    const usage = sumSafeIntegerAmounts(linkedClaims.map(claim => {
      if (claim.expectedInsuranceAmount !== undefined) return claim.expectedInsuranceAmount;
      const linkedTreatment = existingTreatmentById.get(claim.treatmentId);
      const performedTreatment = linkedTreatment?.serviceRole === 'insurance_claim' && linkedTreatment.parentTreatmentId
        ? existingTreatmentById.get(linkedTreatment.parentTreatmentId)
        : linkedTreatment;
      return performedTreatment?.insuranceShare ?? claim.claimedAmount;
    }));
    if (usage === null) throw new Error('مصرف قبلی سقف معرفی‌نامه قابل محاسبه نیست.');

    const basisPoints = Math.round(franchisePercent * 100);
    if (Math.abs(franchisePercent * 100 - basisPoints) > 0.000001) {
      throw new Error('درصد فرانشیز معرفی‌نامه بیش از دو رقم اعشار دارد.');
    }
    const franchiseAmount = Number(
      (BigInt(insuranceBaseAmount) * BigInt(basisPoints) + 5000n) / 10000n
    );
    const insuranceShareBeforeCap = insuranceBaseAmount - franchiseAmount;
    const remainingBefore = Math.max(0, capAmount - usage);
    const insuranceShare = Math.min(insuranceShareBeforeCap, remainingBefore);
    const patientShare = grossAmount - insuranceShare;
    const excessToPatient = insuranceShareBeforeCap - insuranceShare;
    if (![franchiseAmount, insuranceShareBeforeCap, remainingBefore, insuranceShare, patientShare, excessToPatient]
      .every(Number.isSafeInteger) || franchiseAmount < 0 || insuranceShare < 0 ||
      patientShare < 0 || insuranceShare + patientShare !== grossAmount) {
      throw new Error('محاسبه سهم بیمه و بیمار در برابر سقف معرفی‌نامه معتبر نیست.');
    }

    if (treatment.referralInsuranceCapAmount !== capAmount ||
        treatment.referralInsuranceUsedBefore !== usage ||
        treatment.referralInsuranceRemainingBefore !== remainingBefore ||
        treatment.insuranceShareBeforeCap !== insuranceShareBeforeCap ||
        treatment.referralCapExcessToPatient !== excessToPatient ||
        treatment.franchiseAmount !== franchiseAmount ||
        treatment.insuranceShare !== insuranceShare ||
        treatment.patientShare !== patientShare) {
      throw new Error('ریز محاسبات سهم بیمه و انتقال مازاد سقف با اطلاعات معتبر پرونده مطابقت ندارد.');
    }
    if (excessToPatient > 0 &&
        (treatment.referralCapOverrunConfirmed !== true || treatment.isInsuranceOnly === true)) {
      throw new Error('انتقال مازاد سقف معرفی‌نامه به بدهی بیمار نیازمند تأیید صریح کاربر است.');
    }
    if (excessToPatient === 0 && treatment.referralCapOverrunConfirmed === true) {
      throw new Error('تأیید انتقال مازاد برای خدمتی که از سقف عبور نکرده معتبر نیست.');
    }
  }
  return true;
}


function getDeletedInstallmentReceiptDeltas(existingPaymentsRaw, incomingPaymentsRaw, session, selectedFileNumber, today = getCurrentJalaliDateTehran(), existingPlansRaw, incomingPlansRaw) {
  const beforePayments = recordMap(parseRecordArray(existingPaymentsRaw, 'پرداخت‌های ذخیره‌شده'), 'رسید پرداخت');
  const afterPayments = recordMap(parseRecordArray(incomingPaymentsRaw, 'پرداخت‌های ارسالی'), 'رسید پرداخت');
  const permissions = new Set(session?.permissions || []);
  const manager = session?.role === 'manager';
  const canAccessPayments = manager || permissions.has('access_payments_page');
  const canDelete = manager || permissions.has('delete_payments');
  const canViewAll = manager || permissions.has('view_all_payments');
  const canViewToday = manager || canViewAll || permissions.has('view_payments') ||
    (canAccessPayments && ['edit_payments', 'delete_payments'].some(permission => permissions.has(permission)));
  const canSee = payment => canViewToday && (canViewAll || normalizeJalaliDate(payment.dateJalali) === today);
  if (existingPlansRaw === undefined || incomingPlansRaw === undefined) {
    for (const [id, payment] of beforePayments) {
      if (afterPayments.has(id) || !canSee(payment)) continue;
      const note = String(payment.notes || '');
      if (payment.installmentPaymentKind !== undefined || payment.installmentPlanId !== undefined ||
          payment.installmentId !== undefined || note.includes('پرداخت قسط') || note.includes('پیش‌پرداخت طرح اقساط')) {
        throw new Error('حذف رسیدهای مرتبط با اقساط یا پیش‌پرداخت فقط همراه با اصلاح اتمیک همان طرح و قسط مجاز است.');
      }
    }
    return new Map();
  }
  const oldPlanMap = recordMap(parseRecordArray(existingPlansRaw, 'طرح‌های اقساط ذخیره‌شده'), 'طرح اقساط');
  const nextPlanMap = recordMap(parseRecordArray(incomingPlansRaw, 'طرح‌های اقساط ارسالی'), 'طرح اقساط');
  const deltas = new Map();
  for (const [id, payment] of beforePayments) {
    if (afterPayments.has(id) || !canSee(payment)) continue;
    const note = typeof payment.notes === 'string' ? payment.notes : '';
    const linked = payment.installmentPaymentKind !== undefined || payment.installmentPlanId !== undefined ||
      payment.installmentId !== undefined || note.includes('پرداخت قسط') || note.includes('پیش‌پرداخت طرح اقساط');
    if (!linked) continue;
    if (!canDelete) throw new Error('حذف رسید پرداخت مجاز نیست؛ مجوز مستقل حذف پرداخت لازم است.');
    if (payment.installmentPaymentKind === 'downpayment' || note.includes('پیش‌پرداخت طرح اقساط')) {
      throw new Error('حذف رسید پیش‌پرداخت طرح اقساط از این مسیر مجاز نیست.');
    }
    if (!Number.isSafeInteger(payment.fileNumber) || payment.fileNumber <= 0 ||
        (Number.isSafeInteger(selectedFileNumber) && selectedFileNumber !== payment.fileNumber)) {
      throw new Error('رسید قسط به پرونده انتخاب‌شده متصل نیست.');
    }
    if (payment.installmentPaymentKind !== 'installment' || !note.includes('پرداخت قسط') ||
        typeof payment.installmentPlanId !== 'string' || !payment.installmentPlanId.trim() ||
        typeof payment.installmentId !== 'string' || !payment.installmentId.trim() ||
        !Number.isSafeInteger(payment.grossAmount) || payment.grossAmount <= 0 ||
        !Number.isSafeInteger(payment.discount) || payment.discount !== 0 ||
        !Number.isSafeInteger(payment.netAmount) || payment.netAmount <= 0 ||
        payment.grossAmount !== payment.netAmount ||
        !Number.isSafeInteger(payment.cashAmount) || payment.cashAmount < 0 ||
        !Number.isSafeInteger(payment.cardAmount) || payment.cardAmount < 0 ||
        payment.cashAmount + payment.cardAmount !== payment.netAmount || payment.isFullDiscountZeroReceipt === true) {
      throw new Error('ساختار رسید قسط برای حذف معتبر نیست؛ پیش‌پرداخت و پیوندهای ناقص قابل حذف نیستند.');
    }
    const key = JSON.stringify([payment.installmentPlanId, payment.installmentId]);
    const prior = deltas.get(key);
    if (prior && prior.fileNumber !== payment.fileNumber) throw new Error('رسیدهای حذف‌شده به پرونده‌های متفاوت متصل هستند.');
    const amount = (prior?.amount || 0) + payment.netAmount;
    if (!Number.isSafeInteger(amount)) throw new Error('مجموع مبالغ رسید قسط از محدوده مجاز خارج است.');
    deltas.set(key, { fileNumber: payment.fileNumber, amount });
  }
  for (const [key, delta] of deltas) {
    const [planId, installmentId] = JSON.parse(key);
    const oldPlan = oldPlanMap.get(planId), nextPlan = nextPlanMap.get(planId);
    if (!oldPlan || !nextPlan || oldPlan.fileNumber !== delta.fileNumber || nextPlan.fileNumber !== delta.fileNumber ||
        oldPlan.status === 'voided' || !Array.isArray(oldPlan.installments) || !Array.isArray(nextPlan.installments)) {
      throw new Error('طرح مرتبط با رسید قسط برای حذف معتبر نیست.');
    }
    const oldItem = oldPlan.installments.find(item => item.id === installmentId);
    const nextItem = nextPlan.installments.find(item => item.id === installmentId);
    if (!oldItem || !nextItem || !Number.isSafeInteger(oldItem.paidAmount) || oldItem.paidAmount < delta.amount ||
        nextItem.amount !== oldItem.amount || nextItem.paidAmount !== oldItem.paidAmount - delta.amount) {
      throw new Error('حذف رسید باید دقیقاً مبلغ همان قسط را از پرداخت‌شده آن قسط کم کند.');
    }
    const clean = item => { const copy = { ...item }; delete copy.paidAmount; delete copy.status; delete copy.paidDateJalali; return copy; };
    if (JSON.stringify(stable(clean(oldItem))) !== JSON.stringify(stable(clean(nextItem)))) {
      throw new Error('حذف رسید اجازه تغییر سایر مشخصات قسط را نمی‌دهد.');
    }
    const allPaid = nextPlan.installments.every(item => Number.isSafeInteger(item.amount) && item.paidAmount === item.amount);
    if (nextPlan.status !== (allPaid ? 'completed' : 'active')) throw new Error('وضعیت طرح پس از حذف رسید باید از وضعیت واقعی اقساط محاسبه شود.');
  }
  return deltas;
}

function mergePayments(existingRaw, incomingRaw, session, today = getCurrentJalaliDateTehran(), usersRaw, existingPlansRaw, incomingPlansRaw) {
  const existing = parseRecordArray(existingRaw, 'پرداخت‌های ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'پرداخت‌های ارسالی');
  const before = recordMap(existing, 'پرداخت');
  const after = recordMap(incoming, 'پرداخت');
  const manager = session.role === 'manager';
  const permissions = new Set(session.permissions || []);
  const canAccessPayments = manager || permissions.has('access_payments_page');
  const canViewAll = manager || permissions.has('view_all_payments');
  const canViewToday = manager || canViewAll || permissions.has('view_payments') ||
    (canAccessPayments && ['edit_payments', 'delete_payments'].some(permission => permissions.has(permission)));
  const canSeeExistingPayment = payment => canViewToday &&
    (canViewAll || normalizeJalaliDate(payment.dateJalali) === today);
  const canApprovePayroll = manager || permissions.has('approve_payroll');
  const deletedInstallmentReceiptDeltas = getDeletedInstallmentReceiptDeltas(existing, incoming, session, null, today, existingPlansRaw, incomingPlansRaw);

  for (const [id, previous] of before) {
    const nextPayment = after.get(id);
    if (!nextPayment) {
      if (canSeeExistingPayment(previous)) {
        if (!manager && !permissions.has('delete_payments')) {
          throw new Error('حذف رسید پرداخت مجاز نیست؛ مجوز مستقل حذف پرداخت لازم است.');
        }
        const note = String(previous.notes || '');
        const linked = previous.installmentPaymentKind !== undefined || previous.installmentPlanId !== undefined || previous.installmentId !== undefined || note.includes('پرداخت قسط') || note.includes('پیش‌پرداخت طرح اقساط');
        if (linked) {
          const deletion = deletedInstallmentReceiptDeltas.get(JSON.stringify([previous.installmentPlanId, previous.installmentId]));
          if (!deletion || deletion.fileNumber !== previous.fileNumber) throw new Error('رسید اقساط فقط همراه با اصلاح دقیق همان قسط و با مجوز حذف رسید قابل حذف است.');
        }
      }
      continue;
    }
    if (JSON.stringify(stable(previous)) === JSON.stringify(stable(nextPayment))) continue;
    if (!canSeeExistingPayment(previous)) throw new Error('ویرایش پرداخت خارج از محدوده سوابق مجاز است.');
    const changedFields = new Set([...Object.keys(previous), ...Object.keys(nextPayment)].filter(key =>
      JSON.stringify(stable(previous[key])) !== JSON.stringify(stable(nextPayment[key]))
    ));
    const salaryDecisionOnly = previous.discountCategory === 'employee' &&
      changedFields.size === 1 && changedFields.has('discountDeductFromSalary') &&
      typeof nextPayment.discountDeductFromSalary === 'boolean';
    if (salaryDecisionOnly) {
      if (!canApprovePayroll || !previous.discountEmployeeId) {
        throw new Error('تصمیم درباره کسر تخفیف کارکنان از حقوق مجاز نیست.');
      }
      continue;
    }

    const editableFields = new Set([
      'grossAmount', 'netAmount', 'cashAmount', 'cardAmount',
      'paymentMethod', 'trackingNumber', 'dateJalali', 'time', 'notes',
    ]);
    if ((!manager && !permissions.has('edit_payments')) ||
        [...changedFields].some(field => !editableFields.has(field))) {
      throw new Error('برای ویرایش این اطلاعات رسید، مجوز مستقل ویرایش پرداخت لازم است.');
    }
    if (previous.installmentPaymentKind || previous.installmentPlanId || previous.installmentId ||
        nextPayment.installmentPaymentKind || nextPayment.installmentPlanId || nextPayment.installmentId) {
      throw new Error('رسیدهای مرتبط با اقساط یا پیش‌پرداخت طرح، پس از ثبت قابل ویرایش نیستند.');
    }
    if (!canViewAll && normalizeJalaliDate(nextPayment.dateJalali) !== today) {
      throw new Error('کاربر محدود فقط می‌تواند رسیدهای همان روز را ویرایش کند.');
    }
    if (!isValidMainJalaliDate(nextPayment.dateJalali) ||
        !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(normalizeJalaliDate(nextPayment.time))) {
      throw new Error('تاریخ یا ساعت رسید ویرایش‌شده معتبر نیست.');
    }
    if (previous.fileNumber !== nextPayment.fileNumber ||
        previous.receiptNumber !== nextPayment.receiptNumber ||
        previous.createdBy !== nextPayment.createdBy ||
        previous.patientName !== nextPayment.patientName ||
        previous.discount !== nextPayment.discount ||
        previous.discountReason !== nextPayment.discountReason ||
        previous.discountCategory !== nextPayment.discountCategory) {
      throw new Error('شناسه، پرونده، صادرکننده و اطلاعات تخفیف رسید قابل تغییر نیستند.');
    }
    const amounts = [nextPayment.grossAmount, nextPayment.discount, nextPayment.netAmount,
      nextPayment.cashAmount, nextPayment.cardAmount];
    if (!amounts.every(value => Number.isSafeInteger(value) && value >= 0) ||
        nextPayment.grossAmount <= 0 ||
        nextPayment.cashAmount + nextPayment.cardAmount !== nextPayment.netAmount ||
        nextPayment.grossAmount !== nextPayment.netAmount + nextPayment.discount ||
        typeof nextPayment.paymentMethod !== 'string' || !nextPayment.paymentMethod.trim() ||
        (nextPayment.cardAmount > 0 &&
          (typeof nextPayment.trackingNumber !== 'string' || !nextPayment.trackingNumber.trim())) ||
        (nextPayment.isFullDiscountZeroReceipt === true
          ? nextPayment.discount <= 0 || nextPayment.netAmount !== 0 || nextPayment.cashAmount !== 0 || nextPayment.cardAmount !== 0
          : nextPayment.netAmount <= 0) ||
        (nextPayment.notes !== undefined && (typeof nextPayment.notes !== 'string' || nextPayment.notes.length > 500))) {
      throw new Error('مبالغ یا اطلاعات جدید رسید پرداخت معتبر نیست.');
    }
  }

  for (const [id, payment] of after) {
    if (before.has(id)) continue;
    const isInstallmentNote = typeof payment.notes === 'string' && payment.notes.includes('پرداخت قسط');
    const isDownpaymentNote = typeof payment.notes === 'string' && payment.notes.includes('پیش‌پرداخت طرح اقساط');
    const hasInstallmentLink = payment.installmentPlanId !== undefined || payment.installmentId !== undefined;
    if ((payment.installmentPaymentKind !== undefined && !['installment', 'downpayment'].includes(payment.installmentPaymentKind)) ||
        (payment.installmentPaymentKind === undefined && (hasInstallmentLink || isInstallmentNote || isDownpaymentNote)) ||
        (payment.installmentPaymentKind === 'installment' && (!isInstallmentNote ||
          typeof payment.installmentPlanId !== 'string' || !payment.installmentPlanId.trim() ||
          typeof payment.installmentId !== 'string' || !payment.installmentId.trim())) ||
        (payment.installmentPaymentKind === 'downpayment' && (!isDownpaymentNote ||
          typeof payment.installmentPlanId !== 'string' || !payment.installmentPlanId.trim() || payment.installmentId !== undefined))) {
      throw new Error('پیوند رسید به طرح اقساط یا قسط معتبر نیست.');
    }
    if (session.role !== 'manager') {
      const canCreateOrdinaryReceipt = permissions.has('create_payments');
      const canCreateInstallmentReceipt = payment.installmentPaymentKind === 'installment' &&
        (permissions.has('pay_installments') || permissions.has('manage_installments_restricted') || permissions.has('manage_installments'));
      const canCreateDownpaymentReceipt = payment.installmentPaymentKind === 'downpayment' &&
        (permissions.has('create_installment_plans') || permissions.has('manage_installments'));
      if (!canCreateOrdinaryReceipt && !canCreateInstallmentReceipt && !canCreateDownpaymentReceipt) {
        throw new Error('برای ثبت این نوع دریافت وجه، مجوز مستقل همان فرم لازم است.');
      }
    }
    const amounts = [payment.grossAmount, payment.discount, payment.netAmount, payment.cashAmount, payment.cardAmount];
    if (!amounts.every(value => Number.isSafeInteger(value) && value >= 0) ||
        payment.grossAmount <= 0 ||
        payment.cashAmount + payment.cardAmount !== payment.netAmount ||
        payment.grossAmount !== payment.netAmount + payment.discount) {
      throw new Error('مبالغ رسید پرداخت با یکدیگر سازگار نیستند.');
    }
    if (typeof payment.paymentMethod !== 'string' || !payment.paymentMethod.trim()) {
      throw new Error('روش پرداخت رسید معتبر نیست.');
    }
    if (payment.cardAmount > 0 && (typeof payment.trackingNumber !== 'string' || !payment.trackingNumber.trim())) {
      throw new Error('برای پرداخت کارتخوان، شماره پیگیری الزامی است.');
    }
    if (payment.isFullDiscountZeroReceipt === true) {
      if (payment.discount <= 0 || payment.netAmount !== 0 || payment.cashAmount !== 0 || payment.cardAmount !== 0) {
        throw new Error('رسید تخفیف کامل باید بدون دریافت وجه و با تخفیف مثبت باشد.');
      }
    } else if (payment.netAmount <= 0) {
      throw new Error('رسید عادی باید دارای مبلغ دریافتی مثبت باشد.');
    }

    if (payment.discount > 0) {
      const canCreateZeroDiscountReceipt = payment.isFullDiscountZeroReceipt === true &&
        session.permissions.includes('create_zero_discount_receipts');
      if (session.role !== 'manager' && !session.permissions.includes('manage_discounts') && !canCreateZeroDiscountReceipt) {
        throw new Error('برای ثبت تخفیف، مجوز مستقل اعطای تخفیف لازم است.');
      }
      if (typeof payment.discountReason !== 'string' || !payment.discountReason.trim() ||
          payment.discountReason.length > 500 ||
          !['doctor', 'clinic', 'employee'].includes(payment.discountCategory)) {
        throw new Error('نوع یا دلیل تخفیف پرداخت معتبر نیست.');
      }
      if (payment.discountCategory === 'doctor' &&
          (typeof payment.discountDoctorId !== 'string' || !payment.discountDoctorId.trim())) {
        throw new Error('برای تخفیف پزشک، پزشک دریافت‌کننده سهم باید مشخص باشد.');
      }
      if (payment.discountCategory === 'employee') {
        if (typeof payment.discountEmployeeId !== 'string' || !payment.discountEmployeeId.trim()) {
          throw new Error('برای تخفیف کارکنان، کارمند دریافت‌کننده باید مشخص باشد.');
        }
        if (payment.discountDeductFromSalary === true) {
          throw new Error('تخفیف جدید کارکنان ابتدا باید در وضعیت اطلاعاتی ثبت شود؛ کسر از حقوق نیازمند تصمیم جداگانه است.');
        }
      } else if (payment.discountDeductFromSalary !== undefined) {
        throw new Error('پرچم کسر از حقوق فقط برای تخفیف کارکنان معتبر است.');
      }
    } else if (payment.discountDeductFromSalary === true) {
      throw new Error('کسر از حقوق بدون تخفیف مثبت و کارمند مشخص مجاز نیست.');
    }
  }
  // Preserve receipts outside the caller's visibility scope, but physically omit
  // visible receipts only after the permission and installment checks above pass.
  const merged = existing
    .filter(previous => after.has(previous.id) || !canSeeExistingPayment(previous))
    .map(previous => after.get(previous.id) || previous);
  const users = usersRaw === undefined ? null : parseRecordArray(usersRaw, 'حساب‌های کاربری ذخیره‌شده');
  const actor = users?.find(user => user.id === session.userId && user.isActive);
  for (const payment of incoming) {
    if (before.has(payment.id)) continue;
    if (users && !actor) throw new Error('حساب ثبت‌کننده رسید پرداخت معتبر نیست.');
    if (users) payment.createdBy = actor.fullName;
    merged.push(payment);
  }
  return JSON.stringify(merged);
}

function mergeStaffUpdates(existingRaw, incomingRaw, session, usersRaw) {
  const existing = parseRecordArray(existingRaw, 'پرسنل ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'پرسنل ارسالی');
  const before = recordMap(existing, 'پرسنل');
  const after = recordMap(incoming, 'پرسنل');
  const isManager = session.role === 'manager';
  const users = usersRaw === undefined ? [] : parseRecordArray(usersRaw, 'حساب‌های کاربری ذخیره‌شده');
  const actor = users.find(user => user.id === session.userId && user.isActive);
  const canManageStaff = isManager || session.permissions.includes('manage_staff');
  const canCreateStaff = canManageStaff || session.permissions.includes('create_staff');
  const canEditStaff = canManageStaff || session.permissions.includes('edit_staff');
  const canDeleteStaff = canManageStaff || session.permissions.includes('delete_staff');
  const canManagePayroll = isManager || session.permissions.includes('manage_payroll_adjustments');
  const canApprovePayroll = isManager || session.permissions.includes('approve_payroll');
  const canCreatePayrollPayments = isManager || session.permissions.includes('create_payroll_payments');
  const canViewPayroll = isManager || [
    'view_payroll', 'manage_payroll_adjustments', 'create_payroll_payments', 'edit_payroll', 'approve_payroll',
  ].some(permission => session.permissions.includes(permission));
  const canEditPayroll = isManager || session.permissions.includes('edit_payroll');
  const canViewBankInfo = isManager || session.permissions.includes('view_payroll') || session.permissions.includes('edit_payroll');
  const canViewStaffContact = isManager || session.permissions.includes('view_staff') ||
    session.permissions.includes('edit_staff') || session.permissions.includes('manage_staff');
  const canViewNationalId = isManager || session.permissions.includes('view_national_id');
  const payrollProfileFields = [
    'payModel', 'baseRate', 'overtimeRate', 'doctorCommissionRate', 'doctorCommissionRates',
    'doctorCommissionRateHistory', 'insuranceCommissionBasis', 'doctorCommissionSchedules', 'bankInfo',
  ];

  const validNewPayrollPayment = payment => {
    if (!payment || typeof payment !== 'object' || Array.isArray(payment) ||
        typeof payment.id !== 'string' || !payment.id ||
        typeof payment.periodKey !== 'string' || !/^\d{4}\/(0[1-9]|1[0-2])$/.test(payment.periodKey) ||
        !Number.isSafeInteger(payment.amount) || payment.amount <= 0 ||
        typeof payment.paidAtJalali !== 'string' || !/^\d{4}\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])$/.test(payment.paidAtJalali) ||
        typeof payment.method !== 'string' || !payment.method.trim() || payment.method.length > 100 ||
        (payment.note !== undefined && (typeof payment.note !== 'string' || payment.note.length > 300))) return false;
    return true;
  };

  const validNewAdjustment = adjustment => {
    if (!adjustment || typeof adjustment !== 'object' || Array.isArray(adjustment) ||
        typeof adjustment.id !== 'string' || !adjustment.id ||
        !['fine', 'personal_service', 'family_service', 'bonus', 'other'].includes(adjustment.category) ||
        !['addition', 'deduction'].includes(adjustment.direction) ||
        !Number.isSafeInteger(adjustment.amount) || adjustment.amount <= 0 ||
        typeof adjustment.reason !== 'string' || !adjustment.reason.trim() || adjustment.reason.length > 500 ||
        typeof adjustment.dateJalali !== 'string' ||
        !/^\d{4}\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])$/.test(adjustment.dateJalali)) return false;
    if (adjustment.direction === 'deduction' && adjustment.deductFromSalary === true) return false;
    if (adjustment.direction === 'addition' && adjustment.deductFromSalary !== undefined) return false;
    return true;
  };

  for (const [id, incomingRaw] of after) {
    const previous = before.get(id);
    if (!previous) {
      if (!canCreateStaff) throw new Error('برای افزودن پرسنل مجوز مستقل لازم است.');
      if ((Array.isArray(incomingRaw.payrollAdjustments) && incomingRaw.payrollAdjustments.length > 0) ||
          (Array.isArray(incomingRaw.payrollPayments) && incomingRaw.payrollPayments.length > 0)) {
        throw new Error('سابقه حقوق پرسنل باید پس از ایجاد رکورد پرسنل، در عملیات مستقل ثبت شود.');
      }
      if (!canEditPayroll) {
        after.set(id, {
          ...incomingRaw,
          payModel: 'fixed',
          baseRate: 0,
          overtimeRate: undefined,
          doctorCommissionRate: undefined,
          doctorCommissionRates: undefined,
          doctorCommissionRateHistory: undefined,
          insuranceCommissionBasis: undefined,
          doctorCommissionSchedules: undefined,
          bankInfo: undefined,
          payrollAdjustments: undefined,
          payrollPayments: undefined,
        });
      }
      continue;
    }
    const next = { ...incomingRaw };
    const canViewPayrollForStaff = canViewPayroll || (session.permissions.includes('settle_doctors') && previous.role === 'doctor');
    const canViewBankInfoForStaff = canViewBankInfo || (session.permissions.includes('settle_doctors') && previous.role === 'doctor');
    if (usersRaw !== undefined) {
      const linkedUsers = users.filter(user => user.staffId === id);
      if (linkedUsers.some(user => user.role !== next.role)) {
        throw new Error('تغییر نقش پرسنل متصل به حساب کاربری مجاز نیست؛ ابتدا اتصال حساب را با مدیر اصلاح کنید.');
      }
      if (linkedUsers.length && typeof next.fullName === 'string' &&
          next.fullName.trim().toLocaleLowerCase('fa-IR') !== String(previous.fullName || '').trim().toLocaleLowerCase('fa-IR')) {
        throw new Error('تغییر نام پرسنل متصل به حساب تا زمان ویرایش هم‌زمان هویت حساب مجاز نیست.');
      }
      if (linkedUsers.some(user => user.isActive && next.status !== 'active')) {
        throw new Error('ابتدا حساب ورود پرسنل را غیرفعال کنید؛ پرسنل دارای حساب فعال را نمی‌توان غیرفعال کرد.');
      }
    }
    if (Object.prototype.hasOwnProperty.call(next, 'payrollAdjustments') &&
        next.payrollAdjustments !== undefined && !Array.isArray(next.payrollAdjustments)) {
      throw new Error('فهرست اقلام فیش حقوقی معتبر نیست.');
    }
    if (Object.prototype.hasOwnProperty.call(next, 'payrollPayments') &&
        next.payrollPayments !== undefined && !Array.isArray(next.payrollPayments)) {
      throw new Error('فهرست واریزی‌های حقوق معتبر نیست.');
    }
    const previousPayrollPayments = Array.isArray(previous.payrollPayments) ? previous.payrollPayments : [];
    const explicitlySubmittedPayrollPayments = Object.prototype.hasOwnProperty.call(incomingRaw, 'payrollPayments') &&
      incomingRaw.payrollPayments !== undefined;
    if (!canCreatePayrollPayments) {
      next.payrollPayments = previous.payrollPayments;
    } else if (!explicitlySubmittedPayrollPayments) {
      if (previousPayrollPayments.length > 0) throw new Error('حذف سابقه واریز حقوق مجاز نیست.');
      next.payrollPayments = previous.payrollPayments;
    } else if (JSON.stringify(stable(previousPayrollPayments)) !== JSON.stringify(stable(next.payrollPayments))) {
      const previousById = recordMap(previousPayrollPayments, 'واریزی حقوق');
      const nextById = recordMap(next.payrollPayments, 'واریزی حقوق');
      for (const [paymentId, oldPayment] of previousById) {
        const updatedPayment = nextById.get(paymentId);
        if (!updatedPayment) throw new Error('حذف سابقه واریز حقوق مجاز نیست.');
        if (JSON.stringify(stable(oldPayment)) !== JSON.stringify(stable(updatedPayment))) {
          throw new Error('سابقه واریز حقوق پس از ثبت قابل ویرایش نیست.');
        }
      }
      const addedPayments = [...nextById].filter(([paymentId]) => !previousById.has(paymentId));
      for (const [, newPayment] of addedPayments) {
        if (!validNewPayrollPayment(newPayment)) throw new Error('اطلاعات واریز حقوق معتبر نیست.');
      }
      if (addedPayments.length && usersRaw !== undefined) {
        if (!actor) throw new Error('حساب ثبت‌کننده واریز حقوق معتبر نیست.');
        next.payrollPayments = next.payrollPayments.map(payment => previousById.has(payment.id)
          ? payment : { ...payment, paidBy: actor.fullName });
      }
    }
    const previousPayroll = Array.isArray(previous.payrollAdjustments) ? previous.payrollAdjustments : [];
    const explicitlySubmittedPayroll = Object.prototype.hasOwnProperty.call(incomingRaw, 'payrollAdjustments') &&
      incomingRaw.payrollAdjustments !== undefined;
    if (!canManagePayroll && !canApprovePayroll && explicitlySubmittedPayroll &&
        JSON.stringify(stable(previousPayroll)) !== JSON.stringify(stable(next.payrollAdjustments))) {
      throw new Error('برای ثبت یا تصمیم‌گیری درباره اقلام فیش حقوقی مجوز لازم را ندارید.');
    }
    if (!canViewPayrollForStaff) {
      for (const key of [...payrollProfileFields.filter(field => field !== 'bankInfo'), 'payrollAdjustments', 'payrollPayments']) {
        if (Object.prototype.hasOwnProperty.call(previous, key)) next[key] = previous[key];
        else delete next[key];
      }
    }
    if (!canEditPayroll) {
      for (const key of payrollProfileFields) {
        if (Object.prototype.hasOwnProperty.call(previous, key)) next[key] = previous[key];
        else delete next[key];
      }
    }
    if (!canViewBankInfoForStaff || !canEditPayroll) next.bankInfo = previous.bankInfo;
    if (!canViewStaffContact) next.phone = previous.phone;
    if (!canEditStaff) next.notes = previous.notes;
    if (!canViewNationalId) next.nationalId = previous.nationalId;

    const nextPayroll = Array.isArray(next.payrollAdjustments) ? next.payrollAdjustments : [];
    const payrollChanged = JSON.stringify(stable(previousPayroll)) !== JSON.stringify(stable(nextPayroll));
    if (payrollChanged) {
      const previousById = recordMap(previousPayroll, 'قلم فیش حقوقی');
      const nextById = recordMap(nextPayroll, 'قلم فیش حقوقی');
      for (const [adjustmentId, oldAdjustment] of previousById) {
        const changedAdjustment = nextById.get(adjustmentId);
        if (!changedAdjustment) throw new Error('حذف قلم ثبت‌شده فیش حقوقی مجاز نیست.');
        if (JSON.stringify(stable(oldAdjustment)) === JSON.stringify(stable(changedAdjustment))) continue;
        const changedKeys = new Set([...Object.keys(oldAdjustment), ...Object.keys(changedAdjustment)].filter(key =>
          JSON.stringify(stable(oldAdjustment[key])) !== JSON.stringify(stable(changedAdjustment[key]))
        ));
        if (!canApprovePayroll || oldAdjustment.direction !== 'deduction' || changedKeys.size !== 1 ||
            !changedKeys.has('deductFromSalary') || typeof changedAdjustment.deductFromSalary !== 'boolean') {
          throw new Error('قلم فیش حقوقی پس از ثبت قابل ویرایش نیست؛ فقط تصمیم کسر از حقوق قابل تغییر است.');
        }
      }
      const addedAdjustments = [...nextById].filter(([adjustmentId]) => !previousById.has(adjustmentId));
      if (addedAdjustments.length && !canManagePayroll) throw new Error('برای ثبت قلم جدید فیش حقوقی مجوز ویرایش حقوق لازم است.');
      for (const [, newAdjustment] of addedAdjustments) {
        if (!validNewAdjustment(newAdjustment)) {
          throw new Error('قلم جدید فیش حقوقی نامعتبر است؛ کسورات جدید باید ابتدا در انتظار تصمیم بمانند.');
        }
      }
      if (addedAdjustments.length && usersRaw !== undefined) {
        if (!actor) throw new Error('حساب ثبت‌کننده قلم فیش حقوقی معتبر نیست.');
        next.payrollAdjustments = nextPayroll.map(adjustment => previousById.has(adjustment.id)
          ? adjustment : { ...adjustment, createdBy: actor.fullName });
      }
    }

    const previousComparable = { ...previous };
    const nextComparable = { ...next };
    delete previousComparable.payrollAdjustments;
    delete nextComparable.payrollAdjustments;
    delete previousComparable.payrollPayments;
    delete nextComparable.payrollPayments;
    for (const key of payrollProfileFields) {
      delete previousComparable[key];
      delete nextComparable[key];
    }
    if (!canViewStaffContact) {
      delete previousComparable.phone;
      delete nextComparable.phone;
    }
    if (!canManageStaff) {
      delete previousComparable.notes;
      delete nextComparable.notes;
    }
    if (!canViewNationalId) {
      delete previousComparable.nationalId;
      delete nextComparable.nationalId;
    }
    const profileChanged = JSON.stringify(stable(previousComparable)) !== JSON.stringify(stable(nextComparable));
    const salaryChanged = payrollProfileFields.some(key =>
      JSON.stringify(stable(previous[key])) !== JSON.stringify(stable(next[key]))
    );
    if (salaryChanged && !canEditPayroll) {
      throw new Error('برای ویرایش مدل و مبلغ حقوق یا اطلاعات بانکی، مجوز مستقل ویرایش حقوق لازم است.');
    }
    const changedProfileKeys = [...new Set([...Object.keys(previousComparable), ...Object.keys(nextComparable)])].filter(key =>
      JSON.stringify(stable(previousComparable[key])) !== JSON.stringify(stable(nextComparable[key]))
    );
    const statusOnlyDeactivation = changedProfileKeys.length === 1 && changedProfileKeys[0] === 'status' &&
      previous.status !== 'inactive' && next.status === 'inactive';
    if (previous.status !== 'inactive' && next.status === 'inactive' && !canDeleteStaff) throw new Error('برای غیرفعال‌سازی پرسنل مجوز مستقل لازم است.');
    if (profileChanged && !canEditStaff && !statusOnlyDeactivation) throw new Error('برای ویرایش مشخصات پرسنل مجوز مستقل لازم است.');
    after.set(id, next);
  }
  for (const id of before.keys()) {
    if (!after.has(id) && users.some(user => user.staffId === id)) {
      throw new Error('پرسنل متصل به حساب کاربری قابل حذف نیست؛ ابتدا حساب را از مسیر مجاز تعیین تکلیف کنید.');
    }
    if (!after.has(id) && !canDeleteStaff) throw new Error('برای حذف پرسنل مجوز مستقل لازم است.');
  }
  return JSON.stringify(incoming.map(item => after.get(item.id)));
}


const CLAIM_SUBMISSION_FIELDS = new Set(['submissionStatus', 'submissionDateJalali', 'submittedBy', 'submissionBatchNo']);
const CLAIM_DOCUMENT_FIELDS = new Set(['preOpPhotoReceived', 'postOpPhotoReceived', 'cbctPhotoReceived']);
const CLAIM_REVIEW_FIELDS = new Set(['acceptedAmount', 'rejectedAmount', 'status', 'managerDecision', 'decisionDateJalali', 'decisionAppliedToPatient', 'decisionNotes']);
const CLAIM_CLOSE_FIELDS = new Set(['isClosed', 'closedAtJalali', 'closedBy']);
const CLAIM_IDENTITY_FIELDS = new Set([
  'id', 'fileNumber', 'patientName', 'patientNationalId', 'patientPhone', 'insurerId', 'insurerName',
  'referralLetterId', 'isInsuranceOnly', 'treatmentId', 'serviceName', 'isImplant',
  'letterOfIntroDateJalali', 'letterOfIntroNumber', 'insurancePolicyNumber',
  'expectedInsuranceAmount', 'claimedAmount',
]);
function validateInsuranceClaimLink(claim, treatments) {
  const treatmentMap = recordMap(treatments, 'درمان');
  const billingLine = treatmentMap.get(claim.treatmentId);
  const parent = billingLine && treatmentMap.get(billingLine.parentTreatmentId);
  if (!billingLine || billingLine.serviceRole !== 'insurance_claim' || !parent ||
      parent.serviceRole !== 'performed' || parent.fileNumber !== claim.fileNumber ||
      billingLine.fileNumber !== claim.fileNumber || parent.insurerId !== claim.insurerId ||
      billingLine.insurerId !== claim.insurerId || parent.referralLetterId !== claim.referralLetterId ||
      billingLine.serviceName !== claim.serviceName || parent.insuranceClaimServiceName !== claim.serviceName ||
      parent.insuranceClaimBaseAmount !== claim.claimedAmount ||
      parent.insuranceShare !== claim.expectedInsuranceAmount ||
      Boolean(parent.isInsuranceOnly) !== Boolean(claim.isInsuranceOnly) ||
      billingLine.grossAmount !== 0 || billingLine.insuranceShare !== 0 ||
      billingLine.patientShare !== 0 || billingLine.discount !== 0 || billingLine.netPayable !== 0) {
    throw new Error('سند بیمه باید به ردیف مالی معتبر و درمان اصلی همان پرونده و بیمه‌گر متصل باشد.');
  }
}
function mergeClaims(existingRaw, incomingRaw, session, treatmentsRaw, usersRaw) {
  const existing = parseRecordArray(existingRaw, 'اسناد بیمه ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'اسناد بیمه ارسالی');
  const before = recordMap(existing, 'سند بیمه');
  const after = recordMap(incoming, 'سند بیمه');
  const treatments = parseRecordArray(treatmentsRaw, 'درمان‌های مرتبط با اسناد بیمه');
  const users = usersRaw === undefined ? [] : parseRecordArray(usersRaw, 'حساب‌های کاربری ذخیره‌شده');
  const actor = users.find(user => user.id === session.userId && user.isActive);
  const manager = session.role === 'manager';
  const canSubmit = manager || session.permissions.includes('submit_insurance_claims');
  const canReview = manager || session.permissions.includes('approve_insurance');
  const canReceive = manager || session.permissions.includes('receive_insurance_payments');
  const canViewFullClaims = manager || [
    'view_insurance', 'submit_insurance_claims', 'approve_insurance',
    'receive_insurance_payments', 'view_accounting',
  ].some(permission => session.permissions.includes(permission));

  for (const [id, rawNext] of after) {
    const previous = before.get(id);

    // Preserve the authoritative claim when a treatment creator returns
    // exactly the limited projection previously exposed to that user.
    if (previous && !manager &&
        session.permissions.includes('create_treatments') &&
        !canViewFullClaims) {
      let expectedProjection;
      try {
        expectedProjection = JSON.parse(sanitizeClaimList(
          JSON.stringify([previous]),
          session,
          treatmentsRaw,
        ))[0];
      } catch {
        expectedProjection = null;
      }

      if (expectedProjection && typeof expectedProjection === 'object' &&
          rawNext && typeof rawNext === 'object' && !Array.isArray(rawNext)) {
        const submittedFields = Object.keys(rawNext)
          .filter(field => rawNext[field] !== undefined);
        const expectedFields = Object.keys(expectedProjection)
          .filter(field => expectedProjection[field] !== undefined);

        const unchangedProjection =
          submittedFields.length === expectedFields.length &&
          expectedFields.every(field =>
            Object.prototype.hasOwnProperty.call(rawNext, field) &&
            JSON.stringify(stable(rawNext[field])) ===
              JSON.stringify(stable(expectedProjection[field])));

        if (unchangedProjection) {
          after.set(id, previous);
          continue;
        }
      }
    }

    const next = previous ? { ...previous, ...rawNext } : rawNext;
    if (previous && !manager && !session.permissions.includes('view_national_id')) {
      if (Object.prototype.hasOwnProperty.call(previous, 'patientNationalId')) next.patientNationalId = previous.patientNationalId;
      else delete next.patientNationalId;
    }
    if (previous && !manager && !session.permissions.includes('view_patients') && !session.permissions.includes('view_appointments')) {
      if (Object.prototype.hasOwnProperty.call(previous, 'patientPhone')) next.patientPhone = previous.patientPhone;
      else delete next.patientPhone;
    }
    if (!previous) {
      if (!manager && !session.permissions.includes('create_treatments')) {
        throw new Error('ایجاد سند بیمه فقط همراه با ثبت درمان مجاز است.');
      }
      validateInsuranceClaimLink(next, treatments);
      if (existing.some(claim => claim.treatmentId === next.treatmentId)) {
        throw new Error('برای این ردیف مالی بیمه قبلاً سند مطالبه ثبت شده است.');
      }
      const accepted = next.acceptedAmount ?? 0;
      const rejected = next.rejectedAmount ?? 0;
      if (![accepted, rejected, next.claimedAmount, next.expectedInsuranceAmount].every(Number.isSafeInteger) ||
          accepted < 0 || rejected < 0 || next.claimedAmount < 0 || next.expectedInsuranceAmount < 0 ||
          accepted !== 0 || rejected !== 0 ||
          next.submissionStatus !== 'unsubmitted' || next.status !== 'submitted' ||
          next.managerDecision !== undefined || next.decisionAppliedToPatient === true ||
          next.isClosed === true) {
        throw new Error('مقادیر اولیه سند بیمه معتبر نیست.');
      }
      continue;
    }

    const changed = new Set([...Object.keys(previous), ...Object.keys(next)].filter(field =>
      JSON.stringify(stable(previous[field])) !== JSON.stringify(stable(next[field]))
    ));
    if (!changed.size) {
      // Preserve the authoritative row when a restricted user round-trips a redacted projection.
      after.set(id, previous);
      continue;
    }
    if (previous.isClosed === true) throw new Error('سند بسته‌شده بیمه قابل ویرایش مجدد نیست.');
    for (const field of CLAIM_IDENTITY_FIELDS) {
      if (changed.has(field)) throw new Error('هویت سند بیمه و ارتباط آن با درمان اصلی قابل تغییر نیست.');
    }
    const submissionChanges = [...changed].filter(field => CLAIM_SUBMISSION_FIELDS.has(field));
    const documentChanges = [...changed].filter(field => CLAIM_DOCUMENT_FIELDS.has(field));
    const reviewChanges = [...changed].filter(field => CLAIM_REVIEW_FIELDS.has(field));
    const closeChanges = [...changed].filter(field => CLAIM_CLOSE_FIELDS.has(field));
    const classified = new Set([...submissionChanges, ...documentChanges, ...reviewChanges, ...closeChanges]);
    if ([...changed].some(field => !classified.has(field))) {
      throw new Error('فیلد ناشناخته یا غیرمجاز در سند بیمه ارسال شده است.');
    }
    if (submissionChanges.length && !canSubmit) throw new Error('برای ارسال اسناد بیمه مجوز مستقل لازم است.');
    if (documentChanges.length && !canSubmit) throw new Error('برای به‌روزرسانی مدارک بیمه مجوز مستقل لازم است.');
    if (reviewChanges.length && !canReview) throw new Error('برای تأیید یا رد نتیجه رسیدگی بیمه مجوز مستقل لازم است.');
    if (closeChanges.length && !canReview) throw new Error('برای بستن و نهایی‌سازی مطالبه بیمه مجوز تأیید مستقل لازم است.');

    if (submissionChanges.length &&
        (previous.submissionStatus !== 'unsubmitted' || next.submissionStatus !== 'submitted' ||
         typeof next.submissionBatchNo !== 'string' || !next.submissionBatchNo.trim())) {
      throw new Error('وضعیت ارسال سند بیمه فقط یک‌بار از «ارسال‌نشده» به «ارسال‌شده» قابل تغییر است.');
    }
    for (const field of documentChanges) {
      if (typeof next[field] !== 'boolean') throw new Error('وضعیت مدارک بیمه باید درست/نادرست باشد.');
    }
    if (reviewChanges.length) {
      const accepted = next.acceptedAmount;
      const rejected = next.rejectedAmount;
      const limit = next.expectedInsuranceAmount ?? next.claimedAmount;
      if (!Number.isSafeInteger(accepted) || accepted < 0 ||
          !Number.isSafeInteger(rejected) || rejected < 0 ||
          !Number.isSafeInteger(limit) || limit < 0 || accepted + rejected > limit ||
          !['submitted', 'accepted', 'rejected', 'paid'].includes(next.status) ||
          (next.managerDecision !== undefined && !['transfer_to_patient', 'discount', 'remain_receivable'].includes(next.managerDecision)) ||
          (next.decisionAppliedToPatient !== undefined && typeof next.decisionAppliedToPatient !== 'boolean') ||
          (next.decisionAppliedToPatient === true && (next.managerDecision !== 'transfer_to_patient' || next.isInsuranceOnly === true)) ||
          (next.isInsuranceOnly === true && next.managerDecision !== undefined && next.managerDecision !== 'remain_receivable') ||
          (next.decisionNotes !== undefined && (typeof next.decisionNotes !== 'string' || next.decisionNotes.length > 1000))) {
        throw new Error('نتیجه مالی رسیدگی بیمه معتبر نیست.');
      }
    }
    if (closeChanges.length && (previous.isClosed === true || next.isClosed !== true ||
        previous.submissionStatus !== 'submitted')) {
      throw new Error('بستن مطالبه بیمه فقط یک‌بار و پس از ارسال به بیمه مجاز است.');
    }
    const normalized = { ...next };
    if (submissionChanges.length) {
      if (!actor) throw new Error('حساب ثبت‌کننده ارسال بیمه معتبر نیست.');
      normalized.submissionDateJalali = getCurrentJalaliDateTehran();
      normalized.submittedBy = actor.fullName;
      normalized.submissionStatus = 'submitted';
      const priorBatch = existing.some(claim =>
        claim.id !== id && claim.insurerId === next.insurerId &&
        claim.submissionStatus === 'submitted' && claim.submissionBatchNo === next.submissionBatchNo
      );
      if (priorBatch) throw new Error('شماره دسته ارسال قبلاً برای همین بیمه‌گر استفاده شده است.');
    }
    if (reviewChanges.length) normalized.decisionDateJalali = getCurrentJalaliDateTehran();
    if (closeChanges.length) {
      if (!actor) throw new Error('حساب ثبت‌کننده بستن مطالبه معتبر نیست.');
      normalized.closedAtJalali = getCurrentJalaliDateTehran();
      normalized.closedBy = actor.fullName;
    }
    after.set(id, normalized);
  }

  for (const id of before.keys()) {
    if (!after.has(id) && canViewFullClaims) {
      throw new Error('حذف فیزیکی سند بیمه مجاز نیست؛ وضعیت آن باید با سابقه قابل پیگیری اصلاح شود.');
    }
  }
  if (canViewFullClaims) {
    return JSON.stringify(incoming.map(claim => after.get(claim.id) || claim));
  }
  // Restricted treatment creators do not receive the full claim register. Keep every
  // omitted claim unchanged and append only newly created treatment-linked claims.
  const merged = existing.map(claim => after.get(claim.id) || claim);
  for (const claim of incoming) if (!before.has(claim.id)) merged.push(after.get(claim.id) || claim);
  return JSON.stringify(merged);
}

function validateInsuranceClaimReceipts(claimsRaw, receiptsRaw, treatmentsRaw, previousState = null) {
  const claims = parseRecordArray(claimsRaw, 'اسناد بیمه ذخیره‌شده');
  const receipts = parseRecordArray(receiptsRaw, 'رسیدهای بیمه ذخیره‌شده');
  const treatments = recordMap(parseRecordArray(treatmentsRaw, 'درمان‌های مرتبط با رسید بیمه'), 'درمان');
  const claimMap = recordMap(claims, 'سند بیمه');
  const previousReceipts = previousState
    ? parseRecordArray(previousState.receiptsRaw, 'رسیدهای بیمه قبلی')
    : [];
  const previousReceiptMap = recordMap(previousReceipts, 'رسید بیمه قبلی');
  const previousClaims = previousState && previousState.claimsRaw !== undefined
    ? parseRecordArray(previousState.claimsRaw, 'اسناد بیمه قبلی')
    : [];
  const previousClaimMap = recordMap(previousClaims, 'سند بیمه قبلی');
  const totals = new Map();
  const claimsRequiringCeilingValidation = new Set();

  const getInsurerDue = claim => {
    const accepted = Number.isSafeInteger(claim.acceptedAmount) ? claim.acceptedAmount : 0;
    const rejected = Number.isSafeInteger(claim.rejectedAmount) ? claim.rejectedAmount : 0;
    const dueIncludesRejected = claim.isInsuranceOnly === true ||
      claim.managerDecision === undefined || claim.managerDecision === 'remain_receivable';
    return accepted + (dueIncludesRejected ? rejected : 0);
  };

  // Only a newly-created/changed receipt or a changed claim ceiling can make
  // an existing receipt total newly invalid. Unrelated treatment creation must
  // not re-check every historical claim in the database.
  for (const receipt of receipts) {
    const previousReceipt = previousReceiptMap.get(receipt.id);
    const unchangedHistorical = Boolean(previousReceipt) &&
      JSON.stringify(stable(previousReceipt)) === JSON.stringify(stable(receipt));
    const claim = claimMap.get(receipt.claimId);
    const billingLine = treatments.get(receipt.treatmentId);
    const date = normalizeJalaliDate(receipt.dateJalali);
    const [year, month, day] = date.split('/').map(Number);

    if (!Number.isSafeInteger(receipt.amount) || receipt.amount <= 0) {
      throw new Error('مبلغ رسید بیمه باید عدد صحیح و مثبت باشد.');
    }

    if (!unchangedHistorical) {
      claimsRequiringCeilingValidation.add(receipt.claimId);
      if (
        !claim || !billingLine || billingLine.serviceRole !== 'insurance_claim' ||
        claim.treatmentId !== receipt.treatmentId || claim.fileNumber !== receipt.fileNumber ||
        claim.patientName !== receipt.patientName || claim.insurerId !== receipt.insurerId ||
        claim.insurerName !== receipt.insurerName || billingLine.fileNumber !== receipt.fileNumber ||
        billingLine.insurerId !== receipt.insurerId || billingLine.doctorId !== receipt.doctorId ||
        billingLine.doctorName !== receipt.doctorName ||
        typeof receipt.method !== 'string' || !receipt.method.trim() ||
        !/^[0-9]{4}[/][0-9]{2}[/][0-9]{2}$/.test(date) ||
        !Number.isInteger(year) || year < 1200 || year > 1600 ||
        !Number.isInteger(month) || month < 1 || month > 12 ||
        !Number.isInteger(day) || day < 1 || day > 31 ||
        typeof receipt.createdBy !== 'string' || !receipt.createdBy.trim()
      ) {
        throw new Error('رسید بیمه باید به مطالبه، درمان، بیمار و بیمه‌گر معتبر متصل باشد و مبلغ/تاریخ صحیح داشته باشد.');
      }
    }

    // Keep orphaned historical data intact; it cannot be attached to a new
    // claim merely because another claim is created later.
    if (!claim) continue;
    const total = (totals.get(receipt.claimId) || 0) + receipt.amount;
    if (!Number.isSafeInteger(total)) throw new Error('مجموع وصول بیمه از محدوده عددی مجاز خارج است.');
    totals.set(receipt.claimId, total);
  }

  for (const claim of claims) {
    const previousClaim = previousClaimMap.get(claim.id);
    if (!previousClaim) {
      claimsRequiringCeilingValidation.add(claim.id);
      continue;
    }
    const previousDue = getInsurerDue(previousClaim);
    const currentDue = getInsurerDue(claim);
    if (!Number.isSafeInteger(previousDue) || !Number.isSafeInteger(currentDue)) {
      throw new Error('مبلغ مجاز مطالبه بیمه از محدوده عددی مجاز خارج است.');
    }
    if (previousDue !== currentDue) claimsRequiringCeilingValidation.add(claim.id);
  }

  for (const claimId of claimsRequiringCeilingValidation) {
    const claim = claimMap.get(claimId);
    if (!claim) continue;
    const received = totals.get(claimId) || 0;
    const insurerDue = getInsurerDue(claim);
    if (!Number.isSafeInteger(insurerDue)) {
      throw new Error('مبلغ مجاز مطالبه بیمه از محدوده عددی مجاز خارج است.');
    }
    if (received > insurerDue) {
      throw new Error('وصول ثبت‌شده بیمه نمی‌تواند از مانده مجاز مطالبه بیشتر باشد.');
    }
  }
  return true;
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

function mergeInsuranceReceipts(existingRaw, incomingRaw, session, claimsRaw, treatmentsRaw, usersRaw, previousClaimsRaw = claimsRaw, previousTreatmentsRaw = treatmentsRaw) {
  const merged = JSON.parse(mergeAppendOnlyRecords(existingRaw, incomingRaw, 'رسید بیمه', 'رسید بیمه'));
  const existing = recordMap(parseRecordArray(existingRaw, 'رسیدهای بیمه ذخیره‌شده'), 'رسید بیمه');
  const additions = merged.filter(receipt => !existing.has(receipt.id));
  const canReceiveInsurancePayment = session?.role === 'manager' ||
    (Array.isArray(session?.permissions) && session.permissions.includes('receive_insurance_payments'));
  if (additions.length && !canReceiveInsurancePayment) {
    throw new Error('برای ثبت وصول بیمه مجوز مستقل لازم است.');
  }
  const claims = recordMap(parseRecordArray(claimsRaw, 'اسناد بیمه ذخیره‌شده'), 'سند بیمه');
  for (const receipt of additions) {
    const claim = claims.get(receipt.claimId);
    if (!claim || claim.isClosed === true || claim.submissionStatus !== 'submitted') {
      throw new Error('ثبت وصول جدید فقط برای مطالبه ارسال‌شده و باز بیمه مجاز است.');
    }
  }
  const users = usersRaw === undefined ? [] : parseRecordArray(usersRaw, 'حساب‌های کاربری ذخیره‌شده');
  const actor = users.find(user => user.id === session.userId && user.isActive);
  if (additions.length && !actor) throw new Error('حساب ثبت‌کننده وصول بیمه معتبر نیست.');
  const normalized = merged.map(receipt => existing.has(receipt.id)
    ? receipt
    : { ...receipt, createdBy: actor.fullName });
  const normalizedText = JSON.stringify(normalized);
  validateInsuranceClaimReceipts(claimsRaw, normalizedText, treatmentsRaw, {
    receiptsRaw: existingRaw,
    claimsRaw: previousClaimsRaw,
    treatmentsRaw: previousTreatmentsRaw,
  });
  return normalizedText;
}


function isValidMainJalaliDate(value) {
  const normalized = normalizeJalaliDate(value);
  if (!/^\d{4}\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])$/.test(normalized)) return false;
  const [year, month, day] = normalized.split('/').map(Number);
  if (year < 1200 || year > 1600) return false;
  const maxDay = month <= 6 ? 31 : month <= 11 ? 30 : 30;
  return day <= maxDay;
}

function createWorkDaySnapshotFromRecords(records, today = getCurrentJalaliDateTehran()) {
  const dateKey = normalizeJalaliDate(today);
  if (!isValidMainJalaliDate(dateKey)) throw new Error('تاریخ محاسبه گزارش روز کاری معتبر نیست.');
  const readRows = (key, label) => parseRecordArray(records?.[key], label);
  const isToday = record => normalizeJalaliDate(record?.dateJalali) === dateKey;
  const appointments = readRows('appointments', 'نوبت‌ها برای گزارش روز کاری')
    .filter(record => record.isDeleted !== true && isToday(record));
  const treatments = readRows('treatments', 'درمان‌ها برای گزارش روز کاری')
    .filter(record => record.serviceRole !== 'insurance_claim' && isToday(record));
  const payments = readRows('payments', 'پرداخت‌ها برای گزارش روز کاری').filter(isToday);
  const insuranceReceipts = readRows('insurance_receipts', 'دریافت‌های بیمه برای گزارش روز کاری').filter(isToday);
  const expenses = readRows('expenses', 'هزینه‌ها برای گزارش روز کاری').filter(isToday);
  const inventoryTransactions = readRows('inventory_tx', 'گردش انبار برای گزارش روز کاری').filter(isToday);

  const cashCollected = sumSafeIntegerAmounts(payments.map(record => record.cashAmount));
  const posCollected = sumSafeIntegerAmounts(payments.map(record => record.cardAmount));
  const paymentRevenue = sumSafeIntegerAmounts(payments.map(record => record.netAmount));
  const insuranceCollected = sumSafeIntegerAmounts(insuranceReceipts.map(record => record.amount));
  const expensesTotal = sumSafeIntegerAmounts(expenses.map(record => record.amount));
  const grossRevenue = paymentRevenue === null || insuranceCollected === null
    ? null : sumSafeIntegerAmounts([paymentRevenue, insuranceCollected]);
  if ([cashCollected, posCollected, paymentRevenue, insuranceCollected, expensesTotal, grossRevenue]
    .some(value => value === null)) {
    throw new Error('گزارش روز کاری به علت وجود مبلغ نامعتبر یا خارج از محدوده امن قابل بستن نیست.');
  }
  return {
    appointmentsCount: appointments.length,
    treatmentsCount: treatments.length,
    grossRevenue,
    insuranceCollected,
    cashCollected,
    posCollected,
    expensesTotal,
    inventoryChanges: inventoryTransactions.length,
  };
}

function authorizeWorkDayUpdate(existingRaw, incomingRaw, session, today = getCurrentJalaliDateTehran()) {
  let existing = null;
  try {
    existing = existingRaw === undefined || existingRaw === null || existingRaw === ''
      ? null
      : (typeof existingRaw === 'string' ? JSON.parse(existingRaw) : existingRaw);
  } catch {
    throw new Error('اطلاعات روز کاری ذخیره‌شده معتبر نیست.');
  }
  let incoming;
  try {
    incoming = typeof incomingRaw === 'string' ? JSON.parse(incomingRaw) : incomingRaw;
  } catch {
    throw new Error('اطلاعات روز کاری ارسالی معتبر نیست.');
  }
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming) ||
      typeof incoming.isOpen !== 'boolean' || !isValidMainJalaliDate(incoming.dateJalali)) {
    throw new Error('اطلاعات روز کاری معتبر نیست.');
  }
  if (session?.role === 'manager') return JSON.stringify(incoming);
  if (!session || !Array.isArray(session.permissions)) throw new Error('مجوز تغییر روز کاری معتبر نیست.');

  const permissions = new Set(session.permissions);
  const todayKey = normalizeJalaliDate(today);
  const incomingDate = normalizeJalaliDate(incoming.dateJalali);
  if (!isValidMainJalaliDate(todayKey) || incomingDate !== todayKey) {
    throw new Error('تغییر روز کاری فقط برای تاریخ جاری مطب مجاز است.');
  }

  const previousDate = normalizeJalaliDate(existing?.dateJalali);
  const sameCurrentDate = previousDate === todayKey;
  const previousIsClosedToday = Boolean(existing) && sameCurrentDate && existing.isOpen === false;

  const validateSnapshot = snapshot => {
    const fields = [
      'appointmentsCount', 'treatmentsCount', 'grossRevenue', 'insuranceCollected',
      'cashCollected', 'posCollected', 'expensesTotal', 'inventoryChanges',
    ];
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot) ||
        fields.some(field => !Number.isSafeInteger(snapshot[field]) || snapshot[field] < 0) ||
        Object.keys(snapshot).some(field => !fields.includes(field))) {
      throw new Error('گزارش مالی ثبت‌شده برای بستن روز کاری معتبر نیست.');
    }
    return Object.fromEntries(fields.map(field => [field, snapshot[field]]));
  };

  if (incoming.isOpen === false) {
    const canCloseCurrentDay = !previousIsClosedToday &&
      (existing === null || existing.isOpen !== false || !sameCurrentDate);
    if (!canCloseCurrentDay || !permissions.has('close_workday') || !permissions.has('view_accounting')) {
      throw new Error('بستن روز کاری به مجوز مستقل بستن روز و مشاهده حسابداری نیاز دارد.');
    }
    const closedAt = normalizeJalaliDate(incoming.closedAtJalali);
    const closedBy = typeof incoming.closedBy === 'string' ? incoming.closedBy.trim() : '';
    if (!closedAt.startsWith(todayKey + ' - ') || !closedBy || closedBy.length > 200) {
      throw new Error('اطلاعات ثبت‌کننده یا زمان بستن روز کاری معتبر نیست.');
    }
    return JSON.stringify({
      ...(existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {}),
      dateJalali: todayKey,
      isOpen: false,
      closedAtJalali: incoming.closedAtJalali,
      closedBy,
      snapshot: validateSnapshot(incoming.snapshot),
    });
  }

  if (previousIsClosedToday) {
    const reason = typeof incoming.reopenReason === 'string' ? incoming.reopenReason.trim() : '';
    const reopenedBy = typeof incoming.reopenedBy === 'string' ? incoming.reopenedBy.trim() : '';
    if (!permissions.has('reopen_workday') || !reason || reason.length > 500 ||
        !reopenedBy || reopenedBy.length > 200 ||
        (incoming.closedAtJalali !== undefined && incoming.closedAtJalali !== null && incoming.closedAtJalali !== '')) {
      throw new Error('بازگشایی روز کاری به مجوز مستقل و ثبت دلیل معتبر نیاز دارد.');
    }
    const openedAt = existing.openedAtJalali || incoming.openedAtJalali;
    if (typeof openedAt !== 'string' || !normalizeJalaliDate(openedAt).startsWith(todayKey + ' - ')) {
      throw new Error('زمان شروع روز کاری برای بازگشایی معتبر نیست.');
    }
    return JSON.stringify({
      ...existing,
      dateJalali: todayKey,
      isOpen: true,
      openedAtJalali: openedAt,
      closedAtJalali: undefined,
      reopenReason: reason,
      reopenedBy,
      snapshot: existing.snapshot,
    });
  }

  if (!sameCurrentDate) {
    const openedAt = typeof incoming.openedAtJalali === 'string' ? normalizeJalaliDate(incoming.openedAtJalali) : '';
    if (!openedAt.startsWith(todayKey + ' - ')) throw new Error('زمان شروع روز کاری جدید معتبر نیست.');
    return JSON.stringify({
      dateJalali: todayKey,
      isOpen: true,
      openedAtJalali: incoming.openedAtJalali,
      snapshot: {
        appointmentsCount: 0, treatmentsCount: 0, grossRevenue: 0, insuranceCollected: 0,
        cashCollected: 0, posCollected: 0, expensesTotal: 0, inventoryChanges: 0,
      },
    });
  }

  // A same-day no-op must not become a back door for editing the closure snapshot,
  // reopening metadata, or any other workday fields.
  if (existing && existing.isOpen === incoming.isOpen) return JSON.stringify(existing);
  throw new Error('تغییر اطلاعات روز کاری خارج از عملیات مجاز است.');
}

function parseMainOptions(raw) {
  return parseRecordArray(raw, 'گزینه‌های تنظیمات ذخیره‌شده');
}

function validateNewInsurerRecord(insurer) {
  const capAmount = insurer.capAmount === undefined ? null : insurer.capAmount;
  const contractNumber = typeof insurer?.contractNumber === 'string' ? insurer.contractNumber.trim() : null;
  const validity = typeof insurer?.validityJalali === 'string' ? normalizeJalaliDate(insurer.validityJalali) : null;
  // Built-in insurer placeholders intentionally start with both contract fields empty;
  // a half-completed contract is never accepted.
  const isBuiltInPlaceholder = contractNumber === '' && validity === '';
  if (!insurer || typeof insurer !== 'object' || Array.isArray(insurer) ||
      typeof insurer.id !== 'string' || !insurer.id.trim() ||
      typeof insurer.name !== 'string' || !insurer.name.trim() || insurer.name.length > 160 ||
      typeof insurer.contractNumber !== 'string' || insurer.contractNumber.length > 120 ||
      (!isBuiltInPlaceholder && (!contractNumber || !isValidMainJalaliDate(validity))) ||
      (contractNumber === '' && validity !== '') || (contractNumber !== '' && !validity) ||
      (contractNumber !== '' && !isValidMainJalaliDate(validity)) ||
      (capAmount !== null && (!Number.isSafeInteger(capAmount) || capAmount < 0)) ||
      typeof insurer.isActive !== 'boolean' ||
      (insurer.notes !== undefined && (typeof insurer.notes !== 'string' || insurer.notes.length > 1000))) {
    throw new Error('اطلاعات شرکت بیمه معتبر نیست.');
  }
}

function mergeInsurers(existingRaw, incomingRaw, session) {
  const manager = session.role === 'manager';
  const permissions = new Set(session.permissions || []);
  const can = permission => manager || permissions.has(permission);
  const existing = parseRecordArray(existingRaw, 'شرکت‌های بیمه ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'شرکت‌های بیمه ارسالی');
  const before = recordMap(existing, 'شرکت بیمه');
  const after = recordMap(incoming, 'شرکت بیمه');
  const allowedFields = new Set(['id', 'name', 'contractNumber', 'validityJalali', 'capAmount', 'isActive', 'notes']);
  for (const [id, next] of after) {
    const previous = before.get(id);
    const changed = previous
      ? new Set([...Object.keys(previous), ...Object.keys(next)].filter(field =>
          JSON.stringify(stable(previous[field])) !== JSON.stringify(stable(next[field]))))
      : new Set(Object.keys(next));
    if (!changed.size) continue;
    if ([...changed].some(field => !allowedFields.has(field))) {
      throw new Error('فیلد ناشناخته در اطلاعات شرکت بیمه مجاز نیست.');
    }
    if (!previous && !can('create_insurance')) throw new Error('برای افزودن شرکت بیمه مجوز مستقل لازم است.');
    if (previous && [...changed].some(field => field !== 'isActive') && !can('edit_insurance')) {
      throw new Error('برای ویرایش شرکت بیمه مجوز مستقل لازم است.');
    }
    if (changed.has('isActive')) {
      if (previous && previous.isActive === true && next.isActive === false && !can('delete_insurance')) throw new Error('برای غیرفعال‌سازی شرکت بیمه مجوز مستقل لازم است.');
      if (next.isActive === true && previous?.isActive === false && !can('approve_insurance')) {
        throw new Error('برای فعال‌سازی شرکت بیمه مجوز تأیید لازم است.');
      }
      if (!previous && next.isActive === true && !can('approve_insurance')) {
        throw new Error('برای ایجاد شرکت بیمه فعال، مجوز تأیید بیمه لازم است.');
      }
    }
    validateNewInsurerRecord(next);
    const duplicateName = [...after.values()].some(other =>
      other.id !== id && typeof other.name === 'string' &&
      other.name.trim().toLocaleLowerCase() === next.name.trim().toLocaleLowerCase()
    );
    if (duplicateName) throw new Error('نام شرکت بیمه باید یکتا باشد.');
  }
  for (const id of before.keys()) {
    if (!after.has(id)) throw new Error('حذف فیزیکی شرکت بیمه مجاز نیست؛ شرکت را غیرفعال کنید.');
  }
  return JSON.stringify(incoming);
}
function normalizeTariffType(tariff) {
  return tariff.tariffType ?? (tariff.insuranceId ? 'insurance' : 'free');
}
function tariffDuplicateKey(tariff) {
  return [
    tariff.insuranceId ?? '',
    normalizeTariffType(tariff),
    typeof tariff.serviceCode === 'string' ? tariff.serviceCode.trim().toLowerCase() : '',
    typeof tariff.version === 'string' ? tariff.version.trim().toLowerCase() : '',
  ].join('::');
}
function validateMainTariff(tariff, insurers, requireActiveInsurer) {
  const type = normalizeTariffType(tariff);
  const amounts = [tariff.freePrice, tariff.contractPrice, tariff.insuranceShare, tariff.patientShare];
  if (!['free', 'insurance'].includes(type) ||
      !amounts.every(value => Number.isSafeInteger(value) && value >= 0) ||
      typeof tariff.serviceCode !== 'string' || !tariff.serviceCode.trim() || tariff.serviceCode.length > 100 ||
      typeof tariff.serviceName !== 'string' || !tariff.serviceName.trim() || tariff.serviceName.length > 240 ||
      typeof tariff.version !== 'string' || !tariff.version.trim() || tariff.version.length > 100 ||
      !isValidMainJalaliDate(tariff.validFromJalali) ||
      (tariff.isActive !== undefined && typeof tariff.isActive !== 'boolean')) {
    throw new Error('اطلاعات یا مبالغ نسخه تعرفه معتبر نیست.');
  }
  if (type === 'free') {
    if (tariff.insuranceId && String(tariff.insuranceId).trim() ||
        tariff.freePrice <= 0 || tariff.contractPrice !== tariff.freePrice ||
        tariff.insuranceShare !== 0 || tariff.patientShare !== 0) {
      throw new Error('تعرفه آزاد باید مبلغ مثبت داشته باشد و هیچ سهم بیمه‌ای برای آن تعریف نشود.');
    }
    return;
  }
  if (tariff.contractPrice <= 0) throw new Error('مبنای تعرفه بیمه باید بزرگ‌تر از صفر باشد.');
  const allocated = tariff.insuranceShare + tariff.patientShare;
  if (!Number.isSafeInteger(allocated) || (allocated !== 0 && allocated !== tariff.contractPrice)) {
    throw new Error('تقسیم سهم تعرفه بیمه باید صفر یا دقیقاً برابر مبلغ قرارداد باشد.');
  }
  const insurer = insurers.find(item => item.id === tariff.insuranceId);
  if (!insurer || (requireActiveInsurer && insurer.isActive !== true)) {
    throw new Error('شرکت بیمه تعرفه باید معتبر و فعال باشد.');
  }
}
function treatmentUsesTariff(treatment, tariff, insurers) {
  if (!treatment || treatment.serviceRole === 'insurance_claim') return false;
  if (treatment.performedTariffId === tariff.id) return true;
  if (treatment.performedTariffId) return false;
  const type = normalizeTariffType(tariff);
  if (treatment.serviceCode !== tariff.serviceCode || treatment.tariffVersion !== tariff.version) return false;
  if (type === 'free') return !treatment.insurerId;
  const insurerName = insurers.find(item => item.id === tariff.insuranceId)?.name;
  return treatment.insurerId === tariff.insuranceId ||
    (!treatment.insurerId && typeof insurerName === 'string' && treatment.insuranceName === insurerName);
}

function mergeTariffs(existingRaw, incomingRaw, session, insurersRaw, treatmentsRaw) {
  const manager = session.role === 'manager';
  const permissions = new Set(session.permissions || []);
  const servicePermissionByTariffOperation = {
    create_tariffs: 'create_insurance_services',
    edit_tariffs: 'edit_insurance_services',
    delete_tariffs: 'delete_insurance_services',
    approve_tariffs: 'approve_insurance_services',
  };
  const can = permission => manager || permissions.has('manage_tariffs') ||
    permissions.has(permission) || Boolean(servicePermissionByTariffOperation[permission] &&
      permissions.has(servicePermissionByTariffOperation[permission]));
  const existing = parseRecordArray(existingRaw, 'نسخه‌های تعرفه ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'نسخه‌های تعرفه ارسالی');
  const insurers = parseRecordArray(insurersRaw, 'شرکت‌های بیمه مرتبط با تعرفه');
  const treatments = parseRecordArray(treatmentsRaw, 'درمان‌های مرتبط با تعرفه');
  const before = recordMap(existing, 'نسخه تعرفه');
  const after = recordMap(incoming, 'نسخه تعرفه');
  const allowedFields = new Set([
    'id', 'insuranceId', 'tariffType', 'serviceCode', 'serviceName',
    'freePrice', 'contractPrice', 'insuranceShare', 'patientShare',
    'version', 'validFromJalali', 'isActive',
  ]);
  for (const [id, next] of after) {
    const previous = before.get(id);
    const changed = previous
      ? new Set([...Object.keys(previous), ...Object.keys(next)].filter(field =>
          JSON.stringify(stable(previous[field])) !== JSON.stringify(stable(next[field]))))
      : new Set(Object.keys(next));
    if (!changed.size) continue;
    if ([...changed].some(field => !allowedFields.has(field))) {
      throw new Error('فیلد ناشناخته در نسخه تعرفه مجاز نیست.');
    }
    if (!previous && !can('create_tariffs')) throw new Error('برای ایجاد نسخه تعرفه مجوز مستقل لازم است.');
    if (previous && [...changed].some(field => field !== 'isActive') && !can('edit_tariffs')) {
      throw new Error('برای ویرایش نسخه تعرفه مجوز مستقل لازم است.');
    }
    if (changed.has('isActive')) {
      if (previous && previous.isActive === true && next.isActive === false && !can('delete_tariffs')) throw new Error('برای غیرفعال‌سازی نسخه تعرفه مجوز مستقل لازم است.');
      if (next.isActive === true && previous?.isActive === false && !can('approve_tariffs')) {
        throw new Error('برای فعال‌سازی نسخه تعرفه مجوز تأیید لازم است.');
      }
      if (!previous && next.isActive === true && !can('approve_tariffs')) {
        throw new Error('برای ایجاد نسخه تعرفه فعال، مجوز تأیید لازم است.');
      }
    }
    validateMainTariff(next, insurers, !previous);
    const duplicate = [...after.values()].some(other =>
      other.id !== id && tariffDuplicateKey(other) === tariffDuplicateKey(next)
    );
    if (duplicate) throw new Error('ترکیب بیمه‌گر، کد خدمت و نسخه تعرفه باید یکتا باشد.');
    if (previous) {
      const historicalFields = [
        'insuranceId', 'tariffType', 'serviceCode', 'serviceName', 'freePrice',
        'contractPrice', 'insuranceShare', 'patientShare', 'version', 'validFromJalali',
      ];
      const changesHistoricalData = historicalFields.some(field => changed.has(field));
      if (changesHistoricalData && treatments.some(treatment => treatmentUsesTariff(treatment, previous, insurers))) {
        throw new Error('این نسخه در درمان ثبت‌شده استفاده شده است؛ برای حفظ سوابق، نسخه جدید بسازید.');
      }
    }
  }
  for (const id of before.keys()) {
    if (!after.has(id)) throw new Error('حذف فیزیکی نسخه تعرفه مجاز نیست؛ نسخه را غیرفعال کنید.');
  }
  return JSON.stringify(incoming);
}
function workDayAllowsNewExpense(workdayRaw, today) {
  if (workdayRaw === undefined || workdayRaw === null || workdayRaw === '') return true;
  let workday;
  try { workday = typeof workdayRaw === 'string' ? JSON.parse(workdayRaw) : workdayRaw; }
  catch { throw new Error('اطلاعات روز کاری برای ثبت هزینه معتبر نیست.'); }
  if (!workday || typeof workday !== 'object' || Array.isArray(workday) ||
      typeof workday.isOpen !== 'boolean' || typeof workday.dateJalali !== 'string') {
    throw new Error('اطلاعات روز کاری برای ثبت هزینه معتبر نیست.');
  }
  return workday.isOpen === true || normalizeJalaliDate(workday.dateJalali) !== today;
}

function mergeExpenses(existingRaw, incomingRaw, session, usersRaw, optionsRaw, workdayRaw, today = getCurrentJalaliDateTehran()) {
  const permissions = new Set(session?.permissions || []);
  const manager = session?.role === 'manager';
  const canCreateExpense = manager || permissions.has('manage_expenses') || permissions.has('create_expenses');
  const canCreatePayrollPayment = manager || permissions.has('create_payroll_payments');
  const canSettleDoctors = manager || permissions.has('settle_doctors');
  if (!canCreateExpense && !canCreatePayrollPayment && !canSettleDoctors) {
    throw new Error('برای ثبت هزینه یا سند حقوق مجوز مستقل لازم را ندارید.');
  }
  const existing = parseRecordArray(existingRaw, 'هزینه‌های ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'هزینه‌های ارسالی');
  const before = recordMap(existing, 'هزینه');
  const incomingById = recordMap(incoming, 'هزینه');
  const canViewExpenseHistory = manager || permissions.has('view_accounting') ||
    permissions.has('view_expenses') || permissions.has('manage_expenses');
  let merged;
  let additions;
  if (canViewExpenseHistory) {
    merged = JSON.parse(mergeAppendOnlyRecords(existing, incoming, 'هزینه', 'هزینه'));
    additions = merged.filter(expense => !before.has(expense.id));
  } else {
    // Create-only and payroll-only users receive no historical expense rows.
    // Treat their submitted list as an append-only projection and preserve all
    // hidden records from the authoritative Main-process collection.
    additions = [];
    for (const expense of incomingById.values()) {
      const previous = before.get(expense.id);
      if (previous) {
        if (JSON.stringify(stable(previous)) !== JSON.stringify(stable(expense))) {
          throw new Error('ویرایش هزینه ثبت‌شده مجاز نیست؛ اصلاح باید با سند معکوس ثبت شود.');
        }
        continue;
      }
      additions.push(expense);
    }
    merged = [...existing, ...additions];
  }
  if (!additions.length) return JSON.stringify(merged);
  if (!workDayAllowsNewExpense(workdayRaw, today)) {
    throw new Error('روز کاری بسته است؛ ثبت هزینه جدید مجاز نیست.');
  }
  const options = parseMainOptions(optionsRaw);
  const categories = new Set(options.filter(option =>
    option.categoryKey === 'expenseCategory' && option.isActive === true
  ).map(option => option.label));
  const methods = new Set(options.filter(option =>
    option.categoryKey === 'paymentMethod' && option.isActive === true
  ).map(option => option.label));
  const users = parseRecordArray(usersRaw, 'حساب‌های کاربری ذخیره‌شده');
  const actor = users.find(user => user.id === session.userId && user.isActive);
  if (!actor) throw new Error('حساب ثبت‌کننده هزینه معتبر نیست.');
  for (const expense of additions) {
    const payrollExpenseRules = [
      {
        category: 'پرداخت حقوق پرسنل',
        allowed: canCreatePayrollPayment,
        description: /^واریز حقوق .+ برای دوره \d{4}\/\d{2}(?: - .+)?$/,
      },
      {
        category: 'پرداخت حقوق و کارانه پزشکان',
        allowed: canSettleDoctors,
        description: /^پرداخت به .+ بابت فیش \d{4}\/\d{2} · .+$/,
      },
      {
        category: 'تسویه کارانه پزشکان',
        allowed: canSettleDoctors,
        description: /^پرداخت کارانه .+ برای دوره (?:\d{4}\/\d{2}|\d{4}-Q[1-4]) \((?:ماهانه|فصلی)\)(?: - .+)?$/,
      },
    ];
    const payrollRule = payrollExpenseRules.find(rule => rule.category === expense.category);
    const isAuthorizedPayrollExpense = Boolean(payrollRule?.allowed && payrollRule.description.test(expense.description || ''));
    const isOrdinaryExpense = canCreateExpense && !payrollRule;
    if (Object.keys(expense).some(field => !['id', 'dateJalali', 'category', 'amount', 'method', 'description', 'createdBy'].includes(field)) ||
        !Number.isSafeInteger(expense.amount) || expense.amount <= 0 ||
        normalizeJalaliDate(expense.dateJalali) !== today ||
        typeof expense.category !== 'string' || !expense.category.trim() || expense.category.length > 120 ||
        (!isAuthorizedPayrollExpense && !(isOrdinaryExpense && categories.has(expense.category))) ||
        typeof expense.method !== 'string' || !expense.method.trim() || expense.method.length > 120 ||
        !methods.has(expense.method) ||
        typeof expense.description !== 'string' || expense.description.length > 2000 ||
        (!isAuthorizedPayrollExpense && !isOrdinaryExpense)) {
      throw new Error('مبلغ، تاریخ، سرفصل، روش پرداخت یا شرح هزینه معتبر نیست یا مجوز مستقل آن وجود ندارد.');
    }
    expense.createdBy = actor.fullName;
  }
  return JSON.stringify(merged);
}

function mergeDoctorCommissionPayments(existingRaw, incomingRaw, session, usersRaw) {
  const merged = JSON.parse(mergeAppendOnlyRecords(existingRaw, incomingRaw, 'تسویه پزشک', 'سند تسویه پزشک'));
  const existing = recordMap(parseRecordArray(existingRaw, 'تسویه‌های ذخیره‌شده'), 'تسویه پزشک');
  const additions = merged.filter(payment => !existing.has(payment.id));
  if (!additions.length) return JSON.stringify(merged);
  if (!session || (session.role !== 'manager' && !session.permissions.includes('settle_doctors'))) {
    throw new Error('برای ثبت تسویه کارانه پزشک مجوز مستقل لازم است.');
  }
  const users = usersRaw === undefined ? null : parseRecordArray(usersRaw, 'حساب‌های کاربری ذخیره‌شده');
  const actor = users?.find(user => user.id === session.userId && user.isActive);
  if (users && !actor) throw new Error('حساب ثبت‌کننده تسویه کارانه معتبر نیست.');
  const normalized = merged.map(payment => {
    if (existing.has(payment.id)) return payment;
    const validPeriod = payment.periodType === 'patient_month'
      ? typeof payment.periodKey === 'string' && /^\d{4}\/(0[1-9]|1[0-2])$/.test(payment.periodKey)
      : payment.periodType === 'insurance_quarter' && typeof payment.periodKey === 'string' && /^\d{4}-Q[1-4]$/.test(payment.periodKey);
    if (!payment || typeof payment !== 'object' || Array.isArray(payment) ||
        typeof payment.id !== 'string' || !payment.id || payment.id.length > 128 ||
        typeof payment.doctorId !== 'string' || !payment.doctorId.trim() ||
        typeof payment.doctorName !== 'string' || !payment.doctorName.trim() || payment.doctorName.length > 120 ||
        !validPeriod || !Number.isSafeInteger(payment.amount) || payment.amount <= 0 ||
        typeof payment.paidAtJalali !== 'string' || !/^\d{4}\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])$/.test(payment.paidAtJalali) ||
        (payment.method !== undefined && (typeof payment.method !== 'string' || !payment.method.trim() || payment.method.length > 100)) ||
        (payment.note !== undefined && (typeof payment.note !== 'string' || payment.note.length > 300))) {
      throw new Error('اطلاعات تسویه کارانه پزشک معتبر نیست.');
    }
    return usersRaw !== undefined ? { ...payment, paidBy: actor.fullName } : payment;
  });
  return JSON.stringify(normalized);
}

function mergeDoctorPayrollPayments(existingRaw, incomingRaw, session, usersRaw, staffRaw, optionsRaw, workdayRaw, legacyPaymentsRaw, today = getCurrentJalaliDateTehran()) {
  const existing = parseRecordArray(existingRaw, 'پرداخت‌های حقوق پزشکان ذخیره‌شده');
  const incoming = parseRecordArray(incomingRaw, 'پرداخت‌های حقوق پزشکان ارسالی');
  const merged = JSON.parse(mergeAppendOnlyRecords(existing, incoming, 'پرداخت حقوق پزشک', 'پرداخت حقوق پزشک'));
  const before = recordMap(existing, 'پرداخت حقوق پزشک');
  const additions = merged.filter(payment => !before.has(payment.id));
  if (!additions.length) return JSON.stringify(merged);

  const isManager = session?.role === 'manager';
  const permissions = new Set(session?.permissions || []);
  if (!isManager && !permissions.has('create_payroll_payments') && !permissions.has('settle_doctors')) {
    throw new Error('برای ثبت پرداخت حقوق پزشک مجوز مستقل لازم است.');
  }
  if (!workDayAllowsNewExpense(workdayRaw, today)) {
    throw new Error('روز کاری بسته است؛ ثبت پرداخت حقوق پزشک مجاز نیست.');
  }

  const users = parseRecordArray(usersRaw, 'حساب‌های کاربری ذخیره‌شده');
  const actor = users.find(user => user.id === session.userId && user.isActive);
  if (!actor) throw new Error('حساب ثبت‌کننده پرداخت حقوق پزشک معتبر نیست.');
  const staff = parseRecordArray(staffRaw, 'فهرست پرسنل ذخیره‌شده');
  const doctors = new Map(staff.filter(person =>
    person.role === 'doctor' && person.status === 'active'
  ).map(person => [person.id, person]));
  const options = parseMainOptions(optionsRaw);
  const activeMethods = new Set(options.filter(option =>
    option.categoryKey === 'paymentMethod' && option.isActive === true
  ).map(option => option.label));
  const legacyPayments = parseRecordArray(legacyPaymentsRaw ?? [], 'تسویه‌های قدیمی کارانه پزشکان');

  const priorPaymentsByDoctor = new Map();
  for (const payment of existing) {
    const values = priorPaymentsByDoctor.get(payment.doctorId) || [];
    values.push(payment.periodKey);
    priorPaymentsByDoctor.set(payment.doctorId, values);
  }
  for (const payment of legacyPayments) {
    let month = '';
    if (payment.periodType === 'patient_month') {
      month = normalizeJalaliDate(payment.periodKey);
    } else if (payment.periodType === 'insurance_quarter' && typeof payment.periodKey === 'string') {
      const [year, quarter] = payment.periodKey.split('-Q').map(Number);
      if (Number.isSafeInteger(year) && quarter >= 1 && quarter <= 4) {
        month = year + '/' + String(quarter * 3).padStart(2, '0');
      }
    }
    if (month) {
      const values = priorPaymentsByDoctor.get(payment.doctorId) || [];
      values.push(month);
      priorPaymentsByDoctor.set(payment.doctorId, values);
    }
  }

  for (const payment of additions) {
    const doctor = doctors.get(payment.doctorId);
    const period = normalizeJalaliDate(payment.periodKey);
    const validPeriod = /^\d{4}\/(0[1-9]|1[0-2])$/.test(period);
    const currentMonth = today.slice(0, 7);
    const previousPeriods = (priorPaymentsByDoctor.get(payment.doctorId) || [])
      .map(normalizeJalaliDate)
      .filter(value => /^\d{4}\/(0[1-9]|1[0-2])$/.test(value))
      .sort();
    const latestPaidMonth = previousPeriods[previousPeriods.length - 1];
    const firstAllowedMonth = latestPaidMonth || normalizeJalaliDate(doctor?.startDateJalali || currentMonth).slice(0, 7);
    const [year, month] = firstAllowedMonth.split('/').map(Number);
    const nextAllowedMonth = month === 12
      ? String(year + 1).padStart(4, '0') + '/01'
      : String(year).padStart(4, '0') + '/' + String(month + 1).padStart(2, '0');
    const allocations = payment.allocations;
    const validAllocations = Array.isArray(allocations) && allocations.length > 0 && allocations.length <= 3 &&
      allocations.every(item => item && ['free', 'franchise', 'insurance'].includes(item.bucket) &&
        Number.isSafeInteger(item.amount) && item.amount > 0) &&
      new Set(allocations.map(item => item.bucket)).size === allocations.length;
    const allocationTotal = validAllocations
      ? allocations.reduce((sum, item) => sum + item.amount, 0)
      : NaN;
    if (!payment || typeof payment !== 'object' || Array.isArray(payment) ||
        Object.keys(payment).some(field => ![
          'id', 'doctorId', 'doctorName', 'periodKey', 'paidAtJalali', 'paidBy',
          'method', 'purpose', 'allocations',
        ].includes(field)) ||
        typeof payment.id !== 'string' || !payment.id.trim() || payment.id.length > 128 ||
        !doctor || typeof payment.doctorName !== 'string' || payment.doctorName !== doctor.fullName ||
        !validPeriod || period !== nextAllowedMonth || period > currentMonth ||
        !isValidMainJalaliDate(payment.paidAtJalali) ||
        normalizeJalaliDate(payment.paidAtJalali) !== today ||
        !validAllocations || !Number.isSafeInteger(allocationTotal) || allocationTotal <= 0 ||
        typeof payment.method !== 'string' || !activeMethods.has(payment.method) ||
        typeof payment.purpose !== 'string' || !payment.purpose.trim() || payment.purpose.length > 300) {
      throw new Error('اطلاعات پرداخت حقوق، دوره مجاز، پزشک، سهم‌ها یا روش پرداخت معتبر نیست.');
    }
    payment.periodKey = period;
    payment.paidBy = actor.fullName;
    payment.allocations = allocations.map(item => ({ bucket: item.bucket, amount: item.amount }));
    const prior = priorPaymentsByDoctor.get(payment.doctorId) || [];
    prior.push(period);
    priorPaymentsByDoctor.set(payment.doctorId, prior);
  }
  return JSON.stringify(merged);
}

function mergeInventoryUpdates(existingItemsRaw, incomingItemsRaw, existingTransactionsRaw, incomingTransactionsRaw, session, usersRaw) {
  const existingItems = parseRecordArray(existingItemsRaw, 'اقلام انبار ذخیره‌شده')
    .map(item => ({ ...item, isActive: item.isActive !== false }));
  const incomingItems = parseRecordArray(incomingItemsRaw, 'اقلام انبار ارسالی')
    .map(item => ({ ...item, isActive: item.isActive !== false }));
  const existingTransactions = parseRecordArray(existingTransactionsRaw, 'گردش‌های انبار ذخیره‌شده');
  const incomingTransactions = parseRecordArray(incomingTransactionsRaw, 'گردش‌های انبار ارسالی');
  const beforeItems = recordMap(existingItems, 'قلم انبار');
  const afterItems = recordMap(incomingItems, 'قلم انبار');
  const beforeTransactions = recordMap(existingTransactions, 'گردش انبار');
  const afterTransactions = recordMap(incomingTransactions, 'گردش انبار');
  const manager = session?.role === 'manager';
  const permissions = new Set(session?.permissions || []);
  const can = permission => manager || permissions.has('manage_inventory') || permissions.has(permission);
  const users = usersRaw === undefined ? null : parseRecordArray(usersRaw, 'حساب‌های کاربری انبار');
  const actor = users?.find(user => user.id === session?.userId && user.isActive === true);
  const knownItemFields = new Set([
    'id', 'name', 'category', 'categoryLabel', 'quantity', 'alertThreshold',
    'unit', 'status', 'lastRestockedJalali', 'isActive',
  ]);
  const expectedStatus = (quantity, threshold) =>
    quantity === 0 ? 'depleted' : quantity <= threshold ? 'low' : 'normal';
  const movementDeltas = new Map();
  const addedTransactions = [];

  for (const [id, next] of afterTransactions) {
    const previous = beforeTransactions.get(id);
    if (previous) {
      if (JSON.stringify(stable(previous)) !== JSON.stringify(stable(next))) {
        throw new Error('گردش ثبت‌شده انبار قابل ویرایش نیست؛ گردش اصلاحی جداگانه ثبت کنید.');
      }
      continue;
    }
    if (!can('adjust_inventory')) throw new Error('برای ثبت گردش ورود یا خروج انبار مجوز مستقل لازم است.');
    if (!next || typeof next !== 'object' || Array.isArray(next) ||
        typeof next.id !== 'string' || !next.id.trim() || next.id.length > 128 ||
        typeof next.itemId !== 'string' || !next.itemId.trim() ||
        !['in', 'out'].includes(next.type) ||
        !Number.isSafeInteger(next.quantity) || next.quantity <= 0 ||
        !isValidMainJalaliDate(next.dateJalali) ||
        typeof next.itemName !== 'string' || !next.itemName.trim() || next.itemName.length > 160 ||
        typeof next.description !== 'string' || next.description.length > 500 ||
        typeof next.createdBy !== 'string' || !next.createdBy.trim() || next.createdBy.length > 120) {
      throw new Error('اطلاعات گردش انبار معتبر نیست.');
    }
    const delta = next.type === 'in' ? next.quantity : -next.quantity;
    const combined = (movementDeltas.get(next.itemId) || 0) + delta;
    if (!Number.isSafeInteger(combined)) throw new Error('مجموع گردش کالا از محدوده عددی مجاز خارج است.');
    movementDeltas.set(next.itemId, combined);
    addedTransactions.push(next);
  }
  for (const id of beforeTransactions.keys()) {
    if (!afterTransactions.has(id)) throw new Error('حذف فیزیکی گردش انبار مجاز نیست؛ تاریخچه گردش‌ها باید حفظ شود.');
  }
  if (addedTransactions.length && usersRaw !== undefined && !actor) {
    throw new Error('حساب ثبت‌کننده گردش انبار معتبر نیست.');
  }
  if (addedTransactions.some(transaction => usersRaw !== undefined && transaction.createdBy !== actor.fullName)) {
    throw new Error('نام ثبت‌کننده گردش انبار باید از حساب احراز هویت‌شده استخراج شود.');
  }

  for (const id of beforeItems.keys()) {
    if (!afterItems.has(id)) {
      throw new Error('حذف فیزیکی قلم انبار مجاز نیست؛ کالا را غیرفعال کنید تا سوابق آن حفظ شود.');
    }
  }

  for (const [id, next] of afterItems) {
    const previous = beforeItems.get(id);
    if (!next || typeof next !== 'object' || Array.isArray(next) ||
        typeof next.id !== 'string' || !next.id.trim() || next.id.length > 128 ||
        [...Object.keys(next)].some(field => !knownItemFields.has(field)) ||
        typeof next.name !== 'string' || !next.name.trim() || next.name.length > 160 ||
        !['consumables', 'tools'].includes(next.category) ||
        next.categoryLabel !== (next.category === 'consumables' ? 'مواد مصرفی' : 'ابزار و تجهیزات') ||
        typeof next.unit !== 'string' || !next.unit.trim() || next.unit.length > 30 ||
        !Number.isSafeInteger(next.quantity) || next.quantity < 0 ||
        !Number.isSafeInteger(next.alertThreshold) || next.alertThreshold < 0 ||
        next.status !== expectedStatus(next.quantity, next.alertThreshold) ||
        typeof next.isActive !== 'boolean' ||
        (next.lastRestockedJalali !== undefined && !isValidMainJalaliDate(next.lastRestockedJalali))) {
      throw new Error('مشخصات یا موجودی قلم انبار معتبر نیست.');
    }

    if (!previous) {
      if (!can('create_inventory_items')) throw new Error('برای افزودن کالای جدید مجوز مستقل لازم است.');
      if (movementDeltas.has(id)) throw new Error('موجودی اولیه کالای تازه باید در زمان ایجاد ثبت شود؛ گردش جداگانه پس از ایجاد مجاز است.');
      continue;
    }

    const changed = new Set([...Object.keys(previous), ...Object.keys(next)].filter(field =>
      JSON.stringify(stable(previous[field])) !== JSON.stringify(stable(next[field]))
    ));
    if ([...changed].some(field => !knownItemFields.has(field))) {
      throw new Error('فیلد ناشناخته در اطلاعات قلم انبار مجاز نیست.');
    }
    const metadataFields = ['name', 'category', 'categoryLabel', 'unit', 'alertThreshold'];
    if (metadataFields.some(field => changed.has(field)) && !can('edit_inventory_items')) {
      throw new Error('برای ویرایش مشخصات کالا مجوز مستقل لازم است.');
    }
    if (changed.has('isActive')) {
      if (previous.isActive !== false && next.isActive === false && !can('delete_inventory_items')) {
        throw new Error('برای غیرفعال‌سازی کالا مجوز مستقل لازم است.');
      }
      if (previous.isActive === false && next.isActive === true) {
        throw new Error('فعال‌سازی مجدد قلم غیرفعال از مسیر عادی مجاز نیست.');
      }
    }
    const quantityChanged = next.quantity !== previous.quantity;
    if (quantityChanged) {
      if (!can('adjust_inventory')) throw new Error('تغییر مستقیم موجودی بدون مجوز گردش انبار مجاز نیست.');
      const expectedDelta = movementDeltas.get(id) || 0;
      if (!Number.isSafeInteger(previous.quantity + expectedDelta) ||
          previous.quantity + expectedDelta < 0 ||
          next.quantity !== previous.quantity + expectedDelta ||
          !movementDeltas.has(id)) {
        throw new Error('تغییر موجودی باید دقیقاً با گردش ورود یا خروج متناظر ثبت شود.');
      }
    } else if (movementDeltas.has(id) && movementDeltas.get(id) !== 0) {
      if (next.isActive === false || previous.isActive === false) {
        throw new Error('گردش انبار به قلم معتبر متصل نیست یا با موجودی نهایی آن مطابقت ندارد.');
      }
      throw new Error('مقدار گردش ثبت‌شده با موجودی نهایی کالا مطابقت ندارد.');
    }
    if (changed.has('lastRestockedJalali')) {
      throw new Error('تاریخ آخرین تأمین کالا فقط هنگام ایجاد قلم ثبت می‌شود و قابل ویرایش نیست.');
    }
  }

  for (const [itemId, delta] of movementDeltas) {
    const item = afterItems.get(itemId);
    const previous = beforeItems.get(itemId);
    if (!item || !previous || item.isActive === false || previous.isActive === false ||
        !Number.isSafeInteger(previous.quantity + delta) ||
        previous.quantity + delta < 0 || item.quantity !== previous.quantity + delta) {
      throw new Error('گردش انبار به قلم معتبر متصل نیست یا با موجودی نهایی آن مطابقت ندارد.');
    }
    if (addedTransactions.some(transaction => transaction.itemId === itemId &&
        transaction.itemName !== item.name)) {
      throw new Error('نام کالا در گردش جدید با قلم انبار مطابقت ندارد.');
    }
  }

  const names = new Set();
  for (const item of incomingItems) {
    const key = item.name.trim().toLocaleLowerCase('fa-IR');
    if (names.has(key)) throw new Error('نام کالا در فهرست انبار باید یکتا باشد.');
    names.add(key);
  }
  return {
    inventory: JSON.stringify(incomingItems),
    inventoryTransactions: JSON.stringify(incomingTransactions),
  };
}

module.exports = { createWorkDaySnapshotFromRecords, authorizeWorkDayUpdate, getDeletedInstallmentReceiptDeltas, getPatientInstallmentAccess, sanitizeAppointmentList, sanitizeInsuranceReceiptList, sanitizePatientList, sanitizeTreatmentList, sanitizePaymentList, sanitizeInstallmentPlanList, sanitizeRestrictedInstallmentPlans, mergeInstallmentPlanUpdates, getInstallmentBalanceDeltas, mergeRestrictedInstallmentPlanUpdates, getRestrictedInstallmentBalanceDeltas, getRestrictedInstallmentPaymentDeltas, calculatePatientBalanceDeltas, validateRestrictedInstallmentReceipts, assertSingleInstallmentWriteAllowed, getCurrentJalaliDateTehran, createTreatmentFinancialAuditEvents, createFinancialAuditEvents, prepareTreatmentUpdateWithAudit, mergeSafeAuditUpdates, sanitizeStaffList, sanitizeShiftList, sanitizeClaimList, sanitizeInsurerList, sanitizeTariffList, mergePatientUpdates, mergeAppointments, mergeTreatments, validateReferralInsuranceCapTreatmentUpdates, mergePayments, mergeStaffUpdates, mergeClaims, validateInsuranceClaimReceipts, mergeInsuranceReceipts, mergeExpenses, mergeInsurers, mergeTariffs, mergeDoctorCommissionPayments, mergeDoctorPayrollPayments, mergeInventoryUpdates };
