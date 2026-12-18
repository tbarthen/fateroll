// App version, the one-time "updated" notice, and update checks.
// The version lives here, in sw.js and in version.json: bump all three with
// `node scripts/bump-version.mjs` (tests/version.test.js checks they agree).
import { toast } from './ui.js';
import { store, KEYS } from './storage.js';

export const APP_VERSION = 40;

/** Show "Updated to vN" once after an update (not on a first install). */
export function announceVersion(returningUser) {
  const seen = store.get(KEYS.version, null);
  if (seen === APP_VERSION) return;
  if (seen != null || returningUser) setTimeout(() => toast(`Updated to v${APP_VERSION}`), 700);
  store.set(KEYS.version, APP_VERSION);
}

const waitUntil = async (ready) => {
  while (!ready()) await new Promise((r) => setTimeout(r, 300));
};

// version.json on the server holds the latest version number. If it's newer than this
// copy, drop the offline cache and reload so the new files are fetched fresh.
let updating = false;
const TRY_KEY = 'fateroll.updateTry';

/**
 * @param {object} opts
 * @param {boolean} [opts.manual] user asked: always report the outcome
 * @param {() => boolean} opts.isIdle false while dice are rolling
 * @param {() => void} opts.beforeReload persist the game
 */
export async function checkForUpdate({ manual = false, isIdle, beforeReload }) {
  if (updating || (location.protocol !== 'https:' && location.hostname !== 'localhost')) {
    if (manual) toast(`Version ${APP_VERSION}`);
    return;
  }
  try {
    const res = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
    const latest = (await res.json()).version;
    // Guard against a reload loop while the server's files are still propagating.
    let tried = null;
    try { tried = JSON.parse(sessionStorage.getItem(TRY_KEY) || 'null'); } catch { /* ignore */ }
    const recentlyTried = tried && tried.v === latest && Date.now() - tried.t < 90000;
    if (!(latest > APP_VERSION)) {
      if (manual) toast(`Up to date · v${APP_VERSION}`);
    } else if (recentlyTried) {
      if (manual) toast(`v${latest} is still arriving · try again in a minute`);
    } else {
      updating = true;
      try { sessionStorage.setItem(TRY_KEY, JSON.stringify({ v: latest, t: Date.now() })); } catch { /* ignore */ }
      toast(`Updating to v${latest}…`);
      await waitUntil(isIdle); // let the dice land
      beforeReload();
      if (window.caches) await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
      const reg = await navigator.serviceWorker?.getRegistration();
      await reg?.update().catch(() => {});
      setTimeout(() => location.reload(), 600);
    }
  } catch {
    if (manual) toast('Offline · can’t check');
  }
}

// Check whenever the app comes to the foreground (and every 5 min while open);
// when a new service worker takes over, reload straight away (the game state is saved).
export function registerServiceWorker({ isIdle }) {
  if (!('serviceWorker' in navigator) || location.protocol !== 'https:') return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    const check = () => reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    setInterval(check, 5 * 60 * 1000);
  }).catch(() => {});
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', async () => {
    if (!hadController || reloading) return;
    reloading = true;
    await waitUntil(isIdle); // don't yank the table away mid-roll
    location.reload();
  });
}
