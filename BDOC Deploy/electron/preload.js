// KGS BDOC — Electron Preload Script
// Runs in renderer context with access to limited Node APIs.
// Exposes offline-specific utilities to the web app.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('BDOC_Electron', {
  isElectron: true,
  // p157c: was hardcoded '8.0' and drifted from package.json (8.1.0), so the
  // app could not tell the user which build they were actually running — and
  // an update check comparing against it would always be wrong. Read the real
  // version from Electron instead of retyping it.
  version: ipcRenderer.sendSync('bdoc-app-version'),
  platform: process.platform,
  online: () => navigator.onLine,
  // Tell main process to open external URLs in default browser
  openExternal: (url) => ipcRenderer.invoke('open-external', url)
});
