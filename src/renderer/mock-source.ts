// SIMULATED SIGNAL source for `npm run mock`.
//
// It mimics the renderer-side SmartSpectraSDK surface the app uses
// (on / useMediaStream / start / stop / destroy) and emits the same events
// with the same payloads: 'metrics' carries a real protobuf buffer encoded
// with the SDK's own Metrics class, so the app decodes it exactly as it
// decodes live readings. No person, footage or recording is involved: the
// breathing trace is a generated sine wave.

import { Metrics } from '@smartspectra/node-sdk/messages';
import type { VitalsSource } from './source';

type Listener = (...args: any[]) => void;

export interface MockOptions {
  breathsPerMinute: number;
}

export class MockSource implements VitalsSource {
  private listeners = new Map<string, Listener[]>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private condition = 10; // kCameraTuning until settled
  private forced: number | null = null;
  private phase = 0;
  private lastTick = 0;
  private startedAt = 0;
  private lastValidationAt = 0;
  private lastCode = -1;
  private spikeAt = -Infinity;
  private gapUntil = -Infinity;

  constructor(private readonly opts: MockOptions) {}

  on(event: string, cb: Listener): this {
    const list = this.listeners.get(event) ?? [];
    list.push(cb);
    this.listeners.set(event, list);
    return this;
  }

  private emit(event: string, ...args: unknown[]): void {
    for (const cb of this.listeners.get(event) ?? []) cb(...args);
  }

  useMediaStream(_stream: MediaStream): this {
    return this;
  }

  /** Simulate a lost signal with an SDK ValidationCode; null restores it. */
  force(code: number | null): void {
    this.forced = code;
  }

  /** Simulate a shoulder turn: the chest trace jumps by 5 breaths' worth for about 1 s. */
  spike(): void {
    this.spikeAt = performance.now();
  }

  /** Simulate a dropout: no trace samples for `seconds`. */
  /** Test hook: report an SDK error the way the SDK does (e.g. 4 = kCreditExhausted). */
  fail(code: number, message = 'simulated error', retryable = false): void {
    this.emit('error', code, message, retryable);
  }

  /** Test hook: report a processing status (5 = kError: the SDK stopped). */
  status(st: number): void {
    this.emit('processingStatus', st);
  }

  gap(seconds = 2): void {
    this.gapUntil = performance.now() + seconds * 1000;
  }

  async start(): Promise<void> {
    this.emit('processingStatus', 2);
    this.startedAt = this.lastTick = performance.now();
    this.timer = setInterval(() => this.tick(), 200);
    this.emit('processingStatus', 3);
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.emit('processingStatus', 1);
  }

  destroy(): void {
    void this.stop();
    this.listeners.clear();
  }

  private tick(): void {
    const now = performance.now();
    const nowUs = Math.round((performance.timeOrigin + now) * 1000);
    this.condition = now - this.startedAt < 1500 ? 10 : 0;
    const code = this.forced ?? this.condition;
    if (code !== this.lastCode || now - this.lastValidationAt > 1000) {
      this.lastCode = code;
      this.lastValidationAt = now;
      this.emit('validationStatus', code, nowUs, '');
    }
    const dt = (now - this.lastTick) / 1000;
    this.lastTick = now;
    if (code !== 0 || now < this.gapUntil) {
      // Like the SDK when it has nothing valid: no new trace samples.
      this.phase += dt * (this.opts.breathsPerMinute / 60) * 2 * Math.PI;
      return;
    }
    const upperTrace = [];
    const n = 6; // 30 Hz trace, 200 ms packets
    for (let i = 1; i <= n; i++) {
      this.phase += (dt / n) * (this.opts.breathsPerMinute / 60) * 2 * Math.PI;
      const at = now - ((n - i) * dt * 1000) / n;
      const sinceSpike = (at - this.spikeAt) / 1000;
      const spike = sinceSpike >= 0 && sinceSpike < 1.3 ? 10 * Math.min(1, sinceSpike / 0.3, (1.3 - sinceSpike) / 0.3) : 0;
      const value = Math.sin(this.phase) + 0.03 * (Math.random() - 0.5) + spike;
      // `stable` is sent as the SDK does, but the app never reads it.
      upperTrace.push({ value, stable: Math.random() > 0.3, timestamp: nowUs - Math.round(((n - i) * dt * 1e6) / n) });
    }
    // Only CHEST_BREATHING is requested, so only the chest trace is sent.
    const payload: Record<string, unknown> = { breathing: { upperTrace } };
    const buf = Metrics.encode(Metrics.fromObject(payload)).finish();
    this.emit('metrics', buf, nowUs);
  }
}
