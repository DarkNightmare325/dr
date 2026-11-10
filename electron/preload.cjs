const { contextBridge, ipcRenderer } = require('electron');

// Expose only the window controls and the encrypted clinic storage bridge.
contextBridge.exposeInMainWorld('clinicWindow', {
  minimize: () => ipcRenderer.send('clinic-window:minimize'),
  toggleMaximize: () => ipcRenderer.send('clinic-window:toggle-maximize'),
  close: () => ipcRenderer.send('clinic-window:close'),
});

contextBridge.exposeInMainWorld('clinicStorage', {
  getItem: (key) => {
    const result = ipcRenderer.sendSync('clinic-storage:get', key);
    if (!result || !result.ok) throw new Error(result?.error || 'خواندن اطلاعات امن ناموفق بود.');
    return result.value ?? null;
  },
  setItem: (key, value) => {
    const result = ipcRenderer.sendSync('clinic-storage:set', key, value);
    if (!result || !result.ok) throw new Error(result?.error || 'ذخیره امن اطلاعات ناموفق بود.');
  },
  setMany: async (values) => {
    const result = await ipcRenderer.invoke('clinic-storage:set-many', values);
    if (!result || !result.ok) throw new Error(result?.error || 'ذخیره یکپارچه اطلاعات ناموفق بود.');
  },
  replaceAll: async (values) => {
    const result = await ipcRenderer.invoke('clinic-storage:replace-all', values);
    if (!result || !result.ok) throw new Error(result?.error || 'بازیابی کامل اطلاعات ناموفق بود.');
  },
});
