'use strict';

/** Bridge for the setup window only. Deliberately narrower than the page one. */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dailyDashboardSetup', {
  current: () => ipcRenderer.invoke('dd:config-get'),
  save: (values) => ipcRenderer.invoke('dd:config-save', values),
  signIn: () => ipcRenderer.invoke('dd:sign-in'),
  close: () => ipcRenderer.invoke('dd:close-setup')
});
