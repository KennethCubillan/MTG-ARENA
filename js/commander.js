/**
 * @file commander.js - Commander format rules: command zone, commander tax,
 * commander damage and zone redirection.
 *
 * Extracted from the former monolithic file. engine.js calls these helpers from
 * move(), cast(), combat(), checkWin() and startGame(); ui.js calls them when
 * showing tax and the recast buttons.
 *
 * Depends on: utils.js, engine.js (G, move, log). Load order: after cards.js.
 */

/** Combat damage from a single commander that is lethal to a player. @const {number} */
var COMMANDER_DAMAGE_LETHAL = 21;

/** Extra generic mana per previous cast from the command zone. @const {number} */
var COMMANDER_TAX_STEP = 2;

/**
 * Additional generic mana owed to cast a commander again.
 * @param {Card|null} c Commander card (may be null when a player has none).
 * @returns {number} 2 x number of earlier casts from the command zone.
 */
function commanderTax(c) { return COMMANDER_TAX_STEP * ((c && c.casts) || 0) }

/**
 * Whether a player has taken lethal commander damage (21 from one commander).
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @returns {boolean}
 */
function commanderLethal(pi) { return G.cmdDmg[1 - pi][pi] >= COMMANDER_DAMAGE_LETHAL }

/**
 * Records combat damage dealt by a commander to the opposing player.
 * @param {number} ap Attacking player index.
 * @param {number} n Damage dealt (after multipliers and prevention).
 * @returns {void}
 */
function addCommanderDamage(ap, n) { G.cmdDmg[ap][1 - ap] += n }

/**
 * Chooses a commander from a freshly built library: the first non-token
 * creature. The card is removed from the array and flagged as commander.
 * @param {Card[]} arr Library cards (mutated).
 * @returns {Card|null} The commander, or null if there is no creature.
 */
function pickCommander(arr) {
  var ci = -1;
  arr.forEach(function (c, i) { if (ci < 0 && /creature/.test(c.type || "") && !/token/.test(c.type || "")) ci = i });
  var cmd = ci > -1 ? arr.splice(ci, 1)[0] : null;
  if (cmd) { cmd.cmd = 1; cmd.casts = 0 }
  return cmd
}

/**
 * Commander replacement effect: if a commander would go to the graveyard,
 * exile, hand or library, it returns to the command zone instead.
 * @param {Card} c Card changing zones.
 * @param {string} fromZone Zone it is leaving.
 * @param {string} to Intended destination zone.
 * @param {number} pi Player index currently holding the card.
 * @returns {{owner: number}|null} Owner whose command zone receives it, or null if no redirect applies.
 */
function commandZoneRedirect(c, fromZone, to, pi) {
  if (!(c.cmd && fromZone != "cmd" && (to == "gy" || to == "ex" || to == "hand" || to == "lib"))) return null;
  log("Commander " + c.name.replace(/^\d+_/, "") + " returns to the command zone.");
  return { owner: c.own != null ? c.own : pi }
}

/**
 * Counts a cast from the command zone (which raises the commander tax).
 * @param {Card} c Commander being cast.
 * @returns {void}
 */
function recordCommanderCast(c) { c.casts = (c.casts || 0) + 1 }

/**
 * UI shortcut "Cast Commander" from graveyard/exile: counts the cast and
 * returns the commander to the command zone.
 * @param {Card} c Commander card.
 * @returns {void}
 */
function recastCommander(c) { c.casts = (c.casts || 0) + 1; move(c.id, "cmd") }
