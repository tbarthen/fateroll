// App entry: wires the 3D table, the active game mode and the shared controls.
// Mode-specific play lives in js/modes/; this file owns what every mode shares:
// saving, undo, new game, game over, high scores and the header/controls/status.
import { DiceTable } from './dice3d.js';
import { MODES } from './rules.js';
import * as sfx from './audio.js';
import { $, esc, toast, notice, hideNotice, dismissNotice, say, buzz, HAPTIC, diceGlyphs, fmt } from './ui.js';
import { state, player, mode, multi, later, cancelLater, isPending, pushUndo, popUndo, ROLLS_PER_TURN } from './game.js';
import { store, KEYS, MAX_NAME, loadGame, saveGame, clearGame, saveParked, loadParked, highScores, addHighScores, removeHighScores } from './storage.js';
import { APP_VERSION, announceVersion, checkForUpdate, registerServiceWorker } from './version.js';
import { createGamesMenu, labelGameButton } from './games-menu.js';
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
/** Room for the games and buttons beside the table (a computer). Matches the breakpoint in style.css. */
const wide = window.matchMedia('(min-width: 1000px)');
const showGames = createGamesMenu($('games'), (id) => pickGame(id));

// ---------- Saving ----------
// The game in progress lasts only while the app is open: closing it ends the game, but a
// page reload (such as an update) carries on. Mid-roll saves record the pre-roll state,
// so a reload mid-roll gives the roll back.
function save() {
  saveGame(snapshot());
}

function snapshot() {
  return {
    mode: state.mode,
    oneDie: state.oneDie,
    players: state.players,
    cur: state.cur,
    rollsLeft: state.rolling ? state.rollsLeft + 1 : state.rollsLeft,
    dice: state.rolling ? state.preRoll?.dice ?? null : state.dice,
    held: state.rolling ? state.preRoll?.held ?? [] : state.dice ? table.held.slice() : [],
  };
}

/** Load the saved game. Returns false if there was none. */
function restore() {
  const s = loadGame();
  if (!s) return false;
  setMode(s.mode);
  game().restore(s);
  if (game().isOver()) newGame(playerNames()); // finished game left over: start fresh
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
  if (mode().computer && state.players.length === 1 && !store.get(KEYS.solo, false)) {
    state.players.push({ ...game().newPlayer('Computer'), cpu: true });
  }
  table.setActiveCount(game().diceCount());
  table.placeDiceInRow();
  save();
  render();
}

/** The dice are rolling, or the round or game is just being wrapped up. */
function busy() {
  if (state.rolling) toast('Wait for the dice to stop');
  return state.rolling || isPending();
}

/** Same game again, straight away. Undo brings an unfinished game back. */
function startOver(names) {
  if (busy()) return;
  const unfinished = game().hasStarted() && !game().isOver();
  if (unfinished) pushUndo('new', table.held);
  newGame(names, state.mode, unfinished ? state.undo : null);
  if (unfinished) notice(`New game started. Tap ${wide.matches ? 'Undo last move' : '↶'} to get the old one back.`);
  else toast('New game');
}

// ---------- Switching games ----------
// Leaving an unfinished game parks it, so switching never loses anything and needs no
// question first. Parked games survive a reload, but not closing the app.
const parked = loadParked(); // mode -> snapshot, plus `label` (where it was) and `undo`
let nextGame = null; // picked while the dice were rolling: opens once they are done

function pickGame(id) {
  if (id === state.mode) {
    nextGame = null;
    return toast(`You are playing ${mode().label}`);
  }
  if (!state.rolling && !isPending()) return switchGame(id);
  if (!nextGame) openNextGame();
  nextGame = id;
  toast(`Opening ${MODES[id].label}…`);
}

function openNextGame() {
  const timer = setInterval(() => {
    if (nextGame && (state.rolling || isPending())) return;
    clearInterval(timer);
    const id = nextGame;
    nextGame = null;
    if (id && !$('dlg-over').open) switchGame(id); // the game-over box offers the other games itself
  }, 100);
}

function switchGame(id) {
  const names = playerNames();
  const left = mode().label;
  const keep = !game().isOver() && (game().hasStarted() || !!state.undo);
  if (keep) parked[state.mode] = { ...snapshot(), label: turnText(game().render().turn), undo: state.undo };
  const back = parked[id];
  delete parked[id];
  newGame(names, id);
  if (back) {
    game().restore(back);
    state.undo = back.undo || null;
    save();
    render();
  }
  saveParked(Object.fromEntries(Object.entries(parked).map(([k, { undo: _, ...s }]) => [k, s])));
  if (keep) notice(`Your ${left} game is saved. Tap ${left} ${wide.matches ? 'on the left' : 'at the top'} to go back to it.`);
  else hideNotice();
}

/** "Turn 6 of 15" where there is room; Shut the Box has no turn to name. */
function turnText(turn) {
  return /^Turn /.test(turn) ? turn.replace('/', ' of ') : '';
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
  $('turn').textContent = over ? 'Game over' : (wide.matches && turnText(v.turn)) || v.turn;
  $('game-name').textContent = mode().label;
  $('tool-players').textContent = `Players: ${playerNames().length}${state.players.some((pl) => pl.cpu) ? ' + computer' : ''}`;
  $('tool-undo').classList.toggle('ready', !!state.undo && !state.rolling);
  showGames(state.mode, parked);

  const strip = $('players');
  strip.hidden = !multi() || !!g.ownScores;
  $('score').hidden = !!g.ownScores;
  document.querySelector('.meta .dot').hidden = !!g.ownScores;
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
  $('status').innerHTML = counted + who + say(v.status);
  g.autoplay?.();
}

// ---------- Game over and high scores ----------
function gameOver() {
  const g = game();
  if (!g.isOver()) return;
  const date = new Date().toISOString().slice(0, 10);
  const bestScore = g.bestScore || ((p) => g.totals(p).grand);
  const entries = state.players
    .filter((p) => !p.cpu)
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
    $('over-title').textContent = tie ? "It's a tie!" : ranked[0].p.name === 'You' ? 'You win!' : `${ranked[0].p.name} wins!`;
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
  for (const b of document.querySelectorAll('.over-modes button')) b.hidden = b.value === state.mode;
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

// ---------- Players dialog ----------
/** The people playing (not the computer). */
const playerNames = () => state.players.filter((p) => !p.cpu).map((p) => p.name);
let solo = false; // picked in the dialog: play alone rather than against the computer

function openPlayers() {
  if (busy()) return;
  solo = store.get(KEYS.solo, false);
  drawPlayers(playerNames().length);
  $('dlg-players').showModal();
}

function drawPlayers(n) {
  const box = $('np-names');
  const typed = $('dlg-players').open ? [...box.querySelectorAll('input')].map((i) => i.value) : [];
  const saved = playerNames().length > 1 ? playerNames() : store.get(KEYS.names, []);
  for (const b of $('np-count').children) {
    b.classList.toggle('on', +b.value === n);
    b.setAttribute('aria-pressed', String(+b.value === n));
  }
  $('np-rival').hidden = n > 1 || !mode().computer;
  for (const b of $('np-rival').children) {
    const on = (b.value === 'solo') === solo;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  }
  box.innerHTML = '';
  for (let i = 0; i < n; i++) {
    const inp = document.createElement('input');
    inp.maxLength = MAX_NAME;
    inp.placeholder = n === 1 ? 'You' : `Player ${i + 1}`;
    inp.setAttribute('aria-label', n === 1 ? 'Your name' : `Name of player ${i + 1}`);
    inp.value = typed[i] ?? (n > 1 ? saved[i] || '' : '');
    box.appendChild(inp);
  }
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
  $('tool-sound').textContent = `Sound is ${on ? 'on' : 'off'}`;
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
for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, dismissNotice, { capture: true });
wide.addEventListener('change', () => render());
$('dlg-rules').innerHTML = say($('dlg-rules').innerHTML);

$('btn-roll').addEventListener('click', () => game().roll());
$('btn-score').addEventListener('click', () => {
  if (primaryIsUndo) undo();
  else if (primaryIsResults) $('dlg-over').showModal();
  else game().primary();
});
for (const id of ['btn-undo', 'tool-undo']) {
  $(id).addEventListener('click', () => {
    if (state.rolling) return;
    if (state.undo) undo();
    else toast('Nothing to undo');
  });
}
for (const id of ['btn-rules', 'tool-rules']) {
  $(id).addEventListener('click', () => {
    $('dlg-rules').showModal();
    $('dlg-rules').scrollTop = 0; // opening focuses the button at the end, which scrolls down to it
  });
}
$('btn-menu').addEventListener('click', () => $('dlg-menu').showModal());
for (const id of ['btn-quick-new', 'tool-new']) {
  // The second half of a double-click doesn't start over twice.
  $(id).addEventListener('click', (e) => { if (e.detail < 2) startOver(playerNames()); });
}
for (const id of ['btn-menu-players', 'tool-players']) {
  $(id).addEventListener('click', () => { $('dlg-menu').close(); openPlayers(); });
}
for (const b of $('np-count').children) b.addEventListener('click', () => drawPlayers(+b.value));
for (const b of $('np-rival').children) b.addEventListener('click', () => { solo = b.value === 'solo'; drawPlayers(1); });
$('np-start').addEventListener('click', (e) => {
  e.preventDefault();
  const names = [...$('np-names').querySelectorAll('input')].map((inp) => inp.value.trim() || inp.placeholder);
  if (names.length > 1) store.set(KEYS.names, names);
  else if (mode().computer) store.set(KEYS.solo, solo);
  $('dlg-players').close();
  startOver(names);
});
for (const id of ['btn-menu-best', 'tool-best']) {
  $(id).addEventListener('click', () => {
    $('dlg-menu').close();
    $('best-title').textContent = `High scores · ${mode().label}`;
    fillBest($('best-list'), highScores(state.mode));
    $('dlg-best').showModal();
  });
}
$('btn-over-undo').addEventListener('click', undo);
$('btn-again').addEventListener('click', () => newGame(playerNames()));
for (const btn of document.querySelectorAll('.over-modes button')) {
  labelGameButton(btn);
  btn.addEventListener('click', () => switchGame(btn.value));
}
for (const id of ['btn-sound', 'tool-sound']) $(id).addEventListener('click', () => setSound(!sfx.isEnabled()));
setSound(store.get(KEYS.sound, true) !== false);

const returningUser = store.get(KEYS.best, null) != null;
setMode(store.get(KEYS.mode, 'kismet'));
if (!restore()) newGame(['You']);
render();
announceVersion(returningUser);

// ---------- Updates ----------
const updateOpts = { isIdle: () => !state.rolling, beforeReload: save };
for (const el of document.querySelectorAll('.app-version')) el.textContent = `Version ${APP_VERSION}`;
checkForUpdate(updateOpts);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  sfx.unlock(); // re-arm audio when returning to the app
  checkForUpdate(updateOpts);
});
registerServiceWorker(updateOpts);

// Exposed for automated testing
window.__fateroll = { state, table, MODES, render, totalsOf: (p) => game().totals(p) };
