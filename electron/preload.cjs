const { contextBridge, ipcRenderer } = require('electron');

// Expose only the window controls and the encrypted clinic storage bridge.
contextBridge.exposeInMainWorld('clinicWindow', {
  minimize: () => ipcRenderer.send('clinic-window:minimize'),
  toggleMaximize: () => ipcRenderer.send('clinic-window:toggle-maximize'),
  close: () => ipcRenderer.send('clinic-window:close'),
});

contextBridge.exposeInMainWorld('clinicLicense', {
  status: () => ipcRenderer.invoke('clinic-license:status'),
  activate: (token) => ipcRenderer.invoke('clinic-license:activate', token),
});

// Experimental PostgreSQL Host identity bridge. Access token and device key stay in Main.
contextBridge.exposeInMainWorld('clinicHostPoc', {
  status: () => ipcRenderer.invoke('clinic-host-poc:status'),
  login: (credentials) => ipcRenderer.invoke('clinic-host-poc:login', credentials),
  session: () => ipcRenderer.invoke('clinic-host-poc:session'),
  query: (queryId, options) => ipcRenderer.invoke('clinic-host-poc:query', queryId, options),
  command: (commandId, options) => ipcRenderer.invoke('clinic-host-poc:command', commandId, options),
  logout: () => ipcRenderer.invoke('clinic-host-poc:logout'),
});

contextBridge.exposeInMainWorld('clinicAuth', {
  status: () => ipcRenderer.invoke('clinic-auth:status'),
  securityStatus: () => ipcRenderer.sendSync('clinic-security:status'),
  unlockDevice: (token) => ipcRenderer.invoke('clinic-security:unlock', token),
  getSession: () => ipcRenderer.sendSync('clinic-auth:session'),
  login: (input) => ipcRenderer.invoke('clinic-auth:login', input),
  setup: (input) => ipcRenderer.invoke('clinic-auth:setup', input),
  changePassword: (input) => ipcRenderer.invoke('clinic-auth:change-password', input),
  createUser: (input) => ipcRenderer.invoke('clinic-auth:create-user', input),
  resetUserPassword: (input) => ipcRenderer.invoke('clinic-auth:reset-user-password', input),
  getPendingRecoveryCode: () => ipcRenderer.invoke('clinic-auth:get-pending-recovery-code'),
  exportRecoveryFile: () => ipcRenderer.invoke('clinic-auth:export-recovery-file'),
  confirmRecoveryCode: (input) => ipcRenderer.invoke('clinic-auth:confirm-recovery-code', input),
  startRecoveryCodeRotation: (input) => ipcRenderer.invoke('clinic-auth:start-recovery-code-rotation', input),
  exportClinicTransferPackage: () => ipcRenderer.invoke('clinic-transfer:export'),
  importClinicTransferPackage: (input) => ipcRenderer.invoke('clinic-transfer:import', input),
  recoverManagerPassword: (input) => ipcRenderer.invoke('clinic-auth:recover-manager-password', input),
  exportManagerRecoverySupportRequest: () => ipcRenderer.invoke('clinic-auth:export-manager-recovery-support-request'),
  recoverManagerPasswordWithSupport: (input) => ipcRenderer.invoke('clinic-auth:recover-manager-password-with-support', input),
  logout: () => ipcRenderer.sendSync('clinic-auth:logout'),
});

contextBridge.exposeInMainWorld('clinicBranding', {
  getIdentity: () => ipcRenderer.sendSync('clinic-branding:get-identity'),
});

contextBridge.exposeInMainWorld('clinicStorage', {
  clearInstallmentSelection: async () => {
    const result = await ipcRenderer.invoke('clinic-installments:clear-selection');
    if (!result || !result.ok) throw new Error(result?.error || 'لغو انتخاب اقساط ناموفق بود.');
  },
  getInstallmentPlansForPatient: async (fileNumber) => {
    const result = await ipcRenderer.invoke('clinic-installments:get-for-patient', fileNumber);
    if (!result || !result.ok || typeof result.value !== 'string') throw new Error(result?.error || 'دریافت اقساط پرونده ناموفق بود.');
    return result.value;
  },
  getDailyActivitySummarySync: (dateJalali) => {
    const result = ipcRenderer.sendSync('clinic-workday:get-daily-activity-summary', dateJalali);
    if (!result || !result.ok) throw new Error(result?.error || 'دریافت خلاصه روز کاری ناموفق بود.');
    return result.value;
  },
  getDoctorPatientCommissionTotalsSync: (doctorId, month) => {
    const result = ipcRenderer.sendSync('clinic-payroll:get-doctor-patient-commission-totals', { doctorId, month });
    if (!result || !result.ok) throw new Error(result?.error || 'محاسبه مبنای کارانه پزشک ناموفق بود.');
    return result.value;
  },
  hasTreatmentUsingTariffSync: (tariff) => {
    const result = ipcRenderer.sendSync('clinic-tariffs:has-treatment-history', tariff);
    if (!result || !result.ok) throw new Error(result?.error || 'بررسی سوابق تعرفه ناموفق بود.');
    return result.value === true;
  },
  getClaimTreatmentSync: (claimId) => {
    const result = ipcRenderer.sendSync('clinic-insurance:get-claim-treatment', claimId);
    if (!result || !result.ok) throw new Error(result?.error || 'دریافت درمان مرتبط با مطالبه ناموفق بود.');
    return result.value ?? null;
  },
  getActivityRecordSync: (key, id) => {
    const result = ipcRenderer.sendSync('clinic-activity:get-record', { key, id });
    if (!result || !result.ok) throw new Error(result?.error || 'خواندن سابقه مالی ناموفق بود.');
    return result.value ?? null;
  },
  getMaximumReceiptNumberSync: () => {
    const result = ipcRenderer.sendSync('clinic-accounting:get-maximum-receipt-number');
    if (!result || !result.ok || !Number.isSafeInteger(result.value)) throw new Error(result?.error || 'دریافت شماره رسید بعدی ناموفق بود.');
    return result.value;
  },
  getItem: (key) => {
    const result = ipcRenderer.sendSync('clinic-storage:get', key);
    if (!result || !result.ok) throw new Error(result?.error || 'خواندن اطلاعات امن ناموفق بود.');
    return result.value ?? null;
  },
  getLatestTreatments: async () => {
    const result = await ipcRenderer.invoke('clinic-activity:get-latest-treatments');
    if (!result || !result.ok || typeof result.value !== 'string') throw new Error(result?.error || 'دریافت ده درمان آخر ناموفق بود.');
    return result.value;
  },


  getPaymentSummary: async () => {
    const result = await ipcRenderer.invoke('clinic-accounting:get-payment-summary');
    if (!result || !result.ok || !result.value || typeof result.value !== 'object') throw new Error(result?.error || 'دریافت خلاصه پرداخت‌ها ناموفق بود.');
    return result.value;
  },
  getDoctorPayrollMonthlyTotals: async (request) => {
    const result = await ipcRenderer.invoke('clinic-payroll:get-doctor-monthly-totals', request);
    if (!result || !result.ok || !Array.isArray(result.value)) throw new Error(result?.error || 'دریافت خلاصه ماهانه کارانه پزشک ناموفق بود.');
    return result.value;
  },
  getEmployeeDiscountTotals: async (request) => {
    const result = await ipcRenderer.invoke('clinic-payroll:get-employee-discount-totals', request);
    if (!result || !result.ok || !Array.isArray(result.value)) throw new Error(result?.error || 'دریافت خلاصه کسورات حقوق کارکنان ناموفق بود.');
    return result.value;
  },
  getAppointmentByIdSync: (id) => {
    const result = ipcRenderer.sendSync('clinic-appointments:get-by-id-sync', id);
    if (result && typeof result === 'object' && 'error' in result) {
      throw new Error(result.error || 'دریافت نوبت ناموفق بود.');
    }
    return result || null;
  },
  getAppointmentsForDoctorDateSync: (request) => {
    const result = ipcRenderer.sendSync('clinic-appointments:get-doctor-day-sync', request);
    if (result && typeof result === 'object' && 'error' in result) {
      throw new Error(result.error || 'دریافت نوبت‌های پزشک ناموفق بود.');
    }
    if (typeof result !== 'string') return [];
    const rows = JSON.parse(result);
    return Array.isArray(rows) ? rows : [];
  },
  queryAppointments: async (request) => {
    const result = await ipcRenderer.invoke('clinic-appointments:query', request);
    if (!result || !result.ok || typeof result.value !== 'string' ||
        !Number.isSafeInteger(result.total) || result.total < 0) {
      throw new Error(result?.error || 'دریافت فهرست نوبت‌ها ناموفق بود.');
    }
    return { value: result.value, total: result.total, hasMore: result.hasMore === true };
  },
  getAppointmentCountsByDate: async (request) => {
    const result = await ipcRenderer.invoke('clinic-appointments:get-calendar-counts', request);
    if (!result || !result.ok || !Array.isArray(result.value) ||
        result.value.some(row => typeof row.dateJalali !== 'string' || !Number.isSafeInteger(row.count) || row.count < 0)) {
      throw new Error(result?.error || 'دریافت خلاصه تقویم نوبت‌ها ناموفق بود.');
    }
    return result.value;
  },
  queryReportAppointments: async (request) => {
    const result = await ipcRenderer.invoke('clinic-reports:query-appointments', request);
    if (!result || !result.ok || typeof result.value !== 'string' ||
        !Number.isSafeInteger(result.total) || result.total < 0) {
      throw new Error(result?.error || 'دریافت صفحه نوبت‌های گزارش ناموفق بود.');
    }
    return { value: result.value, total: result.total, hasMore: result.hasMore === true };
  },
  getExistingExpenseIds: async (ids) => {
    const result = await ipcRenderer.invoke('clinic-accounting:get-existing-expense-ids', ids);
    if (!result || !result.ok || !Array.isArray(result.value) ||
        !result.value.every(id => typeof id === 'string')) {
      throw new Error(result?.error || 'بررسی شناسه‌های هزینه‌های قدیمی ناموفق بود.');
    }
    return result.value;
  },
  queryExpenses: async (request = {}) => {
    const result = await ipcRenderer.invoke('clinic-accounting:query-expenses', request);
    if (!result || !result.ok || typeof result.value !== 'string' ||
        !Number.isSafeInteger(result.total) || result.total < 0) {
      throw new Error(result?.error || 'دریافت صفحه هزینه‌ها ناموفق بود.');
    }
    return { value: result.value, total: result.total, hasMore: result.hasMore === true };
  },
  getExpenseAccountingSummary: async () => {
    const result = await ipcRenderer.invoke('clinic-accounting:get-expense-summary');
    const value = result?.value;
    if (!result || !result.ok || !value ||
        !Number.isSafeInteger(value.recordCount) || value.recordCount < 0 ||
        !Number.isSafeInteger(value.totalAmount) || value.totalAmount < 0) {
      throw new Error(result?.error || 'دریافت خلاصه هزینه‌های حسابداری ناموفق بود.');
    }
    return value;
  },
  queryReportExpenses: async (request) => {
    const result = await ipcRenderer.invoke('clinic-reports:query-expenses', request);
    if (!result || !result.ok || typeof result.value !== 'string' ||
        !Number.isSafeInteger(result.total) || result.total < 0) {
      throw new Error(result?.error || 'دریافت صفحه هزینه‌های گزارش ناموفق بود.');
    }
    return { value: result.value, total: result.total, hasMore: result.hasMore === true };
  },
  queryInsuranceReceipts: async (request = {}) => {
    const result = await ipcRenderer.invoke('clinic-insurance:query-receipts', request);
    if (!result || !result.ok || typeof result.value !== 'string' ||
        !Number.isSafeInteger(result.total) || result.total < 0) {
      throw new Error(result?.error || 'دریافت صفحه وصولی‌های بیمه ناموفق بود.');
    }
    return { value: result.value, total: result.total, hasMore: result.hasMore === true };
  },
  getInsuranceClaimAccountingSummary: async () => {
    const result = await ipcRenderer.invoke('clinic-insurance:get-claim-accounting-summary');
    const value = result?.value;
    if (!result || !result.ok || !value ||
        !['totalReceived', 'totalOutstanding', 'activeOutstanding', 'closedOutstanding']
          .every(key => Number.isSafeInteger(value[key]) && value[key] >= 0) ||
        !Array.isArray(value.receiptTotalsByClaim) ||
        !value.receiptTotalsByClaim.every(row => typeof row.claimId === 'string' &&
          Number.isSafeInteger(row.received) && row.received >= 0)) {
      throw new Error(result?.error || 'دریافت خلاصه حسابداری بیمه ناموفق بود.');
    }
    return value;
  },
  getInsuranceReceiptTotalByClaimSync: (claimId) => {
    const result = ipcRenderer.sendSync('clinic-insurance:get-claim-receipt-total', claimId);
    if (!result || !result.ok || !Number.isSafeInteger(result.value) || result.value < 0) {
      throw new Error(result?.error || 'دریافت مجموع وصول مطالبه بیمه ناموفق بود.');
    }
    return result.value;
  },
  queryReportInsuranceReceipts: async (request) => {
    const result = await ipcRenderer.invoke('clinic-reports:query-insurance-receipts', request);
    if (!result || !result.ok || typeof result.value !== 'string' ||
        !Number.isSafeInteger(result.total) || result.total < 0) {
      throw new Error(result?.error || 'دریافت صفحه وصولی بیمه گزارش ناموفق بود.');
    }
    return { value: result.value, total: result.total, hasMore: result.hasMore === true };
  },
  getReportRangeSummary: async (request) => {
    const result = await ipcRenderer.invoke('clinic-reports:get-range-summary', request);
    if (!result || !result.ok || !result.value || typeof result.value !== 'object') throw new Error(result?.error || 'دریافت خلاصه گزارش بازه‌ای ناموفق بود.');
    return result.value;
  },
  queryReportDebtors: async (request = {}) => {
    const result = await ipcRenderer.invoke('clinic-reports:query-debtors', request);
    if (!result || !result.ok || typeof result.value !== 'string' ||
        !Number.isSafeInteger(result.total) || result.total < 0 ||
        !Number.isSafeInteger(result.balanceTotal) || result.balanceTotal < 0) {
      throw new Error(result?.error || 'دریافت صفحه گزارش بدهکاران ناموفق بود.');
    }
    return { value: result.value, total: result.total, balanceTotal: result.balanceTotal, hasMore: result.hasMore === true };
  },
  getDoctorReportSummary: async (request) => {
    const result = await ipcRenderer.invoke('clinic-reports:get-doctor-summary', request);
    if (!result || !result.ok || !result.value ||
        !['recordCount', 'grossTotal', 'discountTotal', 'insuranceShareTotal', 'patientShareTotal', 'commissionBase', 'doctorPaymentDiscount']
          .every(key => Number.isSafeInteger(result.value[key]) && result.value[key] >= 0)) {
      throw new Error(result?.error || 'دریافت خلاصه گزارش پزشک ناموفق بود.');
    }
    return result.value;
  },
  getDashboardFinancialSummary: async (request) => {
    const result = await ipcRenderer.invoke('clinic-dashboard:get-financial-summary', request);
    if (!result || !result.ok || !result.value || typeof result.value !== 'object') throw new Error(result?.error || 'دریافت خلاصه مالی داشبورد ناموفق بود.');
    return result.value;
  },
  queryInventoryTransactions: async (request = {}) => {
    const result = await ipcRenderer.invoke('clinic-inventory:query-transactions', request);
    if (!result || !result.ok || typeof result.value !== 'string' ||
        !Number.isSafeInteger(result.total) || result.total < 0 ||
        !(result.nextCursor === null || Number.isSafeInteger(result.nextCursor))) {
      throw new Error(result?.error || 'دریافت صفحه گردش‌های انبار ناموفق بود.');
    }
    return { value: result.value, total: result.total, nextCursor: result.nextCursor, hasMore: result.hasMore === true };
  },
  queryAuditLogs: async (request = {}) => {
    const result = await ipcRenderer.invoke('clinic-audit:query', request);
    if (!result || !result.ok || typeof result.value !== 'string' ||
        !Number.isSafeInteger(result.total) || result.total < 0 ||
        !(result.nextCursor === null || Number.isSafeInteger(result.nextCursor))) {
      throw new Error(result?.error || 'دریافت صفحه گزارش ممیزی ناموفق بود.');
    }
    return { value: result.value, total: result.total, nextCursor: result.nextCursor, hasMore: result.hasMore === true };
  },
  queryPatientReferralsByInsurer: async (request) => {
    const result = await ipcRenderer.invoke('clinic-insurance:query-patient-referrals', request);
    if (!result || !result.ok || typeof result.value !== 'string' ||
        !Number.isSafeInteger(result.total) || result.total < 0) {
      throw new Error(result?.error || 'دریافت فهرست معرفی‌نامه‌های بیمه ناموفق بود.');
    }
    return { value: result.value, total: result.total, hasMore: result.hasMore === true };
  },
  getClaimTreatments: async (claimIds) => {
    const result = await ipcRenderer.invoke('clinic-insurance:get-claim-treatments', claimIds);
    if (!result || !result.ok || typeof result.value !== 'string') throw new Error(result?.error || 'دریافت درمان‌های اسناد بیمه ناموفق بود.');
    return result.value;
  },
  queryTreatments: async (options = {}) => {
    const result = await ipcRenderer.invoke('clinic-activity:query-treatments', options);
    if (!result || !result.ok || typeof result.value !== 'string') throw new Error(result?.error || 'دریافت فهرست درمان‌ها ناموفق بود.');
    return { value: result.value, total: Number.isSafeInteger(result.total) ? result.total : 0, hasMore: result.hasMore === true };
  },
  queryPayments: async (options = {}) => {
    const result = await ipcRenderer.invoke('clinic-activity:query-payments', options);
    if (!result || !result.ok || typeof result.value !== 'string') throw new Error(result?.error || 'دریافت فهرست پرداخت‌ها ناموفق بود.');
    return { value: result.value, total: Number.isSafeInteger(result.total) ? result.total : 0, hasMore: result.hasMore === true };
  },
  getPatientByIdSync: (id) => {
    const result = ipcRenderer.sendSync('clinic-patient:get-by-id', id);
    if (result && typeof result === 'object' && 'error' in result) throw new Error(result.error || 'دریافت پرونده بیمار ناموفق بود.');
    if (typeof result !== 'string') return null;
    const rows = JSON.parse(result);
    return Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
  },
  getPatientCreationMetadataSync: (nationalId, excludeRecordId = null) => {
    const result = ipcRenderer.sendSync('clinic-patient:get-creation-metadata', { nationalId, excludeRecordId });
    if (!result || typeof result !== 'object' || !Number.isSafeInteger(result.nextFileNumber) ||
        result.nextFileNumber <= 0 || typeof result.duplicateNationalId !== 'boolean') {
      throw new Error(result?.error || 'بررسی کد ملی و شماره پرونده ناموفق بود.');
    }
    return result;
  },
  getPatientByFileNumberSync: (fileNumber) => {
    const result = ipcRenderer.sendSync('clinic-patient:get-by-file-number', fileNumber);
    if (result && typeof result === 'object' && 'error' in result) {
      throw new Error(result.error || 'دریافت پرونده بیمار ناموفق بود.');
    }
    if (typeof result !== 'string') return null;
    const rows = JSON.parse(result);
    return Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
  },
  getPatientOrganizationOptions: async (request = {}) => {
    const result = await ipcRenderer.invoke('clinic-patients:get-organization-options', request);
    if (!result || !result.ok || typeof result.value !== 'string') {
      throw new Error(result?.error || 'دریافت گزینه‌های سازمان ناموفق بود.');
    }
    return { value: result.value, hasMore: result.hasMore === true };
  },
  queryPatients: async (options = {}) => {
    const result = await ipcRenderer.invoke('clinic-patients:query', options);
    if (!result || !result.ok || typeof result.value !== 'string' ||
        !Number.isSafeInteger(result.total) || result.total < 0) {
      throw new Error(result?.error || 'دریافت صفحه فهرست بیماران ناموفق بود.');
    }
    return { value: result.value, total: result.total, hasMore: result.hasMore === true };
  },
  getPatientTreatmentOverview: async (request) => {
    const result = await ipcRenderer.invoke('clinic-patient:get-treatment-overview', request);
    if (!result || !result.ok || !result.value || !Array.isArray(result.value.toothNumbers) ||
        !(result.value.referralInsuranceUsage === null || Number.isSafeInteger(result.value.referralInsuranceUsage))) {
      throw new Error(result?.error || 'دریافت خلاصه سوابق درمان پرونده ناموفق بود.');
    }
    return result.value;
  },
  getPatientTreatments: async (fileNumber, options = {}) => {
    const result = await ipcRenderer.invoke('clinic-patient:get-treatments', { fileNumber, ...options });
    if (!result || !result.ok || typeof result.value !== 'string') throw new Error(result?.error || 'دریافت سوابق درمان پرونده ناموفق بود.');
    return { value: result.value, total: Number.isSafeInteger(result.total) ? result.total : 0, hasMore: result.hasMore === true };
  },
  getPatientPayments: async (fileNumber, options = {}) => {
    const result = await ipcRenderer.invoke('clinic-patient:get-payments', { fileNumber, ...options });
    if (!result || !result.ok || typeof result.value !== 'string') throw new Error(result?.error || 'دریافت سوابق پرداخت پرونده ناموفق بود.');
    return { value: result.value, total: Number.isSafeInteger(result.total) ? result.total : 0, hasMore: result.hasMore === true };
  },
  getLatestPayments: async () => {
    const result = await ipcRenderer.invoke('clinic-activity:get-latest-payments');
    if (!result || !result.ok || typeof result.value !== 'string') throw new Error(result?.error || 'دریافت ده پرداخت آخر ناموفق بود.');
    return result.value;
  },
  setItem: (key, value) => {
    const result = ipcRenderer.sendSync('clinic-storage:set', key, value);
    if (!result || !result.ok) throw new Error(result?.error || 'ذخیره امن اطلاعات ناموفق بود.');
  },
  setOwnToothNumberDisplay: (display) => {
    const result = ipcRenderer.sendSync('clinic-user:set-tooth-number-display', display);
    if (!result || !result.ok) throw new Error(result?.error || 'ذخیره شیوه نمایش شماره دندان ناموفق بود.');
  },
  setMany: async (values) => {
    let result;
    try {
      result = await ipcRenderer.invoke('clinic-storage:set-many', values);
    } catch (cause) {
      const error = new Error(cause?.message || 'ارتباط با سرویس ذخیره‌سازی برقرار نشد.');
      error.code = 'STORAGE_UNAVAILABLE';
      throw error;
    }
    if (!result || !result.ok) {
      const error = new Error(result?.error || 'ذخیره یکپارچه اطلاعات ناموفق بود.');
      error.code = result?.code || 'WRITE_REJECTED';
      throw error;
    }
    return { installmentPlanNumbers: Array.isArray(result.installmentPlanNumbers) ? result.installmentPlanNumbers : [] };
  },
  replaceAll: async (values) => {
    const result = await ipcRenderer.invoke('clinic-storage:replace-all', values);
    if (!result || !result.ok) throw new Error(result?.error || 'بازیابی کامل اطلاعات ناموفق بود.');
  },
  createBackup: async (request) => {
    const result = await ipcRenderer.invoke('clinic-storage:create-backup', request);
    if (!result || !result.ok || typeof result.backupJson !== 'string') throw new Error(result?.error || 'تهیه نسخه پشتیبان ناموفق بود.');
    return result.backupJson;
  },
  restoreBackup: async (request) => {
    const result = await ipcRenderer.invoke('clinic-storage:restore-backup', request);
    if (!result || !result.ok) throw new Error(result?.error || 'بازیابی نسخه پشتیبان ناموفق بود.');
  },
});
