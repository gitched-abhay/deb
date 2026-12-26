const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api = {
  getState: () => ipcRenderer.invoke('telemetry:get-state'),
  onSnapshot: (callback) => subscribe('telemetry:snapshot', callback),
  onStatus: (callback) => subscribe('telemetry:status', callback),
  onAlerts: (callback) => subscribe('alerts:update', callback),
  endProcess: (pid) => ipcRenderer.invoke('action:end-process', { pid }),
  showInFolder: (pid) => ipcRenderer.invoke('action:show-in-folder', { pid }),
  copyText: (text) => ipcRenderer.invoke('clipboard:write', { text }),
  getInventory: (kind, options) =>
    ipcRenderer.invoke('inventory:get', { kind, force: Boolean(options && options.force) }),
  inspectProcess: (pid) => ipcRenderer.invoke('process:inspect', { pid }),
  setStartup: (entry) => ipcRenderer.invoke('startup:set', entry),
  getHistory: (range) => ipcRenderer.invoke('history:get', { range }),
  listAlerts: (limit) => ipcRenderer.invoke('history:alerts', { limit }),
  listActions: (limit) => ipcRenderer.invoke('history:actions', { limit }),
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  exportHistory: (format) => ipcRenderer.invoke('history:export', { format }),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  openDataFolder: () => ipcRenderer.invoke('app:open-data-folder'),
};

contextBridge.exposeInMainWorld('void', api);
// Older smoke scripts and tests look for window.deb. Keep both names on the same bridge.
contextBridge.exposeInMainWorld('deb', api);
