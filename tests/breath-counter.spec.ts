import { test, expect } from '@playwright/test';
import { BreathCounter } from '../src/renderer/breath-counter';

function wave(perMin: number, seconds: number, noise = 0, hz = 30) {
  const out = [];
  for (let i = 0; i < seconds * hz; i++) {
    const t = i / hz;
    out.push({ t, v: Math.sin(2 * Math.PI * (perMin / 60) * t) + noise * (Math.random() - 0.5) });
  }
  return out;
}

test('counts one breath per cycle across typical rates', () => {
  for (const rate of [6, 10, 15, 24]) {
    const c = new BreathCounter();
    const n = c.push(wave(rate, 60, 0.1));
    expect(Math.abs(n - rate), `rate ${rate} counted ${n}`).toBeLessThanOrEqual(1);
  }
});

test('a flat or tiny-jitter signal counts nothing', () => {
  const c = new BreathCounter();
  const flat = Array.from({ length: 900 }, (_, i) => ({ t: i / 30, v: 0.5 }));
  expect(c.push(flat)).toBe(0);
});

test('reset drops a half-seen breath', () => {
  const c = new BreathCounter();
  const s = wave(12, 20);
  c.push(s.slice(0, 300));
  c.reset();
  expect(c.armed).toBe(false);
  // after reset the next breath needs a fresh trough before it can count
  const later = s.slice(300).map((x) => ({ ...x }));
  expect(c.push(later)).toBeLessThanOrEqual(2);
});

test('copes with baseline drift, changing depth and an irregular pace', () => {
  let r = 7;
  const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  for (const rate of [6, 10, 15]) {
    const c = new BreathCounter();
    let phase = 0;
    let inst = rate;
    const samples = [];
    for (let i = 0; i < 60 * 30; i++) {
      const t = i / 30;
      if (i % 30 === 0) inst = rate * (1 + 0.5 * (rnd() - 0.5));
      phase += (2 * Math.PI * inst) / 60 / 30;
      const depth = 1 + 0.6 * Math.sin(t / 7);
      samples.push({ t, v: depth * Math.sin(phase) + 3 * Math.sin(t / 20) + 0.4 * (rnd() - 0.5) });
    }
    const truth = Math.floor(phase / (2 * Math.PI));
    const n = c.push(samples);
    // the first breath only arms the counter (the app's settle phase), never over-counts
    expect(n, `rate ${rate}: truth ${truth}, counted ${n}`).toBeGreaterThanOrEqual(truth - 1);
    expect(n).toBeLessThanOrEqual(truth);
  }
});
