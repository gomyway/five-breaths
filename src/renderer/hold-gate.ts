// Decides when a breath may count, and says why when it may not.
//
// It sits between the SDK's chest-breathing trace and the BreathCounter:
//
// - Warm-up: Presage's measurement-quality page says the breathing waveforms
//   need a 30 s analysis window before they are meaningful, so nothing counts
//   for the first 30 s of trace.
// - Pause on a bad validation status, on no trace samples for longer than
//   max(1 s, 3x the median gap between recent packets) (Presage's docs do not
//   say how often metrics packets arrive, so the wait follows what is seen), and on a
//   jump far bigger than a breath (a shoulder turn, leaning in). The SDK's
//   per-sample `stable` flag is not used.
// - After the signal comes back, skip about 3 s before counting again, so a
//   half-seen breath is never counted.
//
// Pure logic, no DOM: `now` is the caller's clock in seconds, sample `t` is the
// trace's own timestamp in seconds. Unit-tested on synthetic traces.

import { BreathCounter, type TraceSample } from './breath-counter';
import { OK, reasonFor } from './reasons';

export const NO_STATUS = -1;

export interface GateOptions {
  warmupSeconds?: number;
  staleSeconds?: number;
  resumeSeconds?: number;
  /** A change this many times the recent breath range within `jumpWindowSeconds` is a jump. */
  jumpFactor?: number;
  jumpWindowSeconds?: number;
  /** A jump is over after this long with no further jump-sized change. */
  jumpQuietSeconds?: number;
}

export type GateState = 'warming' | 'paused' | 'resuming' | 'counting';

export interface GateView {
  state: GateState;
  reason: string;
  /** Seconds until counting can start (warming / resuming), else 0. */
  secondsLeft: number;
}

export const MOVEMENT_REASON = 'Big movement, not a breath. Hold still for a moment.';
export const STALE_REASON = 'No breathing reading for a moment.';

export class HoldGate {
  readonly warmup: number;
  private readonly stale: number;
  private readonly resume: number;
  private readonly jumpFactor: number;
  private readonly jumpWindow: number;
  private readonly jumpQuiet: number;

  private counter = new BreathCounter();
  private code = NO_STATUS;
  private firstSampleAt: number | null = null;
  private lastSampleAt = -Infinity;
  /** Recent gaps between packets (arrival clock) and between trace timestamps across packets. */
  private arrivalGaps: number[] = [];
  private traceGaps: number[] = [];
  private lastT = -Infinity;
  private holdUntil = -Infinity;
  private holdReason = '';
  private paused = false;
  private pauseReason = '';
  private cleanSince: number | null = null;

  // jump detection, on a 5-sample moving average
  private smooth: number[] = [];
  private recent: TraceSample[] = []; // last ~0.5 s, always
  private refs: TraceSample[] = []; // accepted samples, last 10 s: the breath range
  private lastRange = 0; // kept across restarts, so a jump right after one is still seen
  private pending: number[] = []; // sample times of breaths not yet released
  private jump = false;
  private jumpRange = 0;
  private lastBigT = -Infinity;

  constructor(opts: GateOptions = {}) {
    this.warmup = opts.warmupSeconds ?? 30;
    this.stale = opts.staleSeconds ?? 1;
    this.resume = opts.resumeSeconds ?? 3;
    this.jumpFactor = opts.jumpFactor ?? 2.5;
    this.jumpWindow = opts.jumpWindowSeconds ?? 0.3;
    this.jumpQuiet = opts.jumpQuietSeconds ?? 1;
  }

  /** An SDK ValidationCode (0 = kOk). */
  status(code: number, now: number): void {
    this.code = code;
    this.sync(now);
  }

  /** Pause on purpose, e.g. while the user switches sides. */
  hold(now: number, seconds: number, reason: string): void {
    this.holdUntil = now + seconds;
    this.holdReason = reason;
    this.sync(now);
  }

  /** Feed one packet of chest-trace samples; returns breaths that count. */
  samples(trace: TraceSample[], now: number): number {
    const fresh = trace.filter((s) => Number.isFinite(s.t) && Number.isFinite(s.v) && s.t > this.lastT);
    if (!fresh.length) return 0;
    // The docs don't say whether kOk is ever sent on its own; if readings
    // flow before any validation status, treat that as a valid signal.
    if (this.code === NO_STATUS) this.code = OK;
    if (this.firstSampleAt === null) this.firstSampleAt = now;
    // A hole in the trace's own timestamps is a dropout even if packets kept coming.
    const traceGap = fresh[0].t - this.lastT;
    if (Number.isFinite(this.lastT) && traceGap > this.staleAfter(this.traceGaps)) this.restart(now);
    else if (Number.isFinite(traceGap)) remember(this.traceGaps, traceGap);
    if (Number.isFinite(this.lastSampleAt) && now - this.lastSampleAt <= this.staleAfter(this.arrivalGaps)) remember(this.arrivalGaps, now - this.lastSampleAt);
    this.lastSampleAt = now;
    this.sync(now);

    let breaths = 0;
    for (const s of fresh) {
      this.lastT = s.t;
      const v = this.smoothed(s.v);
      const delta = this.deltaOver(s.t, v);
      this.recent.push({ t: s.t, v });
      while (this.recent.length && this.recent[0].t < s.t - 0.5) this.recent.shift();

      if (this.jump) {
        if (Math.abs(delta) > this.jumpFactor * this.jumpRange) this.lastBigT = s.t;
        if (s.t - this.lastBigT >= this.jumpQuiet) {
          this.jump = false;
          this.restart(now);
          this.sync(now);
        }
        continue;
      }
      if (this.paused) continue; // bad status or held: ignore the trace

      const range = this.range(s.t);
      if (range > 0 && Math.abs(delta) > this.jumpFactor * range) {
        this.jump = true;
        this.jumpRange = range;
        this.lastBigT = s.t;
        this.sync(now);
        continue;
      }
      // A breath is released only once 0.5 s passed with no jump, so the
      // start of a lean or a shoulder turn is never mistaken for an exhale.
      while (this.pending.length && s.t - this.pending[0] >= 0.5) {
        this.pending.shift();
        breaths++;
      }
      this.refs.push({ t: s.t, v });
      while (this.refs.length && this.refs[0].t < s.t - 10) this.refs.shift();
      const n = this.counter.push([s]);
      if (n && this.view(now).state === 'counting') this.pending.push(s.t);
    }
    return breaths;
  }

  view(now: number): GateView {
    this.sync(now);
    if (this.paused) return { state: 'paused', reason: this.pauseReason, secondsLeft: 0 };
    if (this.firstSampleAt === null) return { state: 'warming', reason: 'Waiting for the first breathing reading…', secondsLeft: this.warmup };
    const warmLeft = this.firstSampleAt + this.warmup - now;
    if (warmLeft > 0) return { state: 'warming', reason: 'Warming up: the breathing trace needs about 30 s.', secondsLeft: warmLeft };
    const resumeLeft = this.cleanSince === null ? 0 : this.cleanSince + this.resume - now;
    if (resumeLeft > 0) return { state: 'resuming', reason: 'Signal back. Counting resumes in a moment.', secondsLeft: resumeLeft };
    return { state: 'counting', reason: '', secondsLeft: 0 };
  }

  /** No-sample wait: at least `stale`, and 3x the median of the recent normal gaps. */
  private staleAfter(gaps: number[]): number {
    if (gaps.length < 3) return Math.max(this.stale, 2.5); // until the cadence is known, be lenient
    const sorted = [...gaps].sort((a, b) => a - b);
    return Math.max(this.stale, 3 * sorted[Math.floor(sorted.length / 2)]);
  }

  /** Current no-sample wait in seconds (for logs). */
  staleSeconds(): number {
    return this.staleAfter(this.arrivalGaps);
  }

  private badReason(now: number): string | null {
    if (now < this.holdUntil) return this.holdReason;
    if (this.code !== OK && this.code !== NO_STATUS) return `Paused: ${reasonFor(this.code)}`;
    if (this.jump) return `Paused: ${MOVEMENT_REASON}`;
    if (this.firstSampleAt !== null && now - this.lastSampleAt > this.staleAfter(this.arrivalGaps)) return `Paused: ${STALE_REASON}`;
    return null;
  }

  private sync(now: number): void {
    const bad = this.badReason(now);
    if (bad !== null) {
      if (!this.paused) this.counter.reset(); // drop any half-seen breath
      this.pending = [];
      this.paused = true;
      this.pauseReason = bad;
      this.cleanSince = null;
    } else if (this.paused) {
      this.paused = false;
      this.restart(now);
    }
  }

  /** Forget the waveform and skip `resume` seconds from now. */
  private restart(now: number): void {
    this.counter.reset();
    this.pending = [];
    this.refs = [];
    this.smooth = [];
    this.recent = [];
    this.cleanSince = now;
  }

  private smoothed(v: number): number {
    this.smooth.push(v);
    if (this.smooth.length > 5) this.smooth.shift();
    return this.smooth.reduce((a, b) => a + b, 0) / this.smooth.length;
  }

  /** Change in the smoothed trace over the last `jumpWindow` seconds. */
  private deltaOver(t: number, v: number): number {
    let ref: TraceSample | undefined;
    for (let i = this.recent.length - 1; i >= 0; i--) {
      ref = this.recent[i];
      if (ref.t <= t - this.jumpWindow) break;
    }
    return ref ? v - ref.v : 0;
  }

  /**
   * Recent breath range (peak to peak) from accepted trace at least 1 s old,
   * so the start of a jump never widens the range it is judged against.
   * Zero until 3 s of such trace exist.
   */
  private range(t: number): number {
    const old = this.refs.filter((r) => r.t <= t - 1);
    if (old.length < 2 || old[old.length - 1].t - old[0].t < 3) return this.lastRange;
    let lo = Infinity;
    let hi = -Infinity;
    for (const r of old) {
      if (r.v < lo) lo = r.v;
      if (r.v > hi) hi = r.v;
    }
    this.lastRange = hi - lo;
    return this.lastRange;
  }
}

function remember(list: number[], gap: number): void {
  list.push(gap);
  if (list.length > 20) list.shift();
}
