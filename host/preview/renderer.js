const api = window.hostPreview;
const byId = (id) => document.getElementById(id);
const loginPanel = byId('login-panel');
const workspace = byId('workspace');
const indicator = byId('connection-indicator');
const connectionText = byId('connection-text');
let pendingCreateKey = null;
byId('calendar-year').value = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', { year: 'numeric' }).format(new Date());

const ERROR_MESSAGES = {
  HOST_DEVICE_NOT_CONFIGURED: 'کلید این دستگاه آماده نیست. راه‌اندازی اولیه را بررسی کنید.',
  HOST_TRUST_NOT_CONFIGURED: 'گواهی اعتماد Host در پروفایل این کاربر ویندوز پیدا نشد.',
  HOST_UNAVAILABLE: 'ارتباط امن با Host برقرار نشد. سرویس و PostgreSQL را بررسی کنید.',
  AUTHENTICATION_REQUIRED: 'نشست منقضی شده است؛ دوباره وارد شوید.',
  AUTHENTICATION_FAILED: 'نام کاربری یا رمز عبور صحیح نیست.',
  MANAGER_REQUIRED: 'این عملیات فقط برای مدیر اصلی مجاز است.',
  PERMISSION_DENIED: 'حساب کاربری مجوز این عملیات را ندارد.',
  PATIENT_NATIONAL_ID_EXISTS: 'این کد ملی قبلاً در پرونده دیگری ثبت شده است.',
  INVALID_NATIONAL_ID: 'کد ملی باید ده رقم باشد.',
  INVALID_BIRTH_DATE: 'تاریخ تولد شمسی معتبر نیست.',
  INVALID_GENDER: 'جنسیت واردشده معتبر نیست.',
  IDEMPOTENCY_KEY_REUSED: 'کلید درخواست با محتوای قبلی متفاوت است؛ فرم را بدون بررسی دوباره ثبت نکنید.',
  INVALID_CREDENTIALS: 'نام کاربری یا رمز عبور واردشده معتبر نیست.',
  CALENDAR_UPDATES_NOT_CONFIGURED: 'منبع رسمی تقویم یا کلید امضای آن روی Host پیکربندی نشده است.',
  CALENDAR_SIGNATURE_VERIFICATION_FAILED: 'امضای بستهٔ تقویم معتبر نیست؛ هیچ تغییری ذخیره نشد.',
  CALENDAR_DOWNLOAD_FAILED: 'دریافت تقویم از منبع رسمی ناموفق بود.',
  CALENDAR_FEED_YEAR_MISMATCH: 'سال تقویم دریافتی با سال انتخاب‌شده مطابقت ندارد.',
  INVALID_CALENDAR_YEAR: 'سال شمسی واردشده معتبر نیست.',
  CALENDAR_REVISION_IMMUTABLE_CONFLICT: 'نسخهٔ تقویم با همین شماره نسخه قبلاً با محتوای دیگری ثبت شده است.',
  CALENDAR_PACKAGE_ROLLBACK: 'نسخهٔ دریافتی از تقویم از نسخهٔ فعال قدیمی‌تر است؛ به‌روزرسانی رد شد.',
  CALENDAR_REVISION_IMMUTABLE_CONFLICT: 'نسخهٔ تقویم قبلاً با محتوای متفاوتی نصب شده و قابل بازنویسی نیست.',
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
  loginPanel.classList.add('hidden');
  workspace.classList.remove('hidden');
  byId('session-label').textContent = 'کاربر: ' + session.displayName + ' · ' + session.username;
}
function showLogin() {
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
  const ready = result.value.deviceConfigured && result.value.trustConfigured;
  setConnection(ready, ready ? 'Host محلی پیکربندی شده' : 'راه‌اندازی دستگاه یا trust ناقص است');
  byId('login-button').disabled = !ready;
  message(byId('login-message'),
    ready ? 'آمادهٔ ورود امن به Host.' : 'کلید و trust باید در پروفایل همین کاربر ویندوز نصب شده باشند.',
    ready ? 'success' : 'error');
}

function renderPatients(items) {
  const tbody = byId('patient-rows');
  tbody.replaceChildren();
  if (!items.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 4;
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
    tbody.appendChild(row);
  }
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
  renderCalendar(result.value.items || []);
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

async function searchPatients(search = byId('search-term').value) {
  message(byId('search-message'), 'در حال دریافت فهرست از Host…');
  const result = await api.searchPatients(search);
  if (!result.ok) {
    message(byId('search-message'), errorText(result.error), 'error');
    if (result.error === 'AUTHENTICATION_REQUIRED') showLogin();
    return;
  }
  renderPatients(result.value.items);
  message(byId('search-message'), result.value.items.length + ' پرونده از PostgreSQL دریافت شد.', 'success');
}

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
  await searchPatients('');
});

byId('search-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  await searchPatients();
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
    birthDateJalali: byId('birth-date').value,
    gender: byId('gender').value,
    mobile: byId('mobile').value,
    phone: byId('phone').value,
    education: byId('education').value,
    address: byId('address').value,
    notes: byId('notes').value,
  };
  message(byId('create-message'), 'در حال ثبت تراکنشی پرونده…');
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

byId('logout-button').addEventListener('click', async () => {
  const result = await api.logout();
  showLogin();
  message(byId('login-message'), result.ok ? 'از حساب خارج شدید.' : errorText(result.error),
    result.ok ? 'success' : 'error');
});

void refreshStatus();
