import { DiceTable } from './dice3d.js';
import { MODES } from './rules.js';
import * as sfx from './audio.js';

// Bump with every release (keep in sync with VERSION in sw.js).
const APP_VERSION = 17;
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
const totalsOf = (p) => M().totals(p.scores, p.extra || 0);
const multi = () => state.players.length > 1;

const table = new DiceTable($('table'), {
  onSettled: (values) => {
    state.rolling = false;
    state.dice = values;
    celebrate(values);
    save();
    render();
  },
  onDieTap: (i) => {
    if (state.rolling || !state.dice || isOver()) return;
    sfx.unlock();
    table.setHeld(i, !table.held[i]);
    try { navigator.vibrate?.(10); } catch { /* ignore */ }
    save();
    render();
  },
});

const filled = (p) => Object.keys(p.scores).length;
const turnNumber = () => filled(player()) + 1;
const isOver = () => state.players.every((p) => filled(p) >= M().turns);

// ---------- Scorecard ----------
const rows = {};
function buildCard() {
  $('col-basic').innerHTML = '';
  $('col-kismet').innerHTML = '';
  for (const k of Object.keys(rows)) delete rows[k];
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
  render();
}

function commit() {
  const id = state.selected;
  if (!id || !state.dice || state.rolling) return;
  const p = player();
  const extra = M().extraFor(state.dice, p.scores);
  p.scores[id] = M().scoreOf(id, state.dice, p.scores);
  p.extra = (p.extra || 0) + extra;
  if (extra) toast(`+${extra} bonus!`);
  state.undo = { cur: state.cur, id, extra, dice: state.dice, rollsLeft: state.rollsLeft, held: table.held.slice() };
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
  if (isOver()) setTimeout(gameOver, 500);
}

function undo() {
  const u = state.undo;
  if (!u || state.rolling || isOver()) return;
  state.cur = u.cur;
  delete player().scores[u.id];
  player().extra = (player().extra || 0) - (u.extra || 0);
  state.dice = u.dice;
  state.rollsLeft = u.rollsLeft;
  state.selected = u.id;
  state.undo = null;
  table.showValues(u.dice, u.held);
  save();
  render();
}

function render() {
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
  if (rows._extra) rows._extra.querySelector('.val').textContent = p.extra ? '+' + p.extra : '';
  const basicDone = m.categories.filter((c) => c.section === 'basic').every((c) => p.scores[c.id] != null);
  rows._basic.querySelector('.val').textContent = t.basic;
  const need = m.bonusTarget - t.basic;
  rows._bonus.querySelector('.val').textContent = t.bonus ? '+' + t.bonus : basicDone ? '0' : need > 0 ? `${need} to go` : '';
  rows._grand.querySelector('.val').textContent = t.grand;
  $('grand').textContent = t.grand;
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

  const score = $('btn-score');
  score.classList.remove('ready', 'undo');
  if (state.selected && state.dice) {
    score.textContent = `Take ${m.scoreOf(state.selected, state.dice, p.scores)} · ${m.cat(state.selected).name}`;
    score.disabled = false;
    score.classList.add('ready');
  } else if (!state.dice && state.undo && !state.rolling && !isOver()) {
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
  else if (allowed) msg = who + 'Joker! Score it in a highlighted box';
  else if (state.rollsLeft > 0) msg = who + 'Hold dice · roll or pick a box';
  else msg = who + 'Last roll · pick a box';
  // Show the values the game counted, so what you see always matches the score.
  const counted = state.dice && !state.rolling
    ? `<span class="counted">${state.dice.map((v, i) => `<span class="cd${table.held[i] ? ' h' : ''}">${'⚀⚁⚂⚃⚄⚅'[v - 1]}</span>`).join('')}</span>`
    : '';
  $('status').innerHTML = counted + msg;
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

// ---------- Actions ----------
function doRoll() {
  sfx.unlock();
  if (state.rolling || state.rollsLeft === 0 || isOver()) return;
  if (table.roll()) {
    state.preRoll = state.dice ? { dice: state.dice, held: table.held.slice() } : null;
    state.rolling = true;
    state.rollsLeft--;
    state.selected = null;
    state.dice = null;
    state.undo = null;
    save();
    render();
  }
}

// Mid-roll saves record the pre-roll state, so a reload mid-roll gives the roll back.
function save() {
  store.set(SAVE_KEY, {
    mode: state.mode,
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
  buildCard();
  for (const id of Object.keys(MODES)) $('rules-' + id).hidden = id !== state.mode;
}

function newGame(names, mode = state.mode) {
  setMode(mode);
  state.players = (names && names.length ? names : ['You']).map((name) => ({ name, scores: {}, extra: 0 }));
  state.cur = 0;
  state.rollsLeft = 3;
  state.dice = null;
  state.selected = null;
  state.undo = null;
  table.placeDiceInRow();
  save();
  render();
}

function gameOver() {
  const best = store.get(BEST_KEY, []);
  const date = new Date().toISOString().slice(0, 10);
  const entries = state.players.map((p, i) => ({ score: totalsOf(p).grand, name: p.name, date, id: Date.now() + i, mode: state.mode }));
  best.push(...entries);
  best.sort((a, b) => b.score - a.score);
  // Keep the top 10 per mode
  const kept = Object.keys(MODES).flatMap((mid) => best.filter((e) => (e.mode || 'kismet') === mid).slice(0, 10));
  kept.sort((a, b) => b.score - a.score);
  store.set(BEST_KEY, kept);
  const top = kept.filter((e) => (e.mode || 'kismet') === state.mode);
  store.del(SAVE_KEY);

  const ids = new Set(entries.map((e) => e.id));
  if (multi()) {
    const ranked = [...state.players].map((p) => ({ p, t: totalsOf(p) })).sort((a, b) => b.t.grand - a.t.grand);
    const tie = ranked[1] && ranked[1].t.grand === ranked[0].t.grand;
    $('over-title').textContent = tie ? "It's a tie!" : `${ranked[0].p.name} wins!`;
    $('over-score').textContent = ranked[0].t.grand;
    $('over-detail').innerHTML = ranked.map((r) => `${esc(r.p.name)}: <b>${r.t.grand}</b>`).join(' · ');
  } else {
    const t = totalsOf(player());
    const m = M();
    const rank = top.findIndex((e) => ids.has(e.id));
    $('over-title').textContent = rank === 0 && top.length > 1 ? 'New high score!' : 'Game over';
    $('over-score').textContent = t.grand;
    $('over-detail').textContent = `${m.basicLabel} ${t.basic} · Bonus ${t.bonus} · ${m.lowerLabel} ${t.lower}${t.extra ? ` · 5-Kind bonus ${t.extra}` : ''}`;
  }
  fillBest($('over-best'), top, ids);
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
setMode(store.get(MODE_KEY, 'kismet'));
$('btn-roll').addEventListener('click', doRoll);
$('btn-score').addEventListener('click', () => {
  sfx.unlock();
  if ($('btn-score').classList.contains('undo')) undo();
  else commit();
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
$('btn-again').addEventListener('click', () => newGame(state.players.map((p) => p.name), state.mode));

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
