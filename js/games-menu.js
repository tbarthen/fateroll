// The list of games: always on screen, one click to play any of them.
// Beside the table on a computer; a strip of names along the top on a phone.
import { MODES } from './rules.js';

const PIPS = {
  1: [[5, 5]],
  2: [[2, 2], [8, 8]],
  3: [[2, 2], [5, 5], [8, 8]],
  4: [[2, 2], [8, 2], [2, 8], [8, 8]],
  5: [[2, 2], [8, 2], [5, 5], [2, 8], [8, 8]],
  6: [[2, 2], [8, 2], [2, 5], [8, 5], [2, 8], [8, 8]],
};
const BLACK = '#1c1c1c';
const KISMET_COLORS = { 1: BLACK, 2: '#c8242e', 3: '#17803f', 4: '#17803f', 5: '#c8242e', 6: BLACK };

const svg = (w, h, body) => `<svg class="game-art" aria-hidden="true" viewBox="0 0 ${w} ${h}">${body}</svg>`;

function diceArt(values, colored = false) {
  const dice = values.map((v, i) => {
    const x = i * 46 + 1;
    const pips = PIPS[v].map(([px, py]) => `<circle cx="${x + px * 4}" cy="${1 + py * 4}" r="4.4" fill="${colored ? KISMET_COLORS[v] : BLACK}"/>`);
    return `<rect x="${x}" y="1" width="40" height="40" rx="8" fill="#f7f3e8"/>${pips.join('')}`;
  });
  return svg(values.length * 46 - 4, 42, dice.join(''));
}

function tileArt() {
  const tiles = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => {
    const x = (n - 1) * 28 + 4;
    if (n === 3 || n === 6) return `<rect x="${x}" y="30" width="25" height="10" rx="3" fill="#8a5e30"/>`;
    return `<rect x="${x}" y="4" width="25" height="36" rx="3" fill="#e6bf7f"/><text x="${x + 12.5}" y="29" text-anchor="middle" font-family="Georgia, serif" font-weight="700" font-size="20" fill="#3b2108">${n}</text>`;
  });
  return svg(257, 44, `<rect width="257" height="44" rx="6" fill="#4a2912"/>${tiles.join('')}`);
}

const GAMES = [
  { id: 'kismet', about: 'Dice with colored dots', art: diceArt([1, 2, 3, 4, 5], true) },
  { id: 'classic', about: 'Get five of a kind', art: diceArt([6, 6, 6, 6, 6]) },
  { id: 'shut', about: 'Flip the wooden tiles', art: tileArt() },
  { id: 'blow', about: 'Six dice, race to 10,000', art: diceArt([1, 2, 3, 4, 5, 6]) },
];

/** The same picture and name on any other button that opens a game (its `value` is the mode). */
export function labelGameButton(b) {
  b.innerHTML = `${GAMES.find((g) => g.id === b.value).art}<span>${MODES[b.value].label}</span>`;
}

/**
 * Fill `el` with one button per game.
 * @returns {(current: string, waiting: Record<string, { label?: string }>) => void} updates the
 *   buttons: `current` is being played, `waiting` holds the unfinished games to go back to
 */
export function createGamesMenu(el, onPick) {
  const buttons = GAMES.map((g) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'game';
    b.dataset.mode = g.id;
    b.innerHTML = `${g.art}<span class="game-name">${MODES[g.id].label}</span><span class="game-tag"></span>`;
    // The second half of a double-click does nothing.
    b.addEventListener('click', (e) => { if (e.detail < 2) onPick(g.id); });
    el.appendChild(b);
    return b;
  });
  return (current, waiting) => {
    GAMES.forEach((g, i) => {
      const playing = g.id === current;
      const saved = waiting[g.id];
      buttons[i].classList.toggle('playing', playing);
      buttons[i].setAttribute('aria-current', String(playing));
      buttons[i].querySelector('.game-tag').textContent = playing
        ? 'You are playing this'
        : saved ? (saved.label ? `Go back to it: ${saved.label}` : 'Go back to your game') : g.about;
    });
  };
}
