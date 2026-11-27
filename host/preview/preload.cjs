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
  searchPatients: (search) => ipcRenderer.invoke('dr-host-preview:search-patients', search),
  createPatient: (idempotencyKey, payload) =>
    ipcRenderer.invoke('dr-host-preview:create-patient', idempotencyKey, payload),
  refreshCalendar: (year) => ipcRenderer.invoke('dr-host-preview:refresh-calendar', year),
  getCalendarEvents: (year) => ipcRenderer.invoke('dr-host-preview:get-calendar-events', year),
  logout: () => ipcRenderer.invoke('dr-host-preview:logout'),
}));
