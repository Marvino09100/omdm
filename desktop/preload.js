// Stellt der Web-Oberfläche eine kleine, sichere Schnittstelle zur Desktop-App bereit.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('mdmDesktop', {
  isDesktop: true,
  version: '1.0.0',
  changeServer: () => ipcRenderer.send('mdm:change-server'),
  notify: (title, body) => ipcRenderer.send('mdm:notify', title, body),
  testServer: (url) => ipcRenderer.invoke('mdm:test-server', url),
  setServer: (url) => ipcRenderer.invoke('mdm:set-server', url),
});
