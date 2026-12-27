// Games left unfinished are kept per mode for the session, and bad data is ignored.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEYS, saveParked, loadParked } from '../js/storage.js';

const data = new Map();
globalThis.sessionStorage = {
  getItem: (k) => data.get(k) ?? null,
  setItem: (k, v) => data.set(k, String(v)),
};

test('parked games come back by mode', () => {
  const kismet = { mode: 'kismet', players: [{ name: 'You', scores: { aces: 3 } }], label: 'Turn 2 of 15' };
  saveParked({ kismet });
  assert.deepEqual(loadParked(), { kismet });
});

test('missing, broken and unknown parked games are ignored', () => {
  data.clear();
  assert.deepEqual(loadParked(), {});
  data.set(KEYS.parked, '{oops');
  assert.deepEqual(loadParked(), {});
  data.set(KEYS.parked, JSON.stringify({ kismet: { players: [] }, poker: { players: [{}] }, blow: null }));
  assert.deepEqual(loadParked(), {});
});
