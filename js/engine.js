/**
 * @file engine.js
 * @description Game rules and state: zones, mana payment, casting, combat, state-based actions, triggers, counterspells and the start of a game.
 *
 * Part of MTG Arena (offline Magic: The Gathering 1v1 / Commander simulator).
 * Classic (non-ES-module) script: functions and variables are shared through the
 * global scope so the game also runs when index.html is opened from disk (file://).
 * Depends on: utils.js, cards.js, commander.js, ui.js (log/render at runtime)
 */

/**
 * Imported deck (yours).
 * @type {Card[]}
 */
var deck = [];

/**
 * Imported opponent deck (empty = mirror your deck).
 * @type {Card[]}
 */
var odeck = [];

/**
 * Current game state, or null before a game starts.
 * @type {GameState|null}
 */
var G = null;

/**
 * Counter for unique card ids.
 * @type {number}
 */
var uid = 0;

/**
 * Creates an empty player object (life 20 and empty zones).
 * @returns {Player}
 */
function mk() {
    return { life: 20, cmd: [], cmdCard: null, lib: [], hand: [], art: [], cre: [], land: [], gy: [], ex: [] };
}

/**
 * Checks (or pays) a mana cost using untapped sources, pool mana and cost reductions.
 * @param {Player} p Paying player.
 * @param {Card|{cost: string, type: string}} c Card or ability cost.
 * @param {boolean|number} doit If truthy, tap sources and deduct; otherwise only test.
 * @param {Card} [ex] Source to exclude (the permanent being activated).
 * @returns {boolean} Whether the cost can be / was paid.
 */
function pay(p, c, doit, ex) {
    var k = cm(c), pi0 = G.p.indexOf(p);
    if (c.type && pi0 >= 0 && statics(pi0, "free_cast").some(function (e) {
        return matchType(c, e.match);
    })) {
        k = { g: 0, col: {} };
    }
    k.g = Math.max(0, k.g - red(p, c));
    var pl = (G.pool && pi0 >= 0) ? G.pool[pi0] : null, pu = {};
    if (pl) {
        for (var cl in k.col) {
            var tk0 = Math.min(pl[cl] || 0, k.col[cl]);
            if (tk0) {
                k.col[cl] -= tk0;
                pu[cl] = tk0;
                if (!k.col[cl]) {
                    delete k.col[cl];
                }
            }
        }
        var r0 = k.g;
        Object.keys(pl).forEach(function (c2) {
            var av = (pl[c2] || 0) - (pu[c2] || 0);
            if (av > 0 && r0 > 0) {
                var tk1 = Math.min(av, r0);
                pu[c2] = (pu[c2] || 0) + tk1;
                r0 -= tk1;
            }
        });
        k.g = r0;
    }
    var L = p.land.concat(p.art, p.cre).filter(function (x) {
        return !x.t && x.prod && x !== ex && canMana(x);
    }), used = [], by = function (a, b) {
        return a._p.length - b._p.length;
    }, usedC = [];
    L.forEach(function (x) {
        x._p = pr(x, p);
    });
    L = L.filter(function (x) {
        return x._p;
    });
    L.forEach(function (x) {
        x._rem = amtOf(x, p);
        x._cols = "";
    });
    for (var col in k.col) {
        for (var n = 0; n < k.col[col]; n++) {
            /* a multi-mana source (e.g. Orzhov Basilica "WB*2") can cover one pip of each different colour it makes */
            var cand = L.filter(function (x) {
                return used.indexOf(x) > -1 && x._rem > 0 && !x.dyn && x._p.indexOf(col) > -1 && x._cols.indexOf(col) < 0;
            })[0];
            if (cand) {
                cand._rem--;
                cand._cols += col;
                continue;
            }
            cand = L.filter(function (x) {
                return x._p.indexOf(col) > -1 && used.indexOf(x) < 0;
            }).sort(by)[0];
            if (!cand) {
                return false;
            }
            used.push(cand);
            usedC.push(cand);
            cand._rem--;
            cand._cols = col;
        }
    }
    var rest = L.filter(function (x) {
        return used.indexOf(x) < 0;
    }).sort(by);
    var need = k.g, take = [];
    used.forEach(function (x) {
        if (x._rem > 0) {
            need -= x._rem;
        }
    });
    rest.forEach(function (r) {
        if (need > 0) {
            take.push(r);
            need -= amtOf(r, p);
        }
    });
    if (need > 0) {
        return false;
    }
    used = used.concat(take);
    if (doit) {
        used.forEach(function (x) {
            x.t = true;
            if (x.tre) {
                var i = p.art.indexOf(x);
                if (i > -1) {
                    p.art.splice(i, 1);
                }
            }
            else if (p.art.indexOf(x) > -1 && pi0 >= 0 && statics(1 - pi0, "nab_art").length) {
                takeControl(x, 1 - pi0, true);
            }
        });
        usedC.forEach(function (x) {
            if (x.pain) {
                p.life -= 1;
            }
        });
        if (pl) {
            for (var pq in pu) {
                pl[pq] -= pu[pq];
            }
        }
    }
    return true;
}

/**
 * Locates a card by id in any zone of either player.
 * @param {number} id Unique card id.
 * @returns {{pi: number, z: string, i: number, c: Card}|undefined}
 */
function find(id) {
    for (var pi = 0; pi < 2; pi++) {
        var p = G.p[pi], zs = ["hand", "art", "cre", "land", "gy", "ex", "lib", "cmd"];
        for (var k = 0; k < zs.length; k++) {
            var a = p[zs[k]];
            for (var i = 0; i < a.length; i++) {
                if (a[i].id == id) {
                    return { pi: pi, z: zs[k], i: i, c: a[i] };
                }
            }
        }
    }
}

/**
 * Moves a card between zones, resets temporary state, and fires leave/dies hooks. Commander redirect and finality counters are handled here.
 * @param {number} id Unique card id.
 * @param {string} to Destination zone key (hand, art, cre, land, gy, ex, lib, cmd).
 */
function move(id, to) {
    var f = find(id);
    if (!f) {
        return;
    }
    G.p[f.pi][f.z].splice(f.i, 1);
    f.c.t = false;
    f.c.dmg = 0;
    f.c.dt = 0;
    f.c.dead = (to == "gy");
    if (to != "cre" && f.c.bpw != null) {
        f.c.pw = f.c.bpw;
        f.c.th = f.c.bth;
        f.c.kw = f.c.bkw;
        f.c.lcp = f.c.cp || 0;
        f.c.cp = f.c.ct = f.c.bp = f.c.bt = 0;
        f.c.tkw = "";
    }
    var dp = (to == "cre" || to == "art" || to == "land") ? f.pi : (f.c.own != null ? f.c.own : f.pi);
    var to0 = to;
    if (f.c.fin && to == "gy") {
        to = "ex";
    }
    var cz = commandZoneRedirect(f.c, f.z, to, f.pi);
    if (cz) {
        dp = cz.owner;
        to = "cmd";
    }
    if (!(f.c.tok && to != "cre" && to != "art")) {
        G.p[dp][to].push(f.c);
    }
    refresh();
    if ((f.z == "cre" || f.z == "art") && to != f.z) {
        releaseHostages(f.c.id);
    }
    if (f.z == "cre" && to0 == "gy") {
        diesHook(f.pi, f.c);
    }
    if (f.z == "gy" && to != "gy") {
        gyLeave(dp, f.c);
    }
}

/**
 * Casts or plays a card: land limit, additional costs, mana payment, zone change and enter triggers.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 * @param {string} [force] Force a destination zone and skip payment.
 * @param {boolean} [paid] Mana was already paid.
 * @returns {string} Empty on success, otherwise an error message.
 */
function cast(pi, c, force, paid) {
    var p = G.p[pi], z = force || zoneOf(c);
    if (!force && (c.fx || []).some(function (e) {
        return e.sac && !isAct(e) && (!e.when || e.when == "spell" || e.when == "etb") && !sacList(pi, e).length;
    })) {
        return "No creature to sacrifice.";
    }
    if (z == "land") {
        if ((G.ld[pi] || 0) >= 1 + extraLands()) {
            return "You already played a land this turn.";
        }
        G.ld[pi] = (G.ld[pi] || 0) + 1;
    }
    else if (!force && !paid && !pay(p, pc(c), 1)) {
        return "Not enough mana for " + (c.cost || "{0}") + ".";
    }
    var fo = find(c.id);
    if (fo && fo.z == "cmd") {
        recordCommanderCast(c);
    }
    move(c.id, z);
    c.since = G.n;
    c.tmp = 0;
    c.adv = 0;
    c.anymana = 0;
    c.hostage = null;
    if (fo && fo.pi != pi && z != "gy") {
        takeControl(c, pi, false);
    }
    if (z == "land" && entersTapped(pi, c)) {
        c.t = true;
    }
    if (z == "land" && (c.fx || []).some(function (e) {
        return e.op == "shock";
    })) {
        shockAsk(pi, c);
    }
    if (/planeswalker/.test(c.type || "")) {
        c.loy = c.bth;
    }
    if (/saga/.test(c.type || "")) {
        c.lore = 1;
    }
    if (z != "gy") {
        entered(pi, c);
    }
    return "";
}

/**
 * Whether a creature may attack (untapped, not defender, power > 0, no summoning sickness).
 * @param {Card} c The card.
 * @returns {boolean}
 */
function canAtk(c) {
    return !c.t && !has(c, "defender") && c.pw > 0 && (c.since < G.n || has(c, "haste"));
}

/**
 * Whether a creature can legally block a given attacker (flying/reach, landwalk, tapped, etc.).
 * @param {Card} b Potential blocker.
 * @param {Card} a Attacking creature.
 * @returns {boolean}
 */
function canBlk(b, a) {
    return !has(b, "cantblock") && !has(b, "decayed") && !(has(a, "minpower3") && b.pw <= 2) && !(has(a, "nonbasiclandwalk") && G.p[ctlOf(b)].land.some(function (l) {
        return !/basic/.test(l.type || "");
    })) && !["swamp", "island", "plains", "mountain", "forest"].some(function (w) {
        return has(a, w + "walk") && G.p[ctlOf(b)].land.some(function (l) {
            return (l.type || "").indexOf(w) > -1;
        });
    }) && !b.t && b.nbl !== G.n && a.ub !== G.n && (!has(a, "flying") || has(b, "flying") || has(b, "reach"));
}

/**
 * State-based actions: removes planeswalkers at 0 loyalty and dead creatures (honours regeneration).
 */
function sweep() {
    refresh();
    [0, 1].forEach(function (pi) {
        G.p[pi].art.slice().forEach(function (c) {
            if (c.loy != null && c.loy <= 0) {
                move(c.id, "gy");
            }
        });
    });
    [0, 1].forEach(function (pi) {
        G.p[pi].cre.slice().forEach(function (c) {
            {
                var dead = c.th <= 0 || (((c.dmg || 0) >= c.th || c.dt) && !has(c, "indestructible"));
                if (dead && c.th > 0 && c.rg) {
                    c.rg = 0;
                    c.dmg = 0;
                    c.dt = 0;
                    c.t = true;
                }
                else if (dead) {
                    move(c.id, "gy");
                }
            }
        });
    });
}

/**
 * Evaluates life totals and commander damage, and shows the end screen when the game is over.
 */
function checkWin() {
    [0, 1].forEach(function (i) {
        if (G.p[i].life <= 0) {
            G.dead[i] = 1;
        }
        if (commanderLethal(i)) {
            G.dead[i] = 1;
        }
    });
    if (G.dead[0] || G.dead[1]) {
        G.over = true;
        var msg = "";
        if (G.dead[0] && G.dead[1]) {
            msg = "Draw.";
        }
        else if (G.dead[0]) {
            msg = "You lose!" + (commanderLethal(0) ? " (Commander damage 21+)" : "");
        }
        else {
            msg = "You win!" + (commanderLethal(1) ? " (Commander damage 21+)" : "");
        }
        log(msg);
        if (!G.ended) {
            G.ended = 1;
            showEnd();
        }
    }
}

/**
 * Draws cards (respecting draw limits); drawing from an empty library loses the game.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {number} n Cards to draw.
 */
function draw(pi, n) {
    var p = G.p[pi];
    for (var i = 0; i < n; i++) {
        if (G.dr && G.dr[pi] >= 1 && statics(1 - pi, "draw_limit").length) {
            break;
        }
        if (!p.lib.length) {
            G.dead[pi] = 1;
            break;
        }
        p.hand.push(p.lib.pop());
        if (G.dr) {
            G.dr[pi]++;
        }
        drawn(pi);
    }
}

/**
 * Resolves combat damage in first-strike and regular steps, including trample, deathtouch, lifelink and commander damage.
 * @param {number} ap Attacking player index.
 * @param {Array<Card>} atks Attackers.
 * @param {Object<number,Card>} blk Blocker by attacker id.
 */
function combat(ap, atks, blk) {
    var A = G.p[ap], D = G.p[1 - ap];
    atks.forEach(function (a) {
        if (!has(a, "vigilance")) {
            a.t = true;
        }
    });
    atks.forEach(function (a) {
        var af = /afflict (\d+)/.exec(a.kw || "");
        if (af && blk[a.id]) {
            D.life -= +af[1];
        }
    });
    function can(c, f) {
        var a = has(c, "first strike"), d = has(c, "double strike");
        return f ? (a || d) : (!a || d);
    }
    function lg(c, n, p) {
        if (has(c, "lifelink") && n > 0) {
            G.p[p].life += n;
            G.gn[p] += n;
        }
    }
    function deal(s, sp, d, n) {
        n = n * mult(sp) * pv(-1);
        d.dmg = (d.dmg || 0) + n;
        if (has(s, "deathtouch") && n > 0) {
            d.dt = 1;
        }
        lg(s, n, sp);
    }
    function step(first) {
        G.hs = {};
        atks.forEach(function (a) {
            var b = blk[a.id], fs = has(a, "first strike"), tr = has(a, "trample");
            if (!a.dead && can(a, first) && a.pw > 0) {
                if (!b || b.dead) {
                    if (!b || tr) {
                        if (a.cmd) {
                            addCommanderDamage(ap, a.pw * mult(ap) * pv(1 - ap));
                        }
                        D.life -= a.pw * mult(ap) * pv(1 - ap);
                        lg(a, a.pw, ap);
                        hitP(a, ap);
                    }
                }
                else {
                    var l = has(a, "deathtouch") ? 1 : Math.max(0, b.th - (b.dmg || 0)), n = tr ? Math.min(a.pw, l) : a.pw;
                    deal(a, ap, b, n);
                    if (tr && a.pw > n) {
                        if (a.cmd) {
                            addCommanderDamage(ap, (a.pw - n) * mult(ap) * pv(1 - ap));
                        }
                        D.life -= (a.pw - n) * mult(ap) * pv(1 - ap);
                        lg(a, a.pw - n, ap);
                        hitP(a, ap);
                    }
                }
            }
            if (b && !b.dead && !a.dead && can(b, first) && b.pw > 0) {
                deal(b, 1 - ap, a, b.pw);
            }
        });
        sweep();
    }
    step(true);
    step(false);
    [0, 1].forEach(function (i) {
        G.p[i].cre.forEach(function (c) {
            c.dmg = 0;
            c.dt = 0;
        });
    });
    [0, 1].forEach(function (i) {
        G.p[i].cre.filter(function (c) {
            return c.eoc || (has(c, "decayed") && atks.indexOf(c) > -1);
        }).forEach(function (c) {
            move(c.id, "gy");
        });
    });
    checkWin();
}

/**
 * Untaps a player's permanents, honouring nountap and freeze effects.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 */
/* turns */
function untap(pi) {
    var p = G.p[pi];
    var all = p.land.concat(p.art, p.cre);
    if (p.cmdCard) {
        all.push(p.cmdCard);
    }
    all.forEach(function (c) {
        if (has(c, "nountap")) {
            return;
        }
        if (c.fzOnce) {
            c.fzOnce = 0;
            return;
        }
        if (c.frozen) {
            var ff = find(c.frozen);
            if (ff && (ff.z == "cre" || ff.z == "art" || ff.z == "cmd")) {
                return;
            }
        }
        c.t = false;
    });
}

/**
 * Initialises a new 1v1 game: builds libraries, picks commanders, draws 7 and starts turn 1.
 * @param {number} life Starting life total (1-999).
 */
function startGame(life) {
    life = Math.max(1, Math.min(999, num(life) || 20));
    $("lifem").classList.remove("on");
    $("endm").classList.remove("on");
    clearLog();
    $("cont").style.display = "none";
    ["imp", "oimp", "land", "olnd", "scan", "tp"].forEach(function (id) {
        var b = $(id);
        if (b) {
            b.style.display = "none";
        }
    });
    function cp(d, w) {
        var arr = d.map(function (c) {
            var o = JSON.parse(JSON.stringify(c));
            o.id = ++uid;
            o.t = false;
            o.own = w;
            return o;
        });
        CMD = pickCommander(arr);
        return shuf(arr);
    }
    var CMD = null;
    G = { p: [mk(), mk()], turn: 0, n: 1, ph: "main", ld: [0, 0], sel: [], over: false, dead: [0, 0], pend: null, msg: [], buffs: [], stolen: [], pirs: [{}, {}], modeUsed: {}, hs: {}, dr: [0, 0], pool: [{}, {}], tax: [0, 0], sc: [0, 0], gn: [0, 0], died: [0, 0], trig: {}, tc: 0, dd: null, prevAll: false, prevTo: [false, false], cmdDmg: [[0, 0], [0, 0]] };
    G.p[0].life = G.p[1].life = life;
    G.p[0].lib = cp(deck, 0);
    G.p[0].cmd = CMD ? [CMD] : [];
    G.p[0].cmdCard = CMD;
    G.p[1].lib = cp(odeck.length ? odeck : deck, 1);
    G.p[1].cmd = CMD ? [CMD] : [];
    G.p[1].cmdCard = CMD;
    draw(0, 7);
    draw(1, 7);
    $("go").textContent = "Restart 1v1";
    log("Battle start. Starting life: " + life + ".");
    log("You: Main Phase 1.");
    render();
}

/**
 * Whether a creature is still on the battlefield.
 * @param {Card} c The card.
 * @returns {boolean}
 */
function alive(c) {
    var f = find(c.id);
    return f && f.z == "cre";
}

/**
 * All creatures on both battlefields.
 * @returns {Card[]}
 */
function allCre() {
    return G.p[0].cre.concat(G.p[1].cre);
}

/**
 * End-of-turn cleanup: reverts temporary buffs, stolen permanents and temporary hand cards.
 */
function endBuffs() {
    G.stolen.forEach(function (c) {
        var f = find(c.id);
        if (f && (f.z == "cre" || f.z == "art" || f.z == "land") && c.back != null) {
            var np = c.back;
            c.back = null;
            G.p[f.pi][f.z].splice(f.i, 1);
            G.p[np][f.z].push(c);
        }
    });
    G.stolen = [];
    allCre().forEach(function (c) {
        c.bp = 0;
        c.bt = 0;
        c.tkw = "";
        c.xtype = "";
        c.nokw = 0;
        c.rg = 0;
        c.btemp = null;
    });
    G.died = [0, 0];
    [0, 1].forEach(function (i) {
        G.p[i].hand.filter(function (c) {
            return c.tmp && c.tmp <= G.n;
        }).forEach(function (c) {
            move(c.id, "ex");
        });
    });
    G.pirs = [{}, {}];
    G.dr = [0, 0];
    G.gn = [0, 0];
    G.pool = [{}, {}];
    G.sc = [0, 0];
    G.trig = {};
    G.prevAll = false;
    G.prevTo = [false, false];
    refresh();
    sweep();
}

/**
 * Collects and resolves attack triggers for the declared attackers.
 * @param {number} ap Attacking player index.
 * @param {Array<Card>} atks Attackers.
 * @param {Function} [done] Optional continuation invoked when finished.
 */
function attackTriggers(ap, atks, done) {
    G.curAtk = atks;
    G.modeUsed = {};
    var Q = [], P = G.p[ap];
    atks.slice().forEach(function (a) {
        P.art.forEach(function (q) {
            if (q.att === a.id) {
                (q.fx || []).forEach(function (e) {
                    if (e.when == "equipped_attacks") {
                        Q.push({ s: q, e: e, a: a });
                    }
                });
            }
        });
        (a.fx || []).forEach(function (e) {
            if (e.when == "attack") {
                Q.push({ s: a, e: e, a: a });
            }
        });
        P.cre.concat(P.art).forEach(function (s) {
            (s.fx || []).forEach(function (e) {
                if (e.when == "ally_attacks" && matchType(a, e.match == null ? "creature" : e.match)) {
                    Q.push({ s: s, e: e, a: a });
                }
            });
        });
    });
    P.cre.concat(P.art).forEach(function (s) {
        (s.fx || []).forEach(function (e) {
            if (e.when == "you_attack" && atks.some(function (a) {
                return matchType(a, e.match || "");
            })) {
                Q.push({ s: s, e: e, a: null });
            }
        });
    });
    G.p[1 - ap].cre.concat(G.p[1 - ap].art).forEach(function (s) {
        (s.fx || []).forEach(function (e) {
            if (e.when == "opp_attacks" && atks.length >= (e.min || 1)) {
                Q.push({ s: s, e: e, a: null, pi: 1 - ap });
            }
        });
    });
    (function nx(i) {
        if (i >= Q.length) {
            if (done) {
                done();
            }
            return;
        }
        var it = Q[i];
        G.src = it.s;
        G.ent = it.a;
        runList(it.pi != null ? it.pi : ap, [it.e], function () {
            nx(i + 1);
        });
    })(0);
}

/**
 * Static effects of a given op controlled by a player.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {string} op Static op name.
 * @returns {Effect[]}
 */
/* static abilities */
function statics(pi, op) {
    var r = [];
    var all = G.p[pi].cre.concat(G.p[pi].art, G.p[pi].land);
    if (G.p[pi].cmdCard) {
        all.push(G.p[pi].cmdCard);
    }
    all.forEach(function (c) {
        (c.fx || []).forEach(function (e) {
            if (e.when == "static" && e.op == op && (!e.req_att || (c.att != null && find(c.att)))) {
                r.push(e);
            }
        });
    });
    return r;
}

/**
 * Whether a card on top of the library can be cast (cast_top static).
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 * @returns {boolean}
 */
function canTop(pi, c) {
    return !!(c && c.known && zoneOf(c) != "land" && statics(pi, "cast_top").some(function (e) {
        return matchType(c, e.match);
    }));
}

/**
 * Recomputes derived stats: anthems, equipment, counters, keywords, mana production.
 */
/* v2 engine: stats, triggers, costs */
function refresh() {
    if (!G) {
        return;
    }
    [0, 1].forEach(function (pi) {
        var P = G.p[pi], an = [];
        P.cre.concat(P.art).forEach(function (s) {
            (s.fx || []).forEach(function (e) {
                if (e.when == "static" && e.op == "anthem" && (!e.minmk || (s.mk || 0) >= e.minmk)) {
                    an.push({ s: s, e: e });
                }
            });
        });
        P.cre.forEach(function (c) {
            var ap = 0, at = 0, kw = "";
            an.forEach(function (a) {
                if (matchAny(c, a.e.match) && !(a.e.other && a.s === c) && (!a.e.modified || isMod(c, pi))) {
                    ap += num(a.e.p);
                    at += num(a.e.t);
                    kw += " " + (a.e.kw || "");
                }
            });
            (c.fx || []).forEach(function (e) {
                if (e.when != "static") {
                    return;
                }
                if (e.op == "self_hand") {
                    ap += P.hand.length;
                    at += P.hand.length;
                }
                if (e.op == "self_oppart") {
                    ap += G.p[1 - pi].art.filter(function (q) {
                        return /artifact/.test(q.type || "");
                    }).length;
                }
                if (e.op == "self_art") {
                    ap += P.art.filter(function (q) {
                        return /artifact/.test(q.type || "");
                    }).length;
                }
                if (e.op == "self_colors") {
                    var kc = colorsAmong(pi);
                    ap += kc;
                    at += kc;
                }
            });
            var eprod = "", ebase = null;
            P.art.forEach(function (q) {
                if (q.att === c.id) {
                    var ee = (q.fx || []).filter(function (x) {
                        return x.op == "equip";
                    })[0];
                    if (ee) {
                        ap += ee.p == "colors" ? colorsAmong(pi) : num(ee.p);
                        at += ee.t == "colors" ? colorsAmong(pi) : num(ee.t);
                        kw += " " + (ee.kw || "") + ((ee.kwlegend && /legendary/.test((c.type || "") + (c.xtype || ""))) ? " " + ee.kwlegend : "");
                        if (ee.base) {
                            ebase = ee.base;
                        }
                        if (ee.prod) {
                            eprod = ee.prod;
                        }
                    }
                }
            });
            if (eprod && !c.prod) {
                c.prod = eprod;
                c.amt = 1;
                c.eqp = 1;
            }
            else if (c.eqp && !eprod) {
                c.prod = "";
                c.eqp = 0;
            }
            if (G.turn == pi && /jump/.test(c.bkw || "")) {
                kw += " flying";
            }
            c.xall = (statics(pi, "all_types").length > 0 || has(c, "changeling")) ? " zombie human wizard knight warrior soldier cleric rogue goblin elf pirate spirit vampire angel dragon demon bird shapeshifter giant noble" : "";
            var hasRk = statics(pi, "counter_mana").length > 0;
            if (hasRk && (c.cp || 0) > 0 && !c.prod) {
                c.prod = "G";
                c.amt = 1;
                c.rkp = 1;
            }
            else if (c.rkp && !(hasRk && (c.cp || 0) > 0)) {
                c.prod = "";
                c.rkp = 0;
            }
            if (c.bpw == null) {
                return;
            }
            var b0 = c.bpw, b1 = c.bth;
            if (ebase) {
                b0 = ebase[0];
                b1 = ebase[1];
            }
            if (c.btemp) {
                b0 = c.btemp[0];
                b1 = c.btemp[1];
            }
            c.pw = b0 + (c.cp || 0) + (c.bp || 0) + ap;
            c.th = b1 + (c.ct || 0) + (c.bt || 0) + at;
            c.kw = c.nokw ? "" : fixKw(((c.bkw || "") + kw + " " + (c.tkw || "")).toLowerCase());
        });
    });
}

/**
 * Total generic cost reduction for casting/activating.
 * @param {Player} p Paying player.
 * @param {Card} c The card.
 * @returns {number} Reduction (negative = increase).
 */
function red(p, c) {
    if (!c.type) {
        return 0;
    }
    var pi = G.p.indexOf(p), n = 0;
    if (pi < 0) {
        return 0;
    }
    if (G.tax && G.tax[pi] && c.type !== "ability" && !/creature|land/.test(c.type)) {
        n -= G.tax[pi];
    }
    statics(pi, "cost_reduce").forEach(function (e) {
        if (matchAny(c, e.match) && (!e.col || (c.cost || "").indexOf(e.col) > -1)) {
            n += num(e.n);
        }
    });
    (c.fx || []).forEach(function (e) {
        if (e.op == "cost_self" && e.when == "static") {
            n += val(e.n, pi);
        }
    });
    n += c.xred || 0;
    return n;
}

/**
 * Permanents that can be sacrificed for an effect.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Effect} e Effect descriptor ({op, when, target, n, ...}).
 * @param {Card} [c] Source permanent.
 * @returns {Card[]}
 */
function sacList(pi, e, c) {
    var s = String(e.sac), src = G.p[pi].cre.concat(/artifact|treasure|equipment|\|/.test(s) ? G.p[pi].art : []);
    return src.filter(function (x) {
        return !(e.other && x === c) && (s == "modified" ? isMod(x, pi) : s.split("|").some(function (w) {
            return matchType(x, w);
        }));
    });
}

/**
 * Dies triggers for a creature.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 */
function diesHook(pi, c) {
    var P = G.p[pi];
    G.died[pi]++;
    anyDies(pi, c);
    equipDies(pi, c);
    (c.fx || []).forEach(function (e) {
        if (e.when == "dies") {
            G.src = c;
            runList(pi, [e]);
        }
    });
    P.cre.concat(P.art, [c]).forEach(function (s) {
        (s.fx || []).forEach(function (e) {
            if (e.when == "ally_dies" && (!e.other || s !== c) && matchType(c, e.match)) {
                G.src = s;
                runList(pi, [e]);
            }
        });
    });
}

/**
 * Enters-the-battlefield triggers from other permanents.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 */
function entered(pi, c) {
    var P = G.p[pi];
    P.cre.concat(P.art, P.land).forEach(function (s) {
        (s.fx || []).forEach(function (e) {
            if (e.when == "ally_enters" && (s !== c || e.self) && matchType(c, e.match == null ? "creature" : e.match)) {
                G.src = s;
                G.ent = c;
                runList(pi, [e]);
            }
        });
    });
}

/**
 * Beginning-of-combat triggers.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 */
function combatTriggers(pi) {
    var P = G.p[pi];
    P.cre.concat(P.art).forEach(function (s) {
        var L = (s.fx || []).filter(function (e) {
            return e.when == "combat";
        });
        if (L.length) {
            G.src = s;
            runList(pi, L);
        }
    });
}

/**
 * Combat-damage-to-player triggers.
 * @param {Card} a Attacking creature.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 */
function hitP(a, pi) {
    var P = G.p[pi];
    P.art.forEach(function (q) {
        if (q.att === a.id) {
            (q.fx || []).forEach(function (e) {
                if (e.when == "equipped_hit") {
                    G.src = q;
                    G.ent = a;
                    runList(pi, [e]);
                }
            });
        }
    });
    if (matchType(a, "pirate")) {
        G.pirs[1 - pi][a.id] = 1;
    }
    (a.fx || []).filter(function (e) {
        return e.when == "hit_player";
    }).forEach(function (e) {
        G.src = a;
        runList(pi, [e]);
    });
    P.cre.concat(P.art).forEach(function (s) {
        (s.fx || []).forEach(function (e) {
            if (e.when == "ally_hit" && matchType(a, e.match == null ? "creature" : e.match)) {
                if (e.one) {
                    var k = s.id + ":" + e.op;
                    if (G.hs[k]) {
                        return;
                    }
                    G.hs[k] = 1;
                }
                G.src = s;
                G.ent = a;
                runList(pi, [e]);
            }
        });
    });
}

/**
 * Upkeep triggers and graveyard returns.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 */
function upkeep(pi) {
    var P = G.p[pi];
    P.gy.filter(function (c) {
        return (c.fx || []).some(function (e) {
            return e.op == "return_upkeep";
        });
    }).forEach(function (c) {
        move(c.id, "hand");
    });
    P.cre.concat(P.art).forEach(function (s) {
        var L = (s.fx || []).filter(function (e) {
            return e.when == "upkeep";
        });
        if (L.length) {
            G.src = s;
            runList(pi, L);
        }
    });
}

/**
 * Damage multiplier from double_damage statics.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @returns {number}
 */
/* v3 engine: treasure, control, loot, lands */
function mult(pi) {
    return Math.pow(2, statics(pi, "double_damage").length);
}

/**
 * Payable cost of a card (commander tax, X substitution, any-mana).
 * @param {Card} c The card.
 * @returns {Card|{cost: string, type: string}}
 */
function pc(c) {
    if (c.cmd && c.casts) {
        return { cost: (c.cost || "") + "{" + commanderTax(c) + "}", type: c.type };
    }
    if (/\{X\}/.test(c.cost || "")) {
        return { cost: (c.cost || "").replace(/\{X\}/g, "{" + (c.xv || 0) + "}"), type: c.type };
    }
    return c.anymana ? { cost: String(cmc(c)), type: c.type } : c;
}

/**
 * Changes control of a permanent.
 * @param {Card} c The card.
 * @param {number} np New controller.
 * @param {boolean} eot Until end of turn.
 */
function takeControl(c, np, eot) {
    var f = find(c.id);
    if (!f || (f.z != "cre" && f.z != "art" && f.z != "land")) {
        return;
    }
    var op = f.pi;
    if (op == np) {
        return;
    }
    G.p[op][f.z].splice(f.i, 1);
    G.p[np][f.z].push(c);
    c.since = G.n;
    if (eot) {
        c.back = op;
        G.stolen.push(c);
    }
    else {
        c.back = null;
    }
}

/**
 * Returns cards exiled until their source leaves.
 * @param {number} id Source card id.
 */
function releaseHostages(id) {
    [0, 1].forEach(function (i) {
        G.p[i].ex.filter(function (c) {
            return c.hostage === id;
        }).forEach(function (c) {
            c.hostage = null;
            move(c.id, zoneOf(c));
        });
    });
}

/**
 * Triggers when a card leaves a graveyard.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} cc Card that left.
 */
function gyLeave(pi, cc) {
    var P = G.p[pi];
    P.cre.concat(P.art).forEach(function (s) {
        (s.fx || []).forEach(function (e) {
            if (e.when == "gy_leave" && (e.any || /creature/.test((cc && cc.type) || ""))) {
                G.src = s;
                runList(pi, [e]);
            }
        });
    });
}

/**
 * End-of-combat triggers.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 */
function endCombat(pi) {
    var P = G.p[pi], Q = [];
    P.cre.concat(P.art).forEach(function (s) {
        (s.fx || []).forEach(function (e) {
            if (e.when == "end_combat") {
                Q.push({ s: s, e: e });
            }
        });
    });
    (function nx(i) {
        if (i >= Q.length) {
            return;
        }
        G.src = Q[i].s;
        runList(pi, [Q[i].e], function () {
            nx(i + 1);
        });
    })(0);
}

/**
 * Chooses N cards to discard one at a time.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {number} n Count.
 * @param {Function} cb Continuation invoked with the result.
 * @param {Card[]} [arr] Already chosen.
 * @param {string} [unl] Type that ends discarding early.
 */
function pickN(pi, n, cb, arr, unl) {
    arr = arr || [];
    var pool = G.p[pi].hand.filter(function (c) {
        return arr.indexOf(c) < 0;
    });
    if (arr.length >= n || !pool.length) {
        return cb(arr);
    }
    chooseCard(pi, pool, "Discard a card (" + (arr.length + 1) + "/" + n + ")", function (x) {
        arr.push(x);
        if (unl && matchType(x, unl)) {
            return cb(arr);
        }
        pickN(pi, n, cb, arr, unl);
    });
}

/**
 * Whether a land enters tapped.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 * @returns {boolean}
 */
function entersTapped(pi, c) {
    var e = (c.fx || []).filter(function (x) {
        return x.op == "enters_tapped" && x.when == "static";
    })[0];
    if (!e) {
        return false;
    }
    var P = G.p[pi];
    if (e.tapped_min_lands != null) {
        return P.land.filter(function (x) {
            return x !== c;
        }).length >= e.tapped_min_lands;
    }
    if (e.unless_min_lands != null && P.land.filter(function (x) {
        return x !== c;
    }).length >= e.unless_min_lands) {
        return false;
    }
    if (e.unless_max_lands != null && P.land.filter(function (x) {
        return x !== c;
    }).length <= e.unless_max_lands) {
        return false;
    }
    if (e.unless_basics && P.land.filter(function (x) {
        return x !== c && /basic/.test(x.type || "");
    }).length >= e.unless_basics) {
        return false;
    }
    if (e.unless_type) {
        var ws = e.unless_type.split(" ");
        if (P.land.concat(e.reveal ? P.hand : []).some(function (x) {
            return x !== c && ws.some(function (w) {
                return (x.type || "").indexOf(w) > -1;
            });
        })) {
            return false;
        }
    }
    return true;
}

/**
 * Draw triggers.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 */
function drawn(pi) {
    var n = G.dr ? G.dr[pi] : 0, Q = [];
    [0, 1].forEach(function (qi) {
        var P = G.p[qi];
        P.cre.concat(P.art).forEach(function (s) {
            (s.fx || []).forEach(function (e) {
                if (e.when != "on_draw") {
                    return;
                }
                var who = e.who || "you";
                if (who == "you" && qi != pi) {
                    return;
                }
                if (who == "opp" && qi == pi) {
                    return;
                }
                if (e.nth && n != e.nth) {
                    return;
                }
                if (e.own_turn && G.turn != pi) {
                    return;
                }
                Q.push({ s: s, e: e, qi: qi });
            });
        });
    });
    Q.forEach(function (it) {
        G.src = it.s;
        runList(it.qi, [it.e]);
    });
}

/**
 * Advances saga lore counters.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 */
function sagas(pi) {
    G.p[pi].art.concat(G.p[pi].cre).filter(function (c) {
        return /saga/.test(c.type || "");
    }).forEach(function (c) {
        c.lore = (c.lore || 1) + 1;
        var all = (c.fx || []).filter(function (e) {
            return e.when == "chapter";
        }), mx = Math.max.apply(null, all.map(function (e) {
            return e.ch;
        })), L = all.filter(function (e) {
            return e.ch == c.lore;
        });
        G.src = c;
        runList(pi, L, function () {
            if (c.lore >= mx) {
                move(c.id, "gy");
            }
        });
    });
}

/**
 * Shock-land choice.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 */
function shockAsk(pi, c) {
    if (pi == 1) {
        if (G.p[1].life > 8) {
            G.p[1].life -= 2;
        }
        else {
            c.t = true;
        }
        return;
    }
    askYN("Pay 2 life so " + c.name + " enters untapped?", "Pay 2 life", "Enter tapped", function (y) {
        if (y) {
            G.p[0].life -= 2;
            checkWin();
        }
        else {
            c.t = true;
        }
        render();
    });
}

/**
 * Pre-cast validation and payment.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 * @returns {string} Empty on success or error.
 */
function precast(pi, c) {
    var p = G.p[pi];
    if (noTargets(pi, c)) {
        return onlyCounter(c) ? "Counterspells can only be cast in response to an opponent's spell." : "No valid target for " + c.name + ".";
    }
    if (/\{X\}/.test(c.cost || "")) {
        var mx = 0;
        for (var xx = 0; xx < 30; xx++) {
            if (pay(p, { cost: (c.cost || "").replace(/\{X\}/g, "{" + xx + "}"), type: c.type }, 0)) {
                mx = xx;
            }
            else {
                break;
            }
        }
        c.xv = mx;
    }
    if ((c.fx || []).some(function (e) {
        return e.sac && !isAct(e) && (!e.when || e.when == "spell" || e.when == "etb") && !sacList(pi, e).length;
    })) {
        return "No creature to sacrifice.";
    }
    if (!pay(p, pc(c), 1)) {
        return "Not enough mana for " + (c.cost || "{0}") + ".";
    }
    return "";
}

/**
 * Casts a spell through trigger and counter windows.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 * @param {Function} done Called with (message, countered).
 */
function castSpell(pi, c, done) {
    var z = zoneOf(c);
    if (!c.known || z == "land") {
        return done(cast(pi, c), false);
    }
    var m = precast(pi, c);
    if (m) {
        return done(m, false);
    }
    castTriggers(pi, c, function () {
        counterWindow(pi, c, function (ct) {
            if (ct) {
                move(c.id, "gy");
                return done("", true);
            }
            done(cast(pi, c, undefined, true), false);
        });
    });
}

/**
 * Whether a counter effect can counter a spell.
 * @param {Effect} e Effect descriptor ({op, when, target, n, ...}).
 * @param {Card} c Spell being cast.
 * @returns {boolean}
 */
function cwOk(e, c) {
    return e.op == "counter_spell" && !(e.only == "noncreature" && /creature/.test(c.type || "")) && !(e.only == "creature" && !/creature/.test(c.type || "")) && !(e.onlycolor && (c.cost || "").indexOf(e.onlycolor) < 0);
}

/**
 * Cost of a counterspell with reductions.
 * @param {Card} h Counterspell.
 * @param {Effect} e Effect descriptor ({op, when, target, n, ...}).
 * @param {Card} c Spell being countered.
 * @returns {{cost: string, type: string, xred: number}}
 */
function cwPc(h, e, c) {
    return { cost: h.cost, type: h.type, xred: (e.reduce_if && (c.cost || "").indexOf(e.reduce_if) > -1) ? num(e.reduce) : 0 };
}

/**
 * Counterspells a player can cast against a spell.
 * @param {number} q Responding player.
 * @param {Card} c Spell.
 * @returns {Card[]}
 */
function cwList(q, c) {
    var Q = G.p[q];
    if ((c.fx || []).some(function (e) {
        return (e.op == "counter_spell" && e.uncounterable) || e.op == "uncounterable";
    })) {
        return [];
    }
    return Q.hand.filter(function (h) {
        var e = (h.fx || []).filter(function (x) {
            return cwOk(x, c);
        })[0];
        return h.known && isInst(h) && e && pay(Q, cwPc(h, e, c), 0);
    });
}

/**
 * Casts a counterspell.
 * @param {number} q Responding player.
 * @param {Card} h Counterspell.
 * @param {Card} c Spell.
 * @returns {Effect} Counter effect.
 */
function cwCast(q, h, c) {
    var Q = G.p[q], e = (h.fx || []).filter(function (x) {
        return cwOk(x, c);
    })[0];
    pay(Q, cwPc(h, e, c), 1);
    move(h.id, "gy");
    if (e.gain) {
        Q.life += num(e.gain);
    }
    log((q ? "Opponent" : "You") + " cast " + h.name + " to counter " + c.name + ".");
    return e;
}

/**
 * Counterspell window for a spell.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c Spell being cast.
 * @param {Function} cb Called with true if countered.
 */
function counterWindow(pi, c, cb) {
    var q = 1 - pi;
    if (G.over || (q == 1 && (statics(0, "sorcery_only").length || statics(0, "lock_opp").length) && G.turn == 0) || (q == 0 && statics(1, "sorcery_only").length && G.turn == 1)) {
        return cb(false);
    }
    var L = cwList(q, c);
    if (!L.length) {
        return cb(false);
    }
    function resolve(e) {
        if (e.unless) {
            var Cp = G.p[pi], u = { cost: String(e.unless) };
            if (pi == 1) {
                if (pay(Cp, u, 0)) {
                    pay(Cp, u, 1);
                    log("Opponent paid {" + e.unless + "} for " + c.name + ".");
                    return cb(false);
                }
                return cb(true);
            }
            if (pay(Cp, u, 0)) {
                return askYN("Pay {" + e.unless + "} to keep " + c.name + "?", "Pay {" + e.unless + "}", "Let it be countered", function (y) {
                    if (y) {
                        pay(Cp, u, 1);
                        cb(false);
                    }
                    else {
                        cb(true);
                    }
                });
            }
        }
        if (e.treasures) {
            for (var ti = 0; ti < e.treasures; ti++) {
                mkTre(pi);
            }
        }
        cb(true);
    }
    if (q == 1) {
        if (!(cmc(c) >= 3 || !/creature/.test(c.type || "")) || Math.random() > .85) {
            return cb(false);
        }
        return resolve(cwCast(1, L[0], c));
    }
    var b = $("tgb");
    b.innerHTML = "";
    $("tg").querySelector("h3").textContent = "Opponent casts " + c.name + " - counter it?";
    L.forEach(function (h) {
        var x = document.createElement("button");
        x.className = "s";
        x.textContent = "Cast " + h.name;
        x.onclick = function () {
            $("tg").classList.remove("on");
            resolve(cwCast(0, h, c));
        };
        b.appendChild(x);
    });
    var no = document.createElement("button");
    no.textContent = "Let it resolve";
    no.onclick = function () {
        $("tg").classList.remove("on");
        cb(false);
    };
    b.appendChild(no);
    $("tg").classList.add("on");
}

/**
 * Controller of a permanent.
 * @param {Card} c The card.
 * @returns {number}
 */
/* v5 engine: triggers, dynamic mana, win conditions */
function ctlOf(c) {
    var P = G.p[0];
    return P.cre.concat(P.art, P.land).indexOf(c) > -1 ? 0 : 1;
}

/**
 * Number of colours among permanents.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @returns {number}
 */
function colorsAmong(pi) {
    var o = {};
    G.p[pi].cre.concat(G.p[pi].art).forEach(function (c) {
        (String(c.cost || "").match(/[WUBRG]/g) || []).forEach(function (l) {
            o[l] = 1;
        });
    });
    return Object.keys(o).length;
}

/**
 * Whether a permanent can produce mana now.
 * @param {Card} x Permanent.
 * @returns {boolean}
 */
function canMana(x) {
    return !(/creature/.test(x.type || "") && !(x.since < G.n || has(x, "haste")));
}

/**
 * Mana colours a permanent can produce.
 * @param {Card} x Mana source.
 * @param {Player} p Its controller.
 * @returns {string}
 */
function pr(x, p) {
    if (/land/.test(x.type || "") && !/creature/.test(x.type || "") && !/basic/.test(x.type || "") && (statics(0, "moon").length || statics(1, "moon").length)) {
        return "R";
    }
    if (x.dynp == "opp") {
        var o = G.p[1 - G.p.indexOf(p)], r = "";
        o.land.forEach(function (l) {
            if (l !== x && !l.dynp) {
                r += l.prod.replace(/[^WUBRG]/g, "");
            }
        });
        return r.split("").filter(function (c, i, a) {
            return a.indexOf(c) == i;
        }).join("");
    }
    return x.prod;
}

/**
 * Mana amount a source produces.
 * @param {Card} x Source.
 * @param {Player} p Controller.
 * @returns {number}
 */
function amtOf(x, p) {
    return x.dyn == "colors" ? Math.max(1, colorsAmong(G.p.indexOf(p))) : x.dyn == "power" ? Math.max(1, x.pw || 0) : (x.amt || 1);
}

/**
 * Damage prevention factor.
 * @param {number} i Player index or -1.
 * @returns {number} 0 or 1.
 */
function pv(i) {
    return (G.prevAll || (i >= 0 && G.prevTo[i])) ? 0 : 1;
}

/**
 * Max hand size.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @returns {number}
 */
function maxHand(pi) {
    if (statics(pi, "no_max_hand").length) {
        return 999;
    }
    var m = statics(pi, "max_hand")[0];
    return m ? num(m.n) : 7;
}

/**
 * Extra draws per turn.
 * @returns {number}
 */
function extraDraw() {
    return statics(0, "extra_draw").length + statics(1, "extra_draw").length;
}

/**
 * Extra land drops.
 * @returns {number}
 */
function extraLands() {
    return statics(0, "extra_land").length + statics(1, "extra_land").length;
}

/**
 * Per-attacker tax.
 * @param {number} ap Attacking player.
 * @returns {number}
 */
function attackTax(ap) {
    var n = 0;
    statics(1 - ap, "attack_tax").forEach(function (e) {
        n += num(e.n);
    });
    return n;
}

/**
 * Pays attack tax, trimming attackers.
 * @param {number} ap Attacking player.
 * @param {Card[]} a Attackers.
 * @returns {Card[]} Attackers that remain.
 */
function payAttackTax(ap, a) {
    var t = attackTax(ap);
    if (!t || !a.length) {
        return a;
    }
    a = a.slice();
    while (a.length && !pay(G.p[ap], { cost: String(t * a.length) }, 0)) {
        a.pop();
    }
    if (a.length) {
        pay(G.p[ap], { cost: String(t * a.length) }, 1);
        log((ap ? "Opponent" : "You") + " paid {" + t * a.length + "} to attack.");
    }
    return a;
}

/**
 * Puts a basic land onto the battlefield.
 * @param {number} i Player index.
 * @param {boolean} tp Tapped.
 */
function fetchBasic(i, tp) {
    var Q = G.p[i], b = Q.lib.filter(function (c) {
        return c.known && matchType(c, "basic land");
    })[0];
    if (b) {
        Q.lib.splice(Q.lib.indexOf(b), 1);
        shuf(Q.lib);
        b.since = G.n;
        b.t = !!tp;
        Q.land.push(b);
    }
}

/**
 * Reacts to counters added.
 * @param {Card} c The card.
 * @param {number} cn Controller.
 * @param {number} n Counters.
 */
function countersAdded(c, cn, n) {
    var P = G.p[cn];
    P.cre.concat(P.art).forEach(function (s) {
        if ((s.fx || []).some(function (e) {
            return e.op == "growth" && e.when == "static";
        })) {
            s.gc = (s.gc || 0) + n;
        }
    });
    (c.fx || []).forEach(function (e) {
        if (e.when == "on_counter") {
            G.src = c;
            runList(cn, [e]);
        }
    });
}

/**
 * Spell-cast triggers.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 * @param {Function} [done] Optional continuation invoked when finished.
 */
function castTriggers(pi, c, done) {
    G.sc[pi]++;
    var n = G.sc[pi], Q = [], seen = {};
    [0, 1].forEach(function (qi) {
        var P = G.p[qi];
        P.cre.concat(P.art).forEach(function (s) {
            (s.fx || []).forEach(function (e) {
                if (e.when != "spell_cast") {
                    return;
                }
                var who = e.who || "any";
                if (who == "you" && qi != pi) {
                    return;
                }
                if (who == "opp" && qi == pi) {
                    return;
                }
                if (e.spell == "creature" && !/creature/.test(c.type || "")) {
                    return;
                }
                if (e.spell == "noncreature" && /creature/.test(c.type || "")) {
                    return;
                }
                if (e.spell == "historic" && !/artifact|legendary|saga/.test(c.type || "")) {
                    return;
                }
                if (e.nth && n != e.nth) {
                    return;
                }
                if (e.own_turn && G.turn != pi) {
                    return;
                }
                if (!seen[s.id]) {
                    seen[s.id] = 1;
                    G.trig[s.id] = (G.trig[s.id] || 0) + 1;
                }
                Q.push({ s: s, e: e, qi: qi, tc: G.trig[s.id] });
            });
        });
    });
    (function nx(i) {
        if (G.over || i >= Q.length) {
            return done && done();
        }
        var it = Q[i];
        G.tc = it.tc;
        G.src = it.s;
        G.ent = c;
        runList(it.qi, [it.e], function () {
            nx(i + 1);
        });
    })(0);
}

/**
 * End-step triggers.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Function} [done] Optional continuation invoked when finished.
 */
function endStep(pi, done) {
    var Q = [];
    [pi, 1 - pi].forEach(function (qi) {
        var P = G.p[qi];
        P.cre.concat(P.art).forEach(function (s) {
            (s.fx || []).forEach(function (e) {
                if ((e.when == "end_step" && qi == pi) || e.when == "each_end_step") {
                    Q.push({ s: s, e: e, qi: qi });
                }
            });
        });
    });
    (function nx(i) {
        if (i >= Q.length) {
            return done && done();
        }
        G.src = Q[i].s;
        runList(Q[i].qi, [Q[i].e], function () {
            nx(i + 1);
        });
    })(0);
}

/**
 * Discards a card with triggers.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 */
/* v6 engine: zombies, cycling, discard, graveyard actions */
function discardCard(pi, c) {
    move(c.id, "gy");
    G.ent = c;
    onDiscard(pi, c);
}

/**
 * Discard triggers.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 */
function onDiscard(pi, c) {
    var Q = [];
    [0, 1].forEach(function (qi) {
        var P = G.p[qi];
        P.cre.concat(P.art).forEach(function (s) {
            (s.fx || []).forEach(function (e) {
                if (e.when != "on_discard") {
                    return;
                }
                var who = e.who || "you";
                if (who == "you" && qi != pi) {
                    return;
                }
                if (who == "opp" && qi == pi) {
                    return;
                }
                if (e.kind && !matchType(c, e.kind)) {
                    return;
                }
                Q.push({ s: s, e: e, qi: qi });
            });
        });
    });
    Q.forEach(function (it) {
        G.src = it.s;
        G.ent = c;
        runList(it.qi, [it.e]);
    });
}

/**
 * Cycles a card.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 * @param {Effect} e Cycling effect.
 */
function cycle(pi, c, e) {
    if (!pay(G.p[pi], { cost: e.cost, type: "" }, 1)) {
        warn("Not enough mana to cycle " + c.name + ".");
        render();
        return;
    }
    log("You cycled " + c.name + ".");
    discardCard(pi, c);
    var ev = (c.fx || []).filter(function (x) {
        return x.when == "on_cycle";
    });
    G.src = c;
    if (e.fetch) {
        runList(pi, [{ op: "tutor", match: e.fetch, to: "hand", max: 1 }], function () {
            runList(pi, ev);
        });
    }
    else {
        draw(pi, 1);
        runList(pi, ev);
    }
    render();
}

/**
 * Casts an adventure half.
 * @param {Card} c The card.
 * @param {Effect[]} av Adventure effects.
 */
function castAdv(c, av) {
    var e0 = av[0];
    if (!pay(G.p[0], { cost: e0.cost, type: "instant" }, 1)) {
        warn("Not enough mana for " + (e0.label || "the adventure") + ".");
        render();
        return;
    }
    log("You cast " + (e0.label || "adventure") + ".");
    G.src = c;
    runList(0, av, function () {
        move(c.id, "ex");
        c.adv = 1;
        render();
    });
}

/**
 * Graveyard ability.
 * @param {Card} c The card.
 * @param {Effect[]} ga Effects.
 */
function gyAct(c, ga) {
    var e0 = ga[0], sl = e0.sac ? sacList(0, e0) : null;
    if (sl && !sl.length) {
        warn("Nothing to sacrifice.");
        render();
        return;
    }
    function go(x) {
        if (e0.cost && !pay(G.p[0], { cost: e0.cost, type: "" }, 1)) {
            warn("Not enough mana.");
            render();
            return;
        }
        if (x) {
            G.sacc = x;
            move(x.id, "gy");
        }
        if (e0.exile) {
            move(c.id, "ex");
        }
        G.src = c;
        runList(0, ga, function () {
            render();
        });
    }
    if (sl) {
        chooseCard(0, sl, "Sacrifice which creature?", go);
    }
    else {
        go(null);
    }
}

/**
 * Channels a card from hand.
 * @param {Card} c The card.
 * @param {Effect[]} list Effects.
 */
function handAct(c, list) {
    var e0 = list[0];
    if (!pay(G.p[0], { cost: e0.cost, type: "ability", xred: rp(0, e0) }, 1)) {
        warn("Not enough mana.");
        render();
        return;
    }
    log("You channeled " + c.name + ".");
    discardCard(0, c);
    G.src = c;
    runList(0, list, function () {
        render();
    });
}

/**
 * Any-dies triggers.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 */
function anyDies(pi, c) {
    [0, 1].forEach(function (qi) {
        var P = G.p[qi];
        P.cre.concat(P.art).forEach(function (s) {
            (s.fx || []).forEach(function (e) {
                if (e.when == "any_dies") {
                    G.src = s;
                    runList(qi, [e]);
                }
            });
        });
    });
}

/**
 * Equipped creature dies triggers.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 */
function equipDies(pi, c) {
    var P = G.p[pi];
    c.wasEq = [];
    P.art.forEach(function (q) {
        if (q.att === c.id) {
            c.wasEq.push(q.id);
            (q.fx || []).forEach(function (e) {
                if (e.when == "equipped_dies") {
                    G.src = q;
                    runList(pi, [e]);
                }
            });
            q.att = null;
        }
    });
}

/**
 * Whether creature is modified.
 * @param {Card} c The card.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @returns {boolean}
 */
/* v9: equipment extras, modified creatures, sagas as creatures */
function isMod(c, pi) {
    return (c.cp || 0) > 0 || !!c.cell || G.p[pi].art.some(function (q) {
        return q.att === c.id;
    });
}

/**
 * Ability-targets triggers.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c Targeted permanent.
 */
function abilityTarget(pi, c) {
    if (ctlOf(c) != pi) {
        return;
    }
    var P = G.p[pi];
    P.cre.concat(P.art).forEach(function (s) {
        (s.fx || []).forEach(function (e) {
            if (e.when == "ability_targets" && !G.trig["ab" + s.id]) {
                G.trig["ab" + s.id] = 1;
                G.src = s;
                runList(pi, [e]);
            }
        });
    });
}
