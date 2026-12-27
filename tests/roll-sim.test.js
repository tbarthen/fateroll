// Every throw shown on the table must look like an ordinary, clean roll.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RollSimulator, rollRule, STEP, STRIDE } from '../js/roll-sim.js';

// Repeatable random numbers (mulberry32)
function seeded(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const upFace = (f, o) => {
  const [x, y, z, w] = f.subarray(o + 3, o + 7);
  const ups = [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)];
  const k = ups.reduce((b, v, i) => (Math.abs(v) > Math.abs(ups[b]) ? i : b), 0);
  return { cos: Math.abs(ups[k]), face: k * 2 + (ups[k] < 0 ? 1 : 0) };
};

const slot = (hx, hz, i) => ({ x: (i - 2) * Math.min(1.4, (hx * 2 - 0.4) / 5), z: hz - 0.75 });
const TABLES = [
  { hx: 3, hz: 3, count: 5 }, { hx: 3, hz: 4.5, count: 5 }, { hx: 6, hz: 3, count: 5 },
  { hx: 3, hz: 3, count: 3, held: [0, 3] }, { hx: 3, hz: 4, count: 1, held: [0, 1, 2, 4] },
  { hx: 3.5, hz: 3, count: 6 }, { hx: 3.5, hz: 5, count: 6 },
  { hx: 3, hz: 3, count: 2 }, { hx: 3, hz: 3, count: 1 },
];

const N = 150;
const faces = new Array(6).fill(0);

for (const [n, { held = [], ...t }] of TABLES.entries()) {
  const heldAt = held.map((i) => slot(t.hx, t.hz, i));
  test(`${t.count} dice, ${held.length} held, ${t.hx}x${t.hz}: every die lands flat, promptly and unstacked`, () => {
    const rnd = seeded(1000 + n);
    for (let r = 0; r < N; r++) {
      const { frames, duration } = new RollSimulator({ ...t, held: heldAt, rnd }).run();
      const last = frames.at(-1);
      assert.ok(duration < 2.6, `took ${duration}s`);
      let lazy = 0;
      const spots = heldAt.map(({ x, z }) => [x, z]);
      for (let k = 0; k < t.count; k++) {
        const o = k * STRIDE;
        const { cos, face } = upFace(last, o);
        faces[face]++;
        assert.ok(cos > 0.99999, 'flat');
        assert.equal(last[o + 1], 0.5, 'on the felt');
        assert.ok(Math.abs(last[o]) < t.hx && Math.abs(last[o + 2]) < t.hz, 'on the table');
        for (const [x, z] of spots) assert.ok(Math.hypot(x - last[o], z - last[o + 2]) > 0.93, 'not overlapping');
        spots.push([last[o], last[o + 2]]);

        // It rolls: new faces come up after it first touches the felt.
        const lowest = (f) => {
          const [x, y, z, w] = f.subarray(o + 3, o + 7);
          return f[o + 1] - (Math.abs(2 * (x * y + z * w)) + Math.abs(1 - 2 * (x * x + z * z)) + Math.abs(2 * (y * z - x * w))) / 2;
        };
        let turns = 0;
        for (let i = frames.findIndex((f) => lowest(f) < 0.03) + 1; i < frames.length; i++) {
          if (upFace(frames[i], o).face !== upFace(frames[i - 1], o).face) turns++;
        }
        if (turns < rollRule(t.count).turns) lazy++;

        // No dawdling: count time spent visibly moving but slow while not lying flat,
        // and check nothing jumps between frames.
        let slow = 0;
        for (let i = 1; i < frames.length; i++) {
          const [a, b] = [frames[i - 1], frames[i]];
          const move = Math.hypot(b[o] - a[o], b[o + 1] - a[o + 1], b[o + 2] - a[o + 2]);
          assert.ok(move < 0.25, `jumped ${move}`);
          const dot = Math.min(1, Math.abs(a[o + 3] * b[o + 3] + a[o + 4] * b[o + 4] + a[o + 5] * b[o + 5] + a[o + 6] * b[o + 6]));
          const speed = (move + 0.7 * 2 * Math.acos(dot)) / STEP;
          slow = speed < 1.4 && upFace(b, o).cos < 0.998 ? slow + 1 : 0;
          assert.ok(slow * STEP < 0.13, 'teetering');
        }
      }
      assert.ok(lazy <= rollRule(t.count).lazy, `${lazy} dice landed without rolling`);
    }
  });
}

test('discarding unclean throws does not favour any face', () => {
  const total = faces.reduce((a, b) => a + b);
  const chi2 = faces.reduce((a, f) => a + (f - total / 6) ** 2 / (total / 6), 0);
  assert.ok(chi2 < 20.5, `chi2 ${chi2} for ${faces}`); // p < 0.001 beyond this
});
