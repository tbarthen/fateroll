// Bump the app version everywhere it lives: version.json, js/version.js and sw.js.
// Usage: node scripts/bump-version.mjs [newVersion]
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const write = (f, s) => writeFileSync(new URL(f, root), s);

const current = JSON.parse(read('version.json')).version;
const next = Number(process.argv[2] ?? current + 1);
if (!Number.isInteger(next) || next <= current) throw new Error(`New version must be an integer above ${current}`);

const edits = {
  'version.json': (s) => s.replace(/"version":\s*\d+/, `"version": ${next}`),
  'js/version.js': (s) => s.replace(/APP_VERSION = \d+/, `APP_VERSION = ${next}`),
  'sw.js': (s) => s.replace(/fateroll-v\d+/, `fateroll-v${next}`),
};
for (const [file, edit] of Object.entries(edits)) {
  const before = read(file);
  const after = edit(before);
  if (after === before) throw new Error(`No version found in ${file}`);
  write(file, after);
}
console.log(`Version ${current} -> ${next}`);
