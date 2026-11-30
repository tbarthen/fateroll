// Procedural dice sounds via Web Audio. Every physical impact produces its own
// sound, so rolling more dice naturally sounds busier.

let ctx = null;
let master = null;
let noiseBuf = null;
let enabled = true;
let lastHit = 0;
let hitsThisFrame = 0;

function init() {
  if (ctx) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.knee.value = 10;
  comp.ratio.value = 6;
  comp.attack.value = 0.002;
  comp.release.value = 0.12;
  master = ctx.createGain();
  master.gain.value = 0.9;
  master.connect(comp);
  comp.connect(ctx.destination);

  const len = Math.floor(ctx.sampleRate * 0.5);
  noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = noiseBuf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
}

export function unlock() {
  init();
  // iOS reports 'interrupted' after calls/backgrounding; resume anything not running.
  if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
}

let lastBuzz = 0;
/** Short haptic tick on hard impacts (Android). */
export function buzz(impact) {
  if (!enabled || !navigator.vibrate) return;
  const now = performance.now();
  if (now - lastBuzz < 60) return;
  lastBuzz = now;
  try { navigator.vibrate(Math.min(18, 6 + impact)); } catch { /* ignore */ }
}

export function setEnabled(on) {
  enabled = on;
}
export function isEnabled() {
  return enabled;
}

function noise(t, dur, filterType, freq, q, gain, dest = master) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = filterType;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(dest);
  src.start(t, Math.random() * 0.4, dur + 0.02);
}

function ping(t, freq, dur, gain, dest = master) {
  const o = ctx.createOscillator();
  o.type = 'sine';
  o.frequency.setValueAtTime(freq, t);
  o.frequency.exponentialRampToValueAtTime(freq * 0.97, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(dest);
  o.start(t);
  o.stop(t + dur + 0.02);
}

// Limit how many voices can start at the same instant (keeps mobile CPUs happy).
function allowHit() {
  const now = performance.now();
  if (now - lastHit > 12) {
    lastHit = now;
    hitsThisFrame = 0;
  }
  return ++hitsThisFrame <= 4;
}

/** Hard plastic die striking another die. strength 0..1 */
export function dieOnDie(strength) {
  if (!enabled || !ctx || strength < 0.03 || !allowHit()) return;
  const t = ctx.currentTime + 0.001;
  const s = Math.min(1, strength);
  const base = 2600 + Math.random() * 2200;
  noise(t, 0.012 + s * 0.01, 'bandpass', base, 6, 0.9 * s);
  ping(t, base * (1.3 + Math.random() * 0.4), 0.025 + s * 0.03, 0.18 * s);
  ping(t, base * 0.62, 0.02 + s * 0.02, 0.1 * s);
}

/** Die landing on the wooden/felt table. strength 0..1 */
export function dieOnTable(strength) {
  if (!enabled || !ctx || strength < 0.03 || !allowHit()) return;
  const t = ctx.currentTime + 0.001;
  const s = Math.min(1, strength);
  // Knock of the die corner on wood under felt
  noise(t, 0.03 + s * 0.04, 'lowpass', 900 + s * 1400, 0.8, 0.9 * s);
  noise(t, 0.008 + s * 0.006, 'bandpass', 2200 + Math.random() * 1500, 3, 0.35 * s);
  ping(t, 150 + Math.random() * 60, 0.06 + s * 0.05, 0.35 * s);
}

/** Die hitting the table rail. */
export function dieOnWall(strength) {
  if (!enabled || !ctx || strength < 0.04 || !allowHit()) return;
  const t = ctx.currentTime + 0.001;
  const s = Math.min(1, strength);
  noise(t, 0.04 + s * 0.04, 'bandpass', 700 + Math.random() * 300, 2.5, 0.9 * s);
  ping(t, 230 + Math.random() * 80, 0.08, 0.3 * s);
}

/** Dice shaken in a cupped hand / cup before the throw; busier with more dice. */
export function rattle(numDice, duration = 0.55) {
  if (!enabled || !ctx || numDice <= 0) return;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 3200;
  const g = ctx.createGain();
  g.gain.value = 0.55;
  lp.connect(g).connect(master);
  const start = ctx.currentTime + 0.01;
  const clicks = Math.round(numDice * (7 + Math.random() * 3));
  for (let i = 0; i < clicks; i++) {
    // Clicks cluster around the shake strokes
    const stroke = Math.floor(Math.random() * 3);
    const t = start + (stroke / 3) * duration + Math.random() * (duration / 3) * 0.8;
    const s = 0.25 + Math.random() * 0.6;
    const base = 2000 + Math.random() * 2500;
    noise(t, 0.008 + s * 0.01, 'bandpass', base, 5, 0.8 * s, lp);
    ping(t, base * 1.4, 0.02, 0.1 * s, lp);
  }
}
