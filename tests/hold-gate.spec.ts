// HoldGate on synthetic chest traces (no person, no SDK): warm-up, pauses,
// shoulder-turn spikes and the skip after the signal returns.
import { test, expect } from '@playwright/test';
import { HoldGate, MOVEMENT_REASON, STALE_REASON } from '../src/renderer/hold-gate';

const HZ = 30;
const PACKET = 6; // 200 ms packets, like the mock

type Extra = (t: number) => number;

/** Run a trace through the gate packet by packet; the gate's clock is the trace time. */
function run(opts: {
  seconds: number;
  packet?: number; // samples per packet (default PACKET)
  perMin?: number;
  extra?: Extra;
  gap?: [number, number]; // no samples in [from, to)
  badStatus?: [number, number, number]; // [from, to, code]
  seed?: number;
}) {
  const gate = new HoldGate();
  const perMin = opts.perMin ?? 12;
  let r = opts.seed ?? 11;
  const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  const counted: number[] = []; // times breaths counted
  const states: { t: number; state: string; reason: string }[] = [];
  let code = 0;
  gate.status(0, 0);
  const P = opts.packet ?? PACKET;
  for (let i = 0; i < opts.seconds * HZ; i += P) {
    const now = (i + P) / HZ;
    if (opts.badStatus) {
      const [a, b, c] = opts.badStatus;
      const want = now >= a && now < b ? c : 0;
      if (want !== code) gate.status((code = want), now);
    }
    const packet = [];
    for (let j = i; j < i + P; j++) {
      const t = j / HZ;
      if (opts.gap && t >= opts.gap[0] && t < opts.gap[1]) continue;
      const v = Math.sin((2 * Math.PI * perMin * t) / 60) + 0.1 * (rnd() - 0.5) + (opts.extra?.(t) ?? 0);
      packet.push({ t, v });
    }
    const n = gate.samples(packet, now);
    for (let k = 0; k < n; k++) counted.push(now);
    const v = gate.view(now);
    states.push({ t: now, state: v.state, reason: v.reason });
  }
  return { counted, states, at: (t: number) => states.find((s) => s.t >= t)! };
}

/** A shoulder turn: the trace jumps by `size` breath ranges in 0.3 s, stays, then (optionally) comes back. */
const turn = (at: number, size: number, holdFor: number | null): Extra => (t) => {
  const ramp = (x: number) => Math.min(1, Math.max(0, x / 0.3));
  const up = ramp(t - at);
  const down = holdFor === null ? 0 : ramp(t - at - 0.3 - holdFor);
  return size * 2 * (up - down);
};

test('nothing counts during the 30 s warm-up, then each breath counts once', () => {
  const { counted, at } = run({ seconds: 90, perMin: 12 });
  expect(counted.every((t) => t >= 30)).toBe(true);
  expect(at(10).state).toBe('warming');
  expect(at(31).state).toBe('counting');
  // 60 s of counting at 12/min = 12 breaths; allow the boundary breath either way
  expect(counted.length).toBeGreaterThanOrEqual(11);
  expect(counted.length).toBeLessThanOrEqual(13);
});

test('a bad validation status pauses with its reason, then skips ~3 s', () => {
  const { counted, at } = run({ seconds: 90, badStatus: [50, 58, 12] });
  expect(at(52).state).toBe('paused');
  expect(at(52).reason).toContain('Too much movement');
  expect(counted.some((t) => t >= 50 && t < 61)).toBe(false);
  expect(at(59).state).toBe('resuming');
  expect(at(62).state).toBe('counting');
  expect(counted.some((t) => t > 61)).toBe(true);
});

test('no samples for over 1 s pauses and says so, then skips ~3 s', () => {
  const { counted, at } = run({ seconds: 90, gap: [50, 52] });
  expect(at(51.4).state).toBe('paused');
  expect(at(51.4).reason).toContain(STALE_REASON);
  expect(at(53).state).toBe('resuming');
  expect(counted.some((t) => t >= 50 && t < 55)).toBe(false);
  expect(at(56).state).toBe('counting');
});

for (const [name, extra] of [
  ['shoulder turn and back (5x a breath, 1 s)', turn(50.1, 5, 1)],
  ['shoulder turn that stays (4x a breath)', turn(50.1, 4, null)],
  ['quick twitch both ways (8x a breath, 0.2 s)', turn(50.1, 8, 0.2)],
  ['leaning back (-6x a breath, 2 s)', turn(50.1, -6, 2)],
] as const) {
  test(`spike never counts as a breath: ${name}`, () => {
    const base = run({ seconds: 100 });
    const { counted, states, at } = run({ seconds: 100, extra });
    const sawMovement = states.some((s) => s.t > 50 && s.t < 53 && s.state === 'paused' && s.reason.includes(MOVEMENT_REASON));
    expect(sawMovement).toBe(true);
    // nothing counts from the spike until the skip after it is over
    const quietAt = states.find((s) => s.t > 50.5 && s.state === 'counting')!.t;
    expect(counted.some((t) => t >= 50 && t < quietAt)).toBe(false);
    expect(quietAt).toBeGreaterThanOrEqual(53);
    expect(at(quietAt - 1).state).toBe('resuming');
    // never more than a spike-free run; only the paused breaths are lost
    expect(counted.length).toBeLessThanOrEqual(base.counted.length);
    expect(counted.length).toBeGreaterThanOrEqual(base.counted.length - 3);
  });
}

test('slow drift and a deep sigh are breaths, not jumps', () => {
  const { counted, states } = run({
    seconds: 90,
    extra: (t) => 3 * Math.sin(t / 20) + (t > 60 && t < 65 ? 0.8 * Math.sin((2 * Math.PI * (t - 60)) / 5) : 0),
  });
  expect(states.filter((s) => s.t > 31).every((s) => s.state === 'counting')).toBe(true);
  expect(counted.length).toBeGreaterThanOrEqual(11);
});

test('an intentional hold (switching sides) pauses, then skips ~3 s', () => {
  const gate = new HoldGate({ warmupSeconds: 0 });
  gate.status(0, 0);
  const feed = (a: number, b: number) => { for (let t = a; t <= b + 1e-9; t += 0.2) gate.samples([{ t, v: Math.sin(t) }], t); };
  feed(0, 1);
  gate.hold(1, 5, 'Switch sides.');
  feed(1.2, 5.8);
  expect(gate.view(5.8).state).toBe('paused');
  expect(gate.view(5.8).reason).toBe('Switch sides.');
  feed(6, 6.2);
  expect(gate.view(6.2).state).toBe('resuming');
  feed(6.4, 9.2);
  expect(gate.view(9.2).state).toBe('counting');
});

test('packets 1.5 s apart (slower than the mock): never pauses, still one count per breath', () => {
  const { counted, states } = run({ seconds: 120, packet: 45 });
  expect(states.filter((s) => s.t > 31).every((s) => s.state === 'counting')).toBe(true);
  // 12 breaths/min, counting from 30 s: about 18 breaths in 90 s, never a double
  expect(counted.length).toBeGreaterThanOrEqual(16);
  expect(counted.length).toBeLessThanOrEqual(19);
});

test('packets 1.5 s apart: a 6 s dropout still pauses and says so', () => {
  const { at } = run({ seconds: 120, packet: 45, gap: [60, 66] });
  expect(at(65).state).toBe('paused');
  expect(at(65).reason).toContain(STALE_REASON);
  expect(at(75).state).toBe('counting');
});
