// Small DOM helpers shared by every game mode.

export const $ = (id) => document.getElementById(id);

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

export const fmt = (n) => n.toLocaleString('en-US');

// Vibration patterns. A buzz always means a tap "took", so rejected taps stay silent.
export const HAPTIC = {
  on: 40, // hold a die, pick a box, select a tile: one firm tap
  off: [15, 60, 15], // release / unpick / undo: two light taps
  commit: [40, 50, 70], // score taken or tiles flipped: a firmer double
};

export function buzz(pattern) {
  try { navigator.vibrate?.(pattern); } catch { /* ignore */ }
}

let toastTimer;
export function toast(text) {
  const el = $('toast');
  el.textContent = text;
  restartAnimation(el, 'show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1600);
}

/** A message that stays up long enough to read: until the next click or key, or 10 seconds. */
let noticeTimer;
let noticeAt = 0;
export function notice(text) {
  $('notice').textContent = say(text);
  $('notice').classList.add('show');
  noticeAt = performance.now();
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(hideNotice, 10000);
}
/** On the next click or key, but not the second half of a double-click. */
export function dismissNotice() {
  if (performance.now() - noticeAt > 700) hideNotice();
}
export function hideNotice() {
  $('notice').classList.remove('show');
}

/** Hints are written for touch ("tap"); with a mouse they say "click". */
const hasMouse = globalThis.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
export const say = (text) => (hasMouse ? text.replace(/\b([Tt])ap(ping)?\b/g, (_, t, ing) => (t === 'T' ? 'Click' : 'click') + (ing || '')) : text);

/** Re-trigger a CSS animation driven by `cls`, even if it is already applied. */
export function restartAnimation(el, cls) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

/** Unicode die faces for the values the game counted; held dice are marked. */
export function diceGlyphs(values, held = []) {
  const faces = values.map((v, i) => `<span class="cd${held[i] ? ' h' : ''}">${'⚀⚁⚂⚃⚄⚅'[v - 1]}</span>`);
  return `<span class="counted">${faces.join('')}</span>`;
}
