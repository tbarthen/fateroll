// Shut the Box: roll two dice (or one), flip down open tiles that add up to the roll.
import { $, toast, buzz, HAPTIC } from '../ui.js';
import { state, player, mode, later, pushUndo, dropUndo } from '../game.js';
import { TILES, canMake, openTiles, openSum, oneDieAllowed } from '../rules.js';
import { cleanName, validDice, validIndex } from '../storage.js';
import * as sfx from '../audio.js';

const MAX_SCORE = TILES.reduce((a, b) => a + b, 0);

/** @param {{ table: import('../dice3d.js').DiceTable, save: Function, render: Function, endGameSoon: Function }} app */
export function createShutBox(app) {
  const { table } = app;
  const diceTotal = () => (state.dice ? state.dice.reduce((a, b) => a + b, 0) : 0);
  const selSum = () => [...state.sel].reduce((a, b) => a + b, 0);
  const isOver = () => state.players.every((p) => p.score != null);
  const totals = (p) => ({ grand: p.score ?? openSum(p.tiles) });
  const diceCount = () => (state.oneDie && oneDieAllowed(player().tiles) ? 1 : 2);

  // Tiles and the one/two dice chips are fixed DOM: wire them once.
  for (const n of TILES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tile';
    b.dataset.n = n;
    b.innerHTML = `<span>${n}</span>`;
    b.addEventListener('click', () => tapTile(n));
    $('tiles').appendChild(b);
  }
  const useDice = (one) => {
    state.oneDie = one;
    table.setActiveCount(one ? 1 : 2);
    app.save();
    app.render();
  };
  $('use-one').addEventListener('click', () => useDice(true));
  $('use-two').addEventListener('click', () => useDice(false));

  function tapTile(n) {
    const p = player();
    if (state.rolling || !state.dice || p.tiles[n - 1] === false || p.score != null) return;
    if (state.sel.has(n)) {
      state.sel.delete(n);
      buzz(HAPTIC.off);
    } else if (selSum() + n <= diceTotal()) {
      state.sel.add(n);
      buzz(HAPTIC.on);
    } else {
      toast(`That's more than ${diceTotal()}`); // not added: no buzz, just the reason
      return;
    }
    app.render();
  }

  function roll() {
    if (state.rolling || state.dice || isOver() || player().score != null) return;
    table.setActiveCount(diceCount());
    pushUndo('roll', table.held);
    if (!table.roll()) return dropUndo();
    state.preRoll = null;
    state.rolling = true;
    state.sel = new Set();
    app.save();
    app.render();
  }

  function onSettled() {
    const total = diceTotal();
    app.save();
    app.render();
    if (!canMake(total, openTiles(player().tiles))) later(() => endRound(`No tiles make ${total}`), 900);
  }

  /** Flip the selected tiles. */
  function primary() {
    const p = player();
    if (!state.dice || state.rolling || selSum() !== diceTotal()) return;
    pushUndo('flip', table.held);
    buzz(HAPTIC.commit);
    for (const n of state.sel) p.tiles[n - 1] = false;
    sfx.dieOnWall(0.5); // wooden clack of the tiles going down
    state.sel = new Set();
    state.dice = null;
    if (!oneDieAllowed(p.tiles)) state.oneDie = false;
    app.save();
    app.render();
    if (openTiles(p.tiles).length === 0) {
      toast('SHUT THE BOX!');
      later(() => endRound(null), 900);
    }
  }

  function endRound(reason) {
    const p = player();
    if (p.score != null) return;
    p.score = openSum(p.tiles);
    if (reason) toast(`${reason} · score ${p.score}`);
    state.dice = null;
    state.sel = new Set();
    state.oneDie = false;
    const next = state.players.findIndex((pl) => pl.score == null);
    if (next >= 0) {
      state.cur = next;
      table.setActiveCount(2);
    }
    app.save();
    app.render();
    if (isOver()) app.endGameSoon(900);
  }

  const newPlayer = (name) => ({ name, scores: {}, tiles: TILES.map(() => true), score: null });

  function restore(s) {
    state.players = s.players.map((p, i) => {
      const tiles = TILES.map((n) => !(Array.isArray(p?.tiles) && p.tiles[n - 1] === false));
      const score = Number.isFinite(p?.score) && p.score >= 0 && p.score <= MAX_SCORE ? p.score : null;
      return { name: cleanName(p?.name, i), scores: {}, tiles, score };
    });
    state.cur = validIndex(s.cur, state.players.length);
    if (player().score != null) state.cur = Math.max(0, state.players.findIndex((p) => p.score == null));
    state.oneDie = !!s.oneDie && oneDieAllowed(player().tiles);
    state.sel = new Set();
    const n = diceCount();
    table.setActiveCount(n);
    state.dice = validDice(s.dice, n) ? s.dice : null;
    if (state.dice) table.showValues(state.dice);
  }

  // ---------- Rendering ----------
  function render() {
    const p = player();
    const total = diceTotal();
    const ready = state.dice && !state.rolling;
    for (const el of $('tiles').children) {
      const n = +el.dataset.n;
      const down = p.tiles[n - 1] === false;
      const sel = state.sel.has(n);
      const fits = ready && !down && !sel && selSum() + n <= total;
      el.className = 'tile' + (down ? ' down' : '') + (sel ? ' sel' : '') + (fits ? ' fits' : '');
      el.disabled = down || !ready;
    }
    const pickOne = oneDieAllowed(p.tiles) && !state.dice && !state.rolling && p.score == null;
    $('dice-pick').hidden = !pickOne;
    $('use-one').classList.toggle('on', state.oneDie);
    $('use-two').classList.toggle('on', !state.oneDie);

    let status;
    if (isOver()) status = 'Game over';
    else if (state.rolling) status = 'Rolling…';
    else if (!state.dice) status = 'Tap <b>Roll</b>';
    else if (!canMake(total, openTiles(p.tiles))) status = `Rolled <b>${total}</b> · no tiles fit`;
    else status = `Rolled <b>${total}</b> · tap tiles that add up (${selSum()}/${total})`;

    const canFlip = ready && state.sel.size && selSum() === total;
    return {
      grand: String(openSum(p.tiles)),
      turn: state.players.length > 1 ? `${p.name}'s round` : 'Tiles up',
      rollLabel: 'Roll ',
      rollSub: diceCount() === 1 ? '1 die' : '2 dice',
      rollDisabled: state.rolling || !!state.dice || isOver() || p.score != null,
      action: canFlip ? `Flip ${[...state.sel].sort((a, b) => a - b).join(' + ')}` : null,
      idleAction: 'Flip tiles',
      status,
    };
  }

  function overText(p, isBest) {
    return totals(p).grand === 0
      ? { title: 'You shut the box!', detail: 'Every tile down. Perfect round.' }
      : { title: isBest ? 'New best!' : 'Game over', detail: `Tiles left up: ${openTiles(p.tiles).join(', ')} · lower is better` };
  }

  return {
    panel: 'box',
    undoKind: 'flip',
    build() {},
    render,
    roll,
    onSettled,
    onDieTap() {},
    primary,
    newPlayer,
    restore,
    isOver,
    totals,
    overText,
    diceCount,
    hasStarted: () => state.players.some((p) => p.score != null || openTiles(p.tiles).length < TILES.length) || !!state.dice,
    stripScore: (p, i) => p.score ?? (i === state.cur ? openSum(p.tiles) : '–'),
  };
}
