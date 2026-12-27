// Blow (Farkle): roll six dice, set aside scoring ones, then roll the rest or bank.
// A roll with nothing to set aside is a "blow": the turn's points are lost.
import { $, esc, toast, buzz, HAPTIC, fmt } from '../ui.js';
import { state, player, later, isPending, pushUndo, dropUndo, ROLLS_PER_TURN } from '../game.js';
import { BLOW_DICE, BLOW_TARGET, BLOW_OPENING, blowCanBank, blowScore, blowUsable, blowCanScore, blowGroup, blowComputerMove } from '../rules.js';
import { cleanName, validDice, validIndex } from '../storage.js';

const NONE = () => new Array(BLOW_DICE).fill(false);

/** @param {{ table: import('../dice3d.js').DiceTable, save: Function, render: Function, endGameSoon: Function }} app */
export function createBlow(app) {
  const { table } = app;
  // Per player: score = banked; pot = points set aside in earlier rolls of this turn;
  // kept[i] = die i was set aside in an earlier roll; done = has had their last turn;
  // cpu = played by the computer.
  const newPlayer = (name) => ({ name, scores: {}, score: 0, turns: 0, pot: 0, kept: NONE(), done: false, cpu: false });
  const isOver = () => state.players.every((p) => p.done);
  const totals = (p) => ({ grand: p.score });
  const canAct = () => !!state.dice && !state.rolling && !isOver();
  /** The dice thrown in the latest roll. */
  const thrown = () => state.dice.filter((_, i) => !player().kept[i]);
  /** Of those, the ones now picked to set aside. */
  const picked = () => state.dice.filter((_, i) => table.held[i] && !player().kept[i]);
  const pickedScore = () => (canAct() ? blowScore(picked()) : 0);
  const blown = () => canAct() && !blowCanScore(thrown());
  const freeCount = () => table.held.slice(0, BLOW_DICE).filter((h) => !h).length;
  const release = () => table.held.forEach((h, i) => h && table.setHeld(i, false));

  function onDieTap(i) {
    if (isOver()) return;
    if (player().cpu) return toast("It's the computer's turn");
    if (!canAct()) return toast(state.rolling ? 'Wait for the dice to stop' : 'Roll first');
    if (blown()) return;
    if (player().kept[i]) return toast('Already set aside');
    const hold = !table.held[i];
    if (hold && !blowUsable(state.dice[i], thrown())) return toast(`That ${state.dice[i]} doesn't score`);
    for (const j of blowGroup(state.dice, player().kept, i, hold)) if (table.held[j] !== hold) table.setHeld(j, hold);
    buzz(hold ? HAPTIC.on : HAPTIC.off);
    app.save();
    app.render();
  }

  function roll() {
    if (state.rolling || isOver()) return;
    const points = pickedScore();
    if (state.dice && !points) return;
    // Undo steps back through your own moves; the computer's go with them.
    const { cpu } = player();
    if (!cpu) pushUndo('roll', table.held);
    // The pot only moves on once the dice land, so a reload mid-roll gives the roll back whole.
    const pre = state.dice ? { dice: state.dice, held: table.held.slice(), pot: player().pot + points } : null;
    if (freeCount() === 0) table.held.fill(false); // hot dice: all six go again
    if (!table.roll()) return cpu ? undefined : dropUndo();
    state.preRoll = pre;
    state.rolling = true;
    state.dice = null;
    app.save();
    app.render();
  }

  function onSettled() {
    const p = player();
    p.pot = state.preRoll?.pot ?? 0;
    p.kept = table.held.slice(0, BLOW_DICE);
    app.save();
    app.render();
    if (blown()) blow();
  }

  function blow() {
    toast('BLOW!');
    later(() => endTurn(0), 1800);
  }

  /** Bank the turn's points. */
  function primary() {
    const points = pickedScore();
    if (!points || !blowCanBank(player().score, player().pot + points)) return;
    if (!player().cpu) {
      pushUndo('bank', table.held);
      buzz(HAPTIC.commit);
    }
    endTurn(player().pot + points);
  }

  function endTurn(points) {
    const p = player();
    const lastRound = state.players.some((pl) => pl.done);
    Object.assign(p, { score: p.score + points, turns: p.turns + 1, pot: 0, kept: NONE() });
    p.done = lastRound || p.score >= BLOW_TARGET;
    state.dice = null;
    release();
    for (let k = 1; k <= state.players.length; k++) {
      const n = (state.cur + k) % state.players.length;
      if (!state.players[n].done) { state.cur = n; break; }
    }
    if (p.done && !lastRound && !isOver()) toast(`${fmt(p.score)}! Last turns`);
    else if (points) toast(`${p.cpu ? 'Computer ' : ''}+${fmt(points)}`);
    app.save();
    app.render();
    if (isOver()) app.endGameSoon(1200);
  }

  // ---------- The computer's turn ----------
  // One step at a time, slowly enough to follow: roll, set dice aside, then roll on or bank.
  // Each step is set off by the render after the one before, so it carries on by itself after
  // a reload, an undo or coming back from another game.
  let timer = null;
  const cpuToMove = () => state.mode === 'blow' && player().cpu && !isOver() && !state.rolling && !isPending() && !blown();

  function autoplay() {
    clearTimeout(timer);
    if (cpuToMove()) timer = setTimeout(cpuStep, state.dice && picked().length ? 1000 : 800);
  }

  function cpuStep() {
    if (!cpuToMove()) return;
    if (document.querySelector('dialog[open]')) { // wait until someone is watching
      timer = setTimeout(cpuStep, 400);
      return;
    }
    if (!state.dice) return roll();
    const p = player();
    const loose = state.dice.flatMap((_, i) => (p.kept[i] ? [] : [i]));
    const finished = state.players.filter((pl) => pl.done).map((pl) => pl.score);
    const move = blowComputerMove(thrown(), { pot: p.pot, score: p.score, toBeat: finished.length ? Math.max(...finished) : null });
    const hold = new Set(move.hold.map((k) => loose[k]));
    if (loose.some((i) => table.held[i] !== hold.has(i))) {
      for (const i of loose) if (table.held[i] !== hold.has(i)) table.setHeld(i, hold.has(i));
      app.save();
      app.render();
    } else if (move.bank) primary();
    else roll();
  }

  function restore(s) {
    const whole = (n) => (Number.isInteger(n) && n >= 0 ? n : 0);
    state.players = s.players.map((p, i) => ({
      ...newPlayer(cleanName(p?.name, i)),
      score: whole(p?.score),
      turns: whole(p?.turns),
      done: p?.done === true,
      cpu: p?.cpu === true,
    }));
    state.cur = validIndex(s.cur, state.players.length);
    if (player().done) state.cur = Math.max(0, state.players.findIndex((p) => !p.done));
    state.rollsLeft = ROLLS_PER_TURN;
    state.dice = validDice(s.dice, BLOW_DICE) ? s.dice : null;
    if (!state.dice) return table.placeDiceInRow();
    const saved = s.players[state.cur];
    player().pot = whole(saved?.pot);
    player().kept = NONE().map((_, i) => saved?.kept?.[i] === true);
    table.showValues(state.dice, player().kept.map((k, i) => k || !!s.held?.[i]));
    if (blown()) blow(); // reloaded before the lost turn was wrapped up
  }

  // ---------- Rendering ----------
  function render() {
    const p = player();
    const over = isOver();
    const points = pickedScore();
    const pot = state.rolling ? state.preRoll?.pot ?? 0 : p.pot;
    const atStake = pot + points;
    const canBank = points > 0 && blowCanBank(p.score, atStake);
    const free = freeCount();
    const isBlown = blown();
    const lastTurn = state.players.some((pl) => pl.done);

    // One box per player, always in the same place, so no number ever changes owner.
    // This turn's points show under the name of whoever is playing.
    $('blow-players').innerHTML = state.players.map((pl, i) => {
      const cur = i === state.cur && !over;
      const now = !cur ? '' : isBlown ? 'Blow!' : `+${fmt(atStake)}<span> this turn</span>`;
      return `<div class="bp${cur ? ' cur' : ''}"><div class="bp-name">${esc(pl.name)}</div><div class="bp-score">${fmt(pl.score)}</div><div class="bp-turn">${now}</div></div>`;
    }).join('');

    let status;
    if (over) status = 'Game over';
    else if (state.rolling) status = 'Rolling…';
    else if (p.cpu && !isBlown) status = !state.dice ? 'about to roll' : points ? `sets aside <b>${fmt(points)}</b>` : 'choosing dice';
    else if (!state.dice) status = lastTurn ? 'Last turn · tap <b>Roll</b>' : 'Tap <b>Roll</b> for your turn';
    else if (isBlown) status = pot ? `Nothing scores · <b>${fmt(pot)}</b> lost` : 'Nothing scores · turn over';
    else if (!picked().length) status = 'Tap scoring dice to set aside';
    else if (!points) status = 'Those dice don\'t all score yet';
    else if (!free) status = `<b>Hot dice!</b> Roll all six again${canBank ? ', or bank' : ''}`;
    else if (!canBank) status = `<b>${fmt(BLOW_OPENING - atStake)}</b> more to get on the board`;
    else status = `Set aside <b>${fmt(points)}</b> · roll again or bank`;

    return {
      grand: fmt(p.score),
      turn: lastTurn ? 'Last turn' : `Turn ${p.turns + 1}`,
      rollLabel: `Roll ${state.dice && points ? free || BLOW_DICE : ''} `,
      rollSub: points ? `risk ${fmt(atStake)}` : state.dice || state.rolling ? '' : '6 dice',
      rollDisabled: p.cpu || state.rolling || over || (!!state.dice && !points),
      action: canBank && !p.cpu ? `Bank ${fmt(atStake)}` : null,
      idleAction: p.score || over ? 'Bank' : `Bank ${fmt(BLOW_OPENING)}+`,
      status,
    };
  }

  const overText = (p, isBest) => ({
    title: isBest ? 'New best!' : 'You made it!',
    detail: `Reached ${fmt(BLOW_TARGET)} in ${p.turns} turns`,
  });

  return {
    panel: 'blow',
    ownScores: true, // shows everyone's score itself
    undoKind: 'bank',
    autoplay,
    build() {},
    render,
    roll,
    onSettled,
    onDieTap,
    primary,
    newPlayer,
    restore,
    isOver,
    totals,
    overText,
    /** High scores rank turns taken, and only for players who got there. */
    bestScore: (p) => (p.score >= BLOW_TARGET ? p.turns : null),
    diceCount: () => BLOW_DICE,
    hasStarted: () => state.players.some((p) => p.turns > 0) || !!state.dice,
    stripScore: (p) => fmt(p.score),
  };
}
