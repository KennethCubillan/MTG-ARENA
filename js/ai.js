/**
 * @file ai.js
 * @description Opponent logic: blocking, main-phase play, attack decisions, targeting, tutoring, instants, and the opponent turn sequence.
 *
 * Part of MTG Arena (offline Magic: The Gathering 1v1 / Commander simulator).
 * Classic (non-ES-module) script: functions and variables are shared through the
 * global scope so the game also runs when index.html is opened from disk (file://).
 * Depends on: utils.js, cards.js, engine.js, ui.js
 */

/**
 * Chooses the opponent AI blocks for the attackers.
 * @param {Array<Card>} atks Attacking creatures.
 * @returns {Object<number,Card>} Blocker by attacker id.
 */
function aiBlocks(atks) {
    var D = G.p[1], blk = {}, used = [], tot = atks.reduce(function (s, a) {
        return s + a.pw;
    }, 0);
    atks.slice().sort(function (a, b) {
        return b.pw - a.pw;
    }).forEach(function (a) {
        var cs = D.cre.filter(function (b) {
            return canBlk(b, a) && used.indexOf(b) < 0;
        }), g = cs.filter(function (b) {
            return b.pw >= a.th && b.th > a.pw;
        })[0], t = cs.filter(function (b) {
            return b.pw >= a.th;
        })[0], pick = g || (t && Math.random() < .5 ? t : null) || (D.life <= tot ? cs[0] : null);
        if (pick) {
            blk[a.id] = pick;
            used.push(pick);
        }
    });
    return blk;
}

/**
 * Opponent main phase: plays lands, casts spells it can afford and uses abilities.
 * @param {Function} [done] Optional continuation invoked when finished.
 */
function aiMain(done) {
    var o = G.p[1];
    for (var lc = 0; lc < 3 && (G.ld[1] || 0) < 1 + extraLands(); lc++) {
        var l = o.hand.filter(function (c) {
            return c.known && zoneOf(c) == "land";
        })[0];
        if (!l) {
            break;
        }
        cast(1, l);
        G.msg.push("plays " + l.name);
        log("Opponent played " + l.name + ".");
    }
    function fin() {
        var Q = G.p[1];
        Q.cre.concat(Q.art).forEach(function (c) {
            var e = abil(1, c)[0];
            if (e && usable(1, c, e) && !e.discard && !e.exgy && !(e.op == "equip" && (!Q.cre.length || (c.att != null && find(c.att)))) && (!e.sac || (e.op == "damage" && G.p[0].life <= num(e.n)))) {
                activate(1, c);
                G.msg.push("activates " + c.name);
                log("Opponent activated " + c.name + ".");
            }
        });
        if (done) {
            done();
        }
    }
    (function nx() {
        if (G.over) {
            return fin();
        }
        var tp = o.lib[o.lib.length - 1], s = o.hand.concat(o.cmd || [], canTop(1, tp) ? [tp] : []).filter(function (c) {
            return c.known && zoneOf(c) != "land" && !onlyCounter(c) && !noTargets(1, c) && pay(o, pc(c), 0);
        }).sort(function (a, b) {
            return cmc(b) - cmc(a);
        })[0];
        if (!s || !pay(o, pc(s), 1)) {
            return fin();
        }
        castTriggers(1, s, function () {
            counterWindow(1, s, function (ct) {
                if (ct) {
                    move(s.id, "gy");
                    log("Opponent's " + s.name + " was countered.");
                }
                else {
                    cast(1, s, undefined, true);
                    runFx(1, s);
                    G.msg.push("casts " + s.name);
                    log("Opponent cast " + s.name + ".");
                }
                nx();
            });
        });
    })();
}

/**
 * Starts the opponent turn: untap, upkeep, draw, then main phase 1.
 */
function oppTurn() {
    endBuffs();
    G.msg = (G.pre || []);
    G.pre = [];
    G.turn = 1;
    G.n++;
    G.ld[1] = 0;
    G.ph = "opp";
    untap(1);
    upkeep(1);
    draw(1, 1 + extraDraw());
    G.tax[0] = 0;
    sagas(1);
    checkWin();
    if (G.over) {
        return render();
    }
    log("Opponent: Main Phase 1.");
    aiMain(function () {
        pause("Opponent main phase 1", oppCombat);
    });
}

/**
 * Opponent declares attackers and pays attack taxes.
 */
function oppCombat() {
    combatTriggers(1);
    var me = G.p[0], atks = G.p[1].cre.filter(function (a) {
        if (!canAtk(a)) {
            return false;
        }
        var b = me.cre.filter(function (x) {
            return canBlk(x, a);
        });
        return a.must || !b.length || b.every(function (x) {
            return x.pw < a.th;
        }) || Math.random() < .25;
    });
    atks = payAttackTax(1, atks);
    if (!atks.length) {
        return oppM2();
    }
    G.msg.push("attacks with " + atks.length);
    log("Opponent: Combat Phase.");
    log("Opponent attacks with " + atks.length + " creature(s).");
    G.pend = atks;
    attackTriggers(1, atks);
    pause("Opponent attacks with " + atks.length + " creature(s)", oppBlocks);
}

/**
 * Lets the human choose blockers (modal), or resolves unblocked damage when no block is possible.
 */
function oppBlocks() {
    var me = G.p[0], atks = G.pend.filter(alive);
    G.pend = atks;
    if (!atks.length) {
        return oppM2();
    }
    var elig = me.cre.filter(function (b) {
        return atks.some(function (a) {
            return canBlk(b, a);
        });
    });
    if (!elig.length) {
        return pause("No blockers - before combat damage", function () {
            combat(1, G.pend.filter(alive), {});
            endCombat(1);
            oppM2();
        });
    }
    G.ph = "blk";
    BS = {};
    BA = atks;
    BC = me.cre;
    drawBlocks();
    $("blk").classList.add("on");
    render();
}

/**
 * Opponent second main phase.
 */
function oppM2() {
    log("Opponent: Main Phase 2.");
    if (G.over) {
        return pause("Opponent main phase 2", oppEnd);
    }
    aiMain(function () {
        pause("Opponent main phase 2", oppEnd);
    });
}

/**
 * Opponent end step: discards to hand size, then starts the player's turn.
 */
function oppEnd() {
    endStep(1);
    G.p[1].cre.forEach(function (c) {
        c.must = false;
    });
    if (!G.over) {
        var o = G.p[1];
        while (o.hand.length > maxHand(1)) {
            move(o.hand[Math.floor(Math.random() * o.hand.length)].id, "gy");
        }
        checkWin();
    }
    if (G.over) {
        render();
        return;
    }
    endBuffs();
    G.turn = 0;
    G.n++;
    G.ld = [0, 0];
    G.ph = "main";
    G.sel = [];
    untap(0);
    upkeep(0);
    draw(0, 1 + extraDraw());
    G.tax[1] = 0;
    sagas(0);
    checkWin();
    if (!G.msg.length) {
        log("Opponent did nothing.");
    }
    log("You: Main Phase 1.");
    render();
}

/**
 * Gives the human a chance to cast an instant before the opponent flow continues.
 * @param {string} label Description of the current step.
 * @param {Function} next Continuation.
 */
function pause(label, next) {
    if (G.over) {
        render();
        return;
    }
    var P = G.p[0];
    if (statics(1, "sorcery_only").length || statics(1, "lock_opp").length) {
        return next();
    }
    if (P.hand.some(function (c) {
        return c.known && isInst(c) && !onlyCounter(c) && pay(P, pc(c), 0) && !noTargets(0, c);
    })) {
        G.hold = true;
        G.ph = "hold";
        G.resume = function () {
            G.hold = false;
            G.ph = "opp";
            $("cont").style.display = "none";
            $("holdm").classList.remove("on");
            next();
        };
        $("cont").style.display = "";
        log(label + " - you may cast an instant, or continue.");
        G.holdLabel = label;
        render();
        showHold(label);
    }
    else {
        next();
    }
}

/**
 * Chooses a target for the opponent AI.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Effect} e Effect descriptor ({op, when, target, n, ...}).
 * @param {Array} L Candidate targets.
 * @returns {Object|null} Chosen target.
 */
function aiPick(pi, e, L) {
    var n = num(e.n), f = 1 - pi, mine = function (t) {
        return t.c && G.p[pi].cre.indexOf(t.c) > -1;
    };
    if (e.op == "equip") {
        return L.filter(mine).sort(function (a, b) {
            return b.pw - a.pw;
        })[0] || null;
    }
    if (e.op == "damage") {
        if (G.p[f].life <= n && L.some(function (t) {
            return t.pl === f;
        })) {
            return { pl: f };
        }
        var k = L.filter(function (t) {
            return t.c && !mine(t) && t.c.th - (t.c.dmg || 0) <= n;
        }).sort(function (a, b) {
            return b.c.pw - a.c.pw;
        })[0];
        return k || L.filter(function (t) {
            return t.pl === f;
        })[0] || null;
    }
    if (e.op == "pump") {
        return L.filter(mine).sort(function (a, b) {
            return b.c.pw - a.c.pw;
        })[0] || null;
    }
    return L.filter(function (t) {
        return t.c && !mine(t);
    }).sort(function (a, b) {
        return b.c.pw + b.c.th - a.c.pw - a.c.th;
    })[0] || null;
}

/**
 * AI tutor choice (cheapest matches).
 * @param {Effect} e Effect descriptor ({op, when, target, n, ...}).
 * @returns {Card[]}
 */
function aiTutor(e) {
    return tutorPool(1, e).sort(function (a, b) {
        return cmc(a) - cmc(b);
    }).slice(0, e.max || 99);
}

/**
 * Whether the AI should cast an instant in the given window.
 * @param {Card} c The card.
 * @param {string} win "atk", "end" or "any".
 * @returns {boolean}
 */
/* opponent instants */
function instOk(c, win) {
    var fx = c.fx || [], ops = fx.map(function (e) {
        return e.op;
    }).join(" ");
    if (!fx.length || !fx.every(function (e) {
        var L = cands(1, e);
        return L === null || L.length > 0;
    })) {
        return false;
    }
    return win == "atk" ? /damage|destroy|bounce|tap|pump/.test(ops) : !/^pump( pump)*$/.test(ops);
}

/**
 * Opponent casts instants it considers useful in a window.
 * @param {string} win "atk", "end" or "any".
 * @param {Function} [done] Optional continuation invoked when finished.
 */
function aiInstants(win, done) {
    var o = G.p[1], names = [], g = 0;
    done = done || function () { };
    if (statics(0, "sorcery_only").length || statics(0, "lock_opp").length) {
        return done();
    }
    function fin() {
        if (names.length) {
            if (win == "end") {
                G.pre = names.map(function (n) {
                    return "casts " + n + " (instant)";
                });
            }
            else {
                log("Opponent cast " + names.join(", ") + " (instant).");
            }
        }
        checkWin();
        done();
    }
    (function nx() {
        if (g++ >= 3 || G.over) {
            return fin();
        }
        var c = o.hand.filter(function (x) {
            return x.known && isInst(x) && !onlyCounter(x) && pay(o, pc(x), 0) && instOk(x, win);
        }).sort(function (a, b) {
            return cmc(b) - cmc(a);
        })[0];
        if (!c || !pay(o, pc(c), 1)) {
            return fin();
        }
        castTriggers(1, c, function () {
            counterWindow(1, c, function (ct) {
                if (ct) {
                    move(c.id, "gy");
                }
                else {
                    cast(1, c, undefined, true);
                    runFx(1, c);
                    names.push(c.name);
                }
                nx();
            });
        });
    })();
}
