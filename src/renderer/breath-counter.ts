// Counts breath cycles from the SDK's chest-breathing trace.
//
// The trace is a unitless movement signal, so the counter adapts to its own
// recent range: a breath is counted when the signal has risen by a clear
// margin from a trough and then turned back down (the top of an inhale).
// Pure logic, no DOM, so it is unit-tested on its own.

export interface TraceSample {
  t: number; // seconds
  v: number; // unitless trace value
}

export interface CounterOptions {
  /** Fraction of the recent peak-to-peak range that counts as a real turn. */
  hysteresis?: number;
  /** Ignore turns closer together than this (seconds). 1.5 s = 40 breaths/min. */
  minBreathSeconds?: number;
  /** Window used to measure the recent range (seconds). */
  rangeWindowSeconds?: number;
}

type Phase = 'unarmed' | 'rising' | 'falling';

export class BreathCounter {
  private readonly hysteresis: number;
  private readonly minBreath: number;
  private readonly rangeWindow: number;
  private window: TraceSample[] = [];
  private smooth: number[] = [];
  private phase: Phase = 'unarmed';
  private extreme = 0;
  private lastBreathAt = -Infinity;
  private lastT = -Infinity;

  constructor(opts: CounterOptions = {}) {
    this.hysteresis = opts.hysteresis ?? 0.3;
    this.minBreath = opts.minBreathSeconds ?? 1.5;
    this.rangeWindow = opts.rangeWindowSeconds ?? 12;
  }

  /** Forget the waveform shape (call when the signal is lost). */
  reset(): void {
    this.window = [];
    this.smooth = [];
    this.phase = 'unarmed';
    this.lastT = -Infinity;
  }

  /** True once a trough has been seen, so the next inhale top can count. */
  get armed(): boolean {
    return this.phase === 'rising';
  }

  /** Feed samples in time order; returns how many breaths completed. */
  push(samples: TraceSample[]): number {
    let breaths = 0;
    for (const s of samples) {
      if (!Number.isFinite(s.v) || !Number.isFinite(s.t) || s.t <= this.lastT) continue;
      this.lastT = s.t;
      this.smooth.push(s.v);
      if (this.smooth.length > 5) this.smooth.shift();
      const v = this.smooth.reduce((a, b) => a + b, 0) / this.smooth.length;
      this.window.push({ t: s.t, v });
      while (this.window.length && this.window[0].t < s.t - this.rangeWindow) this.window.shift();
      if (this.step(s.t, v)) breaths++;
    }
    return breaths;
  }

  private step(t: number, v: number): boolean {
    let lo = Infinity;
    let hi = -Infinity;
    for (const w of this.window) {
      if (w.v < lo) lo = w.v;
      if (w.v > hi) hi = w.v;
    }
    const span = this.window.length ? this.window[this.window.length - 1].t - this.window[0].t : 0;
    const h = (hi - lo) * this.hysteresis;
    // Need a couple of seconds of signal before the range means anything.
    if (span < 2 || !(h > 0)) {
      if (this.phase !== 'unarmed') this.extreme = this.phase === 'rising' ? Math.max(this.extreme, v) : Math.min(this.extreme, v);
      return false;
    }
    switch (this.phase) {
      case 'unarmed':
        // Wait for a trough: the signal must climb clearly above its recent low.
        if (v > lo + h) {
          this.phase = 'falling';
          this.extreme = v;
        }
        return false;
      case 'falling':
        this.extreme = Math.min(this.extreme, v);
        if (v > this.extreme + h) {
          this.phase = 'rising';
          this.extreme = v;
        }
        return false;
      case 'rising':
        this.extreme = Math.max(this.extreme, v);
        if (v < this.extreme - h) {
          this.phase = 'falling';
          this.extreme = v;
          if (t - this.lastBreathAt >= this.minBreath) {
            this.lastBreathAt = t;
            return true;
          }
        }
        return false;
    }
  }
}
