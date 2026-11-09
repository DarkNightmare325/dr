const { contextBridge, ipcRenderer } = require('electron');

// Expose only the three window actions required by the custom title bar.
contextBridge.exposeInMainWorld('clinicWindow', {
  minimize: () => ipcRenderer.send('clinic-window:minimize'),
  toggleMaximize: () => ipcRenderer.send('clinic-window:toggle-maximize'),
  close: () => ipcRenderer.send('clinic-window:close'),
});
