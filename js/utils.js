/**
 * @file utils.js
 * @description Small, dependency-free helpers (DOM lookup, number parsing, shuffling) and the shared JSDoc type definitions.
 *
 * Part of MTG Arena (offline Magic: The Gathering 1v1 / Commander simulator).
 * Classic (non-ES-module) script: functions and variables are shared through the
 * global scope so the game also runs when index.html is opened from disk (file://).
 * Depends on: nothing (loaded first)
 */

/**
 * @typedef {Object} Card
 * @property {number} id Unique id assigned when a game starts.
 * @property {string} name Card/file name.
 * @property {string} src Card image (data URL).
 * @property {string} type Lowercase type line, e.g. "legendary creature - elf".
 * @property {string} cost Mana cost such as "{2}{G}".
 * @property {number} pw Current power.   @property {number} th Current toughness.
 * @property {number} bpw Base power.     @property {number} bth Base toughness.
 * @property {string} kw Current keywords (space separated).  @property {string} bkw Base keywords.
 * @property {string} prod Mana colours produced (WUBRGC).
 * @property {Effect[]} fx Parsed effects/abilities.
 * @property {boolean} known True when type/cost/effects data is available.
 * @property {boolean} t Tapped.
 * @property {number} since Turn number the permanent entered (summoning sickness).
 * @property {number} [dmg] Damage marked this turn.
 * @property {number} [cp] +1/+1 counters.
 * @property {boolean|number} [cmd] Truthy when this card is a commander.
 * @property {number} [casts] Times cast from the command zone.
 * @property {number} [own] Owner player index.
 * @property {number} [att] Id of the creature an Equipment is attached to.
 * @property {number} [loy] Loyalty counters (planeswalkers).
 */

/**
 * @typedef {Object} Effect
 * @property {string} op Operation: damage, draw, destroy, token, counter, ...
 * @property {string} [when] Trigger: spell, etb, tap, activate, attack, static, ...
 * @property {string} [target] Target kind: any, creature, opp_creature, self, ...
 * @property {number|string} [n] Amount or dynamic expression (see val()).
 * @property {string} [cost] Mana cost of an activated ability.
 */

/**
 * @typedef {Object} Player
 * @property {number} life Life total.
 * @property {Card[]} lib Library (top card is the last element).
 * @property {Card[]} hand Hand.   @property {Card[]} art Artifacts/enchantments/planeswalkers.
 * @property {Card[]} cre Creatures. @property {Card[]} land Lands.
 * @property {Card[]} gy Graveyard.  @property {Card[]} ex Exile.
 * @property {Card[]} cmd Command zone.  @property {Card|null} cmdCard The player's commander.
 */

/**
 * @typedef {Object} GameState
 * @property {Player[]} p The two players (0 = you, 1 = opponent).
 * @property {number} turn Index of the player whose turn it is.
 * @property {number} n Turn counter.
 * @property {string} ph Phase: main, atk, atkres, main2, opp, blk, hold.
 * @property {boolean} over True when the game has ended.
 * @property {number[][]} cmdDmg Commander damage [source][victim].
 */

/**
 * Shorthand for document.getElementById.
 * @param {string} i Element id.
 * @returns {HTMLElement|null} The element.
 */
var $ = function (i) { return document.getElementById(i) };

/**
 * Parses an integer, treating NaN as 0.
 * @param {*} v Value to parse.
 * @returns {number} Parsed integer or 0.
 */
function num(v) {
    var n = parseInt(v, 10);
    return isNaN(n) ? 0 : n;
}

/**
 * In-place Fisher-Yates shuffle.
 * @param {Array} a Array to shuffle.
 * @returns {Array} The same array.
 */
function shuf(a) {
    for (var i = a.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1)), t = a[i];
        a[i] = a[j];
        a[j] = t;
    }
    return a;
}

/**
 * Checks whether a card currently has a keyword.
 * @param {Card} c The card.
 * @param {string} k Keyword, lowercase (e.g. "flying").
 * @returns {boolean}
 */
function has(c, k) {
    return c.kw.indexOf(k) > -1;
}

/**
 * Wraps cards as target descriptors ({c: card}).
 * @param {Array<Card>} a Cards.
 * @returns {Array<{c: Card}>}
 */
function wrap(a) {
    return a.map(function (c) {
        return { c: c };
    });
}

/**
 * Applies keyword-removal tokens ("-flying") inside a keyword string.
 * @param {string} k Space separated keyword string.
 * @returns {string} Cleaned keyword string.
 */
function fixKw(k) {
    (k.match(/-[a-z]+/g) || []).forEach(function (m) {
        var w = m.slice(1);
        k = k.split(m).join("").split(w).join("");
    });
    return k;
}
