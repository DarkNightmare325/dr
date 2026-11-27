const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hostPreview', Object.freeze({
  status: () => ipcRenderer.invoke('dr-host-preview:status'),
  login: (credentials) => ipcRenderer.invoke('dr-host-preview:login', credentials),
  session: () => ipcRenderer.invoke('dr-host-preview:session'),
  searchPatients: (search) => ipcRenderer.invoke('dr-host-preview:search-patients', search),
  createPatient: (idempotencyKey, payload) =>
    ipcRenderer.invoke('dr-host-preview:create-patient', idempotencyKey, payload),
  refreshCalendar: (year) => ipcRenderer.invoke('dr-host-preview:refresh-calendar', year),
  getCalendarEvents: (year) => ipcRenderer.invoke('dr-host-preview:get-calendar-events', year),
  logout: () => ipcRenderer.invoke('dr-host-preview:logout'),
}));
