const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pdfc', {
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (s) => ipcRenderer.invoke('save-settings', s),
  compressPdf: (params) => ipcRenderer.invoke('compress-pdf', params),
  saveToDestination: (params) => ipcRenderer.invoke('save-to-destination', params),
  openFolderPicker: () => ipcRenderer.invoke('open-folder-picker'),
  openFilePicker: () => ipcRenderer.invoke('open-file-picker'),
  installSendTo: () => ipcRenderer.invoke('install-send-to'),
  uninstallSendTo: () => ipcRenderer.invoke('uninstall-send-to'),
  sendToStatus: () => ipcRenderer.invoke('send-to-status'),
  setAutoStart: (enable) => ipcRenderer.invoke('set-auto-start', enable),
  autoStartStatus: () => ipcRenderer.invoke('auto-start-status'),
  onShortcutTriggered: (cb) => ipcRenderer.on('shortcut-triggered', cb),
  onFileSelected: (cb) => ipcRenderer.on('file-selected', (_e, p) => cb(p)),
});
