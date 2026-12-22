// A soft synthesized chime (no audio files). `final` rings a little longer.
let ctx: AudioContext | null = null;

export function chime(final = false): void {
  try {
    ctx ??= new AudioContext();
    const now = ctx.currentTime;
    const notes = final ? [523.25, 659.25, 783.99] : [659.25];
    notes.forEach((freq, i) => {
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = now + i * 0.18;
      const len = final ? 2.4 : 1.2;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.12, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + len);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(start);
      osc.stop(start + len + 0.05);
    });
  } catch {
    // Audio is a nicety; never break the session over it.
  }
}
