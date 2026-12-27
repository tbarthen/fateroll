// Browser storage: keys, safe JSON access, save validation and high scores.
import { MODES } from './rules.js';

export const KEYS = {
  version: 'fateroll.version',
  mode: 'fateroll.mode.v1',
  game: 'fateroll.game.v2',
  parked: 'fateroll.parked.v1',
  legacyGame: 'fateroll.game.v1',
  best: 'fateroll.best.v1',
  sound: 'fateroll.sound.v1',
  names: 'fateroll.names.v1',
  solo: 'fateroll.solo.v1', // one player: true = by themselves, not against the computer
};

export const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

export const MAX_PLAYERS = 4;
export const MAX_NAME = 14;
export const cleanName = (name, i) => String(name || `Player ${i + 1}`).slice(0, MAX_NAME);
export const validDice = (d, n) => Array.isArray(d) && d.length === n && d.every((v) => Number.isInteger(v) && v >= 1 && v <= 6);
export const validIndex = (i, len) => (Number.isInteger(i) && i >= 0 && i < len ? i : 0);

// The game in progress is kept in sessionStorage, which survives a reload but not closing the app.
export function saveGame(game) {
  try { sessionStorage.setItem(KEYS.game, JSON.stringify(game)); } catch { /* ignore */ }
}
export function clearGame() {
  try { sessionStorage.removeItem(KEYS.game); } catch { /* ignore */ }
}

/** The game in progress before a reload, or null if there is none worth loading. */
export function loadGame() {
  // Older versions kept games in localStorage after closing; clear those out.
  store.del(KEYS.game);
  store.del(KEYS.legacyGame);
  let s = null;
  try { s = JSON.parse(sessionStorage.getItem(KEYS.game)); } catch { /* ignore */ }
  if (!validGame(s)) return null;
  return { ...s, mode: MODES[s.mode] ? s.mode : 'kismet' };
}
const validGame = (s) => !!s && Array.isArray(s.players) && s.players.length > 0 && s.players.length <= MAX_PLAYERS;

// Unfinished games left to play another one, by mode. Kept just as long as the game in progress.
export function saveParked(games) {
  try { sessionStorage.setItem(KEYS.parked, JSON.stringify(games)); } catch { /* ignore */ }
}
export function loadParked() {
  let all = null;
  try { all = JSON.parse(sessionStorage.getItem(KEYS.parked)); } catch { /* ignore */ }
  return Object.fromEntries(Object.entries(all || {}).filter(([id, s]) => MODES[id] && validGame(s)));
}

// ---------- High scores: top 10 per mode ----------
const modeOf = (e) => e.mode || 'kismet';

export function highScores(modeId) {
  return store.get(KEYS.best, []).filter((e) => modeOf(e) === modeId);
}

/** Add entries, keep the top 10 per mode, and return the kept list for `modeId`. */
export function addHighScores(entries, modeId) {
  const all = [...store.get(KEYS.best, []), ...entries];
  const kept = Object.keys(MODES).flatMap((mid) => {
    const dir = MODES[mid].lowerIsBetter || MODES[mid].bestIsLow ? 1 : -1;
    return all.filter((e) => modeOf(e) === mid).sort((a, b) => dir * (a.score - b.score)).slice(0, 10);
  });
  store.set(KEYS.best, kept);
  return kept.filter((e) => modeOf(e) === modeId);
}

export function removeHighScores(ids) {
  const drop = new Set(ids);
  store.set(KEYS.best, store.get(KEYS.best, []).filter((e) => !drop.has(e.id)));
}
