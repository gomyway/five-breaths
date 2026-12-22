# Five Breaths

A hands-free hold timer that counts in your own breaths, not seconds.

Pick a hold (say, five breaths each side), agree to the camera, settle in, and
the ring advances one step for each real breath the camera sees. A soft chime
marks the last one. If the reading drops out (too dark, too much movement, no
face in view) the count waits and tells you why. Pulse and breathing rate are
shown small, as rough live numbers.

Built with Electron, TypeScript and the
[SmartSpectra Node.js SDK](https://smartspectra.presagetech.com/docs/nodejs)
(`@smartspectra/node-sdk`).

> For relaxation and stretching only. Five Breaths is not a medical device and
> makes no medical claim. It does not diagnose, treat or monitor any condition.

## Try it in one command (macOS, Apple silicon)

You need [Node.js](https://nodejs.org) 20 or newer and git. Paste this into Terminal:

```bash
git clone https://github.com/gomyway/five-breaths.git && cd five-breaths && npm install && npm run mock
```

That opens the app in **mock mode** (no account or key needed). `npm install`
downloads Electron and the SDK's native runtimes for every platform, so the
first run takes a few minutes.

To use your real camera, get an API key at
[physiology.presagetech.com](https://physiology.presagetech.com/auth/login), then either:

```bash
SMARTSPECTRA_API_KEY=your-key npm start
```

or run `npm start` and paste the key into the field on the first screen. A
pasted key is encrypted with Electron
[`safeStorage`](https://www.electronjs.org/docs/latest/api/safe-storage) (the
macOS Keychain) and stored in the app's user-data folder; **Forget key**
deletes it. The key is never written into this repository.

Also works on Linux x64 (glibc 2.35+, e.g. Ubuntu 22.04+) with the same commands.

## How it works

1. **Pick a hold:** 3, 5, 8 or 10 breaths, once or each side.
2. **Consent:** a plain screen says what the camera is for. Nothing asks for the
   camera before you press **Allow camera**; **Not now** goes back with the
   camera untouched.
3. **Settle:** the app waits for about three seconds of steady signal.
4. **Count:** each breath is one rise and fall of the SDK's chest-breathing
   trace (`breathing.upperTrace`). The app counts a breath at the top of each
   inhale, using its own small peak detector
   ([`src/renderer/breath-counter.ts`](src/renderer/breath-counter.ts)) that
   adapts to the trace's recent range.
5. **Waits, and says why:** the count only moves while the SDK reports
   `ValidationCode.kOk`. Any other code (no face, too dark, too bright, too much
   movement, …) pauses it with a plain reason, and the half-seen breath is
   dropped rather than guessed.
6. **Finish:** a soft chime on the last breath (a short one between sides), and
   the camera turns off. **Stop** ends the stream at any time.

## Mock mode

```bash
npm run mock
```

Mock mode is a separate start command for trying the app, demos and tests.

- The screen always shows a **SIMULATED SIGNAL** banner (and the window title says so).
- The readings are generated: a sine-wave breathing trace (10 breaths/min by
  default, `FIVE_BREATHS_MOCK_RATE=…` to change it) and a gently drifting
  pulse. They are encoded with the SDK's own `Metrics` protobuf class and
  delivered as the same `metrics` / `validationStatus` events, so they run
  through exactly the same code as live readings.
- The "camera" is Chromium's built-in fake device (a moving test pattern), not
  your webcam. No footage of any person is used anywhere in this project.
- Keys to simulate a lost signal: **F** no face, **D** too dark, **M** too much
  movement, **0** signal back.

## Consent and data handling

| What | Where it goes |
| --- | --- |
| Camera frames | Captured in the app window and passed in memory to the SmartSpectra SDK's native runtime in the app's main process. Never saved by this app. |
| Readings (trace, pulse, breathing rate) | In memory, for the current hold only. Never saved, never sent anywhere by this app. |
| Breath count | On screen only. |
| API key | From `SMARTSPECTRA_API_KEY`, or encrypted with `safeStorage` on disk if you paste it. |
| SDK telemetry | Off: the app sets `enableTelemetry: false`. |

- The app asks for the camera only after you press **Allow camera**, and the
  main process refuses any camera permission request until then. It also
  refuses microphone requests and any request not from the app's own page.
- On macOS the system camera prompt appears after the in-app consent, never before.
- **Stop**, finishing the hold, or closing the window stops every camera track.

What the SDK docs say (each point is from the named page):

- [Node.js and Electron SDK](https://smartspectra.presagetech.com/docs/nodejs):
  the SDK is a native runtime loaded into the app's process from npm; in
  Electron the renderer ships each camera frame to the main process over a
  private MessagePort.
- [SDK Telemetry & Privacy](https://smartspectra.presagetech.com/docs/telemetry-and-privacy):
  telemetry defaults to on; with `enableTelemetry` false "the SDK starts no
  telemetry session and transmits nothing", and telemetry never attaches raw
  frames or measured physiological values. When telemetry is on, its reports
  have no automatic expiry. This app turns it off and runs no readiness check.
- [Headless testing](https://github.com/Presage-Security/SmartSpectra/blob/main/nodejs/docs/headless-testing-in-ci.md):
  there is no offline mode; a measurement authenticates against the
  SmartSpectra service, so the app needs a network connection in real mode.
- [Metrics guide](https://smartspectra.presagetech.com/docs/nodejs/metrics):
  SDK metrics are for general wellness and informational purposes only and are
  not for diagnosis or treatment.

Where the docs are silent (as far as I could find), so this app makes no claim:

- Whether measurement is done wholly on this computer. The docs describe a
  local native runtime, and say telemetry never carries frames or vitals, but
  they don't say whether the measurement itself sends any frame-derived data
  to Presage's servers.
- What exactly the SDK's authentication and "other server requests" contain
  during a measurement, and how long Presage keeps them. The Telemetry &
  Privacy page says telemetry uses "the same authenticated, TLS-pinned channel
  the SDK uses for its other server requests" but does not list them.
- Whether `validationStatus` ever sends `kOk` explicitly, or only reports
  problems. If readings arrive before any status, the app treats the signal as
  valid until the SDK reports a problem.
- The units of the breathing trace, and whether it is meant for counting
  single breaths. The breath counter is this app's own heuristic built on top
  of the trace; it is not an SDK feature.

## Tests

```bash
npm test
```

This builds the app and runs a [Playwright](https://playwright.dev/docs/api/class-electron)
end-to-end test of the whole Electron app in mock mode
([`tests/app.e2e.spec.ts`](tests/app.e2e.spec.ts)) plus unit tests of the
breath counter. The e2e test checks:

- the SIMULATED SIGNAL banner is always on screen in mock mode;
- no camera permission request happens before consent (read from the main
  process's in-memory log), and declining leaves the camera off;
- a full 3-breaths-each-side hold: counting, a lost signal that pauses the
  count with its reason, recovery, the side switch, the finish;
- **Stop** ends the stream (the video track is `ended`, the preview is cleared).

With `SMARTSPECTRA_API_KEY` set, `tests/real-sdk.e2e.spec.ts` also runs the
real app and the real SDK on Chromium's test-pattern camera (frames with no
person; `--test-camera`): it checks the SDK starts and authenticates, that no
reading appears and the count stays at 0, and that Stop turns the camera off.
It writes `test-results/real-sdk-run.log` (status codes and counts only, never
the key). Without a key it is skipped.

Another test starts the real mode with no key: the SDK's native bridge loads,
the first-run key field appears, and a saved key is never stored as plain text.

On Linux run it under a virtual display: `xvfb-run -a npm test`.

`npm run smoke:sdk` runs the **real** SDK on five seconds of blank (black)
synthetic frames, with telemetry off, and checks that it starts and does not
report a valid reading. It skips when `SMARTSPECTRA_API_KEY` is not set.

[GitHub Actions](.github/workflows/ci.yml) runs install, the e2e test and the
SDK smoke on free macOS arm64 and Ubuntu runners. The smoke uses the
`SMARTSPECTRA_API_KEY` repository secret if one is set.

## Project layout

```
src/main.ts                    Electron main: window, consent-gated camera permission, key storage
src/preload.ts                 SDK bridge + a small app API
src/renderer/app.ts            screens, session, ring, status
src/renderer/breath-counter.ts breath detection on the chest trace
src/renderer/source.ts         real SDK or mock, same interface
src/renderer/mock-source.ts    SIMULATED SIGNAL generator
src/renderer/reasons.ts        plain-language reasons for SDK validation codes
scripts/sdk-smoke.mjs          real SDK on blank frames
```

## Credits

- [SmartSpectra SDK](https://github.com/Presage-Security/SmartSpectra) by
  Presage Technologies: camera-based pulse and breathing measurement. The SDK
  is under its own licence (see `node_modules/@smartspectra/node-sdk/LICENSE`);
  the app's main-process wiring follows Presage's
  [electron-quickstart](https://github.com/Presage-Security/SmartSpectra/tree/main/nodejs/samples/electron-quickstart).
- [Electron](https://www.electronjs.org/), [Playwright](https://playwright.dev/),
  [esbuild](https://esbuild.github.io/), [TypeScript](https://www.typescriptlang.org/).
- Built by Leo Tang with an AI coding assistant (Claude), which wrote most of
  the code, tests and docs.

## Licence

The Five Breaths code is [MIT](LICENSE). The SmartSpectra SDK it depends on is
licensed separately by Presage Technologies.
