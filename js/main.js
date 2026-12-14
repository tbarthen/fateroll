import { DiceTable } from './dice3d.js';
import { MODES, canMake } from './rules.js';
import * as sfx from './audio.js';

// Bump with every release (keep in sync with VERSION in sw.js).
const APP_VERSION = 34;
const VERSION_KEY = 'fateroll.version';
const MODE_KEY = 'fateroll.mode.v1';
const SAVE_KEY = 'fateroll.game.v2';
const BEST_KEY = 'fateroll.best.v1';
const SOUND_KEY = 'fateroll.sound.v1';
const NAMES_KEY = 'fateroll.names.v1';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const state = {
  mode: 'kismet',
  players: [{ name: 'You', scores: {}, extra: 0 }],
  cur: 0,
  rollsLeft: 3,
  dice: null, // values after a roll
  selected: null,
  rolling: false,
  undo: null,
};
const player = () => state.players[state.cur];
const M = () => MODES[state.mode];
const isBox = () => !!M().box;
const TILES = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const openTiles = (p) => TILES.filter((n) => p.tiles?.[n - 1] !== false);
const openSum = (p) => openTiles(p).reduce((a, b) => a + b, 0);
const totalsOf = (p) => (isBox() ? { grand: p.score ?? openSum(p) } : M().totals(p.scores, p.extra || 0));
const multi = () => state.players.length > 1;

const table = new DiceTable($('table'), {
  onSettled: (values) => {
    state.rolling = false;
    state.dice = values;
    if (isBox()) return boxSettled();
    celebrate(values);
    save();
    render();
  },
  onDieTap: (i) => {
    if (isBox()) return;
    if (isOver()) return;
    if (state.rolling || !state.dice) {
      // Tap didn't count. No buzz: a buzz means "held", so a rejected tap must stay
      // silent or it reads as a hold. The toast says why.
      toast(state.rolling ? 'Wait for the dice to stop' : 'Roll first');
      return;
    }
    sfx.unlock();
    const hold = !table.held[i];
    table.setHeld(i, hold);
    buzz(hold ? 40 : [15, 60, 15]); // hold: one firm tap · release: two light taps
    save();
    render();
  },
});

const filled = (p) => Object.keys(p.scores).length;
const turnNumber = () => filled(player()) + 1;
const isOver = () => (isBox() ? state.players.every((p) => p.score != null) : state.players.every((p) => filled(p) >= M().turns));

// ---------- Scorecard ----------
const rows = {};
function buildCard() {
  $('col-basic').innerHTML = '';
  $('col-kismet').innerHTML = '';
  for (const k of Object.keys(rows)) delete rows[k];
  if (isBox()) return;
  const m = M();
  const mk = (parent, id, name, cls = '') => {
    const b = document.createElement(id ? 'button' : 'div');
    b.className = 'row ' + cls;
    b.innerHTML = `<span class="name">${name}</span><span class="val"></span>`;
    if (id) {
      b.type = 'button';
      b.addEventListener('click', () => pick(id));
    }
    parent.appendChild(b);
    return b;
  };
  for (const c of m.categories) rows[c.id] = mk(c.section === 'basic' ? $('col-basic') : $('col-kismet'), c.id, c.name);
  if (m.joker) rows._extra = mk($('col-kismet'), null, '5-Kind bonus', 'sub');
  rows._basic = mk($('col-basic'), null, `${m.basicLabel} total`, 'sub');
  rows._bonus = mk($('col-basic'), null, 'Bonus', 'sub');
  rows._grand = mk($('col-basic'), null, 'Total', 'total');
}

function pick(id) {
  if (state.rolling || !state.dice || player().scores[id] != null) return;
  const allowed = M().allowed(state.dice, player().scores);
  if (allowed && !allowed.has(id)) return;
  sfx.unlock();
  state.selected = state.selected === id ? null : id;
  buzz(state.selected ? 40 : [15, 60, 15]); // pick: firm tap · unpick: two light taps
  render();
}

// ---------- Undo ----------
// The last scoring move (Kismet/Classic box, or Shut the Box flip) can be taken back
// until the next roll, including the move that ended the game.
let pending = [];
function later(fn, ms) {
  pending.push(setTimeout(fn, ms));
}
// Undo is a stack of snapshots taken before each roll, score or flip in the
// current game, so mistakes can be stepped back one at a time.
const UNDO_DEPTH = 30;
function snapshot(kind) {
  let prev = state.undo;
  let depth = 1;
  for (let u = prev; u; u = u.prev) if (++depth > UNDO_DEPTH) { u.prev = null; break; }
  return {
    kind,
    prev,
    players: JSON.parse(JSON.stringify(state.players)),
    cur: state.cur,
    rollsLeft: state.rollsLeft,
    dice: state.dice ? state.dice.slice() : null,
    held: table.held.slice(),
    selected: state.selected,
    sel: [...(state.sel || [])],
    oneDie: state.oneDie,
  };
}
function undo() {
  const u = state.undo;
  if (!u || state.rolling) return;
  pending.forEach(clearTimeout);
  pending = [];
  if ($('dlg-over').open) $('dlg-over').close();
  if (state.bestIds) {
    const ids = new Set(state.bestIds);
    store.set(BEST_KEY, store.get(BEST_KEY, []).filter((e) => !ids.has(e.id)));
    state.bestIds = null;
  }
  state.players = u.players;
  state.cur = u.cur;
  state.rollsLeft = u.rollsLeft;
  state.dice = u.dice;
  state.selected = u.selected;
  state.sel = new Set(u.sel);
  state.oneDie = u.oneDie;
  state.undo = u.prev || null;
  if (isBox()) table.setActiveCount(u.dice ? u.dice.length : u.oneDie ? 1 : 2);
  if (u.dice) table.showValues(u.dice, u.held);
  else table.placeDiceInRow();
  buzz([15, 60, 15]);
  toast(u.kind === 'roll' ? 'Roll undone' : u.kind === 'flip' ? 'Flip undone' : 'Score undone');
  save();
  render();
}

function commit() {
  const id = state.selected;
  if (!id || !state.dice || state.rolling) return;
  const snap = snapshot('score');
  buzz([40, 50, 70]); // scored: a firmer double
  const p = player();
  const extra = M().extraFor(state.dice, p.scores);
  p.scores[id] = M().scoreOf(id, state.dice, p.scores);
  p.extra = (p.extra || 0) + extra;
  if (extra) toast(`+${extra} bonus!`);
  state.undo = snap;
  rows[id].classList.remove('flash');
  void rows[id].offsetWidth;
  rows[id].classList.add('flash');
  state.selected = null;
  state.dice = null;
  state.rollsLeft = 3;
  table.held.forEach((h, i) => h && table.setHeld(i, false));
  if (multi()) {
    // Next player who still has boxes left
    for (let k = 1; k <= state.players.length; k++) {
      const n = (state.cur + k) % state.players.length;
      if (filled(state.players[n]) < M().turns) { state.cur = n; break; }
    }
  }
  save();
  render();
  if (isOver()) later(gameOver, 500);
}

function render() {
  $('btn-undo').classList.toggle('ready', !!state.undo && !state.rolling);
  if (isBox()) return renderBox();
  const p = player();
  const m = M();
  const t = totalsOf(p);
  const allowed = state.dice && !state.rolling ? m.allowed(state.dice, p.scores) : null;
  for (const c of m.categories) {
    const r = rows[c.id];
    const used = p.scores[c.id] != null;
    const blocked = !used && allowed && !allowed.has(c.id);
    const potential = !used && !blocked && state.dice && !state.rolling ? m.scoreOf(c.id, state.dice, p.scores) : null;
    r.className = 'row' + (c.name.length > 18 ? ' long' : '') + (used ? ' used' : '') + (potential != null ? ' avail' : '') + (potential === 0 ? ' zero' : '') + (state.selected === c.id ? ' selected' : '');
    r.querySelector('.val').textContent = used ? p.scores[c.id] : potential ?? '';
    r.title = c.hint;
    r.disabled = used || blocked;
  }
  // While a box is picked but not taken, the totals preview what taking it would do.
  // Preview values are styled differently and vanish if the pick is changed or cleared.
  let pv = null;
  let pScores = p.scores;
  let pExtra = p.extra || 0;
  if (state.selected && state.dice && !state.rolling) {
    pScores = { ...p.scores, [state.selected]: m.scoreOf(state.selected, state.dice, p.scores) };
    pExtra += m.extraFor(state.dice, p.scores);
    pv = m.totals(pScores, pExtra);
  }
  const shown = pv || t;
  const setTotal = (row, text, changed) => {
    row.querySelector('.val').textContent = text;
    row.classList.toggle('preview', !!changed);
  };
  if (rows._extra) setTotal(rows._extra, pExtra ? '+' + pExtra : '', pExtra !== (p.extra || 0));
  const basicDone = m.categories.filter((c) => c.section === 'basic').every((c) => pScores[c.id] != null);
  setTotal(rows._basic, shown.basic, shown.basic !== t.basic);
  const need = m.bonusTarget - shown.basic;
  const bonusText = (b, done, n) => (b ? '+' + b : done ? '0' : n > 0 ? `${n} to go` : '');
  const oldBonus = bonusText(t.bonus, m.categories.filter((c) => c.section === 'basic').every((c) => p.scores[c.id] != null), m.bonusTarget - t.basic);
  const newBonus = bonusText(shown.bonus, basicDone, need);
  setTotal(rows._bonus, newBonus, newBonus !== oldBonus);
  setTotal(rows._grand, shown.grand, shown.grand !== t.grand);
  $('grand').innerHTML = pv && pv.grand !== t.grand ? `<span class="pv-num">${pv.grand}</span>` : String(t.grand);
  $('turn').textContent = isOver() ? 'Game over' : `Turn ${Math.min(turnNumber(), m.turns)}/${m.turns}`;

  // Player strip (pass-and-play)
  const strip = $('players');
  strip.hidden = !multi();
  if (multi()) {
    strip.innerHTML = state.players
      .map((pl, i) => `<span class="pl${i === state.cur ? ' cur' : ''}">${esc(pl.name)} <b>${totalsOf(pl).grand}</b></span>`)
      .join('');
  }

  const roll = $('btn-roll');
  const allHeld = table.held.every(Boolean);
  roll.disabled = state.rolling || state.rollsLeft === 0 || isOver() || (state.dice && allHeld);
  $('rolls-left').textContent = `${state.rollsLeft} left`;
  const free = table.held.filter((h) => !h).length;
  roll.firstChild.textContent = state.dice && state.rollsLeft > 0 && free > 0 && free < table.held.length ? `Roll ${free} ` : 'Roll ';

  const score = $('btn-score');
  score.classList.remove('ready', 'undo');
  if (state.selected && state.dice) {
    score.textContent = `Take ${m.scoreOf(state.selected, state.dice, p.scores)} · ${m.cat(state.selected).name}`;
    score.disabled = false;
    score.classList.add('ready');
  } else if (!state.dice && state.undo?.kind === 'score' && !state.rolling && !isOver()) {
    score.textContent = 'Undo last score';
    score.disabled = false;
    score.classList.add('undo');
  } else {
    score.textContent = state.dice ? 'Pick a box' : 'Score';
    score.disabled = true;
  }

  const who = multi() ? `<b>${esc(p.name)}</b> · ` : '';
  let msg;
  if (isOver()) msg = multi() ? 'Game over' : `Final score <b>${t.grand}</b>`;
  else if (state.rolling) msg = who + 'Rolling…';
  else if (!state.dice) msg = who + (turnNumber() === 1 && !multi() ? `${m.label} rules · tap <b>Roll</b> to start` : 'Tap <b>Roll</b> for your turn');
  else if (pv) msg = who + `Preview <span class="pv-num">${pv.grand}</span> · tap <b>Take</b> to keep it`;
  else if (allowed) msg = who + 'Joker! Score it in a highlighted box';
  else if (state.rollsLeft > 0) msg = who + 'Hold dice · roll or pick a box';
  else msg = who + 'Last roll · pick a box';
  // Show the values the game counted, so what you see always matches the score.
  const counted = state.dice && !state.rolling
    ? `<span class="counted">${state.dice.map((v, i) => `<span class="cd${table.held[i] ? ' h' : ''}">${'⚀⚁⚂⚃⚄⚅'[v - 1]}</span>`).join('')}</span>`
    : '';
  $('status').innerHTML = counted + msg;
}

function buzz(pattern) {
  try { navigator.vibrate?.(pattern); } catch { /* ignore */ }
}

// ---------- Celebration ----------
let toastTimer;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1600);
}
function celebrate(d) {
  const m = M();
  const sc = player().scores;
  const score = (id) => (m.cat(id) ? m.scoreOf(id, d, sc) : 0);
  const open = (id) => m.cat(id) && sc[id] == null;
  if (state.mode === 'classic') {
    if (score('fiveKind') || m.jokerActive(d, sc)) toast('FIVE OF A KIND!');
    else if (score('largeStraight') && open('largeStraight')) toast('Large straight!');
    else if (score('fourKind') && open('fourKind')) toast('Four of a kind!');
    else if (score('fullHouse') && open('fullHouse')) toast('Full house!');
    return;
  }
  if (score('kismet')) toast('KISMET!');
  else if (score('fullHouseSameColor') && open('fullHouseSameColor')) toast('Same-color full house!');
  else if (score('fourKind') && open('fourKind')) toast('Four of a kind!');
  else if (score('straight') && open('straight')) toast('Straight!');
  else if (score('flush') && open('flush')) toast('Flush!');
}

// ---------- Shut the Box ----------
const diceTotal = () => (state.dice ? state.dice.reduce((x, y) => x + y, 0) : 0);
const selSum = () => [...(state.sel || [])].reduce((x, y) => x + y, 0);
const oneDieAllowed = (p) => [7, 8, 9].every((n) => p.tiles[n - 1] === false);

function buildTiles() {
  const box = $('tiles');
  box.innerHTML = '';
  for (const n of TILES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tile';
    b.dataset.n = n;
    b.innerHTML = `<span>${n}</span>`;
    b.addEventListener('click', () => tapTile(n));
    box.appendChild(b);
  }
}

function tapTile(n) {
  const p = player();
  if (state.rolling || !state.dice || p.tiles[n - 1] === false || p.score != null) return;
  sfx.unlock();
  if (!state.sel) state.sel = new Set();
  if (state.sel.has(n)) {
    state.sel.delete(n);
    buzz([15, 60, 15]);
  } else if (selSum() + n <= diceTotal()) {
    state.sel.add(n);
    buzz(40);
  } else {
    // Not added: no buzz (a buzz means "picked"), just the reason.
    toast(`That's more than ${diceTotal()}`);
    return;
  }
  render();
}

function boxRoll() {
  const p = player();
  if (state.rolling || state.dice || isOver() || p.score != null) return;
  table.setActiveCount(state.oneDie && oneDieAllowed(p) ? 1 : 2);
  const snap = snapshot('roll');
  if (table.roll()) {
    state.undo = snap;
    state.preRoll = null;
    state.rolling = true;
    state.sel = new Set();
    save();
    render();
  }
}

function boxSettled() {
  const p = player();
  const total = diceTotal();
  if (!canMake(total, openTiles(p))) {
    save();
    render();
    later(() => endBoxRound(`No tiles make ${total}`), 900);
    return;
  }
  save();
  render();
}

function boxFlip() {
  const p = player();
  if (!state.dice || selSum() !== diceTotal()) return;
  state.undo = snapshot('flip');
  buzz([40, 50, 70]);
  for (const n of state.sel) p.tiles[n - 1] = false;
  sfx.dieOnWall(0.5); // wooden clack of the tiles going down
  state.sel = new Set();
  state.dice = null;
  if (!oneDieAllowed(p)) state.oneDie = false;
  if (openTiles(p).length === 0) {
    save();
    render();
    toast('SHUT THE BOX!');
    later(() => endBoxRound(null), 900);
    return;
  }
  save();
  render();
}

function endBoxRound(reason) {
  const p = player();
  if (p.score != null) return;
  p.score = openSum(p);
  if (reason) toast(`${reason} · score ${p.score}`);
  state.dice = null;
  state.sel = new Set();
  state.oneDie = false;
  const next = state.players.findIndex((pl) => pl.score == null);
  if (next >= 0) {
    state.cur = next;
    table.setActiveCount(2);
  }
  save();
  render();
  if (isOver()) later(gameOver, 900);
}

function renderBox() {
  const p = player();
  const total = diceTotal();
  const ready = state.dice && !state.rolling;
  const tiles = $('tiles').children;
  for (const el of tiles) {
    const n = +el.dataset.n;
    const down = p.tiles[n - 1] === false;
    const sel = state.sel?.has(n);
    const fits = ready && !down && !sel && selSum() + n <= total;
    el.className = 'tile' + (down ? ' down' : '') + (sel ? ' sel' : '') + (fits ? ' fits' : '');
    el.disabled = down || !ready;
  }
  $('grand').textContent = openSum(p);
  $('turn').textContent = isOver() ? 'Game over' : multi() ? `${p.name}'s round` : 'Tiles up';
  const strip = $('players');
  strip.hidden = !multi();
  if (multi()) {
    strip.innerHTML = state.players
      .map((pl, i) => `<span class="pl${i === state.cur && !isOver() ? ' cur' : ''}">${esc(pl.name)} <b>${pl.score ?? (i === state.cur ? openSum(pl) : '–')}</b></span>`)
      .join('');
  }
  const allowOne = oneDieAllowed(p) && !state.dice && !state.rolling && p.score == null;
  $('dice-pick').hidden = !allowOne;
  $('use-one').classList.toggle('on', !!state.oneDie);
  $('use-two').classList.toggle('on', !state.oneDie);

  const roll = $('btn-roll');
  roll.firstChild.textContent = 'Roll ';
  roll.disabled = state.rolling || !!state.dice || isOver() || p.score != null;
  $('rolls-left').textContent = state.oneDie && oneDieAllowed(p) ? '1 die' : '2 dice';
  const flip = $('btn-score');
  flip.classList.remove('ready', 'undo');
  if (ready && state.sel?.size && selSum() === total) {
    flip.textContent = `Flip ${[...state.sel].sort((a, b) => a - b).join(' + ')}`;
    flip.disabled = false;
    flip.classList.add('ready');
  } else if (!ready && state.undo?.kind === 'flip' && !state.rolling && !isOver()) {
    flip.textContent = 'Undo last flip';
    flip.disabled = false;
    flip.classList.add('undo');
  } else {
    flip.textContent = 'Flip tiles';
    flip.disabled = true;
  }
  const who = multi() ? `<b>${esc(p.name)}</b> · ` : '';
  const counted = ready ? `<span class="counted">${state.dice.map((v) => `<span class="cd">${'⚀⚁⚂⚃⚄⚅'[v - 1]}</span>`).join('')}</span>` : '';
  let msg;
  if (isOver()) msg = 'Game over';
  else if (state.rolling) msg = who + 'Rolling…';
  else if (!state.dice) msg = who + 'Tap <b>Roll</b>';
  else if (!canMake(total, openTiles(p))) msg = who + `Rolled <b>${total}</b> · no tiles fit`;
  else msg = who + `Rolled <b>${total}</b> · tap tiles that add up (${selSum()}/${total})`;
  $('status').innerHTML = counted + msg;
}

function restoreBox(s) {
  const players = s.players.map((p, i) => {
    const tiles = TILES.map((n) => !(Array.isArray(p?.tiles) && p.tiles[n - 1] === false));
    const score = Number.isFinite(p?.score) && p.score >= 0 && p.score <= 45 ? p.score : null;
    return { name: String(p?.name || `Player ${i + 1}`).slice(0, 14), scores: {}, tiles, score };
  });
  state.players = players;
  state.cur = Number.isInteger(s.cur) && s.cur >= 0 && s.cur < players.length ? s.cur : 0;
  if (player().score != null) state.cur = Math.max(0, players.findIndex((p) => p.score == null));
  state.oneDie = !!s.oneDie && oneDieAllowed(player());
  state.sel = new Set();
  const n = state.oneDie ? 1 : 2;
  table.setActiveCount(n);
  const validDice = Array.isArray(s.dice) && s.dice.length === n && s.dice.every((v) => Number.isInteger(v) && v >= 1 && v <= 6);
  state.dice = validDice ? s.dice : null;
  if (validDice) table.showValues(s.dice);
  if (isOver()) newGame(players.map((p) => p.name), state.mode);
}

// ---------- Actions ----------
function doRoll() {
  sfx.unlock();
  if (isBox()) return boxRoll();
  if (state.rolling || state.rollsLeft === 0 || isOver()) return;
  const snap = snapshot('roll');
  if (table.roll()) {
    state.undo = snap;
    state.preRoll = state.dice ? { dice: state.dice, held: table.held.slice() } : null;
    state.rolling = true;
    state.rollsLeft--;
    state.selected = null;
    state.dice = null;
    save();
    render();
  }
}

// Mid-roll saves record the pre-roll state, so a reload mid-roll gives the roll back.
function save() {
  store.set(SAVE_KEY, {
    mode: state.mode,
    oneDie: state.oneDie,
    players: state.players,
    cur: state.cur,
    rollsLeft: state.rolling ? state.rollsLeft + 1 : state.rollsLeft,
    dice: state.rolling ? state.preRoll?.dice ?? null : state.dice,
    held: state.rolling ? state.preRoll?.held ?? [] : state.dice ? table.held.slice() : [],
  });
}

function restore() {
  let s = store.get(SAVE_KEY, null);
  if (!s) {
    const v1 = store.get('fateroll.game.v1', null); // earlier version's save
    if (v1 && v1.scores) s = { players: [{ name: 'You', scores: v1.scores }] };
    store.del('fateroll.game.v1');
  }
  if (!s || !Array.isArray(s.players) || !s.players.length || s.players.length > 4) return;
  setMode(MODES[s.mode] ? s.mode : 'kismet');
  if (isBox()) return restoreBox(s);
  const ids = M().ids;
  const players = s.players.map((p, i) => {
    const scores = {};
    if (p && typeof p.scores === 'object') {
      for (const [k, v] of Object.entries(p.scores)) if (ids.has(k) && Number.isFinite(v) && v >= 0) scores[k] = v;
    }
    const extra = Number.isFinite(p?.extra) && p.extra > 0 ? p.extra : 0;
    return { name: String(p?.name || `Player ${i + 1}`).slice(0, 14), scores, extra };
  });
  state.players = players;
  state.cur = Number.isInteger(s.cur) && s.cur >= 0 && s.cur < players.length ? s.cur : 0;
  state.rollsLeft = Number.isInteger(s.rollsLeft) && s.rollsLeft >= 0 && s.rollsLeft <= 3 ? s.rollsLeft : 3;
  const validDice = Array.isArray(s.dice) && s.dice.length === 5 && s.dice.every((v) => Number.isInteger(v) && v >= 1 && v <= 6);
  if (validDice && state.rollsLeft < 3) {
    state.dice = s.dice;
    table.showValues(s.dice, Array.isArray(s.held) ? s.held.map(Boolean) : []);
  } else {
    state.dice = null;
    state.rollsLeft = 3;
  }
  if (isOver()) {
    // Finished game left over — start fresh.
    newGame(players.map((p) => p.name), state.mode);
  }
}

function setMode(mode) {
  state.mode = MODES[mode] ? mode : 'kismet';
  store.set(MODE_KEY, state.mode);
  table.setColored(M().colored);
  table.setActiveCount(isBox() ? (state.oneDie ? 1 : 2) : 5);
  $('card').hidden = isBox();
  $('box').hidden = !isBox();
  buildCard();
  for (const id of Object.keys(MODES)) $('rules-' + id).hidden = id !== state.mode;
}

function newGame(names, mode = state.mode) {
  setMode(mode);
  state.oneDie = false;
  table.setActiveCount(isBox() ? 2 : 5);
  state.players = (names && names.length ? names : ['You']).map((name) =>
    isBox() ? { name, scores: {}, tiles: TILES.map(() => true), score: null } : { name, scores: {}, extra: 0 });
  state.sel = new Set();
  state.cur = 0;
  state.rollsLeft = 3;
  state.dice = null;
  state.selected = null;
  state.undo = null;
  state.bestIds = null;
  pending.forEach(clearTimeout);
  pending = [];
  table.placeDiceInRow();
  save();
  render();
}

function gameOver() {
  if (!isOver()) return;
  const best = store.get(BEST_KEY, []);
  const date = new Date().toISOString().slice(0, 10);
  const entries = state.players.map((p, i) => ({ score: totalsOf(p).grand, name: p.name, date, id: Date.now() + i, mode: state.mode }));
  best.push(...entries);
  // Keep the top 10 per mode (Shut the Box: lowest is best)
  const kept = Object.keys(MODES).flatMap((mid) => {
    const dir = MODES[mid].lowerIsBetter ? 1 : -1;
    return best.filter((e) => (e.mode || 'kismet') === mid).sort((a, b) => dir * (a.score - b.score)).slice(0, 10);
  });
  store.set(BEST_KEY, kept);
  state.bestIds = entries.map((e) => e.id);
  const top = kept.filter((e) => (e.mode || 'kismet') === state.mode);
  store.del(SAVE_KEY);

  const ids = new Set(entries.map((e) => e.id));
  if (multi()) {
    const dir = M().lowerIsBetter ? 1 : -1;
    const ranked = [...state.players].map((p) => ({ p, t: totalsOf(p) })).sort((a, b) => dir * (a.t.grand - b.t.grand));
    const tie = ranked[1] && ranked[1].t.grand === ranked[0].t.grand;
    $('over-title').textContent = tie ? "It's a tie!" : `${ranked[0].p.name} wins!`;
    $('over-score').textContent = ranked[0].t.grand;
    $('over-detail').innerHTML = ranked.map((r) => `${esc(r.p.name)}: <b>${r.t.grand}</b>`).join(' · ');
  } else {
    const t = totalsOf(player());
    const m = M();
    const rank = top.findIndex((e) => ids.has(e.id));
    $('over-title').textContent = isBox() && t.grand === 0 ? 'You shut the box!' : rank === 0 && top.length > 1 ? (isBox() ? 'New best!' : 'New high score!') : 'Game over';
    $('over-score').textContent = t.grand;
    if (isBox()) $('over-detail').textContent = t.grand === 0 ? 'Every tile down. Perfect round.' : `Tiles left up: ${openTiles(player()).join(', ')} · lower is better`;
    else $('over-detail').textContent = `${m.basicLabel} ${t.basic} · Bonus ${t.bonus} · ${m.lowerLabel} ${t.lower}${t.extra ? ` · 5-Kind bonus ${t.extra}` : ''}`;
  }
  fillBest($('over-best'), top, ids);
  $('btn-over-undo').hidden = !state.undo;
  $('dlg-over').showModal();
}

function fillBest(ol, list, highlight = new Set()) {
  const showNames = list.some((e) => e.name && e.name !== 'You');
  ol.innerHTML = list.length
    ? list
        .map((e) => `<li class="${highlight.has(e.id) ? 'me' : ''}">${e.score}${showNames && e.name ? ' · ' + esc(e.name) : ''} <small>· ${e.date}</small></li>`)
        .join('')
    : '<li>No games yet</li>';
}

// ---------- New game dialog ----------
function openNewGame() {
  const saved = store.get(NAMES_KEY, []);
  const count = $('np-count');
  const box = $('np-names');
  const draw = () => {
    const n = +count.value;
    const prev = [...box.querySelectorAll('input')].map((i) => i.value);
    box.innerHTML = '';
    for (let i = 0; i < n; i++) {
      const inp = document.createElement('input');
      inp.maxLength = 14;
      inp.placeholder = n === 1 ? 'You' : `Player ${i + 1}`;
      inp.value = prev[i] ?? (n > 1 ? saved[i] || '' : '');
      box.appendChild(inp);
    }
  };
  count.onchange = draw;
  count.value = String(state.players.length);
  $('np-mode').value = state.mode;
  box.innerHTML = '';
  draw();
  $('dlg-new').showModal();
}
$('np-start').addEventListener('click', (e) => {
  e.preventDefault();
  const inputs = [...$('np-names').querySelectorAll('input')];
  const names = inputs.map((inp) => inp.value.trim() || inp.placeholder);
  if (names.length > 1) store.set(NAMES_KEY, names);
  $('dlg-new').close();
  newGame(names, $('np-mode').value);
});

// ---------- Wire up ----------
// Size the layout to the area actually visible on screen. Some phones report a
// "viewport height" that runs under the system bars, which made the page scroll.
function fitViewport() {
  const h = Math.round(window.visualViewport?.height || window.innerHeight);
  const st = document.documentElement.style;
  st.setProperty('--app-h', `${h}px`);
  st.setProperty('--vh', `${h / 100}px`);
}
fitViewport();
window.addEventListener('resize', fitViewport);
window.visualViewport?.addEventListener('resize', fitViewport);
window.addEventListener('orientationchange', () => setTimeout(fitViewport, 300));

buildTiles();
$('use-one').addEventListener('click', () => { state.oneDie = true; table.setActiveCount(1); save(); render(); });
$('use-two').addEventListener('click', () => { state.oneDie = false; table.setActiveCount(2); save(); render(); });
setMode(store.get(MODE_KEY, 'kismet'));
$('btn-roll').addEventListener('click', doRoll);
$('btn-score').addEventListener('click', () => {
  sfx.unlock();
  if ($('btn-score').classList.contains('undo')) return undo();
  if (isBox()) return boxFlip();
  commit();
});
$('btn-rules').addEventListener('click', () => $('dlg-rules').showModal());
$('btn-menu').addEventListener('click', () => $('dlg-menu').showModal());
$('btn-new').addEventListener('click', () => {
  $('dlg-menu').close();
  const started = state.players.some((p) => filled(p) > 0) || state.dice;
  if (!started || isOver() || confirm('Abandon this game and start a new one?')) openNewGame();
});
$('btn-best').addEventListener('click', () => {
  $('dlg-menu').close();
  $('best-title').textContent = `High scores · ${M().label}`;
  fillBest($('best-list'), store.get(BEST_KEY, []).filter((e) => (e.mode || 'kismet') === state.mode));
  $('dlg-best').showModal();
});
$('btn-undo').addEventListener('click', () => {
  if (state.rolling) return;
  if (state.undo) return undo();
  toast('Nothing to undo');
});
$('btn-over-undo').addEventListener('click', undo);
$('btn-again').addEventListener('click', () => newGame(state.players.map((p) => p.name), state.mode));
for (const btn of document.querySelectorAll('.over-modes button')) {
  btn.addEventListener('click', () => {
    newGame(state.players.map((p) => p.name), btn.value);
  });
}

const soundBtn = $('btn-sound');
function setSound(on) {
  sfx.setEnabled(on);
  soundBtn.textContent = on ? '🔊' : '🔇';
  store.set(SOUND_KEY, on);
}
setSound(store.get(SOUND_KEY, true) !== false);
soundBtn.addEventListener('click', () => { sfx.unlock(); setSound(!sfx.isEnabled()); });

// Re-arm audio when returning to the app (iOS suspends it).
document.addEventListener('visibilitychange', () => { if (!document.hidden) sfx.unlock(); });

restore();
if (isBox() && !state.players[0].tiles) newGame(['You'], 'shut'); // Shut the Box chosen, no saved round
render();

// Version label + one-time "updated" notice
$('app-version').textContent = `Version ${APP_VERSION}`;
const seenVersion = store.get(VERSION_KEY, null);
if (seenVersion !== APP_VERSION) {
  if (seenVersion != null || store.get(BEST_KEY, null) || store.get(SAVE_KEY, null)) setTimeout(() => toast(`Updated to v${APP_VERSION}`), 700);
  store.set(VERSION_KEY, APP_VERSION);
}

// ---------- Updates ----------
// version.json on the server holds the latest version number. If it's newer than this
// copy, drop the offline cache and reload so the new files are fetched fresh.
let updating = false;
async function checkForUpdate(manual = false) {
  if (updating || (location.protocol !== 'https:' && location.hostname !== 'localhost')) {
    if (manual) toast(`Version ${APP_VERSION}`);
    return;
  }
  try {
    const res = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
    const latest = (await res.json()).version;
    // Guard against a reload loop while the server's files are still propagating.
    let tried = null;
    try { tried = JSON.parse(sessionStorage.getItem('fateroll.updateTry') || 'null'); } catch { /* ignore */ }
    const recentlyTried = tried && tried.v === latest && Date.now() - tried.t < 90000;
    if (latest > APP_VERSION && recentlyTried) {
      if (manual) toast(`v${latest} is still arriving · try again in a minute`);
    } else if (latest > APP_VERSION) {
      updating = true;
      try { sessionStorage.setItem('fateroll.updateTry', JSON.stringify({ v: latest, t: Date.now() })); } catch { /* ignore */ }
      toast(`Updating to v${latest}…`);
      while (state.rolling) await new Promise((r) => setTimeout(r, 300)); // let the dice land
      save();
      if (window.caches) await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
      const reg = await navigator.serviceWorker?.getRegistration();
      await reg?.update().catch(() => {});
      setTimeout(() => location.reload(), 600);
    } else if (manual) {
      toast(`Up to date · v${APP_VERSION}`);
    }
  } catch {
    if (manual) toast('Offline · can’t check');
  }
}
$('btn-update').addEventListener('click', () => { $('dlg-menu').close(); checkForUpdate(true); });
checkForUpdate();
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkForUpdate(); });

// Exposed for automated testing
window.__fateroll = { state, table, MODES, totalsOf, render };

// Updates: check whenever the app comes to the foreground (and every 5 min while open);
// when a new version takes over, reload straight away (the game state is saved).
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    const check = () => reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    setInterval(check, 5 * 60 * 1000);
  }).catch(() => {});
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    const go = () => { reloading = true; location.reload(); };
    // Don't yank the table away mid-roll; reload once the dice settle.
    if (!state.rolling) go();
    else { const t = setInterval(() => { if (!state.rolling) { clearInterval(t); go(); } }, 300); }
  });
}
