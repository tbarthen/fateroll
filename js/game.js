// Shared game state, delayed actions and the undo stack.
import { MODES } from './rules.js';

export const ROLLS_PER_TURN = 3;

export const state = {
  mode: 'kismet',
  players: [{ name: 'You', scores: {}, extra: 0 }],
  cur: 0,
  rollsLeft: ROLLS_PER_TURN,
  dice: null, // values after a roll; null before the first roll of a turn
  rolling: false,
  preRoll: null, // dice/held before the current roll, so a reload mid-roll gives it back
  selected: null, // scorecard: box picked but not yet taken
  sel: new Set(), // Shut the Box: tiles picked but not yet flipped
  oneDie: false, // Shut the Box: rolling one die instead of two
  undo: null,
  bestIds: null, // high-score entries this game added (removed again if the last move is undone)
};

export const player = () => state.players[state.cur];
export const mode = () => MODES[state.mode];
export const multi = () => state.players.length > 1;

// Delayed follow-ups (game over, end of round). Cancelled by undo and new game.
let pending = [];
export function later(fn, ms) {
  const id = setTimeout(() => {
    pending = pending.filter((t) => t !== id);
    fn();
  }, ms);
  pending.push(id);
}
export const isPending = () => pending.length > 0;
export function cancelLater() {
  pending.forEach(clearTimeout);
  pending = [];
}

// ---------- Undo ----------
// A stack of snapshots taken before each roll, score or flip in the current game,
// so mistakes can be stepped back one at a time (including the move that ended the game).
const UNDO_DEPTH = 30;

/** Push a snapshot of the current state. `held` is the table's held flags. */
export function pushUndo(kind, held) {
  let depth = 1;
  for (let u = state.undo; u; u = u.prev) if (++depth > UNDO_DEPTH) { u.prev = null; break; }
  state.undo = {
    kind,
    prev: state.undo,
    players: structuredClone(state.players),
    cur: state.cur,
    rollsLeft: state.rollsLeft,
    dice: state.dice ? state.dice.slice() : null,
    held: held.slice(),
    selected: state.selected,
    sel: [...state.sel],
    oneDie: state.oneDie,
  };
}

/** Drop the top snapshot (a move that turned out not to happen). */
export function dropUndo() {
  state.undo = state.undo?.prev || null;
}

/** Restore the top snapshot into `state` and return it, or null if there is none. */
export function popUndo() {
  const u = state.undo;
  if (!u) return null;
  Object.assign(state, {
    players: u.players,
    cur: u.cur,
    rollsLeft: u.rollsLeft,
    dice: u.dice,
    selected: u.selected,
    sel: new Set(u.sel),
    oneDie: u.oneDie,
    undo: u.prev || null,
  });
  return u;
}
