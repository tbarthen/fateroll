// Pure game rules (no DOM): scoring for each mode and Shut the Box tile logic.
// Kismet: original rules with colored dice (1 & 6 black, 2 & 5 red, 3 & 4 green).
// Classic: the common 13-box five-of-a-kind game with bonus 5-of-a-kinds and joker rules.
// Shut the Box: tiles 1-9, two dice; score = sum of tiles left up (lower is better).
// Blow: Farkle under another name; six dice, bank or push your luck to 10,000.

export const COLOR_OF = { 1: 'black', 2: 'red', 3: 'green', 4: 'green', 5: 'red', 6: 'black' };

const sum = (d) => d.reduce((a, b) => a + b, 0);
const counts = (d) => {
  const c = {};
  for (const v of d) c[v] = (c[v] || 0) + 1;
  return c;
};
const sortedCounts = (d) => Object.values(counts(d)).sort((a, b) => b - a);
const isFullHouse = (d) => {
  const c = sortedCounts(d);
  return c[0] === 3 && c[1] === 2;
};
const isFiveKind = (d) => sortedCounts(d)[0] === 5;
const oneColor = (d) => new Set(d.map((v) => COLOR_OF[v])).size === 1;
const hasRun = (d, len) => {
  const s = new Set(d);
  for (let start = 1; start + len - 1 <= 6; start++) {
    let ok = true;
    for (let v = start; v < start + len; v++) if (!s.has(v)) ok = false;
    if (ok) return true;
  }
  return false;
};
const upper = (n, name) => ({ id: ['', 'aces', 'deuces', 'treys', 'fours', 'fives', 'sixes'][n], name, section: 'basic', face: n, hint: `Sum of ${n}s`, score: (d) => d.filter((v) => v === n).length * n });

// ---------------- Kismet ----------------
const KISMET_CATS = [
  upper(1, 'Aces'), upper(2, 'Deuces'), upper(3, 'Treys'), upper(4, 'Fours'), upper(5, 'Fives'), upper(6, 'Sixes'),
  {
    id: 'twoPairSameColor', name: '2 Pair Same Color', section: 'lower', hint: 'Total of dice',
    score: (d) => {
      // Two distinct pairs (or four of a kind) where both pairs share a color.
      const pairs = [];
      for (const [v, n] of Object.entries(counts(d))) {
        if (n >= 4) pairs.push(+v, +v);
        else if (n >= 2) pairs.push(+v);
      }
      for (let i = 0; i < pairs.length; i++)
        for (let j = i + 1; j < pairs.length; j++) if (COLOR_OF[pairs[i]] === COLOR_OF[pairs[j]]) return sum(d);
      return 0;
    },
  },
  { id: 'threeKind', name: '3 of a Kind', section: 'lower', hint: 'Total of dice', score: (d) => (sortedCounts(d)[0] >= 3 ? sum(d) : 0) },
  { id: 'straight', name: 'Straight', section: 'lower', hint: '30 points', score: (d) => (hasRun(d, 5) ? 30 : 0) },
  { id: 'flush', name: 'Flush', section: 'lower', hint: 'All same color · 35', score: (d) => (oneColor(d) ? 35 : 0) },
  { id: 'fullHouse', name: 'Full House', section: 'lower', hint: 'Total + 15', score: (d) => (isFullHouse(d) ? sum(d) + 15 : 0) },
  { id: 'fullHouseSameColor', name: 'Full House Same Color', section: 'lower', hint: 'Total + 20', score: (d) => (isFullHouse(d) && oneColor(d) ? sum(d) + 20 : 0) },
  { id: 'fourKind', name: '4 of a Kind', section: 'lower', hint: 'Total + 25', score: (d) => (sortedCounts(d)[0] >= 4 ? sum(d) + 25 : 0) },
  { id: 'yarborough', name: 'Yarborough', section: 'lower', hint: 'Total of dice', score: (d) => sum(d) },
  { id: 'kismet', name: 'Kismet', section: 'lower', hint: '5 of a kind · Total + 50', score: (d) => (isFiveKind(d) ? sum(d) + 50 : 0) },
];

// Kismet basic bonus: 63–70 → 35, 71–77 → 55, 78+ → 75.
export function basicBonus(basicTotal) {
  if (basicTotal >= 78) return 75;
  if (basicTotal >= 71) return 55;
  if (basicTotal >= 63) return 35;
  return 0;
}

// ---------------- Classic ----------------
const CLASSIC_CATS = [
  upper(1, 'Ones'), upper(2, 'Twos'), upper(3, 'Threes'), upper(4, 'Fours'), upper(5, 'Fives'), upper(6, 'Sixes'),
  { id: 'threeKind', name: '3 of a Kind', section: 'lower', hint: 'Total of dice', score: (d) => (sortedCounts(d)[0] >= 3 ? sum(d) : 0) },
  { id: 'fourKind', name: '4 of a Kind', section: 'lower', hint: 'Total of dice', score: (d) => (sortedCounts(d)[0] >= 4 ? sum(d) : 0) },
  { id: 'fullHouse', name: 'Full House', section: 'lower', hint: '25 points', score: (d, joker) => (joker || isFullHouse(d) ? 25 : 0) },
  { id: 'smallStraight', name: 'Small Straight', section: 'lower', hint: '4 in a row · 30', score: (d, joker) => (joker || hasRun(d, 4) ? 30 : 0) },
  { id: 'largeStraight', name: 'Large Straight', section: 'lower', hint: '5 in a row · 40', score: (d, joker) => (joker || hasRun(d, 5) ? 40 : 0) },
  { id: 'fiveKind', name: '5 of a Kind', section: 'lower', hint: '50 points', score: (d) => (isFiveKind(d) ? 50 : 0) },
  { id: 'chance', name: 'Chance', section: 'lower', hint: 'Total of dice', score: (d) => sum(d) },
];

function makeMode(def) {
  const byId = Object.fromEntries(def.categories.map((c) => [c.id, c]));
  return {
    ...def,
    ids: new Set(def.categories.map((c) => c.id)),
    cat: (id) => byId[id],
    /** Joker applies when a 5-of-a-kind is rolled after the 5-of-a-kind box is already filled. */
    jokerActive(d, scores) {
      return !!def.joker && isFiveKind(d) && scores[def.joker] != null;
    },
    /** Boxes the player may use for these dice (forced-joker rules), or null for any open box. */
    allowed(d, scores) {
      if (!this.jokerActive(d, scores)) return null;
      const upperId = def.categories.find((c) => c.face === d[0]).id;
      if (scores[upperId] == null) return new Set([upperId]);
      const lowerOpen = def.categories.filter((c) => c.section === 'lower' && scores[c.id] == null).map((c) => c.id);
      if (lowerOpen.length) return new Set(lowerOpen);
      return null; // only upper boxes left; any of them (scoring 0)
    },
    scoreOf(id, d, scores) {
      return byId[id].score(d, this.jokerActive(d, scores));
    },
    /** Toast text for a notable roll, or null. Five of a kind always counts; others only if their box is open. */
    celebration(d, scores) {
      for (const { id, text } of def.celebrations) {
        if (id === def.fiveKind ? isFiveKind(d) : byId[id].score(d) && scores[id] == null) return text;
      }
      return null;
    },
    /** Extra bonus earned by scoring these dice (classic: +100 per extra 5-of-a-kind). */
    extraFor(d, scores) {
      return def.joker && isFiveKind(d) && scores[def.joker] === 50 ? 100 : 0;
    },
    totals(scores, extra = 0) {
      let basic = 0;
      let lower = 0;
      for (const c of def.categories) {
        const v = scores[c.id];
        if (v == null) continue;
        if (c.section === 'basic') basic += v;
        else lower += v;
      }
      const bonus = def.bonus(basic);
      return { basic, bonus, lower, extra, grand: basic + bonus + lower + extra };
    },
  };
}

export const MODES = {
  kismet: makeMode({
    id: 'kismet', label: 'Kismet', turns: 15, colored: true, categories: KISMET_CATS,
    basicLabel: 'Basic', lowerLabel: 'Kismet', bonus: basicBonus, bonusTarget: 63, fiveKind: 'kismet',
    celebrations: [
      { id: 'kismet', text: 'KISMET!' },
      { id: 'fullHouseSameColor', text: 'Same-color full house!' },
      { id: 'fourKind', text: 'Four of a kind!' },
      { id: 'straight', text: 'Straight!' },
      { id: 'flush', text: 'Flush!' },
    ],
  }),
  classic: makeMode({
    id: 'classic', label: 'Yahtzee', turns: 13, colored: false, categories: CLASSIC_CATS,
    basicLabel: 'Upper', lowerLabel: 'Lower', bonus: (b) => (b >= 63 ? 35 : 0), bonusTarget: 63, joker: 'fiveKind', fiveKind: 'fiveKind',
    celebrations: [
      { id: 'fiveKind', text: 'FIVE OF A KIND!' },
      { id: 'largeStraight', text: 'Large straight!' },
      { id: 'fourKind', text: 'Four of a kind!' },
      { id: 'fullHouse', text: 'Full house!' },
    ],
  }),
};

// ---------------- Shut the Box ----------------
MODES.shut = {
  id: 'shut', label: 'Shut the Box', box: true, lowerIsBetter: true, colored: false,
  turns: 1, categories: [], ids: new Set(),
};

export const TILES = [1, 2, 3, 4, 5, 6, 7, 8, 9];
/** `tiles[n - 1] === false` means tile n is down. */
export const openTiles = (tiles) => TILES.filter((n) => tiles?.[n - 1] !== false);
export const openSum = (tiles) => sum(openTiles(tiles));
/** One die may be rolled once 7, 8 and 9 are all down. */
export const oneDieAllowed = (tiles) => [7, 8, 9].every((n) => tiles?.[n - 1] === false);

/** Can some subset of the open tiles add up to exactly `total`? */
export function canMake(total, open) {
  const reach = new Set([0]);
  for (const t of open) for (const r of [...reach]) if (r + t <= total) reach.add(r + t);
  return reach.has(total);
}

// ---------------- Blow (Farkle) ----------------
export const BLOW_DICE = 6;
export const BLOW_TARGET = 10000;
export const BLOW_OPENING = 1000; // least a player can bank to get on the board
/** May a player with `score` banked bank `points` more? */
export const blowCanBank = (score, points) => points > 0 && (score > 0 || points >= BLOW_OPENING);
MODES.blow = {
  id: 'blow', label: 'Blow', colored: false, turns: 1, categories: [], ids: new Set(),
  // Everyone ends near 10,000, so the best-games list ranks by how few turns it took.
  bestIsLow: true, bestUnit: ' turns',
  computer: true, // can be played against the computer
};

const KIND = { 4: 1000, 5: 2000, 6: 3000 };
const ONES = { ...KIND, 3: 1000, 4: 2000 }; // 1s are worth more
/** Points for setting aside exactly these dice; 0 unless every one of them scores. */
export function blowScore(dice) {
  const c = counts(dice);
  let total = 0;
  for (const [face, n] of Object.entries(c)) {
    if (n >= 3 && face === '1') total += ONES[n];
    else if (n >= 4) total += KIND[n];
    else if (n === 3) total += face * 100;
    else if (face === '1') total += n * 100;
    else if (face === '5') total += n * 50;
    else { total = 0; break; }
  }
  const shape = sortedCounts(dice).join('');
  const special = { 111111: 1500, 222: 1500, 42: 1500, 33: 2500 }[shape];
  return dice.length === BLOW_DICE && special ? Math.max(total, special) : total;
}

/** Can the die showing `v` be part of something that scores in this roll? */
export const blowUsable = (v, dice) => v === 1 || v === 5 || counts(dice)[v] >= 3 || (dice.length === BLOW_DICE && blowScore(dice) > 0);
/**
 * Which dice move when die i is tapped. Three or more of a kind are set aside together, and
 * taken back together; but a 1 or 5 scores alone too, so those are taken back one at a time.
 * @param {number[]} dice all the values showing
 * @param {boolean[]} kept dice set aside in earlier rolls (never part of the group)
 * @param {boolean} hold setting aside, rather than taking back
 */
export function blowGroup(dice, kept, i, hold) {
  const same = dice.flatMap((v, j) => (v === dice[i] && !kept[j] ? [j] : []));
  const scoresAlone = dice[i] === 1 || dice[i] === 5;
  return same.length >= 3 && (hold || !scoresAlone) ? same : [i];
}
// The computer's judgment: the chance that a roll of n dice scores nothing, and what rolling
// on gains on average when it does score (fitted to the exact odds for the best play).
const BLOW_RISK = [0, 0.667, 0.444, 0.278, 0.157, 0.077, 0.023];
const BLOW_GAIN = [0, 600, 195, 160, 195, 300, 565];
/**
 * The computer's move after a roll: which dice to set aside, and whether to bank then.
 * It may leave a spare 1 or 5 to roll more dice, but always takes three or more of a kind
 * whole: splitting them hardly ever pays and looks like a mistake.
 * @param {number[]} thrown the dice just rolled (something in them scores)
 * @param {{ pot: number, score: number, toBeat?: number|null }} turn points already set aside this
 *   turn, points banked, and on the last turn the score to beat
 * @returns {{ hold: number[], bank: boolean }} indices into `thrown`
 */
export function blowComputerMove(thrown, { pot, score, toBeat = null }) {
  const all = counts(thrown);
  const isGroup = (v) => all[v] >= 3;
  let best = null;
  for (let mask = 1; mask < 1 << thrown.length; mask++) {
    const hold = thrown.flatMap((_, i) => (mask & (1 << i) ? [i] : []));
    const points = blowScore(hold.map((i) => thrown[i]));
    if (!points || thrown.some((v, i) => isGroup(v) && !(mask & (1 << i)))) continue;
    const total = pot + points;
    const left = thrown.length - hold.length || BLOW_DICE; // all six again
    const rollOn = (1 - BLOW_RISK[left]) * (total + BLOW_GAIN[left]);
    const behind = toBeat != null && score + total <= toBeat;
    const winning = !behind && (toBeat != null || score + total >= BLOW_TARGET);
    const bank = blowCanBank(score, total) && !behind && (winning || total >= rollOn);
    const worth = bank ? total + (winning ? BLOW_TARGET : 0) : rollOn;
    if (!best || worth > best.worth) best = { hold, bank, worth };
  }
  return { hold: best.hold, bank: best.bank };
}

/** Is there anything at all to set aside in this roll? */
export const blowCanScore = (dice) => dice.some((v) => blowUsable(v, dice));
