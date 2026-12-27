# Dice Parlor

A 3D dice game PWA with four games: Kismet, Yahtzee, Shut the Box and Blow (Farkle). Physics-driven dice, impact-based sounds, pass-and-play for up to 4 players, works offline and installs to the home screen.

- No build step: plain HTML/JS modules with vendored three.js and cannon-es.
- Run locally: `python3 -m http.server` in this folder, then open http://localhost:8000.
- Tests (Node 20+): `npm test`.
- Release: `npm run bump` raises the version in `version.json`, `js/version.js` and `sw.js` together.

## Code layout

| File | Role |
| --- | --- |
| `js/main.js` | Entry point. Shared controls, saving, undo, new game, switching games (unfinished ones are kept), game over, high scores. |
| `js/modes/scorecard.js` | Kismet and Yahtzee (`classic` in the code) play (holds, box picking, score preview). |
| `js/modes/shutbox.js` | Shut the Box play (tiles, one/two dice, end of round). |
| `js/modes/blow.js` | Blow play (setting dice aside, banking, last round, the computer opponent). |
| `js/rules.js` | Pure scoring and tile rules. No DOM; unit-tested. |
| `js/games-menu.js` | The always-visible list of games (beside the table on a computer, a strip on top on a phone). |
| `js/game.js` | Shared state, undo stack, cancellable delayed actions. |
| `js/storage.js` | Storage keys, the game in progress (kept until the app is closed), high scores. |
| `js/ui.js` | DOM helpers: toast, haptics, dice glyphs. |
| `js/version.js` | Version, update checks, service worker registration. |
| `js/dice3d.js` | three.js dice table. Plays back throws; never corrects a die. |
| `js/roll-sim.js` | cannon-es throw simulator. Keeps only throws where every die lands flat and promptly. No DOM; unit-tested. |
| `js/audio.js` | Procedural Web Audio dice sounds. |

A mode controller (`createScorecard`, `createShutBox`, `createBlow`) exposes the same interface: `roll`, `primary`, `onSettled`, `onDieTap`, `render` (returns the text for the shared controls), `restore`, `newPlayer`, `isOver`, `totals`, `overText`. To add a game, add its rules to `js/rules.js`, write a controller in `js/modes/`, and add it to `games` in `main.js` and to `GAMES` in `js/games-menu.js`.
