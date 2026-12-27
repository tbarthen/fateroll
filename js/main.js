// App entry: wires the 3D table, the active game mode and the shared controls.
// Mode-specific play lives in js/modes/; this file owns what every mode shares:
// saving, undo, new game, game over, high scores and the header/controls/status.
import { DiceTable } from './dice3d.js';
import { MODES } from './rules.js';
import * as sfx from './audio.js';
import { $, esc, toast, buzz, HAPTIC, diceGlyphs, fmt } from './ui.js';
import { state, player, mode, multi, later, cancelLater, isPending, pushUndo, popUndo, ROLLS_PER_TURN } from './game.js';
import { store, KEYS, MAX_NAME, loadGame, saveGame, clearGame, highScores, addHighScores, removeHighScores } from './storage.js';
import { APP_VERSION, announceVersion, checkForUpdate, registerServiceWorker } from './version.js';
import { createScorecard } from './modes/scorecard.js';
import { createShutBox } from './modes/shutbox.js';
import { createBlow } from './modes/blow.js';

const table = new DiceTable($('table'), {
  onSettled: (values) => {
    state.rolling = false;
    state.dice = values;
    game().onSettled(values);
  },
  onDieTap: (i) => game().onDieTap(i),
});

const app = { table, save, render, endGameSoon: (ms) => later(gameOver, ms) };
const scorecard = createScorecard(app);
const games = { kismet: scorecard, classic: scorecard, shut: createShutBox(app), blow: createBlow(app) };
/** The controller for the current mode. */
const game = () => games[state.mode];

// ---------- Saving ----------
// The game in progress lasts only while the app is open: closing it ends the game, but a
// page reload (such as an update) carries on. Mid-roll saves record the pre-roll state,
// so a reload mid-roll gives the roll back.
function save() {
  saveGame({
    mode: state.mode,
    oneDie: state.oneDie,
    players: state.players,
    cur: state.cur,
    rollsLeft: state.rolling ? state.rollsLeft + 1 : state.rollsLeft,
    dice: state.rolling ? state.preRoll?.dice ?? null : state.dice,
    held: state.rolling ? state.preRoll?.held ?? [] : state.dice ? table.held.slice() : [],
  });
}

/** Load the saved game. Returns false if there was none. */
function restore() {
  const s = loadGame();
  if (!s) return false;
  setMode(s.mode);
  game().restore(s);
  if (game().isOver()) newGame(state.players.map((p) => p.name)); // finished game left over: start fresh
  return true;
}

// ---------- Modes and new games ----------
function setMode(id) {
  state.mode = MODES[id] ? id : 'kismet';
  store.set(KEYS.mode, state.mode);
  table.setColored(mode().colored);
  table.setActiveCount(game().diceCount());
  for (const panel of ['card', 'box', 'blow']) $(panel).hidden = game().panel !== panel;
  game().build();
  for (const mid of Object.keys(MODES)) $('rules-' + mid).hidden = mid !== state.mode;
}

function newGame(names, id = state.mode, undoTo = null) {
  setMode(id);
  cancelLater();
  Object.assign(state, {
    players: (names?.length ? names : ['You']).map((n) => game().newPlayer(n)),
    cur: 0,
    rollsLeft: ROLLS_PER_TURN,
    dice: null,
    preRoll: null,
    selected: null,
    sel: new Set(),
    oneDie: false,
    undo: undoTo,
    bestIds: null,
  });
  table.setActiveCount(game().diceCount());
  table.placeDiceInRow();
  save();
  render();
}

/** One tap: same game and players, straight away. Undo brings an unfinished game back. */
function quickNewGame() {
  if (state.rolling) return toast('Wait for the dice to stop');
  if (isPending()) return; // the round or game is just being wrapped up
  const unfinished = game().hasStarted() && !game().isOver();
  if (unfinished) pushUndo('new', table.held);
  newGame(state.players.map((p) => p.name), state.mode, unfinished ? state.undo : null);
  toast(unfinished ? 'New game · ↶ to go back' : 'New game');
}

// ---------- Undo ----------
function undo() {
  if (!state.undo || state.rolling) return;
  cancelLater();
  if ($('dlg-over').open) $('dlg-over').close();
  if (state.bestIds) {
    removeHighScores(state.bestIds);
    state.bestIds = null;
  }
  const u = popUndo();
  table.setActiveCount(u.dice ? u.dice.length : game().diceCount());
  if (u.dice) table.showValues(u.dice, u.held);
  else table.placeDiceInRow();
  buzz(HAPTIC.off);
  toast({ roll: 'Roll undone', flip: 'Flip undone', bank: 'Bank undone', new: 'Previous game restored' }[u.kind] || 'Score undone');
  save();
  render();
}

// ---------- Rendering: shared header, controls and status ----------
// What the primary button does when it isn't taking a move.
let primaryIsUndo = false;
let primaryIsResults = false;

function render() {
  const g = game();
  const over = g.isOver();
  const v = g.render();
  const p = player();

  $('btn-undo').classList.toggle('ready', !!state.undo && !state.rolling);
  $('grand').innerHTML = v.grand;
  $('turn').textContent = over ? 'Game over' : v.turn;

  const strip = $('players');
  strip.hidden = !multi();
  if (multi()) {
    strip.innerHTML = state.players
      .map((pl, i) => `<span class="pl${i === state.cur && !over ? ' cur' : ''}">${esc(pl.name)} <b>${g.stripScore(pl, i)}</b></span>`)
      .join('');
  }

  const roll = $('btn-roll');
  roll.firstChild.textContent = v.rollLabel;
  roll.disabled = v.rollDisabled;
  $('rolls-left').textContent = v.rollSub;

  // The primary button takes the move, or offers to undo the last one between turns.
  primaryIsUndo = !v.action && !state.dice && !state.rolling && !over && state.undo?.kind === g.undoKind;
  // After the game-over dialog is closed to look at the board, reopen it from here.
  primaryIsResults = over && !!state.bestIds;
  const btn = $('btn-score');
  btn.textContent = v.action || (primaryIsUndo ? `Undo last ${g.undoKind}` : primaryIsResults ? 'Results' : v.idleAction);
  btn.disabled = !v.action && !primaryIsUndo && !primaryIsResults;
  btn.classList.toggle('ready', !!v.action || primaryIsResults);
  btn.classList.toggle('undo', primaryIsUndo);

  // Show the values the game counted, so what you see always matches the score.
  const counted = state.dice && !state.rolling ? diceGlyphs(state.dice, table.held) : '';
  const who = multi() && !over ? `<b>${esc(p.name)}</b> · ` : '';
  $('left').innerHTML = v.left || '';
  $('left').hidden = !v.left;
  $('status').innerHTML = counted + who + v.status;
}

// ---------- Game over and high scores ----------
function gameOver() {
  const g = game();
  if (!g.isOver()) return;
  const date = new Date().toISOString().slice(0, 10);
  const bestScore = g.bestScore || ((p) => g.totals(p).grand);
  const entries = state.players
    .map((p, i) => ({ score: bestScore(p), name: p.name, date, id: Date.now() + i, mode: state.mode }))
    .filter((e) => e.score != null);
  const top = addHighScores(entries, state.mode);
  const ids = new Set(entries.map((e) => e.id));
  state.bestIds = [...ids];
  clearGame();

  if (multi()) {
    const dir = mode().lowerIsBetter ? 1 : -1;
    const ranked = state.players.map((p) => ({ p, grand: g.totals(p).grand })).sort((a, b) => dir * (a.grand - b.grand));
    const tie = ranked[1] && ranked[1].grand === ranked[0].grand;
    $('over-title').textContent = tie ? "It's a tie!" : `${ranked[0].p.name} wins!`;
    $('over-score').textContent = fmt(ranked[0].grand);
    $('over-detail').innerHTML = ranked.map((r) => `${esc(r.p.name)}: <b>${fmt(r.grand)}</b>`).join(' · ');
    $('over-bonus').hidden = true;
  } else {
    const isBest = top.length > 1 && ids.has(top[0].id);
    const { title, bonus, detail } = g.overText(player(), isBest);
    $('over-title').textContent = title;
    $('over-bonus').textContent = bonus || '';
    $('over-bonus').hidden = !bonus;
    $('over-score').textContent = fmt(g.totals(player()).grand);
    $('over-detail').textContent = detail;
  }
  fillBest($('over-best'), top, ids);
  $('btn-over-undo').hidden = !state.undo;
  render(); // the primary button becomes "Results"
  $('dlg-over').showModal();
}

function fillBest(ol, list, highlight = new Set()) {
  const showNames = list.some((e) => e.name && e.name !== 'You');
  ol.innerHTML = list.length
    ? list
        .map((e) => `<li class="${highlight.has(e.id) ? 'me' : ''}">${e.score}${mode().bestUnit || ''}${showNames && e.name ? ' · ' + esc(e.name) : ''} <small>· ${e.date}</small></li>`)
        .join('')
    : '<li>No games yet</li>';
}

// ---------- New game dialog ----------
function openNewGame() {
  const saved = store.get(KEYS.names, []);
  const count = $('np-count');
  const box = $('np-names');
  const draw = () => {
    const n = +count.value;
    const prev = [...box.querySelectorAll('input')].map((i) => i.value);
    box.innerHTML = '';
    for (let i = 0; i < n; i++) {
      const inp = document.createElement('input');
      inp.maxLength = MAX_NAME;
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

// ---------- Layout ----------
// Size the layout to the area actually visible on screen. Some phones report a
// "viewport height" that runs under the system bars, which made the page scroll.
function fitViewport() {
  const h = Math.round(window.visualViewport?.height || window.innerHeight);
  const st = document.documentElement.style;
  st.setProperty('--app-h', `${h}px`);
  st.setProperty('--vh', `${h / 100}px`);
}

// ---------- Sound ----------
function setSound(on) {
  sfx.setEnabled(on);
  $('btn-sound').textContent = on ? '🔊' : '🔇';
  store.set(KEYS.sound, on);
}

// ---------- Wire up ----------
fitViewport();
window.addEventListener('resize', fitViewport);
window.visualViewport?.addEventListener('resize', fitViewport);
window.addEventListener('orientationchange', () => setTimeout(fitViewport, 300));

// Any touch may be the first user gesture; audio can only start after one (and iOS
// suspends it when the app is backgrounded).
document.addEventListener('pointerdown', () => sfx.unlock(), { capture: true });

$('btn-roll').addEventListener('click', () => game().roll());
$('btn-score').addEventListener('click', () => {
  if (primaryIsUndo) undo();
  else if (primaryIsResults) $('dlg-over').showModal();
  else game().primary();
});
$('btn-undo').addEventListener('click', () => {
  if (state.rolling) return;
  if (state.undo) undo();
  else toast('Nothing to undo');
});
$('btn-rules').addEventListener('click', () => $('dlg-rules').showModal());
$('btn-menu').addEventListener('click', () => $('dlg-menu').showModal());
$('btn-quick-new').addEventListener('click', quickNewGame);
$('btn-new').addEventListener('click', () => {
  $('dlg-menu').close();
  if (!game().hasStarted() || game().isOver() || confirm('Abandon this game and start a new one?')) openNewGame();
});
$('np-start').addEventListener('click', (e) => {
  e.preventDefault();
  const names = [...$('np-names').querySelectorAll('input')].map((inp) => inp.value.trim() || inp.placeholder);
  if (names.length > 1) store.set(KEYS.names, names);
  $('dlg-new').close();
  newGame(names, $('np-mode').value);
});
$('btn-best').addEventListener('click', () => {
  $('dlg-menu').close();
  $('best-title').textContent = `High scores · ${mode().label}`;
  fillBest($('best-list'), highScores(state.mode));
  $('dlg-best').showModal();
});
$('btn-over-undo').addEventListener('click', undo);
$('btn-again').addEventListener('click', () => newGame(state.players.map((p) => p.name)));
for (const btn of document.querySelectorAll('.over-modes button')) {
  btn.addEventListener('click', () => newGame(state.players.map((p) => p.name), btn.value));
}
$('btn-sound').addEventListener('click', () => setSound(!sfx.isEnabled()));
setSound(store.get(KEYS.sound, true) !== false);

const returningUser = store.get(KEYS.best, null) != null;
setMode(store.get(KEYS.mode, 'kismet'));
if (!restore()) newGame(['You']);
render();
announceVersion(returningUser);

// ---------- Updates ----------
const updateOpts = { isIdle: () => !state.rolling, beforeReload: save };
$('app-version').textContent = `Version ${APP_VERSION}`;
$('btn-update').addEventListener('click', () => { $('dlg-menu').close(); checkForUpdate({ ...updateOpts, manual: true }); });
checkForUpdate(updateOpts);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  sfx.unlock(); // re-arm audio when returning to the app
  checkForUpdate(updateOpts);
});
registerServiceWorker(updateOpts);

// Exposed for automated testing
window.__fateroll = { state, table, MODES, render, totalsOf: (p) => game().totals(p) };
