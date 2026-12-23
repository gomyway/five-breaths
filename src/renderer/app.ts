// Five Breaths renderer: pick a hold, consent, then count real breaths.

import { decodeMetrics } from '@smartspectra/node-sdk/messages';
import type { TraceSample } from './breath-counter';
import { chime } from './chime';
import { HoldGate } from './hold-gate';
import { MockSource } from './mock-source';
import { createSource, type VitalsSource } from './source';
import { errorFor } from './reasons';

interface Bridge {
  mode: 'real' | 'mock';
  mockRate: number;
  warmupSeconds: number;
  config(): Promise<{ mode: string; keySource: string; canStoreKey: boolean; platform: string }>;
  getKey(): Promise<string>;
  saveKey(key: string): Promise<{ ok: boolean; stored: boolean }>;
  forgetKey(): Promise<boolean>;
  consent(agreed: boolean): Promise<boolean>;
}
const bridge = (window as any).fiveBreaths as Bridge;
const MOCK = bridge.mode === 'mock';

const SWITCH_SECONDS = 5;
const clock = () => performance.now() / 1000;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const screens = ['home', 'consent', 'hold', 'done'] as const;
type Screen = (typeof screens)[number];

function show(screen: Screen): void {
  for (const s of screens) $(`screen-${s}`).hidden = s !== screen;
  document.body.dataset.screen = screen;
}

// ---- hold settings -------------------------------------------------------
let target = 5;
let sides = 2;
function wireChoices(id: string, set: (v: number) => void): void {
  const box = $(id);
  box.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest('button');
    if (!btn) return;
    box.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
    set(Number(btn.dataset.value));
  });
}
wireChoices('breaths', (v) => (target = v));
wireChoices('sides', (v) => (sides = v));

// ---- API key (real mode only) -------------------------------------------
async function refreshKeyUi(): Promise<void> {
  if (MOCK) return;
  const cfg = await bridge.config();
  const has = cfg.keySource !== 'none';
  $('key-box').hidden = has;
  const status = $('key-status');
  status.hidden = !has;
  if (cfg.keySource === 'env') status.textContent = 'Using the API key from SMARTSPECTRA_API_KEY.';
  if (cfg.keySource === 'session') status.textContent = 'Using the key you typed (kept for this run only: no OS keychain found).';
  if (cfg.keySource === 'stored') {
    status.innerHTML = 'Using your saved API key. ';
    const forget = document.createElement('button');
    forget.textContent = 'Forget key';
    forget.className = 'link';
    forget.onclick = async () => { await bridge.forgetKey(); void refreshKeyUi(); };
    status.append(forget);
  }
  if (!cfg.canStoreKey) $('key-note').textContent = 'No OS keychain available, so the key is kept in memory for this run only. Or start the app with SMARTSPECTRA_API_KEY set.';
}
$('key-save').addEventListener('click', async () => {
  const input = $<HTMLInputElement>('key-input');
  const res = await bridge.saveKey(input.value);
  input.value = '';
  $('home-note').textContent = res.ok ? '' : 'That key looks empty.';
  void refreshKeyUi();
});

// ---- ring ----------------------------------------------------------------
function drawRing(n: number, done: number): void {
  const svg = $('ring');
  const r = 88, cx = 100, cy = 100, gap = n > 1 ? 0.12 : 0;
  let html = '';
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * 2 * Math.PI - Math.PI / 2 + gap / 2;
    const a1 = ((i + 1) / n) * 2 * Math.PI - Math.PI / 2 - gap / 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (a: number) => `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
    const d = n === 1 ? `M ${p(a0)} A ${r} ${r} 0 1 1 ${p(a0 + 2 * Math.PI - 0.001)}` : `M ${p(a0)} A ${r} ${r} 0 ${large} 1 ${p(a1)}`;
    html += `<path class="seg${i < done ? ' done' : ''}" d="${d}"/>`;
  }
  svg.innerHTML = html;
  $('count').textContent = String(done);
  $('of').textContent = `of ${n}`;
  document.body.dataset.count = String(done);
}

// ---- session -------------------------------------------------------------
interface Session {
  source: VitalsSource;
  stream: MediaStream | null;
  gate: HoldGate;
  side: number;
  count: number;
  ticker: ReturnType<typeof setInterval>;
  ended: boolean;
}
let current: Session | null = null;

function tsSeconds(ts: unknown): number {
  if (typeof ts === 'number') return ts / 1e6;
  if (ts && typeof (ts as any).toNumber === 'function') return (ts as any).toNumber() / 1e6;
  return Number(ts) / 1e6;
}

function setStatus(text: string, signal: 'ok' | 'waiting' | 'settling' | 'switch'): void {
  $('status').textContent = text;
  document.body.dataset.signal = signal;
}

function sideLabel(s: Session): string {
  return sides > 1 ? `side ${s.side} of ${sides}` : '';
}

function updateStatus(s: Session): void {
  const v = s.gate.view(clock());
  document.body.dataset.gate = v.state;
  if (v.state === 'paused') return setStatus(v.reason, v.reason.startsWith('Switch') ? 'switch' : 'waiting');
  if (v.state === 'warming') return setStatus(`${v.reason} Breathe normally.${v.secondsLeft < s.gate.warmup ? ` (${Math.ceil(v.secondsLeft)} s)` : ''}`, 'settling');
  if (v.state === 'resuming') return setStatus(v.reason, 'settling');
  setStatus(s.count === 0 ? 'Counting. Breathe naturally.' : 'Breathe naturally.', 'ok');
}

function onBreath(s: Session): void {
  s.count++;
  drawRing(target, s.count);
  if (s.count < target) return;
  if (s.side < sides) {
    chime(false);
    s.side++;
    s.count = 0;
    s.gate.hold(clock(), SWITCH_SECONDS, 'Switch sides. Counting resumes in a moment.');
    setTimeout(() => { if (current === s && !s.ended) { drawRing(target, 0); $('side').textContent = sideLabel(s); } }, 900);
    return;
  }
  chime(true);
  void endSession(`${target} breath${target > 1 ? 's' : ''}${sides > 1 ? ' each side' : ''}. Done.`, 'Camera off.');
}

async function beginSession(): Promise<void> {
  show('hold');
  drawRing(target, 0);
  setStatus('Starting camera…', 'settling');

  const apiKey = MOCK ? '' : await bridge.getKey();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      audio: false,
    });
  } catch (err) {
    show('home');
    $('home-note').textContent = `Camera not available (${(err as Error).name}). Nothing was recorded.`;
    return;
  }
  document.body.dataset.camera = 'on';
  $<HTMLVideoElement>('preview').srcObject = stream;

  const source = createSource(bridge.mode, apiKey, bridge.mockRate);
  const s: Session = {
    source, stream, gate: new HoldGate({ warmupSeconds: bridge.warmupSeconds }), side: 1, count: 0, ended: false,
    ticker: setInterval(() => current && updateStatus(current), 250),
  };
  current = s;
  $('side').textContent = sideLabel(s);
  if (MOCK) (window as any).fiveBreathsMock = source as MockSource;

  // Event log for diagnosis: status codes and counts only, never reading values.
  let packets = 0;
  const log = (...a: unknown[]) => console.info('[five-breaths]', ...a);
  // kError (5) means the SDK has stopped measuring, even after an error it marks
  // retryable (e.g. 14, frame rate too low): end the session and say why.
  let lastError: { code: number; message: string } | null = null;
  source.on('processingStatus', (st) => {
    log('processingStatus', st);
    if (st === 5 && !s.ended) {
      const why = lastError ? errorFor(lastError.code, lastError.message) : 'The SDK stopped measuring.';
      void endSession('Stopped.', `${why} Camera off.`);
    }
  });
  // (the SDK keeps one listener per event, so logging lives inside the handlers below)

  let lastCode: number | null = null;
  source.on('validationStatus', (code) => {
    if (code !== lastCode) log('validationStatus', code);
    lastCode = code;
    s.gate.status(code, clock());
    updateStatus(s);
  });
  source.on('metrics', (buf) => {
    if (s.ended) return;
    if (++packets % 50 === 1) log('metrics packets', packets, 'count', s.count, 'gate', s.gate.view(clock()).state, 'no-sample wait s', s.gate.staleSeconds().toFixed(2));
    const m = decodeMetrics(buf) as any;
    // Only the chest trace is requested and read; its `stable` flag is not used.
    const trace: TraceSample[] = (m.breathing?.upperTrace ?? []).map((x: any) => ({ t: tsSeconds(x.timestamp), v: x.value }));
    if (!trace.length) return;
    const n = s.gate.samples(trace, clock());
    for (let i = 0; i < n && !s.ended && s.side <= sides; i++) onBreath(s);
    updateStatus(s);
  });
  source.on('error', (code, message, retryable) => {
    log('error', code, message, 'retryable', retryable);
    lastError = { code, message };
    if (s.ended) return;
    if (!retryable) void endSession('Stopped.', `${errorFor(code, message)} Camera off.`);
    else setStatus(`Paused: ${message}`, 'waiting');
  });

  try {
    source.useMediaStream(stream);
    await source.start();
  } catch (err) {
    await endSession('Could not start.', `${errorFor((err as any)?.code, (err as Error).message)} Camera off.`);
  }
}

async function endSession(title: string, note: string): Promise<void> {
  const s = current;
  if (!s || s.ended) return;
  s.ended = true;
  current = null;
  clearInterval(s.ticker);
  try { await s.source.stop(); } catch { /* already stopped */ }
  try { s.source.destroy(); } catch { /* already gone */ }
  s.stream?.getTracks().forEach((t) => t.stop());
  const video = $<HTMLVideoElement>('preview');
  video.srcObject = null;
  const allEnded = s.stream?.getTracks().every((t) => t.readyState === 'ended') ?? true;
  s.stream = null;
  delete (window as any).fiveBreathsMock;
  document.body.dataset.camera = allEnded ? 'off' : 'on';
  document.body.dataset.signal = '';
  $('done-title').textContent = title;
  $('done-note').textContent = note;
  show('done');
}

// ---- buttons -------------------------------------------------------------
$('begin').addEventListener('click', async () => {
  $('home-note').textContent = '';
  if (!MOCK && (await bridge.config()).keySource === 'none') {
    $('home-note').textContent = 'Add your SmartSpectra API key first.';
    return;
  }
  show('consent'); // nothing touches the camera before this screen is answered
});
$('consent-yes').addEventListener('click', async () => {
  const allowed = await bridge.consent(true);
  if (!allowed) {
    show('home');
    $('home-note').textContent = 'Camera access is off for this app in System Settings › Privacy & Security › Camera.';
    return;
  }
  void beginSession();
});
$('consent-no').addEventListener('click', async () => {
  await bridge.consent(false);
  show('home');
  $('home-note').textContent = 'No problem. The camera was not used.';
});
$('stop').addEventListener('click', () => {
  const s = current;
  void endSession('Stopped.', s ? `Stopped at ${s.count} of ${target}. Camera off.` : 'Camera off.');
});
$('again').addEventListener('click', () => show('consent'));
$('home').addEventListener('click', () => { $('home-note').textContent = ''; show('home'); });

// ---- mock mode -----------------------------------------------------------
if (MOCK) {
  $('sim-banner').hidden = false;
  $('consent-sim').hidden = false;
  if (bridge.warmupSeconds < 30) $('sim-banner').textContent += ` · warm-up shortened to ${bridge.warmupSeconds} s`;
  const keys: Record<string, number | null> = { f: 1, d: 5, m: 12, '0': null };
  window.addEventListener('keydown', (e) => {
    const mock = (window as any).fiveBreathsMock as MockSource | undefined;
    const key = e.key.toLowerCase();
    if (key === 's') return mock?.spike();
    if (key === 'g') return mock?.gap(2);
    const code = keys[key];
    if (code !== undefined) mock?.force(code);
  });
}

show('home');
void refreshKeyUi();
