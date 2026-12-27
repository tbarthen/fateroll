import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MODES, basicBonus, canMake, openTiles, openSum, oneDieAllowed, blowCanBank, blowScore, blowUsable, blowCanScore, blowGroup, blowComputerMove } from '../js/rules.js';

const K = MODES.kismet;
const C = MODES.classic;

test('kismet upper boxes sum matching faces', () => {
  assert.equal(K.scoreOf('fours', [4, 4, 1, 4, 6], {}), 12);
  assert.equal(K.scoreOf('aces', [2, 3, 4, 5, 6], {}), 0);
});

test('kismet two pair same color', () => {
  assert.equal(K.scoreOf('twoPairSameColor', [3, 3, 4, 4, 1], {}), 15); // green pairs
  assert.equal(K.scoreOf('twoPairSameColor', [1, 1, 6, 6, 2], {}), 16); // black pairs
  assert.equal(K.scoreOf('twoPairSameColor', [1, 1, 2, 2, 3], {}), 0); // black + red
  assert.equal(K.scoreOf('twoPairSameColor', [5, 5, 5, 5, 1], {}), 21); // four of a kind counts
});

test('kismet flush, full houses, kismet', () => {
  assert.equal(K.scoreOf('flush', [1, 6, 6, 1, 1], {}), 35);
  assert.equal(K.scoreOf('flush', [1, 6, 6, 1, 2], {}), 0);
  assert.equal(K.scoreOf('fullHouse', [2, 2, 3, 3, 3], {}), 13 + 15);
  assert.equal(K.scoreOf('fullHouseSameColor', [3, 3, 4, 4, 4], {}), 18 + 20);
  assert.equal(K.scoreOf('fullHouseSameColor', [2, 2, 3, 3, 3], {}), 0);
  assert.equal(K.scoreOf('kismet', [6, 6, 6, 6, 6], {}), 80);
  assert.equal(K.scoreOf('straight', [2, 3, 4, 5, 6], {}), 30);
});

test('kismet basic bonus tiers', () => {
  assert.deepEqual([62, 63, 70, 71, 77, 78].map(basicBonus), [0, 35, 35, 55, 55, 75]);
});

test('classic straights and totals', () => {
  assert.equal(C.scoreOf('smallStraight', [1, 2, 3, 4, 6], {}), 30);
  assert.equal(C.scoreOf('largeStraight', [1, 2, 3, 4, 6], {}), 0);
  const t = C.totals({ aces: 3, deuces: 6, treys: 9, fours: 12, fives: 15, sixes: 18, chance: 20 }, 100);
  assert.deepEqual(t, { basic: 63, bonus: 35, lower: 20, extra: 100, grand: 218 });
});

test('classic joker rules', () => {
  const d = [4, 4, 4, 4, 4];
  // No joker before the 5-of-a-kind box is filled
  assert.equal(C.allowed(d, {}), null);
  // Matching upper box open: forced there
  assert.deepEqual([...C.allowed(d, { fiveKind: 50 })], ['fours']);
  // Upper used: any open lower box, scoring full value
  const scores = { fiveKind: 50, fours: 16 };
  assert.ok(C.allowed(d, scores).has('largeStraight'));
  assert.equal(C.scoreOf('largeStraight', d, scores), 40);
  assert.equal(C.extraFor(d, scores), 100);
  assert.equal(C.extraFor(d, { fiveKind: 0 }), 0); // zeroed box: joker but no bonus
});

test('celebrations prefer five of a kind and skip used boxes', () => {
  assert.equal(K.celebration([2, 2, 2, 2, 2], { kismet: 60 }), 'KISMET!');
  assert.equal(K.celebration([1, 2, 3, 4, 5], {}), 'Straight!');
  assert.equal(K.celebration([1, 2, 3, 4, 5], { straight: 30 }), null);
  assert.equal(C.celebration([3, 3, 3, 3, 3], { fiveKind: 50 }), 'FIVE OF A KIND!');
  assert.equal(C.celebration([1, 1, 2, 2, 2], {}), 'Full house!');
});

test('shut the box tiles', () => {
  assert.ok(canMake(8, [1, 3, 4]));
  assert.ok(!canMake(9, [1, 3, 4]));
  const tiles = [true, true, true, true, true, true, false, false, false];
  assert.deepEqual(openTiles(tiles), [1, 2, 3, 4, 5, 6]);
  assert.equal(openSum(tiles), 21);
  assert.ok(oneDieAllowed(tiles));
  assert.ok(!oneDieAllowed(undefined));
});

test('blow scoring', () => {
  const cases = [
    [[1], 100], [[5], 50], [[1, 1, 5], 250], [[1, 1, 1], 1000], [[1, 1, 1, 5, 5], 1100], [[1, 1, 1, 1], 2000], [[2, 2, 2], 200], [[6, 6, 6, 1], 700],
    [[2, 2, 2, 2], 400], [[5, 5, 5, 5], 1000], [[6, 6, 6, 6], 1200], [[4, 4, 4, 4, 5], 850], [[3, 3, 3, 3, 3], 1200],
    [[2, 2, 2, 2, 2, 2], 1600], [[1, 1, 1, 1, 1], 4000],
    [[6, 5, 4, 3, 2, 1], 1500], [[2, 2, 3, 3, 4, 4], 1500], [[1, 1, 1, 1, 5, 5], 2100], [[4, 4, 4, 4, 5, 5], 1500], [[2, 2, 2, 3, 3, 3], 2500],
    [[], 0], [[2], 0], [[1, 2], 0], [[2, 2, 3, 3], 0], [[1, 2, 3, 4, 5], 0], [[1, 1, 3, 3, 4, 6], 0],
  ];
  for (const [dice, want] of cases) assert.equal(blowScore(dice), want, dice.join());
});

test('blow: three or more of a kind move together', () => {
  const none = new Array(6).fill(false);
  assert.deepEqual(blowGroup([4, 2, 4, 4, 1, 4], none, 2, true), [0, 2, 3, 5]);
  assert.deepEqual(blowGroup([4, 2, 4, 4, 1, 4], none, 2, false), [0, 2, 3, 5]);
  assert.deepEqual(blowGroup([4, 4, 3, 3, 2, 2], none, 0, true), [0]); // pairs move singly
  assert.deepEqual(blowGroup([5, 5, 5, 2, 3, 6], none, 1, true), [0, 1, 2]);
  assert.deepEqual(blowGroup([5, 5, 5, 2, 3, 6], none, 1, false), [1]); // a 5 can come back alone
  // Dice from earlier rolls don't join in
  assert.deepEqual(blowGroup([5, 5, 5, 2, 3, 6], [true, false, false, false, false, false], 1, true), [1]);
});

test('blow: the computer plays sensibly', () => {
  const move = (dice, turn) => blowComputerMove(dice, { pot: 0, score: 2000, ...turn });
  assert.deepEqual(move([4, 4, 4, 4, 2, 3]), { hold: [0, 1, 2, 3], bank: true }); // 800, two dice left
  assert.equal(move([1, 2, 3, 3, 4, 6]).bank, false); // only 100: roll on
  assert.equal(move([1, 5], { pot: 300 }).bank, false); // hot dice: all six again
  assert.equal(move([4, 4, 4, 2, 3], { score: 0 }).bank, false); // not on the board yet
  assert.equal(move([1, 2], { pot: 500, toBeat: 10000, score: 9000 }).bank, false); // must beat 10,000
  assert.equal(move([1, 2, 3, 3, 4, 6], { score: 9950 }).bank, true); // that wins

  // Three or more of a kind are never split or left behind; a spare 5 may be.
  for (const pot of [0, 300, 600, 1500]) {
    assert.deepEqual(move([1, 2, 1, 3, 1, 4], { pot }).hold.slice(0, 3), [0, 2, 4]);
    assert.ok([0, 1, 2].every((i) => move([2, 2, 2, 1, 3, 4], { pot }).hold.includes(i)));
  }
  assert.equal(move([1, 1, 1, 2, 3, 4], { pot: 600 }).bank, true);
  assert.deepEqual(move([1, 1, 5, 2, 3, 4]).hold.length, 1);

  // Played out, a game takes a believable number of turns.
  let seed = 7;
  const die = () => ((seed = (seed * 48271) % 2147483647) % 6) + 1;
  let turns = 0;
  for (let g = 0; g < 40; g++) {
    for (let score = 0; score < 10000; turns++) {
      let pot = 0;
      for (let n = 6; ;) {
        const dice = Array.from({ length: n }, die);
        if (!blowCanScore(dice)) break;
        const { hold, bank } = move(dice, { pot, score });
        const points = blowScore(hold.map((i) => dice[i]));
        assert.ok(points > 0);
        pot += points;
        if (bank) { assert.ok(blowCanBank(score, pot)); score += pot; break; }
        n = n - hold.length || 6;
      }
    }
  }
  assert.ok(turns / 40 > 14 && turns / 40 < 32, `${turns / 40} turns a game`);
});

test('blow: which dice can be set aside', () => {
  assert.ok(!blowCanScore([2, 3, 4, 6, 2, 3]));
  assert.ok(blowCanScore([2, 2, 3, 3, 4, 4])); // three pairs
  assert.ok(!blowCanScore([2, 2, 3, 3]));
  assert.ok(blowUsable(4, [4, 4, 4, 2]));
  assert.ok(!blowUsable(2, [4, 4, 4, 2]));
  assert.ok(blowUsable(2, [1, 2, 3, 4, 5, 6]));
});

test('blow: the first bank must be at least 1,000', () => {
  assert.ok(!blowCanBank(0, 950));
  assert.ok(blowCanBank(0, 1000));
  assert.ok(blowCanBank(1000, 50));
  assert.ok(!blowCanBank(1000, 0));
});
