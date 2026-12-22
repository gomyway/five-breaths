// Preload: the SDK's own bridge (window.__smartspectraBridge) plus a tiny,
// explicit API for this app. Bundled into one file because sandboxed
// preloads cannot require other modules.

import '@smartspectra/node-sdk/preload';
import { contextBridge, ipcRenderer } from 'electron';

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? '';

contextBridge.exposeInMainWorld('fiveBreaths', {
  mode: arg('five-breaths-mode') === 'mock' ? 'mock' : 'real',
  mockRate: Number(arg('five-breaths-mock-rate')) || 10,
  warmupSeconds: Number(arg('five-breaths-warmup')) >= 0 && arg('five-breaths-warmup') !== '' ? Number(arg('five-breaths-warmup')) : 30,
  config: () => ipcRenderer.invoke('fb:config'),
  getKey: () => ipcRenderer.invoke('fb:get-key'),
  saveKey: (key: string) => ipcRenderer.invoke('fb:save-key', key),
  forgetKey: () => ipcRenderer.invoke('fb:forget-key'),
  consent: (agreed: boolean) => ipcRenderer.invoke('fb:consent', agreed),
});
