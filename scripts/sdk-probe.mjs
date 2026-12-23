// Evidence probe: feeds N seconds of blank (all-black) synthetic 640x480 frames, no person,
// through the real SmartSpectra SDK and logs every event with its time. Never prints the key:
// any occurrence of it in an SDK message is replaced by [KEY]. Usage:
//   node scripts/sdk-probe.mjs <label> [seconds]   (key from SMARTSPECTRA_API_KEY)
import { SmartSpectraSDK, FrameTransform, PixelFormat, MetricType, ProcessingStatus, ValidationCode, SmartSpectraErrorCode } from '@smartspectra/node-sdk';

const label = process.argv[2] ?? 'probe';
const seconds = Number(process.argv[3] ?? 8);
const apiKey = process.env.SMARTSPECTRA_API_KEY?.trim() ?? '';
const scrub = (s) => (apiKey ? String(s).split(apiKey).join('[KEY]') : String(s));
const inv = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));
const PS = inv(ProcessingStatus), VC = inv(ValidationCode), EC = inv(SmartSpectraErrorCode);
const t0 = Date.now();
const log = (l) => console.log(`${((Date.now() - t0) / 1000).toFixed(3)}s ${label} ${scrub(l)}`);
log(`key ${apiKey ? 'set (' + apiKey.length + ' chars, value not logged)' : 'missing'}; frames: all-black 640x480 RGB, no person; ${seconds}s @30fps; CHEST_BREATHING; telemetry off`);

let sdk;
try {
  sdk = new SmartSpectraSDK({ apiKey, requestedMetrics: [MetricType.CHEST_BREATHING], enableTelemetry: false });
} catch (e) { log(`constructor threw code=${e.code} ${EC[e.code] ?? ''} message=${e.message}`); process.exit(0); }
let lastV = null, vCount = 0, frames = 0, sent = 0;
sdk.on('processingStatus', (s) => log(`processingStatus ${s} ${PS[s] ?? ''}`));
sdk.on('validationStatus', (c, ts, hint) => { vCount++; if (c !== lastV) { log(`validationStatus ${c} ${VC[c] ?? ''} hint="${hint}"`); lastV = c; } });
sdk.on('metrics', (buf, ts) => log(`metrics packet bytes=${buf.length} ts=${ts}`));
sdk.on('error', (code, msg, retryable) => log(`error ${code} ${EC[code] ?? ''} retryable=${retryable} message="${msg}"`));
sdk.on('frameSentThrough', (ok) => { if (ok) sent++; });
const W = 640, H = 480, frame = Buffer.alloc(W * H * 3);
try {
  sdk.useCustomInput(FrameTransform.kNone);
  await sdk.start();
  log('start() resolved');
} catch (e) { log(`start() threw code=${e.code} ${EC[e.code] ?? ''} message=${e.message}`); }
const base = BigInt(Date.now()) * 1000n;
for (let i = 0; i < seconds * 30; i++) {
  try { sdk.sendFrame(frame, W, H, W * 3, PixelFormat.kRGB, Number(base + BigInt(Math.round(i * 33333)))); frames++; }
  catch (e) { log(`sendFrame threw code=${e.code} ${EC[e.code] ?? ''} message=${e.message}`); break; }
  await new Promise((r) => setTimeout(r, 33));
}
try { await sdk.stopAsync(); log('stopAsync() resolved'); } catch (e) { log(`stopAsync threw ${e.code} ${e.message}`); }
try { await sdk.destroy(); } catch {}
log(`summary frames_sent=${frames} frames_sent_through=${sent} validation_events=${vCount} metrics_packets=see above`);
