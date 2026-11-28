const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hostPreview', Object.freeze({
  status: () => ipcRenderer.invoke('dr-host-preview:status'),
  importTrustBundle: () => ipcRenderer.invoke('dr-host-preview:import-trust'),
  prepareEnrollment: (deviceName) => ipcRenderer.invoke('dr-host-preview:prepare-enrollment', deviceName),
  createEnrollmentChallenge: (request) => ipcRenderer.invoke('dr-host-preview:create-enrollment-challenge', request),
  completeEnrollment: (challenge) => ipcRenderer.invoke('dr-host-preview:complete-enrollment', challenge),
  copyText: (value) => ipcRenderer.invoke('dr-host-preview:copy-text', value),
  login: (credentials) => ipcRenderer.invoke('dr-host-preview:login', credentials),
  session: () => ipcRenderer.invoke('dr-host-preview:session'),
  searchPatients: (search, cursor = null) => ipcRenderer.invoke('dr-host-preview:search-patients', search, cursor),
  viewPatient: (patientId) => ipcRenderer.invoke('dr-host-preview:view-patient', patientId),
  editPatient: (idempotencyKey, patientId, payload) =>
    ipcRenderer.invoke('dr-host-preview:edit-patient', idempotencyKey, patientId, payload),
  createPatient: (idempotencyKey, payload) =>
    ipcRenderer.invoke('dr-host-preview:create-patient', idempotencyKey, payload),
  listAppointmentDoctors: () => ipcRenderer.invoke('dr-host-preview:appointment-doctors'),
  searchAppointmentPatients: (search) => ipcRenderer.invoke('dr-host-preview:appointment-patient-search', search),
  listAppointments: (criteria, cursor) => ipcRenderer.invoke('dr-host-preview:appointments-list', criteria, cursor),
  createAppointment: (key, payload) => ipcRenderer.invoke('dr-host-preview:appointment-create', key, payload),
  editAppointment: (key, payload) => ipcRenderer.invoke('dr-host-preview:appointment-edit', key, payload),
  cancelAppointment: (key, payload) => ipcRenderer.invoke('dr-host-preview:appointment-cancel', key, payload),
  linkAppointmentPatient: (key, payload) => ipcRenderer.invoke('dr-host-preview:appointment-link-patient', key, payload),
  updateAppointmentSchedulePolicy: (key, payload) => ipcRenderer.invoke('dr-host-preview:appointment-policy-update', key, payload),
  getWorkdayStatus: (dateJalali = null) => ipcRenderer.invoke('dr-host-preview:workday-date-view', dateJalali),
  closeWorkday: (key, payload) => ipcRenderer.invoke('dr-host-preview:workday-close', key, payload),
  reopenWorkday: (key, payload) => ipcRenderer.invoke('dr-host-preview:workday-reopen', key, payload),
  refreshCalendar: (year) => ipcRenderer.invoke('dr-host-preview:refresh-calendar', year),
  getCalendarEvents: (year) => ipcRenderer.invoke('dr-host-preview:get-calendar-events', year),
  logout: () => ipcRenderer.invoke('dr-host-preview:logout'),
}));
