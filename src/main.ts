// Five Breaths: Electron main process.
//
// - Real mode (`npm start`) loads the SmartSpectra main-process bridge.
// - Mock mode (`npm run mock`) never loads the SDK's native runtime; the
//   renderer feeds SIMULATED SIGNAL metrics through the same code path and
//   Chromium's built-in fake camera (a test pattern, no person) stands in
//   for the webcam.
// - The camera permission is refused until the user has agreed on the
//   in-app consent screen. Every request is logged in memory so the
//   end-to-end test can prove none happened before consent.

import path from 'node:path';
import fs from 'node:fs';
import { app, BrowserWindow, ipcMain, safeStorage, session, systemPreferences } from 'electron';

const MOCK = process.argv.includes('--mock');
// The 30 s warm-up can be shortened for the automated mock test only; the
// real app always waits 30 s (see hold-gate.ts).
const WARMUP = MOCK && Number(process.env.FIVE_BREATHS_MOCK_WARMUP) >= 0 && process.env.FIVE_BREATHS_MOCK_WARMUP ? Number(process.env.FIVE_BREATHS_MOCK_WARMUP) : 30;
const MOCK_RATE = Number(process.env.FIVE_BREATHS_MOCK_RATE) > 0 ? Number(process.env.FIVE_BREATHS_MOCK_RATE) : 10;

// --test-camera (real mode only, for the real-SDK test): use the same synthetic camera
// so the real SDK can be exercised on frames that contain no person.
const TEST_CAMERA = !MOCK && process.argv.includes('--test-camera');
if (MOCK || TEST_CAMERA) {
  // Chromium's synthetic camera: a moving test pattern, never footage of a person.
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
}
if (process.env.FIVE_BREATHS_USER_DATA) app.setPath('userData', process.env.FIVE_BREATHS_USER_DATA);

interface PermissionEvent { permission: string; mediaTypes: string[]; granted: boolean; consent: boolean; at: number }
const permissionLog: PermissionEvent[] = [];
(globalThis as any).__fiveBreathsPermissionLog = permissionLog;

let consentGiven = false;
let sessionKey: string | null = null; // key typed this run when safeStorage is unavailable
const keyFile = () => path.join(app.getPath('userData'), 'smartspectra-key.bin');

// On Linux without a keyring, safeStorage falls back to a fixed key ("basic_text");
// treat that as no secure storage and keep a typed key in memory only.
function canEncrypt(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false;
  return process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text';
}

function storedKey(): string | null {
  try {
    if (!canEncrypt() || !fs.existsSync(keyFile())) return null;
    return safeStorage.decryptString(fs.readFileSync(keyFile()));
  } catch {
    return null;
  }
}

function resolveKey(): { key: string | null; source: 'env' | 'stored' | 'session' | 'none' } {
  const env = process.env.SMARTSPECTRA_API_KEY?.trim();
  if (env) return { key: env, source: 'env' };
  const stored = storedKey();
  if (stored) return { key: stored, source: 'stored' };
  if (sessionKey) return { key: sessionKey, source: 'session' };
  return { key: null, source: 'none' };
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 900,
    height: 720,
    minWidth: 640,
    minHeight: 600,
    backgroundColor: '#0f1416',
    title: MOCK ? 'Five Breaths (SIMULATED SIGNAL)' : 'Five Breaths',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      additionalArguments: [`--five-breaths-mode=${MOCK ? 'mock' : 'real'}`, `--five-breaths-mock-rate=${MOCK_RATE}`, `--five-breaths-warmup=${WARMUP}`],
    },
  });
  if (!MOCK) {
    // Loaded only in real mode: this is what pulls in the native runtime.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main');
    bindSmartSpectraIpc(win);
  }
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.removeMenu();
  win.loadFile(path.join(__dirname, '..', 'index.html'));
}

app.whenReady().then(() => {
  // Grant only the camera (no microphone), only to our own page, and only
  // after the in-app consent. Every request is logged for the e2e test.
  session.defaultSession.setPermissionRequestHandler((contents, permission, respond, details) => {
    const info = details as { requestingUrl?: string; mediaTypes?: string[] };
    const from = info.requestingUrl ?? contents?.getURL() ?? '';
    const mediaTypes = info.mediaTypes ?? [];
    const wantsVideo = mediaTypes.includes('video');
    const wantsOther = mediaTypes.some((m) => m !== 'video');
    const ourPage = from.startsWith('file://');
    const granted = consentGiven && ourPage && permission === 'media' && wantsVideo && !wantsOther;
    permissionLog.push({ permission, mediaTypes, granted, consent: consentGiven, at: Date.now() });
    respond(granted);
  });

  ipcMain.handle('fb:config', () => {
    const { source } = resolveKey();
    return {
      mode: MOCK ? 'mock' : 'real',
      keySource: MOCK ? 'mock' : source,
      canStoreKey: canEncrypt(),
      platform: process.platform,
    };
  });
  ipcMain.handle('fb:get-key', () => (MOCK ? '' : resolveKey().key ?? ''));
  ipcMain.handle('fb:save-key', (_e, key: unknown) => {
    if (typeof key !== 'string' || !key.trim()) return { ok: false, stored: false };
    const k = key.trim();
    if (canEncrypt()) {
      fs.mkdirSync(app.getPath('userData'), { recursive: true });
      fs.writeFileSync(keyFile(), safeStorage.encryptString(k), { mode: 0o600 });
      return { ok: true, stored: true };
    }
    sessionKey = k; // no OS keychain: keep it for this run only
    return { ok: true, stored: false };
  });
  ipcMain.handle('fb:forget-key', () => {
    sessionKey = null;
    try { fs.rmSync(keyFile(), { force: true }); } catch { /* nothing stored */ }
    return true;
  });
  ipcMain.handle('fb:consent', async (_e, agreed: unknown) => {
    consentGiven = agreed === true;
    if (consentGiven && !MOCK && !TEST_CAMERA && process.platform === 'darwin') {
      // macOS asks for camera access here, only after the in-app consent.
      return systemPreferences.askForMediaAccess('camera');
    }
    return consentGiven;
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => app.quit());
