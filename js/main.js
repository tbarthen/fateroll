import { DiceTable } from './dice3d.js';
import { CATEGORIES, totals, basicBonus } from './rules.js';
import * as sfx from './audio.js';

const TURNS = CATEGORIES.length; // 15
const SAVE_KEY = 'fateroll.game.v1';
const BEST_KEY = 'fateroll.best.v1';
const SOUND_KEY = 'fateroll.sound.v1';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

const state = {
  scores: {},
  rollsLeft: 3,
  dice: null, // current values after a roll
  selected: null,
  rolling: false,
};

const table = new DiceTable($('table'), {
  onSettled: (values) => {
    state.rolling = false;
    state.dice = values;
    render();
  },
  onDieTap: (i) => {
    if (state.rolling || !state.dice || state.rollsLeft === 0 || isOver()) return;
    sfx.unlock();
    table.setHeld(i, !table.held[i]);
    render();
  },
});

function turnNumber() {
  return Object.keys(state.scores).length + 1;
}
function isOver() {
  return Object.keys(state.scores).length >= TURNS;
}

// ---------- Scorecard ----------
const rows = {};
function buildCard() {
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
  for (const c of CATEGORIES) rows[c.id] = mk(c.section === 'basic' ? $('col-basic') : $('col-kismet'), c.id, c.name);
  rows._basic = mk($('col-basic'), null, 'Basic total', 'sub');
  rows._bonus = mk($('col-basic'), null, 'Bonus', 'sub');
  rows._grand = mk($('col-basic'), null, 'Total', 'total');
}

function pick(id) {
  if (state.rolling || !state.dice || state.scores[id] != null) return;
  sfx.unlock();
  state.selected = state.selected === id ? null : id;
  render();
}

function commit() {
  const id = state.selected;
  if (!id || !state.dice) return;
  const cat = CATEGORIES.find((c) => c.id === id);
  state.scores[id] = cat.score(state.dice);
  rows[id].classList.remove('flash');
  void rows[id].offsetWidth;
  rows[id].classList.add('flash');
  state.selected = null;
  state.dice = null;
  state.rollsLeft = 3;
  table.held.forEach((h, i) => h && table.setHeld(i, false));
  save();
  render();
  if (isOver()) setTimeout(gameOver, 500);
}

function render() {
  const t = totals(state.scores);
  for (const c of CATEGORIES) {
    const r = rows[c.id];
    const used = state.scores[c.id] != null;
    const potential = !used && state.dice && !state.rolling ? c.score(state.dice) : null;
    r.className = 'row' + (c.name.length > 18 ? ' long' : '') + (used ? ' used' : '') + (potential != null ? ' avail' : '') + (potential === 0 ? ' zero' : '') + (state.selected === c.id ? ' selected' : '');
    r.querySelector('.val').textContent = used ? state.scores[c.id] : potential ?? '';
    r.title = c.hint;
    r.disabled = used;
  }
  const basicDone = CATEGORIES.filter((c) => c.section === 'basic').every((c) => state.scores[c.id] != null);
  rows._basic.querySelector('.val').textContent = t.basic;
  const need = 63 - t.basic;
  rows._bonus.querySelector('.val').textContent = t.bonus ? '+' + t.bonus : basicDone ? '0' : need > 0 ? `${need} to go` : '';
  rows._grand.querySelector('.val').textContent = t.grand;
  $('grand').textContent = t.grand;
  $('turn').textContent = isOver() ? 'Game over' : `Turn ${turnNumber()}/${TURNS}`;

  const roll = $('btn-roll');
  const allHeld = table.held.every(Boolean);
  roll.disabled = state.rolling || state.rollsLeft === 0 || isOver() || (state.dice && allHeld);
  $('rolls-left').textContent = `${state.rollsLeft} left`;

  const score = $('btn-score');
  if (state.selected && state.dice) {
    const cat = CATEGORIES.find((c) => c.id === state.selected);
    const v = cat.score(state.dice);
    score.textContent = `Take ${v} · ${cat.name}`;
    score.disabled = false;
    score.classList.add('ready');
  } else {
    score.textContent = state.dice ? 'Pick a box' : 'Score';
    score.disabled = true;
    score.classList.remove('ready');
  }

  let msg;
  if (isOver()) msg = `Final score <b>${t.grand}</b>`;
  else if (state.rolling) msg = 'Rolling…';
  else if (!state.dice) msg = turnNumber() === 1 ? 'Tap <b>Roll</b> to start' : 'Tap <b>Roll</b> for your next turn';
  else if (state.rollsLeft > 0) msg = 'Tap dice to hold · then roll again or pick a box';
  else msg = 'No rolls left · pick a box';
  $('status').innerHTML = msg;
}

// ---------- Actions ----------
function doRoll() {
  sfx.unlock();
  if (state.rolling || state.rollsLeft === 0 || isOver()) return;
  if (table.roll()) {
    state.rolling = true;
    state.rollsLeft--;
    state.selected = null;
    render();
  }
}

function save() {
  store.set(SAVE_KEY, { scores: state.scores });
}

function newGame() {
  state.scores = {};
  state.rollsLeft = 3;
  state.dice = null;
  state.selected = null;
  store.del(SAVE_KEY);
  table.placeDiceInRow();
  render();
}

function gameOver() {
  const t = totals(state.scores);
  const best = store.get(BEST_KEY, []);
  const entry = { score: t.grand, date: new Date().toISOString().slice(0, 10), id: Date.now() };
  best.push(entry);
  best.sort((a, b) => b.score - a.score);
  const top = best.slice(0, 10);
  store.set(BEST_KEY, top);
  store.del(SAVE_KEY);

  const rank = top.findIndex((e) => e.id === entry.id);
  $('over-title').textContent = rank === 0 && top.length > 1 ? 'New high score!' : 'Game over';
  $('over-score').textContent = t.grand;
  $('over-detail').textContent = `Basic ${t.basic} · Bonus ${t.bonus} · Kismet ${t.kismet}`;
  fillBest($('over-best'), top, entry.id);
  $('dlg-over').showModal();
}

function fillBest(ol, list, highlightId) {
  ol.innerHTML = list.length
    ? list.map((e) => `<li class="${e.id === highlightId ? 'me' : ''}">${e.score} <small>· ${e.date}</small></li>`).join('')
    : '<li>No games yet</li>';
}

// ---------- Wire up ----------
buildCard();
$('btn-roll').addEventListener('click', doRoll);
$('btn-score').addEventListener('click', () => { sfx.unlock(); commit(); });
$('btn-rules').addEventListener('click', () => $('dlg-rules').showModal());
$('btn-menu').addEventListener('click', () => $('dlg-menu').showModal());
$('btn-new').addEventListener('click', () => {
  $('dlg-menu').close();
  if (Object.keys(state.scores).length === 0 || confirm('Abandon this game and start a new one?')) newGame();
});
$('btn-best').addEventListener('click', () => {
  $('dlg-menu').close();
  fillBest($('best-list'), store.get(BEST_KEY, []));
  $('dlg-best').showModal();
});
$('btn-again').addEventListener('click', () => newGame());

const soundBtn = $('btn-sound');
function setSound(on) {
  sfx.setEnabled(on);
  soundBtn.textContent = on ? '🔊' : '🔇';
  store.set(SOUND_KEY, on);
}
setSound(store.get(SOUND_KEY, true));
soundBtn.addEventListener('click', () => { sfx.unlock(); setSound(!sfx.isEnabled()); });

// Resume a saved game (between turns)
const saved = store.get(SAVE_KEY, null);
if (saved && saved.scores) state.scores = saved.scores;
render();

// Expose for automated testing
window.__fateroll = { state, table, totals, basicBonus };

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
