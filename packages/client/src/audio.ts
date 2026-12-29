// 모든 소리는 코드로 합성한다(외부 음원 없음).
let ctx: AudioContext | null = null;
let master: GainNode;
let noise: AudioBuffer;
let volume = 0.5;
let streak = 0;
let lastPickup = 0;
const last: Record<string, number> = {};

export function startAudio(): void {
  if (ctx) { void ctx.resume(); return; }
  try {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate * 0.3, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  } catch { ctx = null; }
}
export function setVolume(v: number): void { volume = v; if (ctx) master.gain.value = v; }

/** 같은 소리가 너무 촘촘히 겹치지 않게 한다 */
function ready(name: string, gap: number): boolean {
  if (!ctx || !volume || ctx.currentTime - (last[name] ?? -1) < gap) return false;
  last[name] = ctx.currentTime;
  return true;
}
function burst(freq: number, q: number, len: number, gain: number): void {
  const c = ctx!, t = c.currentTime;
  const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  s.buffer = noise; s.playbackRate.value = 0.8 + Math.random() * 0.4;
  f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
  s.connect(f).connect(g).connect(master); s.start(t, Math.random() * 0.1, len);
}
function tone(type: OscillatorType, from: number, to: number, len: number, gain: number, delay = 0): void {
  const c = ctx!, t = c.currentTime + delay;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + len);
  g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
  o.connect(g).connect(master); o.start(t); o.stop(t + len);
}
export const sound = {
  hit() { if (ready('hit', 0.05)) { burst(1500 + Math.random() * 500, 2.5, 0.05, 0.3); tone('square', 130, 85, 0.05, 0.06); } },
  crack() { if (ready('crack', 0.04)) { burst(480, 0.9, 0.16, 0.75); tone('triangle', 150, 55, 0.12, 0.35); } },
  pickup() {
    if (!ready('pickup', 0.06)) return;
    streak = ctx!.currentTime - lastPickup < 0.9 ? Math.min(streak + 1, 14) : 0;
    lastPickup = ctx!.currentTime;
    const f = 520 * 2 ** ([0, 2, 4, 7, 9][streak % 5] / 12 + Math.floor(streak / 5));
    tone('square', f, f * 1.01, 0.09, 0.07);
  },
  crystal() { if (ready('crystal', 0.1)) [880, 1318, 1760].forEach((f, i) => tone('triangle', f, f, 0.3, 0.16, i * 0.06)); },
  upgrade() { if (ready('up', 0.05)) [392, 523, 659, 784].forEach((f, i) => tone('square', f, f, 0.12, 0.08, i * 0.055)); },
  sell() { if (ready('sell', 0.2)) [988, 1319, 1319, 1568].forEach((f, i) => tone('square', f, f, 0.08, 0.06, i * 0.07)); },
  deny() { if (ready('deny', 0.12)) tone('square', 150, 110, 0.12, 0.08); },
};
