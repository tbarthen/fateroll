// Kismet and Classic: five dice, up to three rolls a turn, fill one scorecard box per turn.
import { $, toast, buzz, HAPTIC, restartAnimation } from '../ui.js';
import { state, player, mode, multi, pushUndo, dropUndo, ROLLS_PER_TURN } from '../game.js';
import { cleanName, validDice, validIndex } from '../storage.js';

const NUM_DICE = 5;

/** @param {{ table: import('../dice3d.js').DiceTable, save: Function, render: Function, endGameSoon: Function }} app */
export function createScorecard(app) {
  const { table } = app;
  const rows = {};
  const filled = (p) => Object.keys(p.scores).length;
  const openBoxes = (p) => mode().categories.filter((c) => p.scores[c.id] == null);
  const totals = (p) => mode().totals(p.scores, p.extra || 0);
  const isOver = () => state.players.every((p) => filled(p) >= mode().turns);
  const turnNumber = () => filled(player()) + 1;
  const canAct = () => state.dice && !state.rolling;

  function build() {
    const colBasic = $('col-basic');
    const colLower = $('col-kismet');
    colBasic.innerHTML = '';
    colLower.innerHTML = '';
    for (const k of Object.keys(rows)) delete rows[k];
    const m = mode();
    const row = (parent, id, name, cls = '') => {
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
    const part = (col, cls) => {
      const div = document.createElement('div');
      div.className = cls;
      return col.appendChild(div);
    };
    const boxes = { basic: part(colBasic, 'boxes'), lower: part(colLower, 'boxes') };
    const sums = { basic: part(colBasic, 'totals'), lower: part(colLower, 'totals') };
    for (const c of m.categories) rows[c.id] = row(boxes[c.section], c.id, c.name);
    if (m.joker) rows._extra = row(sums.lower, null, '5-Kind bonus', 'sub');
    rows._basic = row(sums.basic, null, `${m.basicLabel} total`, 'sub');
    rows._bonus = row(sums.basic, null, 'Bonus', 'sub');
    rows._grand = row(sums.basic, null, 'Total', 'total');
  }

  /** Where the joker rule lets this roll be scored. */
  function jokerPlace(allowed) {
    const cats = [...allowed].map((id) => mode().cat(id));
    return cats.length === 1 ? cats[0].name : `the ${cats[0].section === 'basic' ? 'left' : 'right'} column`;
  }

  function pick(id) {
    if (!canAct() || player().scores[id] != null) return;
    const allowed = mode().allowed(state.dice, player().scores);
    if (allowed && !allowed.has(id)) return toast(`Joker: ${jokerPlace(allowed)}`);
    state.selected = state.selected === id ? null : id;
    buzz(state.selected ? HAPTIC.on : HAPTIC.off);
    app.render();
  }

  function roll() {
    if (state.rolling || state.rollsLeft === 0 || isOver()) return;
    pushUndo('roll', table.held);
    if (!table.roll()) return dropUndo();
    state.preRoll = state.dice ? { dice: state.dice, held: table.held.slice() } : null;
    state.rolling = true;
    state.rollsLeft--;
    state.selected = null;
    state.dice = null;
    app.save();
    app.render();
  }

  function onSettled(values) {
    const text = mode().celebration(values, player().scores);
    if (text) toast(text);
    app.save();
    app.render();
  }

  function onDieTap(i) {
    if (isOver()) return;
    if (!canAct()) {
      // Tap didn't count: no buzz (a buzz means "held"), just say why.
      toast(state.rolling ? 'Wait for the dice to stop' : 'Roll first');
      return;
    }
    const hold = !table.held[i];
    table.setHeld(i, hold);
    buzz(hold ? HAPTIC.on : HAPTIC.off);
    app.save();
    app.render();
  }

  /** Take the selected box. */
  function primary() {
    const id = state.selected;
    if (!id || !canAct()) return;
    pushUndo('score', table.held);
    buzz(HAPTIC.commit);
    const m = mode();
    const p = player();
    const extra = m.extraFor(state.dice, p.scores);
    p.scores[id] = m.scoreOf(id, state.dice, p.scores);
    p.extra = (p.extra || 0) + extra;
    if (extra) toast(`+${extra} bonus!`);
    restartAnimation(rows[id], 'flash');
    state.selected = null;
    state.dice = null;
    state.rollsLeft = ROLLS_PER_TURN;
    table.held.forEach((h, i) => h && table.setHeld(i, false));
    // Next player who still has boxes left
    for (let k = 1; k <= state.players.length; k++) {
      const n = (state.cur + k) % state.players.length;
      if (filled(state.players[n]) < m.turns) { state.cur = n; break; }
    }
    app.save();
    app.render();
    if (isOver()) app.endGameSoon(1500); // let the final box and total show first
  }

  const newPlayer = (name) => ({ name, scores: {}, extra: 0 });

  function restore(s) {
    const ids = mode().ids;
    state.players = s.players.map((p, i) => {
      const scores = {};
      if (p && typeof p.scores === 'object') {
        for (const [k, v] of Object.entries(p.scores)) if (ids.has(k) && Number.isFinite(v) && v >= 0) scores[k] = v;
      }
      const extra = Number.isFinite(p?.extra) && p.extra > 0 ? p.extra : 0;
      return { name: cleanName(p?.name, i), scores, extra };
    });
    state.cur = validIndex(s.cur, state.players.length);
    const rl = s.rollsLeft;
    state.rollsLeft = Number.isInteger(rl) && rl >= 0 && rl <= ROLLS_PER_TURN ? rl : ROLLS_PER_TURN;
    if (validDice(s.dice, NUM_DICE) && state.rollsLeft < ROLLS_PER_TURN) {
      state.dice = s.dice;
      table.showValues(s.dice, Array.isArray(s.held) ? s.held.map(Boolean) : []);
    } else {
      state.dice = null;
      state.rollsLeft = ROLLS_PER_TURN;
    }
  }

  // ---------- Rendering ----------
  function renderRows(p, allowed) {
    const m = mode();
    for (const c of m.categories) {
      const r = rows[c.id];
      const used = p.scores[c.id] != null;
      r.className = 'row' + (c.name.length > 18 ? ' long' : '') + (used ? ' used' : ' open') + (state.selected === c.id ? ' selected' : '');
      // A 0 always means a scored 0: an unscored box these dice earn nothing in stays blank.
      const potential = !used && canAct() && (!allowed || allowed.has(c.id)) ? m.scoreOf(c.id, state.dice, p.scores) : 0;
      r.querySelector('.val').textContent = used ? p.scores[c.id] : potential || '';
      r.title = c.hint;
      r.disabled = used;
    }
  }

  /** Totals rows. While a box is picked but not taken, they preview what taking it would do. */
  function renderTotals(p) {
    const m = mode();
    const now = totals(p);
    let scores = p.scores;
    let extra = p.extra || 0;
    let preview = null;
    if (state.selected && canAct()) {
      scores = { ...p.scores, [state.selected]: m.scoreOf(state.selected, state.dice, p.scores) };
      extra += m.extraFor(state.dice, p.scores);
      preview = m.totals(scores, extra);
    }
    const shown = preview || now;
    const set = (row, text, changed) => {
      row.querySelector('.val').textContent = text;
      row.classList.toggle('preview', !!changed);
    };
    const basicDone = (sc) => m.categories.filter((c) => c.section === 'basic').every((c) => sc[c.id] != null);
    const bonusText = (t, sc) => (t.bonus ? '+' + t.bonus : basicDone(sc) ? '0' : m.bonusTarget - t.basic > 0 ? `${m.bonusTarget - t.basic} to go` : '');
    if (rows._extra) set(rows._extra, extra ? '+' + extra : '', extra !== (p.extra || 0));
    set(rows._basic, shown.basic, shown.basic !== now.basic);
    const newBonus = bonusText(shown, scores);
    set(rows._bonus, newBonus, newBonus !== bonusText(now, p.scores));
    set(rows._grand, shown.grand, shown.grand !== now.grand);
    return { now, preview: preview && preview.grand !== now.grand ? preview : null };
  }

  /** Near the end of a game, name the boxes still to fill. */
  function whatsLeft(p) {
    const open = openBoxes(p);
    if (!open.length || open.length > 3) return '';
    if (open.length === 1) return `Last box: <b>${open[0].name}</b> · ${open[0].hint}`;
    return `Left: ${open.map((c) => `<b>${c.name}</b>`).join(' · ')}`;
  }

  /** Update the scorecard and describe the shared controls. */
  function render() {
    const m = mode();
    const p = player();
    const allowed = canAct() ? m.allowed(state.dice, p.scores) : null;
    renderRows(p, allowed);
    const { now, preview } = renderTotals(p);

    const free = table.held.slice(0, NUM_DICE).filter((h) => !h).length;
    let status;
    if (isOver()) status = multi() ? 'Game over' : `Final score <b>${now.grand}</b>`;
    else if (state.rolling) status = 'Rolling…';
    else if (!state.dice) status = turnNumber() === 1 && !multi() ? `${m.label} rules · tap <b>Roll</b> to start` : 'Tap <b>Roll</b> for your turn';
    else if (preview) status = `Preview <span class="pv-num">${preview.grand}</span> · tap <b>Take</b> to keep it`;
    else if (allowed) status = `Joker! Must go in ${jokerPlace(allowed)}`;
    else if (state.rollsLeft > 0) status = 'Hold dice · roll or pick a box';
    else status = 'Last roll · pick a box';

    return {
      grand: preview ? `<span class="pv-num">${preview.grand}</span>` : String(now.grand),
      turn: `Turn ${Math.min(turnNumber(), m.turns)}/${m.turns}`,
      rollLabel: state.dice && state.rollsLeft > 0 && free > 0 && free < NUM_DICE ? `Roll ${free} ` : 'Roll ',
      rollSub: `${state.rollsLeft} left`,
      rollDisabled: state.rolling || state.rollsLeft === 0 || isOver() || (!!state.dice && free === 0),
      action: state.selected && state.dice ? `Take ${m.scoreOf(state.selected, state.dice, p.scores)} · ${m.cat(state.selected).name}` : null,
      idleAction: state.dice ? 'Pick a box' : 'Score',
      status,
      left: whatsLeft(p),
    };
  }

  function overText(p, isBest) {
    const m = mode();
    const t = totals(p);
    return {
      title: isBest ? 'New high score!' : 'Game over',
      bonus: t.bonus
        ? `${m.basicLabel} bonus +${t.bonus} · ${t.basic} points`
        : `No ${m.basicLabel.toLowerCase()} bonus · ${t.basic} of ${m.bonusTarget}`,
      detail: `${m.basicLabel} ${t.basic} · Bonus ${t.bonus} · ${m.lowerLabel} ${t.lower}${t.extra ? ` · 5-Kind bonus ${t.extra}` : ''}`,
    };
  }

  return {
    panel: 'card',
    undoKind: 'score',
    build,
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
    diceCount: () => NUM_DICE,
    hasStarted: () => state.players.some((p) => filled(p) > 0) || !!state.dice,
    stripScore: (p) => totals(p).grand,
  };
}
