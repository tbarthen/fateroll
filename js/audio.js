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

  const len = Math.floor(ctx.sampleRate * 1.5);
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
  src.start(t, Math.random() * Math.max(0, noiseBuf.duration - dur - 0.05), dur + 0.02);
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

// Real dice are dense, heavily damped plastic: a very short, dull "tock" made of
// filtered noise, with no ringing tones (pure tones made the dice sound like glass).

/** Short plastic "tock". freq = where the click's energy sits, body = low knock amount. */
function tock(t, s, freq, body, dest = master) {
  // Contact transient: broadband, ~3-5 ms
  noise(t, 0.003 + s * 0.002, 'bandpass', freq, 1.1, 0.9 * s, dest);
  // Damped body of the die: a lower, wider band, ~10 ms
  noise(t, 0.008 + s * 0.006, 'bandpass', freq * (0.45 + Math.random() * 0.1), 2.2, body * s, dest);
}

/** Die striking another die. strength 0..1 */
export function dieOnDie(strength) {
  if (!enabled || !ctx || strength < 0.03 || !allowHit()) return;
  const t = ctx.currentTime + 0.001;
  const s = Math.min(1, strength);
  tock(t, s, 1700 + Math.random() * 1100, 0.55);
}

/** Die landing on the felt-covered table. strength 0..1 */
export function dieOnTable(strength) {
  if (!enabled || !ctx || strength < 0.03 || !allowHit()) return;
  const t = ctx.currentTime + 0.001;
  const s = Math.min(1, strength);
  // Felt soaks up the click; mostly a soft low thud from the wood beneath
  noise(t, 0.02 + s * 0.02, 'lowpass', 380 + s * 320, 0.7, 1.0 * s);
  noise(t, 0.003, 'bandpass', 1500 + Math.random() * 600, 1, 0.22 * s);
}

/** Die hitting the wooden rail. */
export function dieOnWall(strength) {
  if (!enabled || !ctx || strength < 0.04 || !allowHit()) return;
  const t = ctx.currentTime + 0.001;
  const s = Math.min(1, strength);
  noise(t, 0.004, 'bandpass', 1900 + Math.random() * 500, 1.1, 0.6 * s);
  noise(t, 0.022 + s * 0.012, 'bandpass', 520 + Math.random() * 160, 2.8, 0.9 * s);
}

/** Dice shaken in a cupped hand before the throw; busier with more dice. */
export function rattle(numDice, duration = 0.55) {
  if (!enabled || !ctx || numDice <= 0) return;
  // Hands muffle the highs
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 2400;
  const g = ctx.createGain();
  g.gain.value = 0.6;
  lp.connect(g).connect(master);
  const start = ctx.currentTime + 0.01;
  // Soft skin rustle under the clicks
  noise(start, duration, 'lowpass', 700, 0.5, 0.06, lp);
  const clicks = Math.round(numDice * (6 + Math.random() * 3));
  for (let i = 0; i < clicks; i++) {
    // Clicks cluster around the shake strokes
    const stroke = Math.floor(Math.random() * 3);
    const t = start + (stroke / 3) * duration + Math.random() * (duration / 3) * 0.8;
    tock(t, 0.25 + Math.random() * 0.55, 1300 + Math.random() * 1000, 0.6, lp);
  }
}
