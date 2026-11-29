// Kismet scoring rules (original rules).
// Dice colors: 1 & 6 = black, 2 & 5 = red, 3 & 4 = green.

export const COLOR_OF = { 1: 'black', 2: 'red', 3: 'green', 4: 'green', 5: 'red', 6: 'black' };

const sum = (d) => d.reduce((a, b) => a + b, 0);
const counts = (d) => {
  const c = {};
  for (const v of d) c[v] = (c[v] || 0) + 1;
  return c;
};
const sortedCounts = (d) => Object.values(counts(d)).sort((a, b) => b - a);

function isFullHouse(d) {
  const c = sortedCounts(d);
  return c[0] === 3 && c[1] === 2;
}

export const CATEGORIES = [
  // Basic section
  { id: 'aces', name: 'Aces', section: 'basic', hint: 'Sum of 1s', score: (d) => d.filter((v) => v === 1).length * 1 },
  { id: 'deuces', name: 'Deuces', section: 'basic', hint: 'Sum of 2s', score: (d) => d.filter((v) => v === 2).length * 2 },
  { id: 'treys', name: 'Treys', section: 'basic', hint: 'Sum of 3s', score: (d) => d.filter((v) => v === 3).length * 3 },
  { id: 'fours', name: 'Fours', section: 'basic', hint: 'Sum of 4s', score: (d) => d.filter((v) => v === 4).length * 4 },
  { id: 'fives', name: 'Fives', section: 'basic', hint: 'Sum of 5s', score: (d) => d.filter((v) => v === 5).length * 5 },
  { id: 'sixes', name: 'Sixes', section: 'basic', hint: 'Sum of 6s', score: (d) => d.filter((v) => v === 6).length * 6 },
  // Kismet section
  {
    id: 'twoPairSameColor', name: '2 Pair Same Color', section: 'kismet', hint: 'Total of dice',
    score: (d) => {
      // Two distinct pairs (or four of a kind) where both pairs share a color.
      const c = counts(d);
      const pairs = [];
      for (const [v, n] of Object.entries(c)) {
        if (n >= 4) pairs.push(+v, +v);
        else if (n >= 2) pairs.push(+v);
      }
      for (let i = 0; i < pairs.length; i++)
        for (let j = i + 1; j < pairs.length; j++)
          if (COLOR_OF[pairs[i]] === COLOR_OF[pairs[j]]) return sum(d);
      return 0;
    },
  },
  { id: 'threeKind', name: '3 of a Kind', section: 'kismet', hint: 'Total of dice', score: (d) => (sortedCounts(d)[0] >= 3 ? sum(d) : 0) },
  {
    id: 'straight', name: 'Straight', section: 'kismet', hint: '30 points',
    score: (d) => {
      const s = [...new Set(d)].sort().join('');
      return s === '12345' || s === '23456' ? 30 : 0;
    },
  },
  { id: 'flush', name: 'Flush', section: 'kismet', hint: 'All same color · 35', score: (d) => (new Set(d.map((v) => COLOR_OF[v])).size === 1 ? 35 : 0) },
  { id: 'fullHouse', name: 'Full House', section: 'kismet', hint: 'Total + 15', score: (d) => (isFullHouse(d) ? sum(d) + 15 : 0) },
  {
    id: 'fullHouseSameColor', name: 'Full House Same Color', section: 'kismet', hint: 'Total + 20',
    score: (d) => (isFullHouse(d) && new Set(d.map((v) => COLOR_OF[v])).size === 1 ? sum(d) + 20 : 0),
  },
  { id: 'fourKind', name: '4 of a Kind', section: 'kismet', hint: 'Total + 25', score: (d) => (sortedCounts(d)[0] >= 4 ? sum(d) + 25 : 0) },
  { id: 'yarborough', name: 'Yarborough', section: 'kismet', hint: 'Total of dice', score: (d) => sum(d) },
  { id: 'kismet', name: 'Kismet', section: 'kismet', hint: '5 of a kind · Total + 50', score: (d) => (sortedCounts(d)[0] === 5 ? sum(d) + 50 : 0) },
];

// Basic section bonus: 63–70 → 35, 71–77 → 55, 78+ → 75.
export function basicBonus(basicTotal) {
  if (basicTotal >= 78) return 75;
  if (basicTotal >= 71) return 55;
  if (basicTotal >= 63) return 35;
  return 0;
}

export function totals(scores) {
  let basic = 0;
  let kismet = 0;
  for (const c of CATEGORIES) {
    const v = scores[c.id];
    if (v == null) continue;
    if (c.section === 'basic') basic += v;
    else kismet += v;
  }
  const bonus = basicBonus(basic);
  return { basic, bonus, kismet, grand: basic + bonus + kismet };
}
