const { contextBridge, ipcRenderer } = require('electron');
const arg = (n) => process.argv.find((a) => a.startsWith(n))?.slice(n.length);
contextBridge.exposeInMainWorld('credDesktop', {
  server: arg('--cred-server='), version: arg('--cred-version='), platform: process.platform,
  getToken: () => ipcRenderer.invoke('token:get'), setToken: (t) => ipcRenderer.invoke('token:set', t), saveBackup: (n, d) => ipcRenderer.invoke('backup:save', n, d), googleLogin: (u) => ipcRenderer.invoke('google', u),
  onAuthCode: (cb) => { ipcRenderer.removeAllListeners('auth-code'); ipcRenderer.on('auth-code', (_e, c) => cb(c)); },
});
