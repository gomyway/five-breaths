// Real-SDK smoke test with blank synthetic frames (no person, no footage).
//
// Feeds 5 s of black 640x480 frames through the real SmartSpectra runtime
// with telemetry off, and checks that the SDK authenticates, starts, and
// reports that it sees no face (so the app's "count waits" path is real).
// Skips (exit 0) when SMARTSPECTRA_API_KEY is not set.
import { SmartSpectraSDK, FrameTransform, PixelFormat, ProcessingStatus, ValidationCode, breathingMetrics, MetricType } from '@smartspectra/node-sdk';

const apiKey = process.env.SMARTSPECTRA_API_KEY?.trim();
if (!apiKey) {
  console.log('SKIP: SMARTSPECTRA_API_KEY not set; real-SDK smoke not run.');
  process.exit(0);
}

const sdk = new SmartSpectraSDK({ apiKey, requestedMetrics: [...breathingMetrics, MetricType.PULSE_RATE], enableTelemetry: false });
const codes = new Set();
const statuses = new Set();
const errors = [];
sdk.on('validationStatus', (code) => codes.add(code));
sdk.on('processingStatus', (s) => statuses.add(s));
sdk.on('error', (code, message, retryable) => errors.push({ code, message, retryable }));

const W = 640, H = 480;
const frame = Buffer.alloc(W * H * 3); // all black
sdk.useCustomInput(FrameTransform.kNone);
await sdk.start();
const t0 = process.hrtime.bigint() / 1000n;
for (let i = 0; i < 150; i++) {
  sdk.sendFrame(frame, W, H, W * 3, PixelFormat.kRGB, Number(t0 + BigInt(Math.round(i * 33333))));
  await new Promise((r) => setTimeout(r, 33));
}
await sdk.stopAsync();
await sdk.destroy();

const names = Object.fromEntries(Object.entries(ValidationCode).map(([k, v]) => [v, k]));
console.log('processing statuses:', [...statuses].join(','), 'validation codes:', [...codes].map((c) => names[c] ?? c).join(','));
const fatal = errors.filter((e) => !e.retryable);
if (fatal.length) {
  console.error('FAIL: SDK errors', fatal);
  process.exit(1);
}
if (!statuses.has(ProcessingStatus.kRunning)) {
  console.error('FAIL: SDK never reached Running');
  process.exit(1);
}
if (codes.has(ValidationCode.kOk)) {
  console.error('FAIL: blank frames were reported as a valid reading');
  process.exit(1);
}
console.log('OK: real SDK ran on blank frames and gave no valid reading, as expected.');
