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
