# Five Breaths

A hands-free hold timer that counts the breaths you actually take.

Pick a hold (say, five breaths each side), agree to the camera, settle in, and
the ring advances one step for each breath the camera sees. A soft chime marks
the last one. If the reading drops out (too dark, too much movement, a sudden
shoulder turn, no reading at all) the count waits and tells you why.

It is for **seated or standing holds facing the camera**, with your shoulders
and upper chest in view: a seated twist, a neck or shoulder stretch, a standing
side bend. Lying down or turning away from the camera will not work.

Other hold timers count in seconds, and at least one app counts breaths at a
preset pace (a breath every few seconds). Five Breaths counts the breaths you
actually take, so a slow, relaxed breath simply takes longer.

Built with Electron, TypeScript and Presage's SmartSpectra Node.js SDK
(`@smartspectra/node-sdk`).

> For relaxation and stretching only. Five Breaths is not a medical device and
> makes no medical claim. It does not diagnose, treat or monitor any condition.

## Try it in one command (macOS, Apple silicon)

You need [Node.js](https://nodejs.org) 20 or newer and git. Paste this into Terminal:

```bash
git clone https://github.com/gomyway/five-breaths.git && cd five-breaths && npm install && npm run mock
```

That opens the app in **mock mode** (no account or key needed, and the SDK is not loaded). `npm install`
downloads Electron and the SDK's native runtimes for every platform, so the
first run takes a few minutes.

On Linux, if Electron stops with "The SUID sandbox helper binary was found, but
is not configured correctly", start it with `npm run mock -- --no-sandbox`
(and under `xvfb-run -a` if there is no display).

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
2. **Consent:** before any camera request, a screen says what the app does and
   what Presage says its SDK sends (see [Data and privacy](#data-and-privacy)).
   **Not now** goes back with the camera untouched.
3. **Warm up (30 s):** Presage's
   [measurement-quality guide](https://presagetech.com/docs/smartspectra-sdk/measurement-quality) says the breathing
   waveforms need a 30-second analysis window before they are meaningful, so
   nothing counts in the first 30 seconds of trace. The screen shows the
   countdown.
4. **Count:** the app asks the SDK for one metric, `MetricType.CHEST_BREATHING`,
   and reads the chest trace (`breathing.upperTrace`). It counts a breath at
   the top of each inhale with its own small peak detector
   ([`breath-counter.ts`](src/renderer/breath-counter.ts)) that adapts to the
   trace's recent range. It does not use the per-sample `stable` flag.
5. **Waits, and says why** ([`hold-gate.ts`](src/renderer/hold-gate.ts)):
   the count pauses on any SDK validation status other than `kOk` (no face,
   too dark, too much movement, …), when no trace samples arrive for longer than usual (3x the recent gap between
   packets, at least 1 second; the SDK docs do not say how often packets come),
   and when the trace jumps far more than a breath does (2.5 times the recent
   breath range within 0.3 s, as when you turn your shoulders or lean in). A
   breath is only released 0.5 s after it is seen, so the start of a jump is
   never counted as an exhale. When the signal returns, the app skips about
   3 seconds before counting again, so a half-seen breath is dropped rather
   than guessed.
6. **Finish:** a soft chime on the last breath (a short one between sides,
   then a 5-second pause to switch), and the camera turns off. **Stop** ends
   the stream at any time.

## Mock mode

```bash
npm run mock
```

Mock mode is a separate start command for trying the app, demos and tests.
The SDK is not loaded, so nothing is sent to Presage.

- The screen always shows a **SIMULATED SIGNAL** banner (and the window title says so).
- The chest trace is generated: a sine wave (10 breaths/min by default,
  `FIVE_BREATHS_MOCK_RATE=…` to change it), encoded with the SDK's own
  `Metrics` protobuf class and delivered as the same `metrics` /
  `validationStatus` events, so it runs through the same code as live readings.
- The "camera" is Chromium's built-in fake device (a moving test pattern), not
  your webcam. No footage of any person is used anywhere in this project.
- Keys: **F** no face, **D** too dark, **M** too much movement, **0** signal
  back, **S** a shoulder-turn spike, **G** a 2-second dropout.
- The automated test shortens the warm-up with `FIVE_BREATHS_MOCK_WARMUP`
  (mock mode only; the banner then says so). The real app always waits 30 s.

## Data and privacy

**What this app does.** It saves no camera frames or readings to disk, keeps
no history and sends nothing anywhere itself. The camera is asked for only
after you press **Allow camera** (the main process refuses any camera request
before that, and any microphone request at all), and every camera track stops
when the hold ends, you press **Stop** or close the window. The API key comes
from `SMARTSPECTRA_API_KEY`, or is stored encrypted with `safeStorage` if you
paste it.

**What Presage says its SDK does.** The SDK runs inside this app and talks to
Presage's servers; this app cannot see or change what it sends. Each point is
from the page named:

| Statement | Source |
| --- | --- |
| Camera images and video are processed on the device and not sent to Presage; facial landmarks and color values derived from them are computed on the device and not sent either. | [SDK Privacy Policy](https://presagetech.com/legal/privacy-policy) 3.1 |
| During each SDK session the SDK **automatically sends Presage the user's derived measurements, such as heart rate, breathing rate and heart rate variability**, with session identifiers and request metadata, so Presage can generate AI Insights. Presage stores the requests and responses. | SDK Privacy Policy 4.2 |
| Presage generates Insights with **Anthropic, PBC**, and sends Anthropic those measurements and any prompt text. | SDK Privacy Policy 7.1 |
| Insights are generated automatically during SDK sessions and **cannot currently be turned off by developers or end users**. | SDK Privacy Policy 7.4 |
| Insights requests and responses are kept while the developer's account is active and deleted within 60 days after it closes. | SDK Privacy Policy 10.1(b) |
| The SDK also sends app credentials, an app attestation token, hashed device identifiers and the SDK version; Presage's servers receive the IP address of each request. | SDK Privacy Policy 4.3 |
| The SDK sends usage records (session and batch identifiers, start and end times, counts of measurements produced). Turning telemetry off does not turn off authentication, model delivery or Insights. | SDK Privacy Policy 4.4 |
| `enableTelemetry: false` (which this app sets) stops SDK telemetry: session summaries and readiness reports. | [SDK Telemetry & Privacy](https://presagetech.com/docs/smartspectra-sdk/telemetry-and-privacy) |
| Apps must tell each user that the SDK sends measurements to Presage, which uses its AI provider for Insights. | [Terms of Service](https://presagetech.com/legal/terms-of-service) 30.1(b) |

**Where the pages are silent or disagree:**

- **Chest trace only.** This app requests only `CHEST_BREATHING`. None of the
  pages ([LLM Insights](https://presagetech.com/docs/smartspectra-sdk/llm-insights),
  [Telemetry & Privacy](https://presagetech.com/docs/smartspectra-sdk/telemetry-and-privacy),
  [Node.js metrics](https://presagetech.com/docs/smartspectra-sdk/nodejs/metrics)) says whether anything is sent to
  Presage or Anthropic when only the chest trace is requested. The LLM Insights
  page says the automatic sends start when pulse rate, breathing rate or HRV
  first has a stable reading and need breathing and cardio metrics active;
  Privacy Policy 4.2 says measurements are sent during each SDK session. So we
  do not claim that nothing is sent: assume your breathing data may be.
- **"Transmits nothing".** The Telemetry & Privacy page says that with
  telemetry disabled "the SDK starts no telemetry session and transmits
  nothing". Privacy Policy 4.4 says turning telemetry off does not turn off
  authentication, model delivery or Insights. We read the docs sentence as
  being about telemetry only.
- **Retention of telemetry.** The Telemetry & Privacy page says readiness
  reports have no automatic expiration; Privacy Policy 10.1(c) says usage
  records and telemetry are kept up to 365 days.
- Whether `validationStatus` ever sends `kOk` on its own is not documented. If
  trace samples arrive before any status, the app treats the signal as valid
  until the SDK reports a problem.
- The units of the chest trace, and whether it is meant for counting single
  breaths. The breath counter is this app's own heuristic, not an SDK feature.

## Tests

```bash
npm test
```

On Linux run it under a virtual display: `xvfb-run -a npm test`.

- [`tests/hold-gate.spec.ts`](tests/hold-gate.spec.ts): synthetic chest traces
  (no person, no SDK): nothing counts during the 30 s warm-up; a bad status, a
  1-second dropout and shoulder-turn spikes (turn and back, turn that stays, a
  quick twitch, leaning back) all pause the count with a reason, nothing counts
  during the spike or the ~3 s skip after it, and a spike never adds a breath;
  slow drift and a deep sigh do not trigger a pause; packets 1.5 s apart never
  pause and still count one step per breath, while a 6 s dropout still pauses.
- [`tests/breath-counter.spec.ts`](tests/breath-counter.spec.ts): the peak
  detector across rates, flat signals, drift, changing depth and irregular pace.
- [`tests/app.e2e.spec.ts`](tests/app.e2e.spec.ts): the whole Electron app in
  mock mode with [Playwright](https://playwright.dev/docs/api/class-electron):
  the SIMULATED SIGNAL banner, the consent screen's text, no camera request
  before consent, a full 3-breaths-each-side hold with a lost signal and the
  skip after it, a spike and a dropout, **Stop** ending the stream, and clear
  messages (camera off) when the SDK reports a used-up allowance (error 4) or
  stops on its own (error 14 then `kError`); these errors are simulated.
- [`tests/real-mode.e2e.spec.ts`](tests/real-mode.e2e.spec.ts): real mode with
  no key: the SDK's native bridge loads, the key field appears, a saved key is
  never stored as plain text, and the real consent screen shows the notice.
- With `SMARTSPECTRA_API_KEY` set, [`tests/real-sdk.e2e.spec.ts`](tests/real-sdk.e2e.spec.ts)
  runs the real app and SDK on Chromium's test-pattern camera (no person), and
  the app with a deliberately wrong key (it must say the key was not accepted);
  `npm run smoke:sdk` and `node scripts/sdk-probe.mjs <label> [seconds]` run
  the SDK on blank frames and log every event (never the key). All skip or are
  run by hand without a key; CI runs without one.

[GitHub Actions](.github/workflows/ci.yml) runs the tests in mock mode on
macOS arm64 and Ubuntu runners, with no API key.

## Project layout

```
src/main.ts                    Electron main: window, consent-gated camera permission, key storage
src/preload.ts                 SDK bridge + a small app API
src/renderer/app.ts            screens, session, ring, status
src/renderer/breath-counter.ts breath detection on the chest trace
src/renderer/hold-gate.ts      warm-up, pauses, jump detection, the skip after a pause
src/renderer/source.ts         real SDK or mock, same interface
src/renderer/mock-source.ts    SIMULATED SIGNAL generator
src/renderer/reasons.ts        plain-language reasons for SDK validation and error codes
scripts/sdk-smoke.mjs          real SDK on blank frames
scripts/sdk-probe.mjs          real SDK on blank frames, logs every event (evidence runs)
```

## Credits

- **SmartSpectra SDK** (`@smartspectra/node-sdk`) by Presage Technologies
  ([docs](https://presagetech.com/docs/smartspectra-sdk), [source and samples](https://github.com/Presage-Security/SmartSpectra)):
  the camera measurement and the chest-breathing trace. Proprietary, used under
  [Presage's Terms of Service](https://presagetech.com/legal/terms-of-service).
- Presage's **Electron quickstart** sample showed how to wire the SDK into an
  Electron app (the main-process bridge and preload). It is proprietary too,
  and no code from it is copied here: this app calls the SDK's public API
  (`bindSmartSpectraIpc`, the preload import, `SmartSpectraSDK`) in its own code.
- [Electron](https://www.electronjs.org/), [Playwright](https://playwright.dev/),
  [esbuild](https://esbuild.github.io/), [TypeScript](https://www.typescriptlang.org/).
- Written with an AI coding assistant (Claude), which wrote most of the code,
  tests and docs.

## Licence

The Five Breaths code in this repository is [MIT](LICENSE). That licence does
**not** cover the SmartSpectra SDK or Presage's quickstart samples: they are
proprietary to Presage and governed by
[Presage's Terms of Service](https://presagetech.com/legal/terms-of-service) (for example, 7.1(f) forbids copying,
modifying or reverse engineering them) and the SDK's own `LICENSE` file in
`node_modules/@smartspectra/node-sdk/`.
