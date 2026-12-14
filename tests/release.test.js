// Release hygiene: the version agrees everywhere, and the offline cache lists every app file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('version matches in version.json, js/version.js and sw.js', () => {
  const v = JSON.parse(read('version.json')).version;
  assert.match(read('js/version.js'), new RegExp(`APP_VERSION = ${v};`));
  assert.match(read('sw.js'), new RegExp(`'fateroll-v${v}'`));
});

test('sw.js caches every JS module and vendor file', () => {
  const sw = read('sw.js');
  const walk = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
  for (const f of [...walk('js'), ...walk('vendor')]) assert.ok(sw.includes(`'./${f}'`), `${f} missing from sw.js FILES`);
});
