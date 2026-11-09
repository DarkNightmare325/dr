const { app, BrowserWindow, shell, ipcMain } = require('electron');
const path = require('node:path');

function getSenderWindow(event) {
  // Only accept window controls from the top-level application frame.
  // Embedded or navigated frames must never be able to control the native window.
  if (event.senderFrame !== event.sender.mainFrame) return null;
  return BrowserWindow.fromWebContents(event.sender);
}

ipcMain.on('clinic-window:minimize', (event) => {
  getSenderWindow(event)?.minimize();
});

ipcMain.on('clinic-window:toggle-maximize', (event) => {
  const win = getSenderWindow(event);
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});

ipcMain.on('clinic-window:close', (event) => {
  getSenderWindow(event)?.close();
});

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    frame: false,
    title: 'مدیریت مطب دکتر سعادت',
    backgroundColor: '#171821',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false
    }
  });

  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

  const openTrustedExternalUrl = (targetUrl) => {
    try {
      const parsed = new URL(targetUrl);
      if (parsed.protocol === 'https:') {
        void shell.openExternal(parsed.toString()).catch((error) => {
          console.error('Could not open external link', error);
        });
      }
    } catch (error) {
      console.warn('Blocked an invalid external URL', error);
    }
  };

  win.webContents.setWindowOpenHandler(({ url }) => {
    openTrustedExternalUrl(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, targetUrl) => {
    const currentUrl = win.webContents.getURL().split('#')[0];
    const requestedUrl = targetUrl.split('#')[0];
    if (requestedUrl === currentUrl) return;

    event.preventDefault();
    openTrustedExternalUrl(targetUrl);
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
