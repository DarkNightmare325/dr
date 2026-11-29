const api = window.hostPreview;
const byId = (id) => document.getElementById(id);
const loginPanel = byId('login-panel');
const workspace = byId('workspace');
const indicator = byId('connection-indicator');
const connectionText = byId('connection-text');
let pendingCreateKey = null;
let activePatientEditId = null;
let patientEditLoadSequence = 0;
let patientDoctorFieldEditable = true;
let patientSearchTerm = '';
let patientSearchNextCursor = null;
let pendingAppointmentCreateKey = null;
let pendingAppointmentCreateBody = null;
let activeAppointment = null;
let appointmentCursor = null;
let appointmentDoctors = [];
let officialHolidayDates = new Map();
let currentSession = null;
let patientFormOptionsAvailable = false;
let patientFormOptions = { education: [], maritalStatus: [], acquaintance: [] };
byId('calendar-year').value = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', { year: 'numeric' })
  .formatToParts(new Date()).find((part) => part.type === 'year')?.value || '1405';

const ERROR_MESSAGES = {
  INVALID_APPOINTMENT_DATE_RANGE: 'بازهٔ تاریخ شمسی معتبر نیست.',
  INVALID_INSURANCE_TARIFF_QUERY: 'فیلترهای نسخهٔ تعرفه معتبر نیستند.',
  INSURANCE_TARIFF_RESULT_TOO_LARGE: 'تعداد ردیف‌های تعرفه بیش از حد مجاز است؛ فیلتر دقیق‌تری انتخاب کنید.',
  INVALID_INSURANCE_TARIFF_VERSION_PAYLOAD: 'عنوان، شماره یا تاریخ نسخهٔ تعرفه را بررسی کنید.',
  INVALID_INSURANCE_TARIFF_DATE: 'تاریخ شمسی نسخهٔ تعرفه معتبر نیست.',
  TARIFF_VERSION_ORDER_EXISTS: 'این شماره نسخه قبلاً برای بیمه‌گر ثبت شده است.',
  TARIFF_EXPIRY_BEFORE_START: 'پایان اعتبار نسخه نمی‌تواند قبل از شروع آن باشد.',
  INVALID_INSURANCE_TARIFF_LINE_PAYLOAD: 'نوع، کد یا نام خدمت را بررسی کنید.',
  INVALID_INSURANCE_TARIFF_AMOUNT: 'مبلغ ریالی باید عدد صحیح نامنفی باشد.',
  INVALID_INSURANCE_TARIFF_PERCENT: 'درصد باید عددی بین صفر تا صد با حداکثر دو رقم اعشار باشد.',
  TARIFF_LINE_AMOUNT_REQUIRED: 'حداقل یکی از مبلغ‌ها یا درصدهای تعرفه را وارد کنید.',
  TARIFF_LINE_EXISTS: 'این کد خدمت قبلاً در نسخهٔ انتخاب‌شده ثبت شده است.',
  EMPTY_TARIFF_VERSION: 'برای فعال‌سازی، ابتدا حداقل یک ردیف تعرفه اضافه کنید.',
  MANAGER_REQUIRED: 'این بخش فقط برای مدیر مطب قابل استفاده است.',
  INSURER_NAME_EXISTS: 'بیمه‌گری با این نام قبلاً ثبت شده است.',
  INVALID_INSURER_NAME: 'نام بیمه‌گر را به‌درستی وارد کنید.',
  CONTRACT_EXPIRY_BEFORE_START: 'پایان اعتبار قرارداد نمی‌تواند قبل از شروع آن باشد.',
  INVALID_INSURANCE_CONTRACT_EDIT_PAYLOAD: 'اطلاعات ویرایش قرارداد کامل یا معتبر نیست.',
  INVALID_INSURANCE_CONTRACT_STATUS_PAYLOAD: 'اطلاعات تغییر وضعیت قرارداد معتبر نیست.',
  INVALID_INSURANCE_CONTRACT_REASON: 'برای تغییر قرارداد، دلیل ۳ تا ۵۰۰ حرفی وارد کنید.',
  INSURANCE_CONTRACT_EDIT_REASON: 'برای ویرایش قرارداد، دلیل ۳ تا ۵۰۰ حرفی وارد کنید.',
  INVALID_CONTRACT_STATUS_REASON: 'برای تغییر وضعیت قرارداد، دلیل ۳ تا ۵۰۰ حرفی وارد کنید.',
  INSURANCE_CONTRACT_NOT_FOUND: 'قرارداد پیدا نشد یا دسترسی به آن مجاز نیست.',
  INVALID_CONTRACT_VERSION: 'قرارداد در این فاصله تغییر کرده است؛ فهرست را تازه‌سازی و دوباره ویرایش کنید.',
  INSURANCE_CONTRACT_VERSION_CONFLICT: 'قرارداد توسط کاربر دیگری تغییر کرده است؛ نسخهٔ تازه را دوباره بارگذاری کنید.',
  INSURANCE_CONTRACT_NO_CHANGE: 'هیچ تغییری در اطلاعات قرارداد ثبت نشده است.',
  INSURANCE_CONTRACT_STATUS_UNCHANGED: 'قرارداد هم‌اکنون همین وضعیت را دارد.',
  ACTIVE_TARIFF_VERSION_REQUIRES_DEACTIVATION: 'ابتدا نسخهٔ تعرفهٔ فعال این قرارداد را غیرفعال کنید.',
  INACTIVE_INSURER_CANNOT_ACTIVATE_CONTRACT: 'برای فعال‌کردن قرارداد، ابتدا بیمه‌گر را فعال کنید.',
  INVALID_INSURANCE_TARIFF_LINE_EDIT_PAYLOAD: 'اطلاعات ویرایش ردیف تعرفه کامل یا معتبر نیست.',
  INVALID_TARIFF_LINE_EDIT_REASON: 'برای ویرایش ردیف تعرفه، دلیل ۳ تا ۵۰۰ حرفی وارد کنید.',
  TARIFF_LINE_VERSION_NOT_DRAFT: 'فقط ردیف‌های نسخهٔ پیش‌نویس قابل ویرایش هستند.',
  TARIFF_LINE_ALREADY_USED: 'این ردیف قبلاً در ثبت درمان استفاده شده و قابل ویرایش نیست.',
  INVALID_TARIFF_LINE_EDIT_FIELD: 'یکی از فیلدهای ویرایش ردیف تعرفه مجاز نیست.',
  ACTIVE_INSURER_NOT_FOUND: 'بیمه‌گر فعال پیدا نشد.',
  APPOINTMENT_SCHEDULE_NOT_CONFIGURED: 'مدیر مطب هنوز برنامهٔ هفتگی ساعات کاری را ثبت نکرده است.',
  APPOINTMENT_DAY_CLOSED: 'مطب در روز انتخاب‌شده طبق برنامهٔ هفتگی تعطیل است.',
  APPOINTMENT_EXCEPTION_CLOSED: 'برای این تاریخ، تعطیلی ویژه ثبت شده است.',
  APPOINTMENT_OUTSIDE_WORKING_HOURS: 'زمان نوبت خارج از بازهٔ ساعت کاری مطب است.',
  INVALID_APPOINTMENT_WEEKLY_SCHEDULE: 'برنامه باید برای هر هفت روز هفته دقیقاً یک وضعیت داشته باشد.',
  INVALID_APPOINTMENT_WORKING_INTERVAL: 'بازهٔ ساعت کاری معتبر نیست.',
  INVALID_APPOINTMENT_WORKING_INTERVALS: 'برای هر روز حداکثر چهار بازهٔ کاری قابل ثبت است.',
  OVERLAPPING_APPOINTMENT_WORKING_INTERVALS: 'بازه‌های ساعت کاری یک روز نباید با هم تداخل داشته باشند.',
  INVALID_APPOINTMENT_EXCEPTION_DATE: 'تاریخ استثنا معتبر نیست.',
  INVALID_APPOINTMENT_EXCEPTION_REASON: 'برای ثبت استثنا دلیل حداقل سه‌حرفی وارد کنید.',
  APPOINTMENT_EXCEPTION_NOT_FOUND: 'برای این تاریخ استثنایی ثبت نشده است.',
  APPOINTMENT_DATE_RANGE_TOO_LARGE: 'بازهٔ جست‌وجو حداکثر ۶۳ روز است.',
  INVALID_APPOINTMENT_DATE: 'تاریخ شمسی نوبت معتبر نیست.',
  INVALID_APPOINTMENT_TIME: 'ساعت نوبت معتبر نیست.',
  INVALID_APPOINTMENT_DURATION: 'مدت نوبت باید بین ۵ تا ۱۴۴۰ دقیقه باشد.',
  INVALID_APPOINTMENT_STATUS_TRANSITION: 'تغییر وضعیت انتخاب‌شده مجاز نیست.',
  APPOINTMENT_TIME_CONFLICT: 'این ساعت با نوبت دیگری برای همین پزشک تداخل دارد.',
  PATIENT_APPOINTMENT_TIME_CONFLICT: 'این بیمار در این بازه نزد پزشک دیگری نوبت فعال دارد.',
  APPOINTMENT_NOT_CANCELLABLE: 'وضعیت فعلی نوبت قابل لغو نیست.',
  APPOINTMENT_NOT_EDITABLE: 'این نوبت دیگر قابل ویرایش نیست.',
  INVALID_CANCELLATION_REASON: 'برای لغو، دلیل حداقل سه‌حرفی وارد کنید.',
  EMPTY_APPOINTMENT_UPDATE: 'هیچ تغییری برای ذخیره انتخاب نشده است.',
  RESOURCE_SCOPE_DENIED: 'به این نوبت، بیمار یا پزشک دسترسی ندارید.',
  NO_ACTIVE_DOCTORS: 'پزشک فعالی در فهرست کارکنان پیدا نشد.',
  HOST_DEVICE_NOT_CONFIGURED: 'کلید این دستگاه آماده نیست. راه‌اندازی اولیه را بررسی کنید.',
  HOST_DEVICE_IDENTITY_INVALID: 'کلید محافظت‌شدهٔ این دستگاه قابل‌خواندن نیست؛ دستگاه باید با فرایند بازیابی امن مدیر دوباره ثبت شود.',
  HOST_TRUST_NOT_CONFIGURED: 'گواهی اعتماد Host در پروفایل این کاربر ویندوز پیدا نشد.',
  HOST_TRUST_INVALID: 'فایل اعتماد Host معتبر نیست یا برای آدرس همین Host صادر نشده است.',
  HOST_TRUST_ALREADY_CONFIGURED: 'Trust قبلاً پیکربندی شده؛ برای جلوگیری از جایگزینی ناخواسته، واردکردن مجدد مسدود شد.',
  DEVICE_ALREADY_CONFIGURED: 'این دستگاه قبلاً ثبت شده است.',
  INVALID_DEVICE_NAME: 'نام دستگاه معتبر نیست.',
  PENDING_ENROLLMENT_CORRUPT: 'اطلاعات ثبت نیمه‌تمام آسیب دیده است؛ درخواست ثبت دستگاه باید از ابتدا و به‌صورت امن بازسازی شود.',
  PENDING_DEVICE_KEY_MISMATCH: 'کلید خصوصی موقت با درخواست عمومی ثبت دستگاه مطابقت ندارد؛ ادامهٔ ثبت مسدود شد.',
  INVALID_ENROLLMENT_REQUEST: 'درخواست ثبت دستگاه معتبر نیست.',
  INVALID_ENROLLMENT_CHALLENGE: 'Challenge معتبر نیست یا مهلت آن تمام شده است.',
  ENROLLMENT_FINGERPRINT_MISMATCH: 'اثر انگشت کلید با درخواست ثبت مطابقت ندارد.',
  DEVICE_KEY_ALREADY_REGISTERED: 'این کلید قبلاً ثبت شده است.',
  INVALID_CHALLENGE: 'Challenge ثبت دستگاه معتبر نیست.',
  CHALLENGE_UNAVAILABLE: 'Challenge منقضی شده یا قبلاً مصرف شده است.',
  INVALID_PROOF: 'اثبات رمزنگاری دستگاه جدید تأیید نشد.',
  PENDING_ENROLLMENT_NOT_READY: 'ابتدا روی این دستگاه درخواست ثبت بسازید.',
  HOST_UNAVAILABLE: 'ارتباط امن با Host برقرار نشد. سرویس و PostgreSQL را بررسی کنید.',
  AUTHENTICATION_REQUIRED: 'نشست منقضی شده است؛ دوباره وارد شوید.',
  AUTHENTICATION_FAILED: 'نام کاربری یا رمز عبور صحیح نیست.',
  MANAGER_REQUIRED: 'این عملیات فقط برای مدیر اصلی مجاز است.',
  PERMISSION_DENIED: 'حساب کاربری مجوز این عملیات را ندارد.',
  PATIENT_NATIONAL_ID_EXISTS: 'این کد ملی قبلاً در پرونده دیگری ثبت شده است.',
  PATIENT_NOT_FOUND: 'پرونده موردنظر پیدا نشد یا دسترسی به آن مجاز نیست.',
  INVALID_PATIENT_ID: 'شناسه پرونده معتبر نیست.',
  EMPTY_PATIENT_UPDATE: 'هیچ تغییری برای ذخیره انتخاب نشده است.',
  INVALID_FIRST_NAME: 'نام بیمار معتبر نیست.',
  INVALID_LAST_NAME: 'نام خانوادگی معتبر نیست.',
  INVALID_FATHER_NAME: 'نام پدر معتبر نیست.',
  INVALID_BIRTH_DATE: 'تاریخ تولد شمسی معتبر نیست.',
  INVALID_GENDER: 'جنسیت واردشده معتبر نیست.',
  INVALID_PHONE: 'تلفن ثابت معتبر نیست.',
  INVALID_MOBILE: 'شماره موبایل معتبر نیست.',
  INVALID_ADDRESS: 'نشانی معتبر نیست.',
  INVALID_JOB: 'عنوان شغل معتبر نیست.',
  INVALID_EDUCATION: 'مقدار تحصیلات معتبر نیست.',
  INVALID_MARITAL_STATUS: 'وضعیت تأهل معتبر نیست.',
  INVALID_ORGANIZATION_NAME: 'نام محل کار یا سازمان معتبر نیست.',
  INVALID_ACQUAINTANCE: 'نحوه آشنایی معتبر نیست.',
  INVALID_REFERRER: 'اطلاعات معرف معتبر نیست.',
  INVALID_NOTES: 'یادداشت پرونده معتبر نیست.',
  INVALID_PRIMARY_DOCTOR: 'پزشک اصلی انتخاب‌شده معتبر نیست یا دسترسی لازم به آن وجود ندارد.',
  INVALID_NATIONAL_ID: 'کد ملی باید ده رقم باشد.',
  INVALID_ORGANIZATION_NAME: 'نام محل کار یا سازمان معتبر نیست.',
  INVALID_BIRTH_DATE: 'تاریخ تولد شمسی معتبر نیست.',
  INVALID_GENDER: 'جنسیت واردشده معتبر نیست.',
  IDEMPOTENCY_KEY_REUSED: 'کلید درخواست با محتوای قبلی متفاوت است؛ فرم را بدون بررسی دوباره ثبت نکنید.',
  INVALID_CREDENTIALS: 'نام کاربری یا رمز عبور واردشده معتبر نیست.',
  CALENDAR_UPDATES_NOT_CONFIGURED: 'منبع رسمی تقویم یا کلید امضای آن روی Host پیکربندی نشده است.',
  CALENDAR_SIGNATURE_VERIFICATION_FAILED: 'امضای بستهٔ تقویم معتبر نیست؛ هیچ تغییری ذخیره نشد.',
  CALENDAR_DOWNLOAD_FAILED: 'دریافت تقویم از منبع رسمی ناموفق بود.',
  CALENDAR_FEED_YEAR_MISMATCH: 'سال تقویم دریافتی با سال انتخاب‌شده مطابقت ندارد.',
  INVALID_CALENDAR_YEAR: 'سال شمسی واردشده معتبر نیست.',
  CALENDAR_PACKAGE_ROLLBACK: 'نسخهٔ دریافتی از تقویم از نسخهٔ فعال قدیمی‌تر است؛ به‌روزرسانی رد شد.',
  CALENDAR_REVISION_IMMUTABLE_CONFLICT: 'نسخهٔ تقویم قبلاً با محتوای متفاوتی نصب شده و قابل بازنویسی نیست.',
  WORKDAY_CLOSED: 'روز کاری بسته است؛ ثبت جدید تا بازگشایی مجاز مدیر انجام نمی‌شود.',
  WORKDAY_ALREADY_CLOSED: 'روز کاری قبلاً بسته شده است.',
  WORKDAY_NOT_CLOSED: 'روز کاری جاری در وضعیت بسته نیست.',
  WORKDAY_CLOSE_SNAPSHOT_MISSING: 'جمع‌بندی معتبر برای بازگشایی پیدا نشد؛ عملیات متوقف شد.',
  INVALID_WORKDAY_REOPEN_REASON: 'برای بازگشایی، دلیل حداقل سه‌حرفی وارد کنید.',
  WORKDAY_SNAPSHOT_UNAVAILABLE: 'جمع‌بندی روز از پایگاه داده دریافت نشد؛ هیچ بستن روزی انجام نشد.',
  WORKDAY_UNPOSTED_TREATMENTS: 'بستن روز ممکن نیست: حداقل یک درمان انجام‌شده هنوز ثبت مالی ندارد. ابتدا ثبت مالی درمان را کامل کنید.',
  WORKDAY_DATE_IN_FUTURE: 'برای روزهای آینده نمی‌توان عملیات روز کاری انجام داد.',
  INVALID_WORKDAY_DATE: 'تاریخ شمسی واردشده معتبر نیست.',
};

function message(element, value, kind = '') {
  element.textContent = value || '';
  element.className = 'message' + (kind ? ' ' + kind : '');
}
function errorText(code) {
  return ERROR_MESSAGES[code] || ('عملیات انجام نشد. کد خطا: ' + String(code || 'UNKNOWN'));
}
function setConnection(ready, label) {
  indicator.className = 'indicator' + (ready ? ' good' : ' bad');
  connectionText.textContent = label;
}
function showWorkspace(session) {
  currentSession = session;
  byId('appointment-policy-panel').hidden = session?.isManager !== true;
  byId('workday-panel').hidden = session?.isManager !== true;
  byId('patient-form-options-panel').hidden = session?.isManager !== true;
  byId('insurance-panel').hidden = session?.isManager !== true;
  if (session?.isManager === true) {
    renderAppointmentPolicy({ configured: false, days: [], exceptions: [] });
  }
  loginPanel.classList.add('hidden');
  workspace.classList.remove('hidden');
  byId('session-label').textContent = 'کاربر: ' + session.displayName + ' · ' + session.username;
  if (session?.isManager === true) void loadInsuranceDirectory();
}
function clearPatientEditor() {
  patientEditLoadSequence += 1;
  activePatientEditId = null;
  patientDoctorFieldEditable = true;
  byId('patient-edit-primary-doctor').disabled = false;
  byId('patient-edit-panel').hidden = true;
  byId('patient-edit-form').reset();
  byId('patient-edit-meta').textContent = '';
  message(byId('patient-edit-message'), '');
}

function showLogin() {
  currentSession = null;
  clearPatientEditor();
  byId('appointment-policy-panel').hidden = true;
  byId('workday-panel').hidden = true;
  byId('patient-form-options-panel').hidden = true;
  byId('insurance-panel').hidden = true;
  patientFormOptionsAvailable = false;
  patientFormOptions = { education: [], maritalStatus: [], acquaintance: [] };
  setPatientFormOptionFieldsEnabled(false);
  workspace.classList.add('hidden');
  loginPanel.classList.remove('hidden');
  byId('password').value = '';
  pendingCreateKey = null;
}

async function refreshStatus() {
  const result = await api.status();
  if (!result.ok) {
    setConnection(false, 'Host در دسترس نیست');
    byId('login-button').disabled = true;
    message(byId('login-message'), errorText(result.error), 'error');
    return;
  }
  const ready = result.value.deviceConfigured === true && result.value.trustConfigured === true;
  setConnection(ready, ready ? 'Host محلی پیکربندی شده' : 'راه‌اندازی دستگاه یا trust ناقص است');
  byId('login-button').disabled = !ready;
  byId('trust-status').textContent = result.value.trustConfigured
    ? 'Trust معتبر و قابل‌خواندن است.'
    : result.value.trustError
      ? errorText(result.value.trustError)
      : 'ابتدا فایل Trust معتبر Host را وارد کنید.';
  byId('import-trust-button').disabled = result.value.trustConfigured === true;
  byId('prepare-enrollment-button').disabled =
    result.value.deviceKeyFilePresent === true
    || result.value.pendingEnrollmentFilesPresent === true
    || result.value.trustConfigured !== true;
  byId('complete-enrollment-button').disabled =
    result.value.deviceKeyFilePresent === true
    || result.value.pendingEnrollmentConfigured !== true
    || result.value.trustConfigured !== true;
  const materialError = result.value.deviceError || result.value.trustError || result.value.pendingEnrollmentError;
  message(byId('login-message'),
    ready ? 'آمادهٔ ورود امن به Host.'
      : (materialError ? errorText(materialError) : 'ابتدا Trust و ثبت دستگاه را در بخش راه‌اندازی تکمیل کنید.'),
    ready ? 'success' : 'error');
}


const WORKDAY_TOTAL_LABELS = Object.freeze({
  appointment_count: 'کل نوبت‌های ثبت‌شده',
  appointment_scheduled_count: 'نوبت‌های در انتظار',
  appointment_confirmed_count: 'نوبت‌های تأییدشده',
  appointment_arrived_count: 'نوبت‌های مراجعه‌کرده',
  appointment_completed_count: 'نوبت‌های تکمیل‌شده',
  appointment_cancelled_count: 'نوبت‌های لغوشده',
  appointment_no_show_count: 'عدم مراجعه',
  performed_treatment_count: 'تعداد درمان‌های انجام‌شده',
  performed_treatment_without_financial_snapshot_count: 'درمان انجام‌شده بدون ثبت مالی',
  treatment_gross_amount_rial: 'مبلغ ناخالص درمان‌ها (ریال)',
  treatment_patient_share_rial: 'سهم بیماران (ریال)',
  treatment_insurer_share_rial: 'سهم بیمه (ریال)',
  patient_payment_count: 'تعداد دریافت‌های بیماران',
  patient_payment_amount_rial: 'جمع دریافت بیماران (ریال)',
  patient_payment_cash_rial: 'دریافت نقدی بیماران (ریال)',
  patient_payment_card_rial: 'دریافت کارت‌خوان بیماران (ریال)',
  patient_payment_transfer_rial: 'دریافت انتقالی بیماران (ریال)',
  patient_payment_other_rial: 'سایر دریافت‌های بیماران (ریال)',
  insurer_receipt_count: 'تعداد تسویه‌های بیمه',
  insurer_receipt_amount_rial: 'جمع دریافتی بیمه (ریال)',
  insurer_receipt_cash_rial: 'تسویه نقدی بیمه (ریال)',
  insurer_receipt_card_rial: 'تسویه کارت‌خوان بیمه (ریال)',
  insurer_receipt_transfer_rial: 'تسویه انتقالی بیمه (ریال)',
  insurer_receipt_other_rial: 'سایر تسویه‌های بیمه (ریال)',
  unassigned_legacy_insurer_settlement_count: 'تسویه‌های قدیمی بیمه بدون تاریخ (سراسری)',
  unassigned_legacy_insurer_settlement_amount_rial: 'مبلغ تسویه‌های قدیمی بدون تاریخ (ریال، سراسری)',
  expense_count: 'تعداد هزینه‌ها',
  expense_amount_rial: 'جمع هزینه‌ها (ریال)',
  expense_cash_rial: 'هزینه نقدی (ریال)',
  expense_card_rial: 'هزینه کارت‌خوان (ریال)',
  expense_transfer_rial: 'هزینه انتقالی (ریال)',
  expense_other_rial: 'سایر هزینه‌ها (ریال)',
  expense_reversal_count: 'تعداد برگشت هزینه‌ها',
  expense_reversal_amount_rial: 'مبلغ برگشت هزینه‌ها (ریال)',
  inventory_movement_count: 'تعداد گردش‌های موجودی',
  inventory_opening_quantity: 'موجودی اولیه ثبت‌شده',
  inventory_inbound_quantity: 'مقدار ورود کالا',
  inventory_outbound_quantity: 'مقدار خروج کالا',
  inventory_correction_in_quantity: 'اصلاح افزایشی موجودی',
  inventory_correction_out_quantity: 'اصلاح کاهشی موجودی',
});
const WORKDAY_EVENT_LABELS = Object.freeze({
  system_opened: 'آغاز روز توسط سیستم', closed: 'بستن روز کاری', reopened: 'بازگشایی روز کاری',
});
function formatWorkdayInteger(value) {
  try { return BigInt(value).toLocaleString('fa-IR'); } catch { return String(value ?? '—'); }
}
function renderWorkdayTotalCards(root, items) {
  root.replaceChildren();
  for (const item of items) {
    const card = document.createElement('div'); card.className = 'workday-total-card';
    const title = document.createElement('strong');
    title.textContent = WORKDAY_TOTAL_LABELS[item.totalCode] || item.totalCode;
    const value = document.createElement('span');
    const parts = [];
    if (item.amountRial !== null) parts.push(formatWorkdayInteger(item.amountRial));
    if (item.quantity !== null) parts.push(String(item.quantity));
    if (item.recordCount !== null) parts.push('تعداد: ' + formatWorkdayInteger(item.recordCount));
    value.textContent = parts.join(' · ') || '—';
    card.append(title, value); root.appendChild(card);
  }
}
function renderWorkdayStatus(status) {
  const state = status?.state || 'not_started';
  const labels = {
    not_started: status?.isCurrentDate ? 'هنوز فعالیتی برای روز جاری ثبت نشده است.' : 'برای این تاریخ هنوز روز کاری ثبت نشده است.',
    open: 'روز کاری باز است و ثبت عملیات مجاز است.',
    closed: 'روز کاری بسته است؛ عملیات روزمره مسدود هستند.',
  };
  byId('workday-date').textContent = (status?.isCurrentDate ? 'روز جاری · ' : 'تاریخ انتخابی · ') + (status?.businessDateJalali || '—');
  if (status?.businessDateJalali) byId('workday-date-input').value = status.businessDateJalali;
  byId('workday-state-label').textContent = labels[state] || 'وضعیت روز نامشخص است.';
  byId('workday-state-pill').textContent = state === 'closed' ? 'بسته' : state === 'open' ? 'باز' : 'شروع‌نشده';
  byId('workday-close-meta').textContent = state === 'closed' && status?.closedByLabel
    ? 'بسته‌شده توسط ' + status.closedByLabel + ' · ساعت ' + (status.closedLocalTime || '—')
    : status?.wasReopened ? 'آخرین بازگشایی با دلیل: ' + (status.reopenReason || 'ثبت شده') : '';
  byId('workday-close-button').hidden = state === 'closed';
  byId('workday-reopen-section').hidden = state !== 'closed';
  const totals = Array.isArray(status?.totals) ? status.totals : [];
  byId('workday-snapshot-section').hidden = !status?.latestSnapshotVersion;
  byId('workday-snapshot-version').textContent = status?.latestSnapshotVersion
    ? 'نسخهٔ جمع‌بندی: ' + formatWorkdayInteger(status.latestSnapshotVersion) : '';
  renderWorkdayTotalCards(byId('workday-snapshot-totals'), totals);
  const previewTotals = Array.isArray(status?.previewTotals) ? status.previewTotals : [];
  byId('workday-preview-section').hidden = state === 'closed' || !previewTotals.length;
  renderWorkdayTotalCards(byId('workday-preview-totals'), previewTotals);
  const eventsRoot = byId('workday-event-rows');
  eventsRoot.replaceChildren();
  const events = Array.isArray(status?.events) ? status.events : [];
  byId('workday-events-section').hidden = !events.length;
  for (const event of events) {
    const row = document.createElement('div'); row.className = 'workday-event-row';
    const title = document.createElement('strong');
    title.textContent = WORKDAY_EVENT_LABELS[event.kind] || event.kind;
    const detail = document.createElement('span');
    detail.textContent = [event.localTime, event.actorLabel, event.reason].filter(Boolean).join(' · ');
    row.append(title, detail); eventsRoot.appendChild(row);
  }
}
async function loadWorkdayStatus(dateJalali = byId('workday-date-input').value.trim() || null) {
  if (currentSession?.isManager !== true) return false;
  message(byId('workday-message'), 'در حال خواندن وضعیت تاریخ انتخاب‌شده از Host…');
  const result = await api.getWorkdayStatus(dateJalali);
  if (!result.ok) {
    message(byId('workday-message'), errorText(result.error), 'error');
    if (result.error === 'AUTHENTICATION_REQUIRED') showLogin();
    return false;
  }
  renderWorkdayStatus(result.value);
  message(byId('workday-message'), 'وضعیت از پایگاه دادهٔ Host دریافت شد.', 'success');
  return true;
}
byId('workday-refresh-button').addEventListener('click', () => void loadWorkdayStatus());
byId('workday-date-view-button').addEventListener('click', () => {
  const dateJalali = byId('workday-date-input').value.trim();
  if (!dateJalali) { message(byId('workday-message'), errorText('INVALID_WORKDAY_DATE'), 'error'); return; }
  void loadWorkdayStatus(dateJalali);
});
byId('workday-close-button').addEventListener('click', async () => {
  const dateJalali = byId('workday-date-input').value.trim();
  if (!dateJalali) { message(byId('workday-message'), errorText('INVALID_WORKDAY_DATE'), 'error'); return; }
  if (!window.confirm('روز کاری ' + dateJalali + ' بسته شود؟ جمع‌بندی از اطلاعات پایگاه داده ساخته می‌شود و ثبت عقب‌تاریخ برای این روز مسدود خواهد شد.')) return;
  const button = byId('workday-close-button'); button.disabled = true;
  message(byId('workday-message'), 'در حال قفل‌کردن روز و تهیهٔ جمع‌بندی قطعی…');
  const result = await api.closeWorkday(crypto.randomUUID(), { dateJalali });
  button.disabled = false;
  if (!result.ok) {
    message(byId('workday-message'), errorText(result.error), 'error');
    if (result.error === 'AUTHENTICATION_REQUIRED') showLogin();
    return;
  }
  message(byId('workday-message'), 'روز کاری بسته شد و جمع‌بندی نسخه‌دار ثبت گردید.', 'success');
  await loadWorkdayStatus();
});
byId('workday-reopen-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const reason = byId('workday-reopen-reason').value.trim();
  if (reason.length < 3) { message(byId('workday-message'), errorText('INVALID_WORKDAY_REOPEN_REASON'), 'error'); return; }
  const button = byId('workday-reopen-button'); button.disabled = true;
  const dateJalali = byId('workday-date-input').value.trim();
  const result = await api.reopenWorkday(crypto.randomUUID(), { dateJalali, reason });
  button.disabled = false;
  if (!result.ok) {
    message(byId('workday-message'), errorText(result.error), 'error');
    if (result.error === 'AUTHENTICATION_REQUIRED') showLogin();
    return;
  }
  byId('workday-reopen-form').reset();
  message(byId('workday-message'), 'روز ' + dateJalali + ' با ثبت دلیل بازگشایی شد؛ جمع‌بندی قبلی حفظ شده است.', 'success');
  await loadWorkdayStatus();
});

function renderPatients(items) {
  const tbody = byId('patient-rows');
  tbody.replaceChildren();
  if (!items.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 5;
    cell.className = 'empty';
    cell.textContent = 'پرونده‌ای با این عبارت پیدا نشد.';
    row.appendChild(cell);
    tbody.appendChild(row);
    return;
  }
  for (const item of items) {
    const row = document.createElement('tr');
    const values = [
      item.fileNumber,
      [item.firstName, item.lastName].filter(Boolean).join(' '),
      item.mobile || '—',
      item.registrationDateJalali || '—',
    ];
    for (const value of values) {
      const cell = document.createElement('td');
      cell.textContent = value == null ? '' : String(value);
      row.appendChild(cell);
    }
    const actionCell = document.createElement('td');
    const editButton = document.createElement('button');
    editButton.type = 'button';
    editButton.className = 'secondary compact';
    editButton.textContent = 'مشاهده / ویرایش';
    editButton.addEventListener('click', () => void openPatientEditor(item.patientId));
    actionCell.appendChild(editButton);
    row.appendChild(actionCell);
    tbody.appendChild(row);
  }
}

async function openPatientEditor(patientId) {
  const requestSequence = ++patientEditLoadSequence;
  const panel = byId('patient-edit-panel');
  const saveButton = byId('patient-edit-save');
  panel.hidden = false;
  byId('patient-edit-form').reset();
  byId('patient-edit-meta').textContent = '';
  saveButton.disabled = true;
  activePatientEditId = null;
  message(byId('patient-edit-message'), 'در حال دریافت پرونده از Host…');
  const result = await api.viewPatient(patientId);
  if (requestSequence !== patientEditLoadSequence) return;
  saveButton.disabled = false;
  if (!result.ok) {
    message(byId('patient-edit-message'), errorText(result.error), 'error');
    if (result.error === 'AUTHENTICATION_REQUIRED') showLogin();
    return;
  }
  const patient = result.value;
  if (!patient || patient.patientId !== patientId) {
    message(byId('patient-edit-message'), errorText('PATIENT_NOT_FOUND'), 'error');
    return;
  }
  activePatientEditId = patientId;
  const map = {
    'patient-edit-first-name': 'firstName',
    'patient-edit-last-name': 'lastName',
    'patient-edit-national-id': 'nationalId',
    'patient-edit-father-name': 'fatherName',
    'patient-edit-birth-date': 'birthDateJalali',
    'patient-edit-gender': 'gender',
    'patient-edit-mobile': 'mobile',
    'patient-edit-phone': 'phone',
    'patient-edit-organization': 'organizationName',
    'patient-edit-job': 'job',
    'patient-edit-education': 'education',
    'patient-edit-marital': 'maritalStatus',
    'patient-edit-acquaintance': 'acquaintance',
    'patient-edit-referrer': 'referrer',
    'patient-edit-address': 'address',
    'patient-edit-notes': 'notes',
  };
  const selectFields = new Set([
    'patient-edit-education', 'patient-edit-marital', 'patient-edit-acquaintance',
  ]);
  for (const [elementId, field] of Object.entries(map)) {
    const control = byId(elementId);
    if (selectFields.has(elementId)) {
      setPatientSelectValue(control, patient[field]);
      control.disabled = !patientFormOptionsAvailable;
    } else control.value = patient[field] ?? '';
  }
  patientDoctorFieldEditable = !patient.primaryDoctorId
    || appointmentDoctors.some((doctor) => doctor.staffId === patient.primaryDoctorId);
  const primaryDoctorSelect = byId('patient-edit-primary-doctor');
  fillDoctorOptions(primaryDoctorSelect, patient.primaryDoctorId || '', true, 'بدون پزشک اصلی');
  primaryDoctorSelect.disabled = !patientDoctorFieldEditable;
  byId('patient-edit-imaging').value = String(patient.imagingHandedToReception === true);
  byId('patient-edit-meta').textContent =
    'شماره پرونده: ' + patient.fileNumber + ' · تاریخ ثبت: ' + (patient.registrationDateJalali || '—');
  message(byId('patient-edit-message'), 'پرونده بارگذاری شد. مجوز و محدودهٔ دسترسی در Host بررسی شده است.', 'success');
  panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function calendarYear() {
  const value = Number(byId('calendar-year').value);
  if (!Number.isInteger(value) || value < 1 || value > 3177) {
    message(byId('calendar-message'), errorText('INVALID_CALENDAR_YEAR'), 'error');
    return null;
  }
  return value;
}

function renderCalendar(items) {
  const tbody = byId('calendar-rows');
  tbody.replaceChildren();
  if (!items.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 3;
    cell.className = 'empty';
    cell.textContent = 'برای این سال هنوز تقویمی ذخیره نشده یا مناسبتی ثبت نشده است.';
    row.appendChild(cell);
    tbody.appendChild(row);
    return;
  }
  const labels = {
    official_holiday: 'تعطیل رسمی',
    occasion: 'مناسبت',
    school_holiday: 'تعطیلی مدارس',
  };
  for (const item of items) {
    const row = document.createElement('tr');
    for (const value of [item.dateJalali, item.title, labels[item.type] || item.type]) {
      const cell = document.createElement('td');
      cell.textContent = String(value ?? '');
      row.appendChild(cell);
    }
    tbody.appendChild(row);
  }
}

async function loadCalendar() {
  const year = calendarYear();
  if (year === null) return;
  const button = byId('calendar-load-button');
  button.disabled = true;
  message(byId('calendar-message'), 'در حال خواندن تقویم ذخیره‌شده…');
  const result = await api.getCalendarEvents(year);
  button.disabled = false;
  if (!result.ok) {
    message(byId('calendar-message'), errorText(result.error), 'error');
    if (result.error === 'AUTHENTICATION_REQUIRED') showLogin();
    return false;
  }
  const calendarItems = result.value.items || [];
  renderCalendar(calendarItems);
  officialHolidayDates = new Map(calendarItems.filter(item => item.type === 'official_holiday').map(item => [item.dateJalali, item.title]));
  if (byId('appointment-date')) appointmentHolidayWarning();
  const revision = result.value.revision ? ' · نسخه ' + result.value.revision : '';
  message(byId('calendar-message'),
    'سال ' + year + ' · ' + (result.value.items || []).length + ' مناسبت' + revision,
    'success');
  return true;
}

byId('calendar-load-button').addEventListener('click', loadCalendar);
byId('calendar-refresh-button').addEventListener('click', async () => {
  const year = calendarYear();
  if (year === null) return;
  const button = byId('calendar-refresh-button');
  button.disabled = true;
  message(byId('calendar-message'), 'در حال دانلود و بررسی امضای دیجیتال تقویم…');
  const result = await api.refreshCalendar(year);
  button.disabled = false;
  if (!result.ok) {
    message(byId('calendar-message'), errorText(result.error), 'error');
    if (result.error === 'AUTHENTICATION_REQUIRED') showLogin();
    return;
  }
  if (!await loadCalendar()) return;
  const value = result.value?.result || result.value;
  message(byId('calendar-message'),
    'تقویم شمسی سال ' + year + ' با نسخهٔ ' + value.revision + ' دریافت و فعال شد.',
    'success');
});

async function searchPatients(search = byId('search-term').value, options = {}) {
  const { preserveEditor = false, cursor = null } = options;
  if (!preserveEditor) clearPatientEditor();
  if (cursor === null) patientSearchTerm = search;
  const nextButton = byId('patient-next-button');
  nextButton.disabled = true;
  byId('patient-page-status').textContent = 'در حال دریافت…';
  message(byId('search-message'), 'در حال دریافت فهرست از Host…');
  const result = await api.searchPatients(patientSearchTerm, cursor);
  if (!result.ok) {
    patientSearchNextCursor = null;
    byId('patient-page-status').textContent = '';
    message(byId('search-message'), errorText(result.error), 'error');
    if (result.error === 'AUTHENTICATION_REQUIRED') showLogin();
    return;
  }
  renderPatients(result.value.items);
  patientSearchNextCursor = result.value.nextCursor || null;
  nextButton.disabled = !patientSearchNextCursor;
  byId('patient-page-status').textContent = patientSearchNextCursor
    ? '۵۰ پرونده در این صفحه · صفحهٔ بعد موجود است.'
    : result.value.items.length + ' پرونده در این صفحه · پایان نتایج';
  message(byId('search-message'), result.value.items.length + ' پرونده از PostgreSQL دریافت شد.', 'success');
}


function jalaliToday() {
  const parts = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', {
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.filter(p => ['year','month','day'].includes(p.type)).map(p => [p.type,p.value]));
  return values.year + '-' + values.month + '-' + values.day;
}
function setAppointmentMessage(value, kind = '') {
  message(byId('appointment-form-message'), value, kind);
}
function appointmentHolidayWarning() {
  const date = byId('appointment-date').value.trim()
    .replace(/[۰-۹]/g, d => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/\//g, '-');
  const event = officialHolidayDates.get(date);
  byId('appointment-holiday-warning').textContent = event
    ? 'هشدار: ' + event + ' در این تاریخ تعطیل رسمی است؛ این نمونه فعلاً فقط هشدار می‌دهد.'
    : 'تعطیلات رسمی در صورت بارگذاری تقویم سال مربوطه نمایش داده می‌شوند؛ قواعد روز کاری هنوز اعمال نمی‌شوند.';
}
function setPatientSelectValue(select, value) {
  const selected = value == null ? '' : String(value);
  if (selected && !Array.from(select.options).some((option) => option.value === selected)) {
    const option = document.createElement('option');
    option.value = selected;
    option.textContent = selected;
    select.appendChild(option);
  }
  select.value = selected;
}

function setPatientFormOptionFieldsEnabled(enabled) {
  for (const id of [
    'education', 'marital-status', 'acquaintance',
    'patient-edit-education', 'patient-edit-marital', 'patient-edit-acquaintance',
  ]) byId(id).disabled = !enabled;
}

function fillPatientFormOptionSelect(id, values, selected = '') {
  const select = byId(id);
  select.replaceChildren();
  const blank = document.createElement('option');
  blank.value = '';
  blank.textContent = 'ثبت نشده';
  select.appendChild(blank);
  for (const value of values) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    select.appendChild(option);
  }
  setPatientSelectValue(select, selected);
  select.disabled = !patientFormOptionsAvailable;
}

async function loadPatientFormOptions() {
  const result = await api.getPatientFormOptions();
  if (!result.ok) {
    patientFormOptionsAvailable = false;
    patientFormOptions = { education: [], maritalStatus: [], acquaintance: [] };
    for (const id of ['education', 'marital-status', 'acquaintance',
      'patient-edit-education', 'patient-edit-marital', 'patient-edit-acquaintance']) {
      fillPatientFormOptionSelect(id, []);
    }
    setPatientFormOptionFieldsEnabled(false);
    message(byId('patient-form-options-status'),
      'دریافت گزینه‌ها مجاز نیست. مدیر باید مجوز patient.form_options.view را برای این حساب فعال کند.',
      'error');
    return false;
  }

  const expected = ['education', 'maritalStatus', 'acquaintance'];
  if (!Array.isArray(result.value?.items) || result.value.items.length !== 3
    || expected.some((set, index) => result.value.items[index]?.optionSet !== set
      || !Array.isArray(result.value.items[index].options)
      || result.value.items[index].options.length > 30
      || result.value.items[index].options.some((option) =>
        !option || typeof option.value !== 'string' || !Number.isInteger(option.sortOrder)))) {
    patientFormOptionsAvailable = false;
    setPatientFormOptionFieldsEnabled(false);
    message(byId('patient-form-options-status'), 'ساختار گزینه‌های دریافتی از Host معتبر نیست.', 'error');
    return false;
  }

  const preservedEditValues = {
    education: byId('patient-edit-education').value,
    maritalStatus: byId('patient-edit-marital').value,
    acquaintance: byId('patient-edit-acquaintance').value,
  };
  patientFormOptionsAvailable = true;
  patientFormOptions = Object.fromEntries(result.value.items.map((item) => [
    item.optionSet, item.options.map((option) => option.value),
  ]));
  fillPatientFormOptionSelect('education', patientFormOptions.education);
  fillPatientFormOptionSelect('marital-status', patientFormOptions.maritalStatus);
  fillPatientFormOptionSelect('acquaintance', patientFormOptions.acquaintance);
  fillPatientFormOptionSelect('patient-edit-education', patientFormOptions.education, preservedEditValues.education);
  fillPatientFormOptionSelect('patient-edit-marital', patientFormOptions.maritalStatus, preservedEditValues.maritalStatus);
  fillPatientFormOptionSelect('patient-edit-acquaintance', patientFormOptions.acquaintance, preservedEditValues.acquaintance);
  setPatientFormOptionFieldsEnabled(true);
  if (currentSession?.isManager === true) {
    byId('patient-options-education').value = patientFormOptions.education.join('\n');
    byId('patient-options-marital').value = patientFormOptions.maritalStatus.join('\n');
    byId('patient-options-acquaintance').value = patientFormOptions.acquaintance.join('\n');
  }
  message(byId('patient-form-options-status'),
    'گزینه‌ها از Host دریافت شدند. تغییر فهرست فقط در اختیار مدیر اصلی است.',
    'success');
  return true;
}

function optionLines(id) {
  return byId(id).value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
}

function fillDoctorOptions(select, selected = '', preserveUnknown = false, firstLabel = 'انتخاب پزشک') {
  select.replaceChildren();
  const first = document.createElement('option');
  first.value = '';
  first.textContent = firstLabel;
  select.appendChild(first);
  for (const doctor of appointmentDoctors) {
    const option = document.createElement('option');
    option.value = doctor.staffId;
    option.textContent = doctor.fullName;
    select.appendChild(option);
  }
  if (preserveUnknown && selected
    && !Array.from(select.options).some((option) => option.value === selected)) {
    const option = document.createElement('option');
    option.value = selected;
    option.textContent = 'پزشک ثبت‌شده (خارج از فهرست مجاز)';
    select.appendChild(option);
  }
  select.value = selected;
}
async function loadAppointmentDoctors() {
  const result = await api.listAppointmentDoctors();
  if (!result.ok) {
    message(byId('appointments-message'), errorText(result.error), 'error');
    return false;
  }
  appointmentDoctors = Array.isArray(result.value.items) ? result.value.items : [];
  const filter = byId('appointments-doctor-filter');
  filter.replaceChildren();
  const all = document.createElement('option'); all.value = ''; all.textContent = 'همه پزشکان'; filter.appendChild(all);
  for (const doctor of appointmentDoctors) {
    const option = document.createElement('option'); option.value = doctor.staffId; option.textContent = doctor.fullName; filter.appendChild(option);
  }
  fillDoctorOptions(byId('appointment-doctor'), '', false, 'انتخاب پزشک');
  fillDoctorOptions(byId('primary-doctor'), '', false, 'بدون پزشک اصلی');
  fillDoctorOptions(byId('patient-edit-primary-doctor'));
  if (!appointmentDoctors.length) {
    message(byId('appointments-message'), errorText('NO_ACTIVE_DOCTORS'), 'error');
    return false;
  }
  return true;
}

const WEEKDAY_LABELS = [
  { weekday: 6, label: 'شنبه' },
  { weekday: 0, label: 'یکشنبه' },
  { weekday: 1, label: 'دوشنبه' },
  { weekday: 2, label: 'سه‌شنبه' },
  { weekday: 3, label: 'چهارشنبه' },
  { weekday: 4, label: 'پنجشنبه' },
  { weekday: 5, label: 'جمعه' },
];

function appendPolicyIntervals(container, values = []) {
  container.replaceChildren();
  for (let slot = 0; slot < 4; slot += 1) {
    const value = values[slot] || {};
    const row = document.createElement('div');
    row.className = 'policy-interval-row';
    const startLabel = document.createElement('label');
    startLabel.textContent = 'از';
    const start = document.createElement('input');
    start.type = 'time';
    start.dataset.start = String(slot);
    start.value = String(value.opensAt || '').slice(0, 5);
    startLabel.appendChild(start);
    const endLabel = document.createElement('label');
    endLabel.textContent = 'تا';
    const end = document.createElement('input');
    end.type = 'time';
    end.dataset.end = String(slot);
    end.value = String(value.closesAt || '').slice(0, 5);
    endLabel.appendChild(end);
    row.append(startLabel, endLabel);
    container.appendChild(row);
  }
}

function collectPolicyIntervals(container) {
  const values = [];
  for (let slot = 0; slot < 4; slot += 1) {
    const start = container.querySelector('input[data-start="' + slot + '"]')?.value || '';
    const end = container.querySelector('input[data-end="' + slot + '"]')?.value || '';
    if (!start && !end) continue;
    if (!start || !end) {
      const error = new Error('INVALID_APPOINTMENT_WORKING_INTERVAL');
      error.code = 'INVALID_APPOINTMENT_WORKING_INTERVAL';
      throw error;
    }
    values.push({ opensAt: start, closesAt: end });
  }
  return values;
}

function renderAppointmentPolicy(policy) {
  if (currentSession?.isManager !== true) return;
  byId('appointment-policy-panel').hidden = false;
  const configured = policy?.configured === true;
  byId('appointment-policy-state').textContent = configured
    ? 'برنامهٔ هفتگی ثبت شده است. رزرو فقط داخل بازه‌های تعریف‌شده پذیرفته می‌شود.'
    : 'برنامهٔ هفتگی کامل نیست؛ تا ثبت برنامه برای هر هفت روز، رزرو جدید مسدود می‌ماند.';
  const storedDays = new Map((policy?.days || []).map((day) => [day.weekday, day]));
  const root = byId('appointment-weekly-policy-days');
  root.replaceChildren();
  for (const item of WEEKDAY_LABELS) {
    const saved = storedDays.get(item.weekday);
    const day = document.createElement('div');
    day.className = 'policy-day-row';
    day.dataset.weekday = String(item.weekday);
    const toggleLabel = document.createElement('label');
    toggleLabel.className = 'policy-day-toggle';
    const toggle = document.createElement('input');
    toggle.type = 'checkbox';
    toggle.dataset.dayOpen = 'true';
    toggle.checked = saved?.isOpen === true;
    const dayName = document.createElement('strong');
    dayName.textContent = item.label;
    toggleLabel.append(toggle, dayName);
    const intervals = document.createElement('div');
    intervals.className = 'policy-intervals';
    appendPolicyIntervals(intervals, saved?.intervals || []);
    const setDisabled = () => {
      for (const input of intervals.querySelectorAll('input')) input.disabled = !toggle.checked;
    };
    toggle.addEventListener('change', setDisabled);
    day.append(toggleLabel, intervals);
    root.appendChild(day);
    setDisabled();
  }

  const exceptionRoot = byId('appointment-policy-exceptions');
  exceptionRoot.replaceChildren();
  const exceptions = Array.isArray(policy?.exceptions) ? policy.exceptions : [];
  if (!exceptions.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = 'استثنایی ثبت نشده است.';
    exceptionRoot.appendChild(empty);
  }
  for (const exception of exceptions) {
    const row = document.createElement('div');
    row.className = 'policy-exception-row';
    const description = document.createElement('span');
    const mode = exception.mode === 'closed' ? 'تعطیلی' : 'ساعت ویژه';
    description.textContent = exception.dateJalali + ' · ' + mode + ' · ' + exception.reason;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'danger compact';
    remove.textContent = 'حذف استثنا';
    remove.addEventListener('click', () => void removeAppointmentException(exception.dateJalali));
    row.append(description, remove);
    exceptionRoot.appendChild(row);
  }
}

async function submitAppointmentPolicy(payload, successText) {
  message(byId('appointment-policy-message'), 'در حال ذخیرهٔ قواعد در Host…');
  const result = await api.updateAppointmentSchedulePolicy(crypto.randomUUID(), payload);
  if (!result.ok) {
    message(byId('appointment-policy-message'), errorText(result.error), 'error');
    return false;
  }
  message(byId('appointment-policy-message'), successText, 'success');
  await loadAppointments();
  return true;
}

async function saveWeeklyAppointmentPolicy() {
  try {
    const days = [...byId('appointment-weekly-policy-days').querySelectorAll('.policy-day-row')].map((row) => ({
      weekday: Number(row.dataset.weekday),
      isOpen: row.querySelector('input[data-day-open]')?.checked === true,
      intervals: collectPolicyIntervals(row.querySelector('.policy-intervals')),
    }));
    await submitAppointmentPolicy({ kind: 'weekly', days }, 'برنامهٔ هفتگی با موفقیت ذخیره شد.');
  } catch (error) {
    message(byId('appointment-policy-message'), errorText(error.code), 'error');
  }
}

async function removeAppointmentException(dateJalali) {
  if (!window.confirm('استثنای ' + dateJalali + ' حذف شود؟')) return;
  const reason = window.prompt('دلیل حذف استثنا را وارد کنید:');
  if (reason === null) return;
  if (reason.trim().length < 3) {
    message(byId('appointment-policy-message'), errorText('INVALID_APPOINTMENT_EXCEPTION_REASON'), 'error');
    return;
  }
  await submitAppointmentPolicy({
    kind: 'exception.remove', dateJalali, reason: reason.trim(),
  }, 'استثنای تاریخ حذف شد.');
}

function renderAppointmentRows(items) {
  const body = byId('appointment-rows'); body.replaceChildren();
  if (!items.length) {
    const row = document.createElement('tr'); const cell = document.createElement('td');
    cell.colSpan = 7; cell.className = 'empty'; cell.textContent = 'در این بازه نوبتی پیدا نشد.';
    row.appendChild(cell); body.appendChild(row); return;
  }
  const labels = {scheduled:'ثبت‌شده',confirmed:'تأییدشده',arrived:'مراجعه کرده',completed:'انجام‌شده',cancelled:'لغوشده',no_show:'عدم مراجعه'};
  const transitions = {scheduled:['scheduled','confirmed','arrived','completed','no_show'],confirmed:['scheduled','confirmed','arrived','completed','no_show'],arrived:['arrived','completed','no_show'],completed:['completed'],no_show:['no_show'],cancelled:['cancelled']};
  for (const item of items) {
    const row = document.createElement('tr');
    const name = item.patientName || item.prospectName || 'مراجعه‌کننده';
    const display = item.patientFileNumber ? item.patientFileNumber + ' · ' + name : name;
    for (const value of [item.appointmentDateJalali, String(item.startTimeLocal || '').slice(0,5), display, item.doctorName || '—']) {
      const cell = document.createElement('td'); cell.textContent = String(value ?? '—'); row.appendChild(cell);
    }
    const statusCell = document.createElement('td'); const select = document.createElement('select');
    for (const value of (transitions[item.status] || [item.status])) {
      const option = document.createElement('option'); option.value = value; option.textContent = labels[value] || value; select.appendChild(option);
    }
    select.value = item.status; select.disabled = ['cancelled','completed','no_show'].includes(item.status);
    select.addEventListener('change', () => void changeAppointmentStatus(item, select.value));
    statusCell.appendChild(select); row.appendChild(statusCell);
    const follow = document.createElement('td'); follow.textContent = item.followUpText || '—'; row.appendChild(follow);
    const actions = document.createElement('td');
    const edit = document.createElement('button'); edit.type = 'button'; edit.className = 'secondary compact';
    edit.textContent = 'ویرایش'; edit.addEventListener('click', () => editAppointment(item)); actions.appendChild(edit);
    if (['scheduled','confirmed','arrived'].includes(item.status)) {
      const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'danger compact';
      cancel.textContent = 'لغو'; cancel.addEventListener('click', () => void cancelAppointment(item)); actions.appendChild(cancel);
    }
    row.appendChild(actions); body.appendChild(row);
  }
}
function appointmentCriteria() {
  return {
    fromDateJalali: byId('appointments-from-date').value.trim(),
    toDateJalali: byId('appointments-to-date').value.trim(),
    doctorStaffId: byId('appointments-doctor-filter').value || null,
    status: byId('appointments-status-filter').value || null,
    includeArchived: false,
  };
}
async function loadAppointments(cursor = null) {
  byId('appointments-load-button').disabled = true;
  byId('appointments-next-button').disabled = true;
  message(byId('appointments-message'), 'در حال دریافت برنامهٔ نوبت‌ها…');
  const result = await api.listAppointments(appointmentCriteria(), cursor);
  byId('appointments-load-button').disabled = false;
  if (!result.ok) {
    message(byId('appointments-message'), errorText(result.error), 'error');
    if (result.error === 'AUTHENTICATION_REQUIRED') showLogin();
    return false;
  }
  renderAppointmentRows(result.value.items || []);
  if (result.value.meta?.schedulePolicy) renderAppointmentPolicy(result.value.meta.schedulePolicy);
  appointmentCursor = result.value.page?.nextCursor || null;
  byId('appointments-next-button').disabled = !appointmentCursor;
  message(byId('appointments-message'), (result.value.items || []).length + ' نوبت دریافت شد.', 'success');
  return true;
}
async function searchAppointmentPatients() {
  const term = byId('appointment-patient-search').value.trim();
  if (!term) { setAppointmentMessage('شماره پرونده، نام یا تلفن را وارد کنید.', 'error'); return; }
  const button = byId('appointment-patient-search-button'); button.disabled = true;
  const result = await api.searchAppointmentPatients(term); button.disabled = false;
  if (!result.ok) { setAppointmentMessage(errorText(result.error), 'error'); return; }
  const select = byId('appointment-patient-select'); const previous = select.value; select.replaceChildren();
  const prospect = document.createElement('option'); prospect.value = ''; prospect.textContent = 'مراجعه‌کنندهٔ جدید'; select.appendChild(prospect);
  for (const patient of result.value.items || []) {
    const option = document.createElement('option'); option.value = patient.patientId;
    option.textContent = patient.fileNumber + ' · ' + patient.displayName; select.appendChild(option);
  }
  if ([...select.options].some(o => o.value === previous)) select.value = previous;
  setAppointmentMessage((result.value.items || []).length + ' پرونده پیدا شد.', 'success');
}
function clearAppointmentForm() {
  activeAppointment = null; pendingAppointmentCreateKey = null; pendingAppointmentCreateBody = null;
  byId('appointment-form').reset();
  byId('appointment-patient-select').disabled = false; byId('appointment-patient-search').disabled = false;
  byId('appointment-patient-search-button').disabled = false; byId('appointment-patient-search').value = '';
  byId('appointment-duration').value = '30'; byId('appointment-time').value = '09:00'; byId('appointment-date').value = jalaliToday();
  byId('appointment-form-title').textContent = 'ثبت نوبت جدید'; byId('appointment-save-button').textContent = 'ثبت نوبت';
  byId('appointment-link-patient-button').disabled = true; fillDoctorOptions(byId('appointment-doctor'));
  appointmentHolidayWarning(); setAppointmentMessage('');
}
function editAppointment(item) {
  activeAppointment = item;
  byId('appointment-form-title').textContent = 'ویرایش نوبت · ' + item.appointmentDateJalali;
  byId('appointment-save-button').textContent = 'ذخیره تغییرات';
  byId('appointment-doctor').value = item.doctorStaffId;
  byId('appointment-date').value = item.appointmentDateJalali;
  byId('appointment-time').value = String(item.startTimeLocal || '').slice(0,5);
  byId('appointment-duration').value = String(item.durationMinutes);
  byId('appointment-reason').value = item.reason || '';
  byId('appointment-amount').value = item.estimatedAmountRial || '';
  byId('appointment-follow-up').value = item.followUpText || '';
  byId('appointment-prospect-name').value = item.prospectName || '';
  byId('appointment-prospect-phone').value = item.prospectPhone || '';
  const patient = byId('appointment-patient-select'); patient.replaceChildren();
  const option = document.createElement('option'); option.value = item.patientId || '';
  option.textContent = item.patientId ? (item.patientFileNumber || '') + ' · ' + (item.patientName || 'پرونده متصل') : 'مراجعه‌کنندهٔ جدید';
  patient.appendChild(option); patient.disabled = Boolean(item.patientId);
  byId('appointment-patient-search').disabled = Boolean(item.patientId);
  byId('appointment-patient-search-button').disabled = Boolean(item.patientId);
  byId('appointment-link-patient-button').disabled = Boolean(item.patientId);
  appointmentHolidayWarning(); setAppointmentMessage('نوبت انتخاب شد؛ تغییرات را ذخیره کنید.');
}
async function changeAppointmentStatus(item, status) {
  const result = await api.editAppointment(crypto.randomUUID(), {appointmentId:item.appointmentId,status});
  if (!result.ok) {
    message(byId('appointments-message'), errorText(result.error), 'error');
    await loadAppointments(); return;
  }
  await loadAppointments();
}
async function cancelAppointment(item) {
  const reason = window.prompt('دلیل لغو نوبت را وارد کنید:');
  if (reason === null) return;
  if (reason.trim().length < 3) { message(byId('appointments-message'), errorText('INVALID_CANCELLATION_REASON'), 'error'); return; }
  if (!window.confirm('نوبت ' + item.appointmentDateJalali + ' ساعت ' + String(item.startTimeLocal).slice(0,5) + ' لغو شود؟')) return;
  const result = await api.cancelAppointment(crypto.randomUUID(), {appointmentId:item.appointmentId,reason:reason.trim()});
  if (!result.ok) { message(byId('appointments-message'), errorText(result.error), 'error'); return; }
  await loadAppointments();
}
async function linkCurrentAppointment() {
  if (!activeAppointment || activeAppointment.patientId) return;
  const patientId = byId('appointment-patient-select').value;
  if (!patientId) { setAppointmentMessage('ابتدا پرونده را جست‌وجو و انتخاب کنید.', 'error'); return; }
  const result = await api.linkAppointmentPatient(crypto.randomUUID(), {appointmentId:activeAppointment.appointmentId,patientId});
  if (!result.ok) { setAppointmentMessage(errorText(result.error), 'error'); return; }
  clearAppointmentForm(); await loadAppointments();
}
byId('appointments-load-button').addEventListener('click', () => { appointmentCursor = null; void loadAppointments(); });
byId('appointments-next-button').addEventListener('click', () => { if (appointmentCursor) void loadAppointments(appointmentCursor); });
byId('appointment-patient-search-button').addEventListener('click', searchAppointmentPatients);
byId('appointment-date').addEventListener('input', appointmentHolidayWarning);
byId('appointment-clear-button').addEventListener('click', clearAppointmentForm);
byId('appointment-link-patient-button').addEventListener('click', linkCurrentAppointment);
byId('appointment-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = byId('appointment-save-button');
  const payload = {
    doctorStaffId: byId('appointment-doctor').value,
    appointmentDateJalali: byId('appointment-date').value.trim(),
    startTimeLocal: byId('appointment-time').value,
    durationMinutes: Number(byId('appointment-duration').value),
    reason: byId('appointment-reason').value,
    estimatedAmountRial: byId('appointment-amount').value.trim(),
    followUpText: byId('appointment-follow-up').value,
  };
  if (!payload.doctorStaffId) { setAppointmentMessage('پزشک را انتخاب کنید.', 'error'); return; }
  if (activeAppointment) {
    payload.appointmentId = activeAppointment.appointmentId;
    if (!activeAppointment.patientId) {
      payload.prospectName = byId('appointment-prospect-name').value;
      payload.prospectPhone = byId('appointment-prospect-phone').value;
    }
  } else {
    const patientId = byId('appointment-patient-select').value;
    if (patientId) payload.patientId = patientId;
    else {
      payload.prospectName = byId('appointment-prospect-name').value;
      payload.prospectPhone = byId('appointment-prospect-phone').value;
    }
  }
  button.disabled = true;
  setAppointmentMessage(activeAppointment ? 'در حال ذخیرهٔ تغییرات…' : 'در حال ثبت نوبت…');
  let result;
  if (activeAppointment) {
    result = await api.editAppointment(crypto.randomUUID(), payload);
  } else {
    const body = JSON.stringify(payload);
    if (!pendingAppointmentCreateKey || body !== pendingAppointmentCreateBody) {
      pendingAppointmentCreateKey = crypto.randomUUID(); pendingAppointmentCreateBody = body;
    }
    result = await api.createAppointment(pendingAppointmentCreateKey, payload);
  }
  button.disabled = false;
  if (!result.ok) { setAppointmentMessage(errorText(result.error), 'error'); return; }
  clearAppointmentForm(); await loadAppointments();
});
async function initializeAppointmentWorkspace() {
  const today = jalaliToday();
  byId('appointments-from-date').value = today; byId('appointments-to-date').value = today;
  byId('appointment-date').value = today;
  await loadAppointmentDoctors();
  await loadAppointments();
  appointmentHolidayWarning();
}


byId('appointment-policy-save-weekly').addEventListener('click', () => void saveWeeklyAppointmentPolicy());
appendPolicyIntervals(byId('appointment-exception-windows'));
byId('appointment-exception-mode').addEventListener('change', () => {
  const closed = byId('appointment-exception-mode').value === 'closed';
  for (const input of byId('appointment-exception-windows').querySelectorAll('input')) input.disabled = closed;
});
byId('appointment-exception-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const mode = byId('appointment-exception-mode').value;
  let intervals = [];
  try {
    if (mode === 'open') intervals = collectPolicyIntervals(byId('appointment-exception-windows'));
  } catch (error) {
    message(byId('appointment-policy-message'), errorText(error.code), 'error');
    return;
  }
  const dateJalali = byId('appointment-exception-date').value.trim();
  const reason = byId('appointment-exception-reason').value.trim();
  const result = await submitAppointmentPolicy({
    kind: 'exception.set', dateJalali, mode, reason, intervals,
  }, 'استثنای تاریخ ذخیره شد.');
  if (result) {
    byId('appointment-exception-form').reset();
    appendPolicyIntervals(byId('appointment-exception-windows'));
    for (const input of byId('appointment-exception-windows').querySelectorAll('input')) input.disabled = false;
  }
});

byId('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = byId('login-button');
  button.disabled = true;
  message(byId('login-message'), 'در حال ورود امن…');
  const result = await api.login({
    username: byId('username').value,
    password: byId('password').value,
  });
  button.disabled = false;
  if (!result.ok) {
    message(byId('login-message'), errorText(result.error), 'error');
    return;
  }
  byId('password').value = '';
  showWorkspace(result.value);
  await Promise.all([searchPatients(''), initializeAppointmentWorkspace(), loadWorkdayStatus(), loadPatientFormOptions()]);
});

byId('search-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  await searchPatients();
});

byId('patient-next-button').addEventListener('click', async () => {
  if (!patientSearchNextCursor) return;
  await searchPatients(patientSearchTerm, { cursor: patientSearchNextCursor });
});

byId('patient-edit-close').addEventListener('click', clearPatientEditor);

byId('patient-edit-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!activePatientEditId) {
    message(byId('patient-edit-message'), errorText('PATIENT_NOT_FOUND'), 'error');
    return;
  }
  const button = byId('patient-edit-save');
  button.disabled = true;
  const payload = {
    firstName: byId('patient-edit-first-name').value,
    lastName: byId('patient-edit-last-name').value,
    nationalId: byId('patient-edit-national-id').value,
    fatherName: byId('patient-edit-father-name').value,
    birthDateJalali: byId('patient-edit-birth-date').value,
    gender: byId('patient-edit-gender').value,
    mobile: byId('patient-edit-mobile').value,
    phone: byId('patient-edit-phone').value,
    organizationName: byId('patient-edit-organization').value,
    job: byId('patient-edit-job').value,
    education: byId('patient-edit-education').value,
    maritalStatus: byId('patient-edit-marital').value,
    acquaintance: byId('patient-edit-acquaintance').value,
    referrer: byId('patient-edit-referrer').value,
    address: byId('patient-edit-address').value,
    imagingHandedToReception: byId('patient-edit-imaging').value === 'true',
    notes: byId('patient-edit-notes').value,
  };
  if (patientDoctorFieldEditable) {
    payload.primaryDoctorId = byId('patient-edit-primary-doctor').value;
  }
  message(byId('patient-edit-message'), 'در حال اعتبارسنجی و ذخیره تغییرات در Host…');
  const result = await api.editPatient(crypto.randomUUID(), activePatientEditId, payload);
  button.disabled = false;
  if (!result.ok) {
    message(byId('patient-edit-message'), errorText(result.error), 'error');
    if (result.error === 'AUTHENTICATION_REQUIRED') showLogin();
    return;
  }
  message(byId('patient-edit-message'), 'تغییرات پرونده با موفقیت در PostgreSQL ذخیره شد.', 'success');
  await searchPatients(byId('search-term').value, { preserveEditor: true });
});

byId('create-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = byId('create-button');
  button.disabled = true;
  if (!pendingCreateKey) pendingCreateKey = crypto.randomUUID();

  const payload = {
    firstName: byId('first-name').value,
    lastName: byId('last-name').value,
    nationalId: byId('national-id').value,
    fatherName: byId('father-name').value,
    birthDateJalali: byId('birth-date').value,
    gender: byId('gender').value,
    mobile: byId('mobile').value,
    phone: byId('phone').value,
    organizationName: byId('organization-name').value,
    job: byId('job').value,
    education: byId('education').value,
    maritalStatus: byId('marital-status').value,
    acquaintance: byId('acquaintance').value,
    referrer: byId('referrer').value,
    primaryDoctorId: byId('primary-doctor').value,
    address: byId('address').value,
    notes: byId('notes').value,
  };
  message(byId('create-message'), 'در حال ثبت تراکنشی پرونده با کنترل مجوز و محدودهٔ پزشک…');
  const result = await api.createPatient(pendingCreateKey, payload);
  button.disabled = false;
  if (!result.ok) {
    message(byId('create-message'), errorText(result.error), 'error');
    return;
  }

  const patient = result.value.result;
  pendingCreateKey = null;
  message(byId('create-message'),
    'پرونده ثبت شد. شماره پرونده: ' + patient.fileNumber
      + ' · تاریخ ثبت: ' + patient.registrationDateJalali,
    'success');
  byId('create-form').reset();
  byId('search-term').value = patient.fileNumber;
  await searchPatients(patient.fileNumber);
});

byId('patient-form-options-save').addEventListener('click', async () => {
  const button = byId('patient-form-options-save');
  button.disabled = true;
  message(byId('patient-form-options-message'), 'در حال ذخیرهٔ فهرست گزینه‌ها در Host…');
  const payload = {
    education: optionLines('patient-options-education'),
    maritalStatus: optionLines('patient-options-marital'),
    acquaintance: optionLines('patient-options-acquaintance'),
  };
  const result = await api.updatePatientFormOptions(crypto.randomUUID(), payload);
  button.disabled = false;
  if (!result.ok) {
    message(byId('patient-form-options-message'), errorText(result.error), 'error');
    if (result.error === 'AUTHENTICATION_REQUIRED') showLogin();
    return;
  }
  await loadPatientFormOptions();
  message(byId('patient-form-options-message'),
    'فهرست‌ها ذخیره شدند؛ مقادیر حذف‌شده غیرفعال و مقادیر انتخاب‌شده فعال هستند.',
    'success');
});

byId('patient-option-add-button').addEventListener('click', async () => {
  const button = byId('patient-option-add-button');
  const value = byId('patient-option-value').value.trim();
  if (!value) {
    message(byId('patient-form-options-message'), 'عنوان گزینه را وارد کنید.', 'error');
    return;
  }
  button.disabled = true;
  const result = await api.addPatientFormOption(crypto.randomUUID(), {
    optionSet: byId('patient-option-set').value, value,
  });
  button.disabled = false;
  if (!result.ok) {
    message(byId('patient-form-options-message'), errorText(result.error), 'error');
    if (result.error === 'AUTHENTICATION_REQUIRED') showLogin();
    return;
  }
  byId('patient-option-value').value = '';
  await loadPatientFormOptions();
  message(byId('patient-form-options-message'), 'گزینه اضافه شد.', 'success');
});

byId('logout-button').addEventListener('click', async () => {
  const result = await api.logout();
  showLogin();
  message(byId('login-message'), result.ok ? 'از حساب خارج شدید.' : errorText(result.error),
    result.ok ? 'success' : 'error');
});


byId('import-trust-button').addEventListener('click', async () => {
  const button = byId('import-trust-button');
  button.disabled = true;
  message(byId('trust-message'), 'در حال بررسی فایل گواهی و اثر انگشت…');
  const result = await api.importTrustBundle();
  button.disabled = false;
  if (!result.ok) {
    message(byId('trust-message'), errorText(result.error), 'error');
    return;
  }
  if (result.value.cancelled) {
    message(byId('trust-message'), 'انتخاب فایل لغو شد.');
    return;
  }
  message(byId('trust-message'), 'Trust معتبر برای ' + result.value.serverName + ' نصب شد.', 'success');
  await refreshStatus();
});

byId('prepare-enrollment-button').addEventListener('click', async () => {
  const button = byId('prepare-enrollment-button');
  button.disabled = true;
  message(byId('prepare-message'), 'در حال ساخت کلید Ed25519 و محافظت DPAPI…');
  const result = await api.prepareEnrollment(byId('device-name').value);
  button.disabled = false;
  if (!result.ok) {
    message(byId('prepare-message'), errorText(result.error), 'error');
    return;
  }
  byId('enrollment-request').value = JSON.stringify(result.value, null, 2);
  message(byId('prepare-message'), 'درخواست آماده شد. فقط همین JSON عمومی را برای مدیر ارسال کنید؛ کلید خصوصی ارسال نمی‌شود.', 'success');
  await refreshStatus();
});

byId('copy-request-button').addEventListener('click', async () => {
  const result = await api.copyText(byId('enrollment-request').value);
  message(byId('prepare-message'), result.ok ? 'درخواست کپی شد.' : errorText(result.error), result.ok ? 'success' : 'error');
});

byId('manager-challenge-button').addEventListener('click', async () => {
  let request;
  try { request = JSON.parse(byId('manager-enrollment-request').value); }
  catch { message(byId('manager-enrollment-message'), 'JSON درخواست قابل خواندن نیست.', 'error'); return; }
  const button = byId('manager-challenge-button');
  button.disabled = true;
  message(byId('manager-enrollment-message'), 'در حال ثبت تأیید مدیر روی Host…');
  const result = await api.createEnrollmentChallenge(request);
  button.disabled = false;
  if (!result.ok) {
    message(byId('manager-enrollment-message'), errorText(result.error), 'error');
    if (result.error === 'AUTHENTICATION_REQUIRED') showLogin();
    return;
  }
  byId('enrollment-challenge').value = JSON.stringify(result.value, null, 2);
  message(byId('manager-enrollment-message'), 'Challenge ایجاد شد؛ تا پایان مهلت به دستگاه جدید منتقل کنید.', 'success');
});

byId('copy-challenge-button').addEventListener('click', async () => {
  const result = await api.copyText(byId('enrollment-challenge').value);
  message(byId('manager-enrollment-message'), result.ok ? 'Challenge کپی شد.' : errorText(result.error), result.ok ? 'success' : 'error');
});

byId('complete-enrollment-button').addEventListener('click', async () => {
  let challenge;
  try { challenge = JSON.parse(byId('candidate-enrollment-challenge').value); }
  catch { message(byId('complete-enrollment-message'), 'JSON Challenge قابل خواندن نیست.', 'error'); return; }
  const button = byId('complete-enrollment-button');
  button.disabled = true;
  message(byId('complete-enrollment-message'), 'در حال اثبات مالکیت کلید و تکمیل ثبت یک‌بارمصرف…');
  const result = await api.completeEnrollment(challenge);
  button.disabled = false;
  if (!result.ok) {
    message(byId('complete-enrollment-message'), errorText(result.error), 'error');
    return;
  }
  message(byId('complete-enrollment-message'), 'دستگاه ثبت شد: ' + result.value.deviceName + ' · اکنون می‌توانید وارد شوید.', 'success');
  byId('candidate-enrollment-challenge').value = '';
  await refreshStatus();
});


let activeInsuranceContractEdit = null;
function clearInsuranceContractEditor() {
  activeInsuranceContractEdit = null;
  byId('insurance-contract-form').reset();
  byId('insurance-contract-insurer').disabled = false;
  byId('insurance-contract-reason-wrap').hidden = true;
  byId('insurance-contract-cancel-edit').hidden = true;
  byId('insurance-contract-save').textContent = 'ثبت قرارداد';
}
function beginInsuranceContractEdit(item) {
  const contract = item?.contract;
  if (!contract?.contractId || !contract.updatedAtUtc) {
    message(byId('insurance-contract-message'), errorText('INVALID_INSURANCE_CONTRACT_EDIT_PAYLOAD'), 'error');
    return;
  }
  activeInsuranceContractEdit = { contractId: contract.contractId, expectedUpdatedAt: contract.updatedAtUtc };
  byId('insurance-contract-insurer').value = item.insurerId;
  byId('insurance-contract-insurer').disabled = true;
  byId('insurance-contract-number').value = contract.contractNumber || '';
  byId('insurance-contract-from').value = contract.effectiveFromJalali || '';
  byId('insurance-contract-to').value = contract.expiryDateJalali || '';
  byId('insurance-contract-notes').value = contract.notes || '';
  byId('insurance-contract-reason').value = '';
  byId('insurance-contract-reason-wrap').hidden = false;
  byId('insurance-contract-cancel-edit').hidden = false;
  byId('insurance-contract-save').textContent = 'ذخیره ویرایش قرارداد';
  message(byId('insurance-contract-message'), 'قرارداد برای ویرایش بارگذاری شد؛ دلیل تغییر الزامی است.', 'success');
  byId('insurance-contract-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
async function changeInsuranceContractStatus(contract, nextStatus, insurerStatus) {
  const reason = window.prompt('دلیل تغییر وضعیت قرارداد را وارد کنید (حداقل ۳ حرف):');
  if (reason === null) return;
  if (reason.trim().length < 3 || reason.trim().length > 500) {
    message(byId('insurance-directory-message'), errorText('INVALID_INSURANCE_CONTRACT_REASON'), 'error');
    return;
  }
  const action = nextStatus === 'active' ? 'فعال شود' : 'غیرفعال شود';
  if (nextStatus === 'active' && insurerStatus !== 'active') {
    message(byId('insurance-directory-message'), errorText('INACTIVE_INSURER_CANNOT_ACTIVATE_CONTRACT'), 'error');
    return;
  }
  if (!window.confirm('قرارداد ' + (contract.contractNumber || 'بدون شماره') + ' ' + action + '؟')) return;
  const method = nextStatus === 'active' ? api.activateInsuranceContract : api.deactivateInsuranceContract;
  const result = await method(crypto.randomUUID(), { contractId: contract.contractId, reason: reason.trim() });
  if (!result.ok) {
    message(byId('insurance-directory-message'), errorText(result.error), 'error');
    return;
  }
  message(byId('insurance-directory-message'), 'وضعیت قرارداد تغییر کرد و سابقهٔ تغییر در Host ثبت شد.', 'success');
  await loadInsuranceDirectory();
}
function renderInsuranceDirectory(items) {
  const rows = byId('insurance-directory-rows'); rows.replaceChildren(); const insurers = new Map();
  for (const item of items) {
    if (item && typeof item.insurerId === 'string') insurers.set(item.insurerId, item);
    const row = document.createElement('tr'); const contract = item?.contract || null;
    for (const value of [item.name, contract?.contractNumber || 'بدون شماره', contract?.effectiveFromJalali || '—', contract?.expiryDateJalali || '—', contract ? insuranceStatusLabel(contract.status) : insuranceStatusLabel(item.status)]) {
      const cell = document.createElement('td'); cell.textContent = String(value || '—'); row.appendChild(cell);
    }
    const actions = document.createElement('td');
    if (contract?.contractId) {
      const edit = document.createElement('button');
      edit.type = 'button'; edit.className = 'secondary compact'; edit.textContent = 'ویرایش';
      edit.addEventListener('click', () => beginInsuranceContractEdit(item));
      actions.appendChild(edit);
      const status = document.createElement('button');
      status.type = 'button'; status.className = (contract.status === 'active' ? 'danger' : 'primary') + ' compact';
      status.textContent = contract.status === 'active' ? 'غیرفعال‌سازی' : 'فعال‌سازی';
      status.disabled = contract.status !== 'active' && item.status !== 'active';
      status.addEventListener('click', () => void changeInsuranceContractStatus(
        contract, contract.status === 'active' ? 'inactive' : 'active', item.status));
      actions.appendChild(status);
    } else {
      actions.textContent = '—';
    }
    row.appendChild(actions);
    rows.appendChild(row);
  }
  if (!items.length) { const row = document.createElement('tr'), cell = document.createElement('td'); cell.colSpan = 6; cell.className = 'empty'; cell.textContent = 'هنوز بیمه‌گری ثبت نشده است.'; row.appendChild(cell); rows.appendChild(row); }
  const select = byId('insurance-contract-insurer'), selected = select.value; select.replaceChildren();
  const first = document.createElement('option'); first.value = ''; first.textContent = 'انتخاب بیمه‌گر'; select.appendChild(first);
  for (const [id, item] of insurers) if (item.status === 'active') { const option = document.createElement('option'); option.value = id; option.textContent = item.name; select.appendChild(option); }
  if ([...select.options].some(option => option.value === selected)) select.value = selected;
}
async function loadInsuranceDirectory() {
  if (currentSession?.isManager !== true) return false; const result = await api.getInsuranceDirectory();
  if (!result.ok) { message(byId('insurance-directory-message'), errorText(result.error), 'error'); if (result.error === 'AUTHENTICATION_REQUIRED') showLogin(); return false; }
  const items = Array.isArray(result.value?.items) ? result.value.items : []; renderInsuranceDirectory(items);
  renderInsuranceTariffFilters(items);
  message(byId('insurance-directory-message'), items.length ? items.length + ' ردیف دریافت شد.' : 'فهرست خالی است؛ بیمه‌گر جدید ثبت کنید.', 'success'); return true;
}
byId('insurance-refresh-button').addEventListener('click', () => void loadInsuranceDirectory());
byId('insurance-insurer-form').addEventListener('submit', async event => {
  event.preventDefault(); const button = byId('insurance-insurer-save'); button.disabled = true;
  const result = await api.createInsuranceInsurer(crypto.randomUUID(), { name: byId('insurance-insurer-name').value, notes: byId('insurance-insurer-notes').value });
  button.disabled = false; if (!result.ok) { message(byId('insurance-insurer-message'), errorText(result.error), 'error'); return; }
  byId('insurance-insurer-form').reset(); message(byId('insurance-insurer-message'), 'بیمه‌گر ثبت شد.', 'success'); await loadInsuranceDirectory();
});
byId('insurance-contract-cancel-edit').addEventListener('click', () => {
  clearInsuranceContractEditor();
  message(byId('insurance-contract-message'), 'ویرایش لغو شد.', 'success');
});
byId('insurance-contract-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = byId('insurance-contract-save');
  if (activeInsuranceContractEdit && byId('insurance-contract-reason').value.trim().length < 3) {
    message(byId('insurance-contract-message'), errorText('INVALID_INSURANCE_CONTRACT_REASON'), 'error');
    return;
  }
  button.disabled = true;
  const fields = {
    contractNumber: byId('insurance-contract-number').value,
    effectiveFromJalali: byId('insurance-contract-from').value,
    expiryDateJalali: byId('insurance-contract-to').value,
    notes: byId('insurance-contract-notes').value,
  };
  const result = activeInsuranceContractEdit
    ? await api.editInsuranceContract(crypto.randomUUID(), {
      ...activeInsuranceContractEdit, ...fields, reason: byId('insurance-contract-reason').value.trim(),
    })
    : await api.createInsuranceContract(crypto.randomUUID(), {
      insurerId: byId('insurance-contract-insurer').value, ...fields,
    });
  button.disabled = false;
  if (!result.ok) {
    message(byId('insurance-contract-message'), errorText(result.error), 'error');
    return;
  }
  const edited = Boolean(activeInsuranceContractEdit);
  clearInsuranceContractEditor();
  message(byId('insurance-contract-message'), edited ? 'ویرایش قرارداد ذخیره شد و نسخهٔ شرایط ثبت شد.' : 'قرارداد ثبت شد.', 'success');
  await loadInsuranceDirectory();
});


let insuranceDirectoryItems = [];
let insuranceTariffVersions = [];
let insuranceSelectedVersionId = null;
let activeInsuranceTariffLineEdit = null;

function selectedInsuranceInsurer() {
  return byId('insurance-tariff-insurer').value || '';
}
function selectedInsuranceContract() {
  return byId('insurance-tariff-contract').value || '';
}
function tariffStatusLabel(status) {
  return status === 'draft' ? 'پیش‌نویس' : status === 'active' ? 'فعال' : 'غیرفعال';
}
function renderInsuranceTariffFilters(items) {
  insuranceDirectoryItems = items;
  const insurerSelect = byId('insurance-tariff-insurer');
  const previousInsurer = insurerSelect.value;
  insurerSelect.replaceChildren();
  const firstInsurer = document.createElement('option');
  firstInsurer.value = ''; firstInsurer.textContent = 'انتخاب بیمه‌گر';
  insurerSelect.appendChild(firstInsurer);
  const seenInsurers = new Set();
  for (const item of items) {
    if (seenInsurers.has(item.insurerId)) continue;
    seenInsurers.add(item.insurerId);
    const option = document.createElement('option');
    option.value = item.insurerId; option.textContent = item.name;
    insurerSelect.appendChild(option);
  }
  if ([...insurerSelect.options].some(option => option.value === previousInsurer)) insurerSelect.value = previousInsurer;
  renderInsuranceContractsForTariff();
}
function renderInsuranceContractsForTariff() {
  const insurerId = selectedInsuranceInsurer();
  const select = byId('insurance-tariff-contract');
  const previous = select.value;
  select.replaceChildren();
  const first = document.createElement('option');
  first.value = ''; first.textContent = 'همه قراردادها / بدون فیلتر';
  select.appendChild(first);
  const seen = new Set();
  for (const item of insuranceDirectoryItems) {
    const contract = item.contract;
    if (item.insurerId !== insurerId || !contract || seen.has(contract.contractId)) continue;
    seen.add(contract.contractId);
    const option = document.createElement('option');
    option.value = contract.contractId;
    option.textContent = (contract.contractNumber || 'قرارداد بدون شماره') + ' · ' + contract.effectiveFromJalali;
    select.appendChild(option);
  }
  if ([...select.options].some(option => option.value === previous)) select.value = previous;
}
function rialDisplay(value) {
  return value == null ? '—' : String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function renderInsuranceTariffs(items) {
  const groups = new Map();
  for (const item of items) {
    const version = item.tariffVersion;
    if (!version?.tariffVersionId) continue;
    if (!groups.has(version.tariffVersionId)) {
      groups.set(version.tariffVersionId, {
        version,
        lines: [],
      });
    }
    if (item.tariffLine) groups.get(version.tariffVersionId).lines.push(item.tariffLine);
  }
  insuranceTariffVersions = [...groups.values()];
  const rows = byId('insurance-tariff-version-rows');
  rows.replaceChildren();
  for (const group of insuranceTariffVersions) {
    const row = document.createElement('tr');
    const version = group.version;
    for (const value of [
      version.label, version.order, version.effectiveFromJalali || '—',
      version.effectiveToJalali || '—', tariffStatusLabel(version.status), group.lines.length,
    ]) {
      const cell = document.createElement('td');
      cell.textContent = String(value);
      row.appendChild(cell);
    }
    const actions = document.createElement('td');
    const selectButton = document.createElement('button');
    selectButton.type = 'button'; selectButton.className = 'secondary compact';
    selectButton.textContent = 'نمایش ردیف‌ها';
    selectButton.addEventListener('click', () => {
      insuranceSelectedVersionId = version.tariffVersionId;
      renderSelectedTariffLines();
    });
    actions.appendChild(selectButton);
    if (version.status === 'draft') {
      const activateButton = document.createElement('button');
      activateButton.type = 'button'; activateButton.className = 'primary compact';
      activateButton.textContent = 'فعال‌سازی';
      activateButton.disabled = group.lines.length === 0;
      if (activateButton.disabled) activateButton.title = 'برای فعال‌سازی ابتدا ردیف تعرفه اضافه کنید.';
      activateButton.addEventListener('click', () => void activateTariffVersion(version.tariffVersionId));
      actions.appendChild(activateButton);
    }
    row.appendChild(actions);
    rows.appendChild(row);
  }
  if (!insuranceTariffVersions.length) {
    const row = document.createElement('tr'), cell = document.createElement('td');
    cell.colSpan = 7; cell.className = 'empty';
    cell.textContent = 'برای این بیمه‌گر نسخه‌ای ثبت نشده است.';
    row.appendChild(cell); rows.appendChild(row);
  }
  const versionSelect = byId('insurance-tariff-line-version');
  const previousVersion = versionSelect.value;
  versionSelect.replaceChildren();
  const placeholder = document.createElement('option');
  placeholder.value = ''; placeholder.textContent = 'انتخاب نسخهٔ پیش‌نویس';
  versionSelect.appendChild(placeholder);
  for (const group of insuranceTariffVersions) {
    if (group.version.status !== 'draft') continue;
    const option = document.createElement('option');
    option.value = group.version.tariffVersionId;
    option.textContent = group.version.label + ' · ' + group.version.order;
    versionSelect.appendChild(option);
  }
  if ([...versionSelect.options].some(option => option.value === previousVersion)) versionSelect.value = previousVersion;
  if (!insuranceSelectedVersionId
    || !insuranceTariffVersions.some(group => group.version.tariffVersionId === insuranceSelectedVersionId)) {
    insuranceSelectedVersionId = insuranceTariffVersions[0]?.version.tariffVersionId || null;
  }
  renderSelectedTariffLines();
}
function clearInsuranceTariffLineEditor() {
  activeInsuranceTariffLineEdit = null;
  byId('insurance-tariff-line-form').reset();
  byId('insurance-tariff-line-version').disabled = false;
  byId('insurance-tariff-line-reason-wrap').hidden = true;
  byId('insurance-tariff-line-cancel-edit').hidden = true;
  byId('insurance-tariff-line-save').textContent = 'افزودن ردیف تعرفه';
}
function beginInsuranceTariffLineEdit(line, version) {
  if (version?.status !== 'draft' || !line?.tariffLineId) return;
  activeInsuranceTariffLineEdit = { tariffLineId: line.tariffLineId };
  byId('insurance-tariff-line-version').value = version.tariffVersionId;
  byId('insurance-tariff-line-version').disabled = true;
  const values = {
    'insurance-tariff-line-type': line.tariffType,
    'insurance-tariff-line-code': line.serviceCode,
    'insurance-tariff-line-name': line.serviceName,
    'insurance-tariff-line-free': line.freePriceRial,
    'insurance-tariff-line-contract': line.contractPriceRial,
    'insurance-tariff-line-insurer-rial': line.insurerShareRial,
    'insurance-tariff-line-insurer-percent': line.insurerSharePercent,
    'insurance-tariff-line-patient-rial': line.patientShareRial,
    'insurance-tariff-line-patient-percent': line.patientSharePercent,
    'insurance-tariff-line-metadata': line.metadata,
  };
  for (const [id, value] of Object.entries(values)) byId(id).value = value ?? '';
  byId('insurance-tariff-line-reason').value = '';
  byId('insurance-tariff-line-reason-wrap').hidden = false;
  byId('insurance-tariff-line-cancel-edit').hidden = false;
  byId('insurance-tariff-line-save').textContent = 'ذخیره ویرایش ردیف';
  message(byId('insurance-tariff-line-message'), 'ردیف پیش‌نویس برای ویرایش بارگذاری شد؛ دلیل تغییر الزامی است.', 'success');
  byId('insurance-tariff-line-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function renderSelectedTariffLines() {
  const body = byId('insurance-tariff-line-rows');
  body.replaceChildren();
  const group = insuranceTariffVersions.find(item => item.version.tariffVersionId === insuranceSelectedVersionId);
  const lines = group?.lines || [];
  for (const line of lines) {
    const row = document.createElement('tr');
    const insurerShare = line.insurerShareRial != null
      ? rialDisplay(line.insurerShareRial) + ' ریال'
      : line.insurerSharePercent != null ? line.insurerSharePercent + '٪' : '—';
    const patientShare = line.patientShareRial != null
      ? rialDisplay(line.patientShareRial) + ' ریال'
      : line.patientSharePercent != null ? line.patientSharePercent + '٪' : '—';
    for (const value of [
      line.serviceCode, line.serviceName, line.tariffType,
      rialDisplay(line.freePriceRial), insurerShare, patientShare,
    ]) {
      const cell = document.createElement('td');
      cell.textContent = String(value ?? '—');
      row.appendChild(cell);
    }
    const actions = document.createElement('td');
    if (group?.version.status === 'draft') {
      const edit = document.createElement('button');
      edit.type = 'button'; edit.className = 'secondary compact'; edit.textContent = 'ویرایش';
      edit.addEventListener('click', () => beginInsuranceTariffLineEdit(line, group.version));
      actions.appendChild(edit);
    } else {
      actions.textContent = 'قفل‌شده';
    }
    row.appendChild(actions);
    body.appendChild(row);
  }
  if (!lines.length) {
    const row = document.createElement('tr'), cell = document.createElement('td');
    cell.colSpan = 7; cell.className = 'empty';
    cell.textContent = group ? 'این نسخه هنوز ردیف تعرفه ندارد.' : 'یک نسخه را انتخاب کنید.';
    row.appendChild(cell); body.appendChild(row);
  }
}
async function loadInsuranceTariffs() {
  const insurerId = selectedInsuranceInsurer();
  if (!insurerId) {
    insuranceTariffVersions = [];
    renderInsuranceTariffs([]);
    return false;
  }
  const result = await api.getInsuranceTariffs({
    insurerId,
    contractId: selectedInsuranceContract() || null,
  });
  if (!result.ok) {
    message(byId('insurance-tariff-version-message'), errorText(result.error), 'error');
    return false;
  }
  const items = Array.isArray(result.value?.items) ? result.value.items : [];
  renderInsuranceTariffs(items);
  message(byId('insurance-tariff-version-message'),
    insuranceTariffVersions.length + ' نسخه دریافت شد.', 'success');
  return true;
}
async function activateTariffVersion(tariffVersionId) {
  if (!window.confirm('نسخهٔ انتخاب‌شده فعال شود؟ نسخهٔ فعال قبلی همین بیمه‌گر غیرفعال خواهد شد.')) return;
  const result = await api.activateInsuranceTariffVersion(crypto.randomUUID(), tariffVersionId);
  if (!result.ok) {
    message(byId('insurance-tariff-version-message'), errorText(result.error), 'error');
    return;
  }
  message(byId('insurance-tariff-version-message'), 'نسخه فعال شد.', 'success');
  await loadInsuranceTariffs();
}
byId('insurance-tariff-insurer').addEventListener('change', () => {
  renderInsuranceContractsForTariff();
  void loadInsuranceTariffs();
});
byId('insurance-tariff-contract').addEventListener('change', () => void loadInsuranceTariffs());
byId('insurance-tariff-refresh').addEventListener('click', () => void loadInsuranceTariffs());

byId('insurance-tariff-version-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = byId('insurance-tariff-version-save');
  button.disabled = true;
  const result = await api.createInsuranceTariffVersion(crypto.randomUUID(), {
    insurerId: selectedInsuranceInsurer(),
    contractId: selectedInsuranceContract() || null,
    versionLabel: byId('insurance-tariff-version-label').value,
    versionOrder: byId('insurance-tariff-version-order').value,
    effectiveFromJalali: byId('insurance-tariff-version-from').value || null,
    effectiveToJalali: byId('insurance-tariff-version-to').value || null,
  });
  button.disabled = false;
  if (!result.ok) {
    message(byId('insurance-tariff-version-message'), errorText(result.error), 'error');
    return;
  }
  byId('insurance-tariff-version-form').reset();
  message(byId('insurance-tariff-version-message'), 'نسخهٔ پیش‌نویس ایجاد شد.', 'success');
  await loadInsuranceTariffs();
});
byId('insurance-tariff-line-cancel-edit').addEventListener('click', () => {
  clearInsuranceTariffLineEditor();
  message(byId('insurance-tariff-line-message'), 'ویرایش ردیف لغو شد.', 'success');
});
byId('insurance-tariff-line-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = byId('insurance-tariff-line-save');
  if (activeInsuranceTariffLineEdit && byId('insurance-tariff-line-reason').value.trim().length < 3) {
    message(byId('insurance-tariff-line-message'), errorText('INVALID_TARIFF_LINE_EDIT_REASON'), 'error');
    return;
  }
  button.disabled = true;
  const field = id => byId(id).value.trim() || null;
  const payload = {
    tariffType: field('insurance-tariff-line-type'),
    serviceCode: field('insurance-tariff-line-code'),
    serviceName: field('insurance-tariff-line-name'),
    freePriceRial: field('insurance-tariff-line-free'),
    contractPriceRial: field('insurance-tariff-line-contract'),
    insurerShareRial: field('insurance-tariff-line-insurer-rial'),
    insurerSharePercent: field('insurance-tariff-line-insurer-percent'),
    patientShareRial: field('insurance-tariff-line-patient-rial'),
    patientSharePercent: field('insurance-tariff-line-patient-percent'),
    lineMetadata: field('insurance-tariff-line-metadata'),
  };
  const result = activeInsuranceTariffLineEdit
    ? await api.editInsuranceTariffLine(crypto.randomUUID(), {
      ...activeInsuranceTariffLineEdit, ...payload, reason: field('insurance-tariff-line-reason'),
    })
    : await api.createInsuranceTariffLine(crypto.randomUUID(), {
      tariffVersionId: field('insurance-tariff-line-version'), ...payload,
    });
  button.disabled = false;
  if (!result.ok) {
    message(byId('insurance-tariff-line-message'), errorText(result.error), 'error');
    return;
  }
  const edited = Boolean(activeInsuranceTariffLineEdit);
  clearInsuranceTariffLineEditor();
  message(byId('insurance-tariff-line-message'), edited ? 'ویرایش ردیف تعرفه ذخیره شد.' : 'ردیف تعرفه ثبت شد.', 'success');
  await loadInsuranceTariffs();
});


void refreshStatus();
