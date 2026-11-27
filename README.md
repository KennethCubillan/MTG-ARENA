# MTG Arena (offline) - modular build

Open `index.html` in a browser. No build step; the scripts are plain (non-module) scripts so it also works from `file://`.
The only network dependency is the JSZip CDN script used to import deck `.zip` files (same as the original).

## Structure

| File | Responsibility |
|------|----------------|
| `index.html` | Markup and script loading order |
| `css/styles.css` | Styles (light/dark theme) |
| `js/utils.js` | `$`, `num`, `shuf`, `has`, `wrap`, `fixKw` + shared JSDoc typedefs (`Card`, `Effect`, `Player`, `GameState`) |
| `js/assets/land-art.js` | Embedded basic-land art (`LIMG`), isolated because of its size |
| `js/cards.js` | Card data and abilities: CSV/JSON parsing, `fin()`, vision scan, tokens, effects engine (`target`, `val`, `apply`, `activate`) |
| `js/commander.js` | Commander rules: tax, 21 commander damage, command-zone redirect, commander pick/recast |
| `js/engine.js` | Game state and rules: zones, mana payment, casting, combat, triggers, counterspells, `startGame` |
| `js/ai.js` | Opponent: blocks, main phases, attacks, targeting, tutoring, instants, opponent turn flow |
| `js/ui.js` | Rendering, dialogs, import, shortcuts, hover preview, banners, sound, DOM event wiring |

## Load order (important)

`utils -> land-art -> cards -> commander -> engine -> ai -> ui`

Modules share the global scope. Nothing runs at load time except variable setup, and `ui.js` (last) attaches the DOM handlers,
so cross-module calls always resolve at runtime.

## Changes from the single-file version

* Code split by responsibility; every top-level function and event handler has JSDoc.
* Commander rules pulled out of `move`, `cast`, `combat`, `checkWin`, `startGame`, `board` and `zoom` into `commander.js`.
* Bug fix: "Play again" called an undefined `start()`; it now opens the starting-life dialog (`askLife()`).
* The hidden status (`#stat`) and phase (`#ph`) bars now write into the game log ("Status: ..." lines in italics, "Turn N - phase" headings). The elements are still updated.
* Click the log box to open the enlarged log (full history, not just the last 400 lines). **Export** (top right) downloads it as `mtg-arena-log-<timestamp>.txt`; **Close**, Esc or a backdrop click closes it.
* Behaviour is otherwise unchanged (a seeded full-game run produced identical results before and after).

## Playing on an Android phone

The game is a static web page with no internet needed (the zip reader is built in).

**Easiest: host it once, install it**
1. Upload the whole `mtg-arena` folder to any static host (GitHub Pages, Netlify Drop, Cloudflare Pages...).
2. Open the page in Chrome on the phone, then menu > *Add to Home screen* / *Install app*.
   It then opens full screen, landscape, and works offline.

**No hosting: run it on the phone (Termux)**
```
pkg install python
cd mtg-arena
python -m http.server 8080
```
Open `http://localhost:8080` in Chrome.

**Importing a deck:** tap *My Deck* and pick the zip (PNG cards + cards.json) from phone storage.

**Touch controls**
- Tap a card: zoom + action buttons.  Double-tap a hand card: play it / cast it (if you can pay).
- `A-` / `A+` buttons: resize cards on the battlefield (saved). Full-screen button in the top bar.
- Swipe the top bar sideways to reach every button. Landscape gives the most room.
