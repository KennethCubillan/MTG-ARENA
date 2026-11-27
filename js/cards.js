/**
 * @file cards.js
 * @description Card data and abilities: loading cards.csv/cards.json, vision scanning, token images, and the effects engine (targets, val(), apply(), activated abilities).
 *
 * Part of MTG Arena (offline Magic: The Gathering 1v1 / Commander simulator).
 * Classic (non-ES-module) script: functions and variables are shared through the
 * global scope so the game also runs when index.html is opened from disk (file://).
 * Depends on: utils.js, assets/land-art.js, engine.js (runtime), ui.js (dialogs)
 */

/**
 * Cache of generated land placeholder images.
 * @type {Object<string,string>}
 */
var cache = {};

/**
 * Basic land names offered by the land picker. Mana colour produced by each basic land. Placeholder card colours for generated land images.
 */
var LANDS = ["Plains", "Island", "Forest", "Swamp", "Mountain", "Wastes"], PROD = { Plains: "W", Island: "U", Forest: "G", Swamp: "B", Mountain: "R", Wastes: "C" }, COL = { Plains: "#f3eac0", Island: "#9cc7e8", Forest: "#8fc08a", Swamp: "#8c7a94", Mountain: "#e3a08a", Wastes: "#cfcac4" };

/**
 * Returns the image for a basic land (embedded art, else a generated canvas placeholder).
 * @param {string} n Land name, e.g. "Forest".
 * @returns {string} Data URL.
 */
function landSrc(n) {
    if (LIMG[n]) {
        return LIMG[n];
    }
    if (cache[n]) {
        return cache[n];
    }
    var c = document.createElement("canvas");
    c.width = 250;
    c.height = 350;
    var x = c.getContext("2d");
    x.fillStyle = "#222";
    x.fillRect(0, 0, 250, 350);
    x.fillStyle = COL[n];
    x.fillRect(14, 14, 222, 322);
    x.fillStyle = "#222";
    x.font = "bold 28px sans-serif";
    x.textAlign = "center";
    x.fillText(n, 125, 185);
    return cache[n] = c.toDataURL("image/png");
}

/**
 * Finalises a card: parses type, cost, P/T, keywords, mana production and effects from a data record.
 * @param {Card} c Card with at least name and src.
 * @param {Object} d Data record from cards.csv/json or a scan (may be empty).
 * @returns {Card} The same card, filled in.
 */
function fin(c, d) {
    c.type = (d.type || "").toLowerCase();
    c.cost = d.cost || "";
    c.pw = num(d.power);
    c.th = num(d.toughness);
    c.bpw = c.pw;
    c.bth = c.th;
    c.kw = (d.keywords || "").toLowerCase().replace(/[;\/,]/g, " ");
    c.bkw = c.kw;
    var pr = d.produces == "none" ? "" : String(d.produces || PROD[c.name] || (c.type.indexOf("land") > -1 ? "C" : "")).toUpperCase(), am = /\*(\d+|COLORS|POWER)/.exec(pr);
    c.amt = am && /\d/.test(am[1]) ? +am[1] : 1;
    c.dyn = am && !/\d/.test(am[1]) ? am[1].toLowerCase() : null;
    c.prod = pr.replace(/\*\w+/, "");
    if (pr == "OPP") {
        c.dynp = "opp";
        c.prod = "C";
    }
    c.fx = (Array.isArray(d.effects) ? d.effects : []).map(function (e) {
        if (e.when == "enter") {
            e.when = "etb";
        }
        return e;
    });
    c.pain = c.fx.some(function (e) {
        return e.op == "pain";
    });
    return c;
}

/**
 * Splits one CSV line, honouring double quotes.
 * @param {string} l CSV line.
 * @returns {string[]} Trimmed fields.
 */
/* data file */
function csvLine(l) {
    var r = [], c = "", q = 0, i, h;
    for (i = 0; i < l.length; i++) {
        h = l[i];
        if (h == '"') {
            q = !q;
        }
        else if (h == "," && !q) {
            r.push(c);
            c = "";
        }
        else {
            c += h;
        }
    }
    r.push(c);
    return r.map(function (s) {
        return s.trim();
    });
}

/**
 * Parses an effects field that may be a JSON string.
 * @param {string|Array} v Raw field.
 * @returns {Array} Effects, or [] if invalid.
 */
function ef(v) {
    if (typeof v == "string") {
        try {
            return JSON.parse(v);
        }
        catch (e) {
            return [];
        }
    }
    return v;
}

/**
 * Parses cards.csv / cards.json text into a map keyed by lowercase file name.
 * @param {string} t File content.
 * @param {boolean} js True for JSON, false for CSV.
 * @returns {Object<string,Object>} Card data by file name.
 */
function parseData(t, js) {
    var m = {};
    function add(o) {
        var k = String(o.file || o.name || o.card || "").toLowerCase().replace(/\.png$/, "");
        if (k) {
            m[k] = { type: o.type, cost: o.cost || o.mana || o.manacost || o.mana_cost, power: o.power, toughness: o.toughness, keywords: (Array.isArray(o.keywords) ? o.keywords.join(" ") : (o.keywords || "")).replace(/;/g, " "), produces: o.produces, effects: ef(o.effects) };
        }
    }
    try {
        if (js) {
            var j = JSON.parse(t);
            if (!Array.isArray(j)) {
                j = Object.keys(j).map(function (k) {
                    var o = j[k];
                    o.file = o.file || k;
                    return o;
                });
            }
            j.forEach(add);
        }
        else {
            var ls = t.split(/\r?\n/).filter(Boolean), hd = csvLine(ls.shift()).map(function (s) {
                return s.toLowerCase();
            });
            ls.forEach(function (l) {
                var v = csvLine(l), o = {};
                hd.forEach(function (k, i) {
                    o[k] = v[i];
                });
                add(o);
            });
        }
    }
    catch (e) { }
    return m;
}

/**
 * Parses a mana cost into generic and coloured parts.
 * @param {Card} c Card with a cost like {2}{G}.
 * @returns {{g: number, col: Object<string,number>}}
 */
/* rules helpers */
function cm(c) {
    var s = (c.cost || "").replace(/[{}]/g, "").toUpperCase(), g = 0, col = {};
    (s.match(/\d+|[WUBRG]/g) || []).forEach(function (t) {
        if (/\d/.test(t)) {
            g += +t;
        }
        else {
            col[t] = (col[t] || 0) + 1;
        }
    });
    return { g: g, col: col };
}

/**
 * Converts mana cost to mana value.
 * @param {Card} c Card.
 * @returns {number}
 */
function cmc(c) {
    var k = cm(c), n = k.g;
    for (var x in k.col) {
        n += k.col[x];
    }
    return n;
}

/**
 * Determines the battlefield zone a card enters.
 * @param {Card} c Card.
 * @returns {string} "cre", "land", "gy" (instant/sorcery) or "art".
 */
function zoneOf(c) {
    var t = c.type;
    return t.indexOf("creature") > -1 ? "cre" : t.indexOf("land") > -1 ? "land" : /instant|sorcery/.test(t) ? "gy" : "art";
}

/**
 * Effect targets that require the player to choose a target.
 */
/* effects engine */
var TGT = ["any", "creature", "opp_creature", "own_creature", "opp_artifact", "opp_nonland", "opp_nonbasic_land", "opp_permanent", "own_land", "opp_land"];

/**
 * Candidate targets for an effect.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Effect} e Effect descriptor ({op, when, target, n, ...}).
 * @returns {Array|null} Target descriptors, or null if the effect needs no target.
 */
function cands(pi, e) {
    var T = e.target;
    if (T == "any") {
        return [{ pl: 0 }, { pl: 1 }].concat(wrap(allCre()));
    }
    if (T == "creature") {
        return wrap(allCre());
    }
    if (T == "opp_creature") {
        return wrap(G.p[1 - pi].cre);
    }
    if (T == "own_creature") {
        return wrap(G.p[pi].cre);
    }
    if (T == "opp_artifact") {
        return wrap(G.p[1 - pi].art);
    }
    if (T == "opp_nonland") {
        return wrap(G.p[1 - pi].cre.concat(G.p[1 - pi].art));
    }
    if (T == "opp_land") {
        return wrap(G.p[1 - pi].land);
    }
    if (T == "own_land") {
        return wrap(G.p[pi].land);
    }
    if (T == "opp_permanent") {
        return wrap(G.p[1 - pi].cre.concat(G.p[1 - pi].art, G.p[1 - pi].land));
    }
    if (T == "opp_nonbasic_land") {
        return wrap(G.p[1 - pi].land.filter(function (x) {
            return !/basic/.test(x.type || "");
        }));
    }
    return null;
}

/**
 * Label for a target button.
 * @param {{pl: number}|{c: Card}} t Target descriptor.
 * @returns {string}
 */
function lab(t) {
    return t.pl != null ? (t.pl ? "Opponent" : "You") + " (" + G.p[t.pl].life + " life)" : t.c.name + " (" + t.c.pw + "/" + (t.c.th - (t.c.dmg || 0)) + ") - " + (G.p[0].cre.indexOf(t.c) > -1 ? "yours" : "opponent's");
}

/**
 * Resolves targets/choices (human dialogs or AI) for an effect, then calls back.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Effect} e Effect descriptor ({op, when, target, n, ...}).
 * @param {Function} cb Continuation invoked with the result.
 */
function target(pi, e, cb) {
    if (e.res && G.tc !== e.res) {
        return cb(undefined);
    }
    if (e.if && !(val(e.if, pi) > 0)) {
        return cb(undefined);
    }
    if (e.pay && !pay(G.p[pi], { cost: e.pay }, 0)) {
        return cb(undefined);
    }
    if (e.op == "loot") {
        var nn = val(e.n, pi) || 1;
        if (!e.discardfirst && !e.nodraw) {
            draw(pi, nn);
        }
        return pickN(pi, val(e.dn, pi) || nn, cb, null, e.unless);
    }
    if (e.op == "modes") {
        var u = G.modeUsed, ix = 0;
        while (u[G.src.id + ":" + ix]) {
            ix++;
        }
        if (ix >= e.list.length) {
            return cb(undefined);
        }
        u[G.src.id + ":" + ix] = 1;
        var sb = e.list[ix];
        return target(pi, sb, function (t) {
            cb({ sub: sb, t: t });
        });
    }
    if (e.op == "attach_pick") {
        var eqs = G.p[pi].art.filter(function (q) {
            return (q.fx || []).some(function (x) {
                return x.op == "equip";
            });
        });
        return eqs.length ? chooseCard(pi, eqs, "Attach which Equipment?", cb, true) : cb(undefined);
    }
    if (e.op == "choose2") {
        var o2 = e.list.slice();
        if (pi == 1) {
            return cb({ subs: o2.slice(0, 2) });
        }
        var pk = [];
        (function pick() {
            if (pk.length >= 2 || !o2.length) {
                return cb({ subs: pk });
            }
            var bq2 = $("tgb");
            bq2.innerHTML = "";
            $("tg").querySelector("h3").textContent = "Choose two (" + (pk.length + 1) + "/2)";
            o2.forEach(function (s4, i4) {
                var x4 = document.createElement("button");
                x4.className = "s";
                x4.textContent = s4.label || s4.what;
                x4.onclick = function () {
                    $("tg").classList.remove("on");
                    pk.push(s4);
                    o2.splice(i4, 1);
                    pick();
                };
                bq2.appendChild(x4);
            });
            $("tg").classList.add("on");
        })();
        return;
    }
    if (e.op == "choose") {
        var opts = e.list.filter(function (s2) {
            var L2 = candsF(pi, s2);
            return (L2 === null || L2.length) && (!s2.extra || pay(G.p[pi], { cost: s2.extra, type: "ability" }, 0));
        });
        if (!opts.length) {
            return cb(undefined);
        }
        if (pi == 1 || opts.length == 1) {
            var sb2 = opts[0];
            return target(pi, sb2, function (t) {
                cb({ sub: sb2, t: t });
            });
        }
        var bq = $("tgb");
        bq.innerHTML = "";
        $("tg").querySelector("h3").textContent = "Choose one";
        opts.forEach(function (s3) {
            var xq = document.createElement("button");
            xq.className = "s";
            xq.textContent = s3.label || s3.op;
            xq.onclick = function () {
                $("tg").classList.remove("on");
                target(pi, s3, function (t) {
                    cb({ sub: s3, t: t });
                });
            };
            bq.appendChild(xq);
        });
        $("tg").classList.add("on");
        return;
    }
    if (e.op == "scry") {
        return pi == 1 ? cb([]) : scryUI(val(e.n, pi) || 1, cb);
    }
    if (e.op == "sac_each") {
        var hc = G.p[0].cre;
        return hc.length ? chooseCard(0, hc, "Sacrifice a creature", function (x) {
            cb({ h: x });
        }) : cb({ h: null });
    }
    if (e.op == "return_gy" || e.op == "gy_to_top") {
        var rp = G.p[pi].gy.filter(function (c) {
            return c.known && String(e.match).split("|").some(function (w) {
                return matchType(c, w);
            }) && !(e.not && matchAny(c, e.not));
        });
        return rp.length ? chooseCard(pi, rp, "Return which card?", cb, true) : cb(undefined);
    }
    if (e.op == "reanimate") {
        var gp = G.p[pi].gy.filter(function (c) {
            return c.known && matchType(c, e.match);
        });
        return gp.length ? chooseCard(pi, gp, "Return which card?", cb, true) : cb(undefined);
    }
    if (e.op == "put_hand") {
        var pl = G.p[pi].hand.filter(function (c) {
            return c.known && matchType(c, e.match);
        });
        return pl.length ? chooseCard(pi, pl, "Put a card onto the battlefield", cb, true) : cb(undefined);
    }
    if (e.op == "tutor") {
        return pi == 1 ? cb(aiTutor(e)) : tutorUI(e, cb);
    }
    var L = cands(pi, e);
    if (L && e.not) {
        L = L.filter(function (t) {
            return !t.c || !matchType(t.c, e.not);
        });
    }
    if (L && e.any_of) {
        L = L.filter(function (t) {
            return t.c && String(e.any_of).split("|").some(function (w) {
                return (t.c.kw || "").indexOf(w) > -1 || matchType(t.c, w);
            });
        });
    }
    if (L && e.tapped) {
        L = L.filter(function (t) {
            return t.c && t.c.t;
        });
    }
    if (L && e.color) {
        L = L.filter(function (t) {
            return t.c && (t.c.cost || "").indexOf(e.color) > -1;
        });
    }
    if (L && e.minmv) {
        L = L.filter(function (t) {
            return !t.c || cmc(t.c) >= num(e.minmv);
        });
    }
    if (!L) {
        return cb(null);
    }
    if (!L.length) {
        return cb(undefined);
    }
    if (pi == 1) {
        return cb(aiPick(pi, e, L) || undefined);
    }
    var b = $("tgb");
    b.innerHTML = "";
    $("tg").querySelector("h3").textContent = "Choose a target";
    L.forEach(function (t) {
        var x = document.createElement("button");
        x.className = "s";
        x.textContent = lab(t);
        x.onclick = function () {
            $("tg").classList.remove("on");
            cb(t);
        };
        b.appendChild(x);
    });
    $("tg").classList.add("on");
}

/**
 * Generates a card image for a creature token.
 * @param {Effect} e Token effect (name, p, t).
 * @returns {string} Data URL.
 */
function tokSrc(e) {
    var c = document.createElement("canvas");
    c.width = 250;
    c.height = 350;
    var x = c.getContext("2d");
    x.fillStyle = "#222";
    x.fillRect(0, 0, 250, 350);
    x.fillStyle = "#bbb";
    x.fillRect(14, 14, 222, 322);
    x.fillStyle = "#222";
    x.textAlign = "center";
    x.font = "bold 24px sans-serif";
    x.fillText(e.name || "Token", 125, 170);
    x.fillText(num(e.p) + "/" + num(e.t), 125, 210);
    return c.toDataURL("image/png");
}

/**
 * Evaluates a number or dynamic expression ("own:goblin", "self:power", "x", ...).
 * @param {number|string} v Literal or expression.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @returns {number}
 */
function val(v, pi) {
    if (typeof v == "string") {
        if (v == "equipped") {
            return G.p[pi].cre.filter(function (c) {
                return G.p[pi].art.some(function (q) {
                    return q.att === c.id;
                });
            }).length;
        }
        if (v == "equipped_atk") {
            return (G.curAtk || []).filter(function (c) {
                return G.p[pi].art.some(function (q) {
                    return q.att === c.id;
                });
            }).length;
        }
        if (v == "selfpow7") {
            return G.src && G.src.pw >= 7 ? 1 : 0;
        }
        if (v == "pow7") {
            return G.p[pi].cre.some(function (c) {
                return c.pw >= 7;
            }) ? 1 : 0;
        }
        if (v == "pow4") {
            return G.p[pi].cre.some(function (c) {
                return c.pw >= 4;
            }) ? 1 : 0;
        }
        if (v == "art20") {
            return G.p[pi].art.filter(function (q) {
                return /artifact/.test(q.type || "");
            }).length >= 20 ? 1 : 0;
        }
        if (v == "gain7") {
            return (G.gn[pi] || 0) >= 7 ? 1 : 0;
        }
        if (v == "gain1to6") {
            return ((G.gn[pi] || 0) >= 1 && (G.gn[pi] || 0) < 7) ? 1 : 0;
        }
        if (v == "ent7") {
            return G.ent && G.ent.pw >= 7 ? 1 : 0;
        }
        if (v == "morecre") {
            return G.p[1 - pi].cre.length > G.p[pi].cre.length ? 1 : 0;
        }
        if (v == "maxpow") {
            return G.p[pi].cre.reduce(function (m, c) {
                return Math.max(m, c.pw);
            }, 0);
        }
        if (v == "discmv") {
            return G.lastDisc ? cmc(G.lastDisc) : 0;
        }
        if (v == "opphand") {
            return G.p[1 - pi].hand.length;
        }
        if (v == "oppart") {
            return G.p[1 - pi].art.length;
        }
        if (v == "goblins") {
            return allCre().filter(function (c) {
                return matchType(c, "goblin");
            }).length;
        }
        if (v == "metal") {
            return G.p[pi].art.filter(function (c) {
                return /artifact/.test(c.type || "");
            }).length >= 3 ? 4 : 2;
        }
        if (v == "x2") {
            var xv2 = G.src ? (G.src.xv || 0) : 0;
            return xv2 >= 6 ? xv2 * 2 : xv2;
        }
        if (v == "opp4") {
            return G.p[1 - pi].land.length >= 4 ? 1 : 0;
        }
        if (v == "mtn5") {
            return G.p[pi].land.filter(function (c) {
                return matchType(c, "mountain");
            }).length >= 6 ? 1 : 0;
        }
        if (v == "hand") {
            return G.p[pi].hand.length;
        }
        if (v == "x") {
            return G.src ? (G.src.xv || 0) : 0;
        }
        if (v == "sacd") {
            return G.sacd || 0;
        }
        if (v == "died") {
            return G.died[pi] || 0;
        }
        if (v == "self:mk") {
            return G.src ? (G.src.mk || 0) : 0;
        }
        if (v == "gy10") {
            return G.p[pi].gy.length >= 10 ? 1 : 0;
        }
        if (v == "atkz") {
            return (G.curAtk || []).filter(function (c) {
                return matchType(c, "zombie");
            }).length;
        }
        if (v == "maxz") {
            return Math.max(G.p[pi].cre.filter(function (c) {
                return matchType(c, "zombie");
            }).length, G.p[pi].gy.filter(function (c) {
                return matchType(c, "zombie");
            }).length);
        }
        if (v == "oppgycre") {
            return G.p[1 - pi].gy.filter(function (c) {
                return /creature/.test(c.type || "");
            }).length;
        }
        if (v == "oppcre") {
            return G.p[1 - pi].cre.length;
        }
        if (v == "hand13") {
            return G.p[pi].hand.length == 13 ? 1 : 0;
        }
        if (v == "toad") {
            return (G.src && ((G.src.cp || 0) >= 20 || G.p[pi].hand.length >= 20)) ? 1 : 0;
        }
        if (v == "atk2") {
            return (G.curAtk || []).length >= 2 ? 1 : 0;
        }
        if (v == "nodd") {
            return G.dd === 0 ? 1 : 0;
        }
        if (v == "nocounters") {
            return (G.src && (G.src.cp || 0) > 0) ? 0 : 1;
        }
        if (v == "gc20") {
            return (G.src && (G.src.gc || 0) >= 20) ? 1 : 0;
        }
        if (v == "self:counters") {
            return G.src ? (G.src.cp > 0 ? G.src.cp : (G.src.lcp || 0)) : 0;
        }
        if (v == "hit3") {
            return Object.keys(G.pirs[1 - pi] || {}).length >= 3 ? 1 : 0;
        }
        if (v == "2+sacmv") {
            return 2 + cmc(G.sacc || {});
        }
        if (v == "share") {
            return (G.curAtk || []).filter(function (c) {
                return c !== G.ent && shares(c, G.ent);
            }).length;
        }
        var mm = /^(.*)\*(\d+)$/.exec(v);
        if (mm) {
            return val(mm[1], pi) * +mm[2];
        }
        if (v == "creatures") {
            return allCre().length;
        }
        if (v == "self:power") {
            refresh();
            return G.src ? G.src.pw : 0;
        }
        if (v == "self:toughness") {
            refresh();
            return G.src ? G.src.th : 0;
        }
        if (v == "ent:power") {
            refresh();
            return G.ent ? G.ent.pw : 0;
        }
        if (v.indexOf("atk:") == 0) {
            var kk = v.slice(4).toLowerCase();
            return (G.curAtk || []).filter(function (c) {
                return c !== G.src && matchType(c, kk);
            }).length;
        }
    }
    if (typeof v == "string" && /^(own|other):/.test(v)) {
        var k = v.split(":")[1].toLowerCase(), ex = v.indexOf("other") == 0;
        return G.p[pi].cre.filter(function (c) {
            return (c.type || "").indexOf(k) > -1 && !(ex && c === G.src);
        }).length;
    }
    return num(v);
}

/**
 * Applies one effect operation (damage, destroy, draw, token, counter, ...) for a player.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Effect} e Effect descriptor ({op, when, target, n, ...}).
 * @param {Object} [t] Target chosen by target().
 */
function apply(pi, e, t) {
    var n = val(e.n, pi), T = e.target, f = 1 - pi, P = G.p[pi], O = G.p[f];
    if (TGT.indexOf(T) > -1 && !t) {
        return;
    }
    if (e.res && G.tc !== e.res) {
        return;
    }
    if (e.if && !(val(e.if, pi) > 0)) {
        return;
    }
    if (e.pay && !pay(P, { cost: e.pay }, 1)) {
        return;
    }
    var L = T == "self" ? (G.src ? [{ c: G.src }] : []) : T == "ent" ? (G.ent ? [{ c: G.ent }] : []) : T == "each_player" ? [{ pl: 0 }, { pl: 1 }] : T == "each_own_creature" ? wrap(P.cre) : T == "each_opp_creature" ? wrap(O.cre) : T == "each_creature" ? wrap(allCre()) : T == "opp_player" ? [{ pl: f }] : t ? [t] : [];
    if (e.mt) {
        L = L.filter(function (x) {
            return x.c && matchType(x.c, e.mt);
        });
    }
    switch (e.op) {
        case "damage":
            L.forEach(function (x) {
                if (x.pl != null) {
                    G.p[x.pl].life -= n * mult(pi);
                }
                else if (!(has(x.c, "protection from red") && /R/.test((G.src && G.src.cost) || ""))) {
                    x.c.dmg = (x.c.dmg || 0) + n * mult(pi);
                }
            });
            if (L.length) {
                log((G.src ? G.src.name.replace(/^\d+_/, "") : "Effect") + " deals " + n * mult(pi) + " damage to " + (L.length == 1 ? (L[0].pl != null ? (L[0].pl == 0 ? "you" : "the opponent") : L[0].c.name.replace(/^\d+_/, "")) : L.length + " targets") + ".");
            }
            sweep();
            break;
        case "destroy":
            var dn = 0;
            L.forEach(function (x) {
                if (x.c && !has(x.c, "indestructible")) {
                    var ow2 = ctlOf(x.c);
                    if (x.c.rg) {
                        x.c.rg = 0;
                        x.c.t = true;
                        return;
                    }
                    if (e.ctlloss) {
                        G.p[ow2].life -= num(e.ctlloss);
                    }
                    if (e.lifeloss) {
                        P.life -= cmc(x.c);
                    }
                    move(x.c.id, "gy");
                    dn++;
                    if (e.giveto) {
                        apply(ow2, { op: "token", count: 1, p: e.giveto.p, t: e.giveto.t, name: e.giveto.name }, null);
                    }
                }
            });
            if (dn) {
                log((G.src ? G.src.name.replace(/^\d+_/, "") : "Effect") + " destroyed " + dn + " permanent" + (dn > 1 ? "s" : "") + ".");
            }
            if (e.treasure) {
                for (var q2 = 0; q2 < dn; q2++) {
                    mkTre(pi, true);
                }
            }
            break;
        case "draw":
            draw(pi, n);
            break;
        case "gain":
            P.life += n;
            G.gn[pi] += n;
            break;
        case "lose":
            O.life -= n;
            break;
        case "discard":
            for (var i = 0; i < n && O.hand.length; i++) {
                discardCard(f, O.hand[Math.floor(Math.random() * O.hand.length)]);
            }
            break;
        case "pump":
            L.forEach(function (x) {
                if (x.c) {
                    var p = val(e.p, pi), h = val(e.t, pi);
                    x.c.bp = (x.c.bp || 0) + p;
                    x.c.bt = (x.c.bt || 0) + h;
                    if (e.kw) {
                        x.c.tkw = (x.c.tkw || "") + " " + String(e.kw).toLowerCase();
                    }
                }
            });
            sweep();
            break;
        case "dig":
            var top = P.lib.splice(Math.max(0, P.lib.length - n), n), keep = [], rest = [], ws = String(e.match || "").toLowerCase().split(" ").filter(Boolean);
            top.slice().reverse().forEach(function (c) {
                var ok = c.known && ws.every(function (w) {
                    return (c.type || "").indexOf(w) > -1;
                }) && !(e.not && String(e.not).toLowerCase().split(" ").some(function (w) {
                    return (c.type || "").indexOf(w) > -1;
                })) && (e.maxcmc == null || cmc(c) <= num(e.maxcmc)) && (!e.max || keep.length < e.max);
                (ok ? keep : rest).push(c);
            });
            keep.forEach(function (c) {
                c.t = false;
                c.dmg = 0;
                c.dead = false;
                c.since = G.n;
                P[e.to == "hand" ? "hand" : zoneOf(c)].push(c);
            });
            shuf(rest).forEach(function (c) {
                P.lib.unshift(c);
            });
            if (pi == 0) {
                log("Revealed " + top.length + " cards. Taken: " + (keep.map(function (c) {
                    return c.name;
                }).join(", ") || "none"));
            }
            if (e.to != "hand") {
                keep.forEach(function (c) {
                    runFx(pi, c);
                    if (zoneOf(c) != "gy") {
                        entered(pi, c);
                    }
                });
            }
            break;
        case "tutor":
            var ch = Array.isArray(t) ? t : [];
            P.lib = P.lib.filter(function (c) {
                return ch.indexOf(c) < 0;
            });
            shuf(P.lib);
            if (e.to == "hand") {
                ch.forEach(function (c) {
                    P.hand.push(c);
                });
            }
            else if (e.to == "gy") {
                ch.forEach(function (c) {
                    P.gy.push(c);
                });
            }
            else if (e.to == "battlefield") {
                ch.forEach(function (c) {
                    c.since = G.n;
                    c.t = !!e.tapped;
                    P[zoneOf(c)].push(c);
                    if (e.untap4 && P.land.length >= 4) {
                        c.t = false;
                    }
                });
            }
            else {
                for (var q = ch.length - 1; q >= 0; q--) {
                    P.lib.push(ch[q]);
                }
            }
            if (pi == 0) {
                log("Revealed " + (ch.map(function (c) {
                    return c.name;
                }).join(", ") || "nothing") + ". Library shuffled; chosen cards are on top.");
            }
            else {
                G.msg.push("searches its library for " + ch.length + " card(s)");
            }
            break;
        case "chaos":
            L.forEach(function (x) {
                if (x.c) {
                    var ow = x.c.own != null ? x.c.own : ctlOf(x.c), Qp = G.p[ow];
                    move(x.c.id, "lib");
                    shuf(Qp.lib);
                    var tp3 = Qp.lib[Qp.lib.length - 1];
                    if (tp3 && zoneOf(tp3) != "gy") {
                        Qp.lib.pop();
                        tp3.since = G.n;
                        tp3.t = false;
                        Qp[zoneOf(tp3)].push(tp3);
                        entered(ow, tp3);
                    }
                }
            });
            break;
        case "price":
            var pr0 = [0, 1].map(function (i) {
                var d = num(e.n) * G.p[i].land.filter(function (l) {
                    return !/basic/.test(l.type || "");
                }).length * mult(pi);
                G.p[i].life -= d;
                return d;
            });
            log("Price of Progress: you take " + pr0[0] + ", the opponent takes " + pr0[1] + " damage.");
            break;
        case "mana":
            var mc = e.color || "R";
            G.pool[pi][mc] = (G.pool[pi][mc] || 0) + n;
            log((pi ? "Opponent" : "You") + " added " + n + " " + mc + " mana to the pool.");
            break;
        case "play_top":
            var pt2 = P.lib.pop();
            if (pt2) {
                if (!e.keep) {
                    pt2.tmp = G.n;
                }
                P.hand.push(pt2);
            }
            break;
        case "gy_random":
            var cg = P.gy.filter(function (c) {
                return /creature/.test(c.type || "");
            });
            if (cg.length) {
                var pk = cg[Math.floor(Math.random() * cg.length)];
                P.gy.splice(P.gy.indexOf(pk), 1);
                P.hand.push(pk);
            }
            break;
        case "gy_self_to_hand":
            var g4 = G.src ? P.gy.indexOf(G.src) : -1;
            if (g4 > -1) {
                P.hand.push(P.gy.splice(g4, 1)[0]);
            }
            break;
        case "untap_self":
            if (G.src) {
                G.src.t = false;
            }
            break;
        case "equip":
            if (t && t.c && G.src) {
                G.src.att = t.c.id;
                sweep();
                abilityTarget(pi, t.c);
            }
            break;
        case "attach_pick":
            if (t && G.src) {
                t.att = G.src.id;
                sweep();
            }
            break;
        case "attach":
            if (G.src && G.ent) {
                G.src.att = G.ent.id;
                sweep();
            }
            break;
        case "attach_all":
            if (G.src) {
                P.art.forEach(function (q) {
                    if ((q.fx || []).some(function (x) {
                        return x.op == "equip";
                    })) {
                        q.att = G.src.id;
                    }
                });
                sweep();
            }
            break;
        case "attach_auto":
            var qe = P.art.filter(function (q) {
                return (q.fx || []).some(function (x) {
                    return x.op == "equip";
                });
            }), rb = P.cre.filter(function (c) {
                return matchType(c, e.mt || "");
            })[0];
            if (qe.length && rb) {
                var pick2 = qe.filter(function (q) {
                    return q.att == null || !find(q.att);
                })[0] || qe[0];
                pick2.att = rb.id;
                sweep();
            }
            break;
        case "top_land":
            var tl = P.lib[P.lib.length - 1];
            if (tl && zoneOf(tl) == "land") {
                P.lib.pop();
                tl.since = G.n;
                tl.t = true;
                P.land.push(tl);
            }
            break;
        case "shuriken":
            L.forEach(function (x) {
                if (x.c && G.ent) {
                    x.c.t = true;
                    var df = x.c.pw - G.ent.pw;
                    if (df > 0) {
                        G.ent.cp = (G.ent.cp || 0) + df;
                        G.ent.ct = (G.ent.ct || 0) + df;
                    }
                }
            });
            break;
        case "cell":
            L.forEach(function (x) {
                if (x.c) {
                    x.c.cell = 1;
                }
            });
            break;
        case "base_pt_mod":
            P.cre.forEach(function (c) {
                if (isMod(c, pi)) {
                    c.btemp = [num(e.p), num(e.t)];
                }
            });
            sweep();
            break;
        case "zack":
            L.forEach(function (x) {
                if (x.c && G.src) {
                    var n0 = G.src.lcp || 0;
                    x.c.cp = (x.c.cp || 0) + n0;
                    x.c.ct = (x.c.ct || 0) + n0;
                    x.c.tkw = (x.c.tkw || "") + " indestructible";
                    P.art.forEach(function (q) {
                        if (q.att === G.src.id || (G.src.wasEq && G.src.wasEq.indexOf(q.id) > -1)) {
                            q.att = x.c.id;
                        }
                    });
                }
            });
            break;
        case "steal_arts":
            O.art.slice().forEach(function (q) {
                if (/artifact/.test(q.type || "")) {
                    takeControl(q, pi, false);
                }
            });
            break;
        case "tapx":
            L.forEach(function (x) {
                if (x.c) {
                    if (P.art.filter(function (q) {
                        return /artifact/.test(q.type || "");
                    }).length >= num(e.min_art || 3)) {
                        move(x.c.id, "ex");
                    }
                    else {
                        x.c.t = true;
                    }
                }
            });
            break;
        case "wipe":
            if (e.what == "tapped1") {
                [0, 1].forEach(function (i) {
                    var tc = G.p[i].cre.filter(function (c) {
                        return c.t && !has(c, "indestructible");
                    }).sort(function (a, b) {
                        return b.pw - a.pw;
                    })[0];
                    if (tc) {
                        move(tc.id, "gy");
                    }
                });
                break;
            }
            allCre().concat(G.p[0].art, G.p[1].art).slice().forEach(function (c) {
                var w = e.what, ty = c.type || "", m = false;
                if (w == "artifact") {
                    m = /artifact/.test(ty);
                }
                if (w == "enchantment") {
                    m = /enchantment/.test(ty);
                }
                if (w == "mv<=3") {
                    m = /creature/.test(ty) && cmc(c) <= 3;
                }
                if (w == "mv>=4") {
                    m = /creature/.test(ty) && cmc(c) >= 4;
                }
                if (w == "tapped") {
                    m = /creature/.test(ty) && c.t;
                }
                if (m && !has(c, "indestructible")) {
                    move(c.id, "gy");
                }
            });
            break;
        case "lucky":
            var lt = P.lib.pop();
            if (lt) {
                lt.tmp = G.n;
                P.hand.push(lt);
                var XX = cmc(lt), bst = P.cre.slice().sort(function (a, b) {
                    return b.pw - a.pw;
                })[0];
                if (bst) {
                    bst.bp = (bst.bp || 0) + XX;
                }
                log("Lucky Slots exiled " + lt.name.replace(/^\d+_/, "") + " (+" + XX + "/+0).");
            }
            break;
        case "return_self_bf":
            var cs = G.src, gi5 = cs ? P.gy.indexOf(cs) : -1;
            if (gi5 > -1) {
                P.gy.splice(gi5, 1);
                cs.t = true;
                cs.since = G.n;
                P.cre.push(cs);
                entered(pi, cs);
                runFx(pi, cs);
            }
            break;
        case "amass":
            var ar = P.cre.filter(function (c) {
                return /army/.test(c.type || "");
            })[0];
            if (!ar) {
                apply(pi, { op: "token", count: 1, p: 0, t: 0, name: "Zombie Army" }, null);
                ar = P.cre[P.cre.length - 1];
            }
            apply(pi, { op: "counter", p: n, t: n, target: "x" }, { c: ar });
            break;
        case "copy_token":
            var sc2 = e.from == "ent" ? G.ent : e.from == "exgy" ? G.exc : G.src;
            if (sc2) {
                mkCopy(pi, sc2, e);
            }
            break;
        case "regen":
            L.forEach(function (x) {
                if (x.c) {
                    x.c.rg = 1;
                }
            });
            break;
        case "sac_each":
            var aic = G.p[1].cre.slice().sort(function (a, b) {
                return (a.pw + a.th) - (b.pw + b.th);
            })[0];
            if (aic) {
                move(aic.id, "gy");
                G.sacd = (G.sacd || 0) + 1;
            }
            if (t && t.h) {
                move(t.h.id, "gy");
                G.sacd = (G.sacd || 0) + 1;
            }
            break;
        case "reset_sacd":
            G.sacd = 0;
            break;
        case "to_bottom":
        case "to_third":
            var tb2 = G.src;
            if (tb2) {
                var gi = P.gy.indexOf(tb2);
                if (gi > -1) {
                    P.gy.splice(gi, 1);
                    if (e.op == "to_bottom") {
                        P.lib.unshift(tb2);
                    }
                    else {
                        P.lib.splice(Math.max(0, P.lib.length - 2), 0, tb2);
                    }
                }
            }
            break;
        case "gy_to_top":
            if (t) {
                var gi2 = P.gy.indexOf(t);
                if (gi2 > -1) {
                    P.gy.splice(gi2, 1);
                    P.lib.push(t);
                }
            }
            break;
        case "reload":
            var hn = P.hand.length;
            P.hand.slice().forEach(function (c) {
                discardCard(pi, c);
            });
            draw(pi, hn);
            break;
        case "gycast":
            G.gycast = G.gycast || [0, 0];
            G.gycast[pi] = G.n;
            break;
        case "mark":
            if (G.src) {
                G.src.mk = (G.src.mk || 0) + 1;
            }
            break;
        case "exile":
            L.forEach(function (x) {
                if (x.c) {
                    var ow = ctlOf(x.c);
                    if (e.lifepow) {
                        G.p[ow].life += x.c.pw;
                    }
                    move(x.c.id, "ex");
                    if (e.landfor) {
                        fetchBasic(ow, true);
                    }
                }
            });
            break;
        case "drawopp":
            draw(f, n);
            break;
        case "draw_both":
            draw(pi, n);
            draw(f, n);
            break;
        case "gain_both":
            P.life += n;
            O.life += n;
            G.gn[pi] += n;
            G.gn[f] += n;
            break;
        case "treasure_both":
            for (var tb = 0; tb < n; tb++) {
                mkTre(pi);
                mkTre(f);
            }
            break;
        case "untap_lands":
            P.land.filter(function (l) {
                return l.t;
            }).slice(0, n).forEach(function (l) {
                l.t = false;
            });
            break;
        case "untap_creatures":
            P.cre.forEach(function (c) {
                c.t = false;
            });
            break;
        case "parley":
            [0, 1].forEach(function (i) {
                var tp = G.p[i].lib[G.p[i].lib.length - 1];
                if (tp && zoneOf(tp) != "land") {
                    P.life += 1;
                }
            });
            draw(0, 1);
            draw(1, 1);
            break;
        case "drawdiff":
            var dn2 = Math.max(0, O.hand.length - P.hand.length);
            G.dd = dn2;
            if (dn2) {
                draw(pi, dn2);
            }
            break;
        case "reveal_top_play":
            var rt = P.lib.pop();
            if (rt) {
                if (zoneOf(rt) == "land") {
                    rt.since = G.n;
                    rt.t = false;
                    P.land.push(rt);
                }
                else {
                    P.hand.push(rt);
                }
            }
            break;
        case "win":
            G.dead[f] = 1;
            checkWin();
            break;
        case "double_counters":
            L.forEach(function (x) {
                if (x.c) {
                    x.c.cp = (x.c.cp || 0) * 2;
                    x.c.ct = (x.c.ct || 0) * 2;
                }
            });
            break;
        case "prevent_all":
            G.prevAll = true;
            break;
        case "prevent_to":
            G.prevTo[pi] = true;
            break;
        case "token_opp":
            apply(f, Object.assign({}, e, { op: "token" }), null);
            break;
        case "scry":
            if (Array.isArray(t)) {
                t.forEach(function (c) {
                    var i = P.lib.indexOf(c);
                    if (i > -1) {
                        P.lib.splice(i, 1);
                        P.lib.unshift(c);
                    }
                });
            }
            break;
        case "drawbig":
            [0, 1].forEach(function (i) {
                if (G.p[i].cre.some(function (c) {
                    return c.pw >= n;
                })) {
                    draw(i, 1);
                }
            });
            break;
        case "tax":
            G.tax[f] = num(e.n);
            break;
        case "fetch_each":
            [0, 1].forEach(function (i) {
                var Q = G.p[i], b = Q.lib.filter(function (c) {
                    return c.known && matchType(c, "basic land");
                })[0];
                if (b) {
                    Q.lib.splice(Q.lib.indexOf(b), 1);
                    shuf(Q.lib);
                    b.since = G.n;
                    b.t = false;
                    Q.land.push(b);
                }
            });
            break;
        case "return_gy":
            if (t) {
                if (e.to == "hand") {
                    move(t.id, "hand");
                }
                else {
                    move(t.id, zoneOf(t));
                    t.since = G.n;
                    if (/planeswalker/.test(t.type || "")) {
                        t.loy = t.bth;
                    }
                    if (/creature/.test(t.type || "")) {
                        G.lastRet = t;
                    }
                    if (e.attach_last && G.lastRet && zoneOf(t) == "art") {
                        t.att = G.lastRet.id;
                    }
                    entered(pi, t);
                    runFx(pi, t);
                }
            }
            break;
        case "selfmill":
            for (var m2 = 0; m2 < n && P.lib.length; m2++) {
                P.gy.push(P.lib.pop());
            }
            break;
        case "losethird":
            [0, 1].forEach(function (i) {
                G.p[i].life -= Math.ceil(G.p[i].life / 3);
            });
            break;
        case "windfall":
            var wn = Math.max(G.p[0].hand.length, G.p[1].hand.length);
            [0, 1].forEach(function (i) {
                G.p[i].hand.slice().forEach(function (c) {
                    discardCard(i, c);
                });
                draw(i, wn);
            });
            break;
        case "pingeach":
            allCre().forEach(function (c) {
                G.p[G.p[0].cre.indexOf(c) > -1 ? 0 : 1].life -= 1;
            });
            break;
        case "freeze":
            L.forEach(function (x) {
                if (x.c) {
                    x.c.t = true;
                    if (e.once) {
                        x.c.fzOnce = 1;
                    }
                    else if (G.src) {
                        x.c.frozen = G.src.id;
                    }
                }
            });
            break;
        case "nobl":
            L.forEach(function (x) {
                if (x.c) {
                    x.c.nbl = G.n;
                }
            });
            break;
        case "unblockable":
            L.forEach(function (x) {
                if (x.c) {
                    x.c.ub = G.n;
                }
            });
            break;
        case "weaken":
            L.forEach(function (x) {
                if (x.c) {
                    refresh();
                    x.c.bp = (x.c.bp || 0) - x.c.pw;
                    x.c.bt = (x.c.bt || 0) + (1 - x.c.th);
                    x.c.nokw = 1;
                }
            });
            break;
        case "explore":
            var tp = P.lib[P.lib.length - 1];
            if (tp) {
                if (zoneOf(tp) == "land") {
                    P.hand.push(P.lib.pop());
                }
                else if (G.src) {
                    G.src.cp = (G.src.cp || 0) + 1;
                    G.src.ct = (G.src.ct || 0) + 1;
                }
            }
            break;
        case "exile_play":
            var tc = O.lib.pop();
            if (tc) {
                tc.tmp = G.n;
                tc.anymana = 1;
                P.hand.push(tc);
            }
            break;
        case "exile_until":
            L.forEach(function (x) {
                if (x.c && G.src) {
                    x.c.hostage = G.src.id;
                    x.c.hby = pi;
                    x.c.hnc = !!e.nocast;
                    move(x.c.id, "ex");
                }
            });
            break;
        case "exile_token":
            L.forEach(function (x) {
                if (x.c) {
                    var ow = G.p[0].cre.indexOf(x.c) > -1 ? 0 : 1;
                    move(x.c.id, "ex");
                    apply(ow, { op: "token", count: 1, p: e.p, t: e.t, name: e.name }, null);
                }
            });
            break;
        case "control":
            L.forEach(function (x) {
                if (x.c) {
                    takeControl(x.c, pi, e.until == "eot");
                    if (e.untap) {
                        x.c.t = false;
                    }
                    if (e.kw) {
                        x.c.tkw = (x.c.tkw || "") + " " + String(e.kw).toLowerCase();
                    }
                    if (e.addtype) {
                        x.c.xtype = (x.c.xtype || "") + " " + e.addtype;
                    }
                }
            });
            break;
        case "reanimate":
            if (t) {
                move(t.id, "cre");
                t.since = G.n;
                t.bpw = 4;
                t.bth = 4;
                t.type += " skeleton";
                t.fin = 1;
                entered(pi, t);
                runFx(pi, t);
            }
            break;
        case "loot":
            if (Array.isArray(t)) {
                if (e.gainper) {
                    P.life += num(e.gainper) * t.length;
                }
                if (t.length) {
                    G.lastDisc = t[t.length - 1];
                }
                t.forEach(function (c) {
                    if (e.treasure && /artifact/.test(c.type || "")) {
                        mkTre(pi);
                    }
                    discardCard(pi, c);
                    if (e.ping) {
                        O.life -= num(e.ping);
                    }
                });
            }
            if (e.discardfirst) {
                draw(pi, num(e.n) || 1);
            }
            if (e.both) {
                draw(f, 1);
                if (O.hand.length) {
                    move(O.hand[Math.floor(Math.random() * O.hand.length)].id, "gy");
                }
            }
            break;
        case "modes":
        case "choose":
            if (t && t.sub) {
                if (t.sub.extra) {
                    pay(P, { cost: t.sub.extra, type: "ability" }, 1);
                }
                apply(pi, t.sub, t.t);
            }
            break;
        case "choose2":
            if (t && t.subs) {
                t.subs.forEach(function (s5) {
                    apply(pi, s5, null);
                });
            }
            break;
        case "grant":
            L.forEach(function (x) {
                if (x.c) {
                    x.c.tkw = (x.c.tkw || "") + " " + String(e.kw || "").toLowerCase();
                }
            });
            break;
        case "paylife":
            P.life -= n;
            break;
        case "mill":
            for (var m = 0; m < n && O.lib.length; m++) {
                O.gy.push(O.lib.pop());
            }
            break;
        case "put_hand":
            if (t) {
                move(t.id, zoneOf(t));
                t.since = G.n;
                entered(pi, t);
                runFx(pi, t);
            }
            break;
        case "counter":
            if (!val(e.p, pi) && !val(e.t, pi)) {
                break;
            }
            L.forEach(function (x) {
                if (x.c) {
                    var cn = ctlOf(x.c), bn = val(e.p, pi) > 0 ? statics(cn, "more_counters").length : 0, ad = val(e.p, pi) + bn;
                    x.c.cp = (x.c.cp || 0) + ad;
                    x.c.ct = (x.c.ct || 0) + val(e.t, pi) + bn;
                    if (e.kw) {
                        x.c.tkw = (x.c.tkw || "") + " " + String(e.kw).toLowerCase();
                    }
                    countersAdded(x.c, cn, ad);
                }
            });
            break;
        case "bounce":
            L.forEach(function (x) {
                if (x.c) {
                    move(x.c.id, "hand");
                }
            });
            break;
        case "tap":
            L.forEach(function (x) {
                if (x.c) {
                    x.c.t = true;
                }
            });
            break;
        case "token":
            var cnt = Math.max(0, Math.min(e.count == null ? 1 : val(e.count, pi), 80 - P.cre.length)), K = String(e.kw || e.keywords || "").toLowerCase().replace(/;/g, " ");
            if (e.kind == "treasure") {
                for (var j0 = 0; j0 < cnt; j0++) {
                    mkTre(pi, e.tapped);
                }
                break;
            }
            if (e.kind == "food") {
                for (var j1 = 0; j1 < cnt; j1++) {
                    mkFood(pi);
                }
                break;
            }
            for (var j = 0; j < cnt; j++) {
                P.cre.push({ id: ++uid, name: e.name || "Token", src: tokSrc(e), type: "creature token - " + String(e.name || "token").toLowerCase(), cost: "", pw: num(e.p), th: num(e.t), bpw: num(e.p), bth: num(e.t), kw: K, bkw: K, tok: 1, must: !!e.attack, prod: "", fx: [], known: true, since: G.n, t: !!e.attacking, own: pi, eoc: !!e.eoc, dmg: 0 });
                var nt = P.cre[P.cre.length - 1];
                if (e.attacking && G.curAtk) {
                    G.curAtk.push(nt);
                }
                entered(pi, nt);
            }
            break;
    }
}

/**
 * Runs a card's spell/ETB effects (after paying any sacrifice cost).
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 */
function runFx(pi, c) {
    G.src = c;
    var sc = (c.fx || []).filter(function (e) {
        return e.sac && !isAct(e) && (!e.when || e.when == "spell" || e.when == "etb");
    })[0];
    if (sc) {
        return chooseCard(pi, sacList(pi, sc), "Sacrifice a card as an additional cost", function (x) {
            if (!x) {
                return;
            }
            move(x.id, "gy");
            runFx2(pi, c);
        });
    }
    return runFx2(pi, c);
}

/**
 * Runs spell/ETB/chapter-1 effects sequentially.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 */
function runFx2(pi, c) {
    G.src = c;
    var w = /instant|sorcery/.test(c.type) ? "spell" : "etb", L = (c.fx || []).filter(function (e) {
        return (e.when || w) == w || (w == "etb" && e.when == "chapter" && e.ch == 1);
    }), i = 0;
    (function next() {
        if (i >= L.length) {
            checkWin();
            render();
            if (G.afterFx) {
                var af2 = G.afterFx;
                G.afterFx = null;
                af2();
            }
            return;
        }
        var e = L[i++];
        target(pi, e, function (t) {
            apply(pi, e, t);
            next();
        });
    })();
}

/**
 * Downsizes a card image to a JPEG blob for scanning.
 * @param {string} src Image data URL.
 * @returns {Promise<Blob>}
 */
/* scan cards with Claude vision */
function small(src) {
    return new Promise(function (res) {
        var i = new Image();
        i.onload = function () {
            var w = 520, cv = document.createElement("canvas");
            cv.width = w;
            cv.height = Math.round(i.height * w / i.width);
            cv.getContext("2d").drawImage(i, 0, 0, cv.width, cv.height);
            cv.toBlob(res, "image/jpeg", .85);
        };
        i.src = src;
    });
}

/**
 * Prompt sent to the Claude vision API when scanning cards without data.
 */
var PROMPT = `Read each Magic: The Gathering card image in order. For each card return an object: {"file":name given,"type":full type line,"cost":mana cost like {2}{G},"power":number from the bottom-right box (empty if not a creature),"toughness":same,"keywords":from only these: flying reach haste vigilance defender first strike deathtouch lifelink trample indestructible (separated by ;),"produces":mana letters WUBRGC for lands only,"effects":[...]}. Build effects from the rules text using ONLY these ops: {"op":"damage","n":3,"target":"any"}, {"op":"draw","n":2}, {"op":"gain","n":3}, {"op":"lose","n":2}, {"op":"destroy","target":"creature"}, {"op":"pump","p":2,"t":2,"target":"own_creature"}, {"op":"bounce","target":"creature"}, {"op":"discard","n":1}, {"op":"token","count":1,"p":1,"t":1,"name":"Soldier","kw":"haste (optional, only if the token has keywords)"}, {"op":"tap","target":"creature"}, {"op":"dig","n":6,"match":"goblin creature","maxcmc":5} (reveal top n cards of your library, put matching creatures onto the battlefield, rest to the bottom). {"op":"counter","p":1,"t":1,"target":"self"} puts a permanent +1/+1 counter; a number may also be "self:power". {"op":"tutor","match":"goblin"} searches your library for any number of matching cards, shuffles, and puts them on top. Static abilities use "when":"static": {"op":"reveal_top"} (play with the top card of your library revealed), {"op":"cast_top","match":"goblin"} (may cast matching spells from the top of the library), {"op":"copy_top","match":"goblin"} (has all activated abilities of a matching top card). Use "when":"attack" for "whenever this attacks" with self-targeting effects only, e.g. {"op":"pump","when":"attack","p":"other:goblin","t":"other:goblin","target":"self"}. target is one of: any, creature, opp_creature, own_creature, opp_player, each_opp_creature, each_creature, self. Instants and sorceries: effects happen on cast. Permanents: include only 'enters the battlefield' effects. Tap abilities ({T}: ...) are effects with "when":"tap" (add "cost":"{1}{R}" if mana is also paid; use "when":"activate" if there is no tap). A number may be "own:goblin", meaning how many creatures you control have that word in their type line ("other:goblin" excludes the card itself). Skip anything else (other triggers). Reply with ONLY a JSON array, one object per image.`;

/**
 * Reads cards with no data via the Claude vision sample API in batches of three.
 * @returns {Promise<void>}
 */
async function scan() {
    var sm;
    try {
        sm = await claude.use("sample");
    }
    catch (e) { }
    if (!sm || !(await sm.limits()).images) {
        setStatus("Card scanning isn't available here - use cards.csv instead.");
        return;
    }
    var T = deck.concat(odeck).filter(function (c) {
        return !c.known;
    }), done = 0;
    $("scan").disabled = true;
    for (var i = 0; i < T.length; i += 3) {
        var B = T.slice(i, i + 3);
        setStatus("Scanning cards " + (i + 1) + "-" + (i + B.length) + " of " + T.length + "...");
        try {
            var imgs = await Promise.all(B.map(function (c) {
                return small(c.src);
            }));
            var r = await sm.json(PROMPT + B.map(function (c, k) {
                return "\nImage " + (k + 1) + ": file name \"" + c.name + "\"";
            }).join(""), { images: imgs });
            (Array.isArray(r) ? r : []).forEach(function (o, k) {
                var c = B[k];
                if (!c || !o) {
                    return;
                }
                fin(c, { type: o.type, cost: o.cost, power: o.power, toughness: o.toughness, keywords: String(o.keywords || "").replace(/;/g, " "), produces: o.produces, effects: o.effects });
                c.known = true;
                c.scanned = true;
                done++;
            });
        }
        catch (e) {
            setStatus("Scan stopped (" + (e && e.code || "error") + "). " + done + " cards read.");
            $("scan").disabled = false;
            return;
        }
    }
    ready();
    setStatus($("stat").textContent + " | " + done + " read from the images. Press Data template to save as cards.json.");
}

/**
 * Resolves a list of effects in order (asking for targets as needed).
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Effect[]} L Effects.
 * @param {Function} [done] Optional continuation invoked when finished.
 */
/* activated abilities */
function runList(pi, L, done) {
    var i = 0;
    (function next() {
        if (i >= L.length) {
            checkWin();
            render();
            if (done) {
                done();
            }
            return;
        }
        var e = L[i++];
        target(pi, e, function (t) {
            apply(pi, e, t);
            next();
        });
    })();
}

/**
 * Whether an activated ability can currently be activated.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 * @param {Effect} e Effect descriptor ({op, when, target, n, ...}).
 * @returns {boolean}
 */
function usable(pi, c, e) {
    if (e.discard && !G.p[pi].hand.some(function (h) {
        return e.discard === true || matchType(h, e.discard);
    })) {
        return false;
    }
    if (e.exgy && !G.p[0].gy.concat(G.p[1].gy).some(function (x) {
        return /creature/.test(x.type || "");
    })) {
        return false;
    }
    if (e.tapn && G.p[pi].cre.filter(function (z) {
        return z !== c && !z.t && matchType(z, e.tapm || "");
    }).length < e.tapn) {
        return false;
    }
    if (e.loy != null && (c.used === G.n || (c.loy || 0) + num(e.loy) < 0)) {
        return false;
    }
    if (e.when == "tap") {
        if (c.t) {
            return false;
        }
        if (G.p[pi].cre.indexOf(c) > -1 && !(c.since < G.n || has(c, "haste"))) {
            return false;
        }
    }
    if (e.sac && e.sac != "self" && !sacList(pi, e, c).length) {
        return false;
    }
    return !e.cost || pay(G.p[pi], { cost: e.cost, type: "ability", xred: rp(pi, e) }, 0, e.when == "tap" ? c : null);
}

/**
 * Activates a card's ability group: pays costs, sacrifices/discards, then resolves effects.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 * @param {number} [gi] Ability group index (default 0).
 * @returns {string} Empty on success or an error message.
 */
function activate(pi, c, gi) {
    var ab = groups(pi, c)[gi || 0] || [];
    if (!ab.length) {
        return "";
    }
    var e0 = ab[0];
    if (!usable(pi, c, e0)) {
        return "Can't activate now (tapped, summoning sick, or not enough mana).";
    }
    function go(x, dc, xc) {
        if (e0.cost) {
            pay(G.p[pi], { cost: e0.cost, type: "ability", xred: rp(pi, e0) }, 1, e0.when == "tap" ? c : null);
        }
        if (e0.when == "tap") {
            c.t = true;
        }
        if (e0.loy != null) {
            c.loy = (c.loy || 0) + num(e0.loy);
            c.used = G.n;
        }
        if (x) {
            G.sacc = x;
            move(x.id, "gy");
        }
        if (dc) {
            discardCard(pi, dc);
        }
        if (xc) {
            G.exc = xc;
            move(xc.id, "ex");
        }
        if (e0.tapn) {
            G.p[pi].cre.filter(function (z) {
                return z !== c && !z.t && matchType(z, e0.tapm || "");
            }).slice(0, e0.tapn).forEach(function (z) {
                z.t = true;
            });
        }
        G.src = c;
        runList(pi, ab);
    }
    function go3(x, dc) {
        if (e0.exgy) {
            var xp = G.p[0].gy.concat(G.p[1].gy).filter(function (z) {
                return /creature/.test(z.type || "");
            });
            chooseCard(pi, xp, "Exile a creature card from a graveyard", function (z) {
                go(x, dc, z);
            });
        }
        else {
            go(x, dc, null);
        }
    }
    function go2(x) {
        if (e0.discard) {
            var hp = G.p[pi].hand.filter(function (h) {
                return e0.discard === true || matchType(h, e0.discard);
            });
            chooseCard(pi, hp, "Discard a card", function (d) {
                go3(x, d);
            });
        }
        else {
            go3(x, null);
        }
    }
    if (e0.sac == "self") {
        go2(c);
    }
    else if (e0.sac) {
        chooseCard(pi, sacList(pi, e0, c), "Sacrifice which creature?", go2);
    }
    else {
        go2(null);
    }
    return "";
}

/**
 * Whether a card's type line contains all words of a pattern.
 * @param {Card} c The card.
 * @param {string} m Space separated words.
 * @returns {boolean}
 */
function matchType(c, m) {
    return String(m || "").toLowerCase().split(" ").filter(Boolean).every(function (w) {
        if (w == "commander") {
            return !!c.cmd;
        }
        return ((c.type || "") + (c.xtype || "") + (c.xall || "")).indexOf(w) > -1;
    });
}

/**
 * Whether an effect is an activated ability.
 * @param {Effect} e Effect descriptor ({op, when, target, n, ...}).
 * @returns {boolean}
 */
function isAct(e) {
    return e.when == "tap" || e.when == "activate";
}

/**
 * All activated abilities of a card, including equipment-granted and copy_top abilities.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 * @returns {Effect[]}
 */
function abil(pi, c) {
    var a = (c.fx || []).filter(isAct);
    G.p[pi].art.forEach(function (q) {
        if (q.att === c.id) {
            (q.fx || []).forEach(function (e) {
                if (e.op == "equip" && e.gives) {
                    a = a.concat(e.gives);
                }
            });
        }
    });
    (c.fx || []).forEach(function (e) {
        if (e.when == "static" && e.op == "copy_top") {
            var L = G.p[pi].lib, t = L[L.length - 1];
            if (t && matchType(t, e.match)) {
                a = a.concat((t.fx || []).filter(isAct));
            }
        }
    });
    return a;
}

/**
 * Library cards matching a tutor effect.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Effect} e Effect descriptor ({op, when, target, n, ...}).
 * @returns {Card[]}
 */
/* library search */
function tutorPool(pi, e) {
    return G.p[pi].lib.filter(function (c) {
        return c.known && matchAny(c, e.match) && (!e.color || (c.cost || "").indexOf(e.color) > -1) && (e.maxcmc == null || cmc(c) <= num(e.maxcmc));
    });
}

/**
 * Subtypes from a type line.
 * @param {Card} c The card.
 * @returns {string[]}
 */
function types(c) {
    return String(c.type || "").split(/\s*[\u2014\u2013]\s*|\s+-\s+/).slice(1).join(" ").trim().split(/\s+/).filter(Boolean);
}

/**
 * Whether two cards share a creature type.
 * @param {Card} a First card.
 * @param {Card} b Second card.
 * @returns {boolean}
 */
function shares(a, b) {
    var t = types(b);
    return types(a).some(function (w) {
        return t.indexOf(w) > -1;
    });
}

/**
 * Generates the Treasure token image.
 * @returns {string} Data URL.
 */
function treSrc() {
    var c = document.createElement("canvas");
    c.width = 250;
    c.height = 350;
    var x = c.getContext("2d");
    x.fillStyle = "#222";
    x.fillRect(0, 0, 250, 350);
    x.fillStyle = "#d8b24a";
    x.fillRect(14, 14, 222, 322);
    x.fillStyle = "#222";
    x.textAlign = "center";
    x.font = "bold 28px sans-serif";
    x.fillText("Treasure", 125, 175);
    return c.toDataURL("image/png");
}

/**
 * Cached Treasure/Food token image (data URL).
 */
var TS = null;

/**
 * Creates a Treasure token.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {boolean} [tp] Enters tapped.
 */
function mkTre(pi, tp) {
    TS = TS || treSrc();
    G.p[pi].art.push({ id: ++uid, name: "Treasure", src: TS, type: "artifact token - treasure", cost: "", pw: 0, th: 0, bpw: 0, bth: 0, kw: "", bkw: "", prod: "WUBRG", amt: 1, fx: [], known: true, tok: 1, tre: 1, own: pi, t: !!tp, since: G.n, dmg: 0 });
}

/**
 * Whether a card can be cast at instant speed.
 * @param {Card} c The card.
 * @returns {boolean}
 */
/* v4 engine: counters, planeswalkers, sagas, scry */
function isInst(c) {
    return /instant/.test(c.type || "") || (c.kw || "").indexOf("flash") > -1;
}

/**
 * Whether a card is only a counterspell.
 * @param {Card} c The card.
 * @returns {boolean}
 */
function onlyCounter(c) {
    var f = c.fx || [];
    return f.length > 0 && f.every(function (e) {
        return e.op == "counter_spell";
    });
}

/**
 * Groups abilities by ab index.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 * @returns {Effect[][]}
 */
function groups(pi, c) {
    var a = abil(pi, c), g = {}, ks = [];
    a.forEach(function (e) {
        var k = e.ab || 0;
        if (!g[k]) {
            g[k] = [];
            ks.push(k);
        }
        g[k].push(e);
    });
    return ks.sort(function (x, y) {
        return x - y;
    }).map(function (k) {
        return g[k];
    });
}

/**
 * Like matchType but allows "a|b" alternatives.
 * @param {Card} c The card.
 * @param {string} m Pattern.
 * @returns {boolean}
 */
function matchAny(c, m) {
    m = String(m || "");
    return m.indexOf("|") > -1 ? m.split("|").some(function (w) {
        return matchType(c, w);
    }) : matchType(c, m);
}

/**
 * Creates a Food token.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 */
function mkFood(pi) {
    G.p[pi].art.push({ id: ++uid, name: "Food", src: TS || (TS = treSrc()), type: "artifact token - food", cost: "", pw: 0, th: 0, bpw: 0, bth: 0, kw: "", bkw: "", prod: "", amt: 1, fx: [{ op: "gain", n: 3, when: "tap", cost: "{2}", sac: "self" }], known: true, tok: 1, own: pi, t: false, since: G.n, dmg: 0 });
}

/**
 * Cycling ability of a card.
 * @param {Card} c The card.
 * @returns {Effect|null}
 */
function cycOf(c) {
    var e = (c.fx || []).filter(function (x) {
        return x.when == "cycling";
    })[0];
    if (e) {
        return e;
    }
    var ca = statics(0, "cycle_all")[0];
    return (ca && /creature/.test(c.type || "")) ? { cost: ca.cost || "{1}{U}" } : null;
}

/**
 * Creates a token copy.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} s Source.
 * @param {Effect} e Effect descriptor ({op, when, target, n, ...}).
 */
function mkCopy(pi, s, e) {
    var ty = String(s.type || "").split(/\s*[\u2014\u2013]\s*|\s+-\s+/).slice(1).join(" ").replace(/zombie/g, "").trim(), k = s.bkw || s.kw || "";
    var o = { id: ++uid, name: s.name, src: s.src, type: "creature token - " + (e.zombie ? "zombie " : "") + ty, cost: "", pw: e.p != null ? num(e.p) : s.bpw, th: e.t != null ? num(e.t) : s.bth, kw: k, bkw: k, prod: s.prod || "", amt: s.amt || 1, fx: JSON.parse(JSON.stringify((s.fx || []).filter(function (x) {
            return x.when != "gy_act" && x.when != "cycling" && x.when != "adventure";
        }))), known: true, tok: 1, own: pi, since: G.n, t: !!e.tapped, dmg: 0 };
    o.bpw = o.pw;
    o.bth = o.th;
    G.p[pi].cre.push(o);
    entered(pi, o);
    runFx(pi, o);
}

/**
 * Cost reduction for abilities.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Effect} e Effect descriptor ({op, when, target, n, ...}).
 * @returns {number}
 */
/* v7 engine: equipment, mana pool, any-dies, channel */
function rp(pi, e) {
    var n = e.reduce_per ? G.p[pi].cre.filter(function (x) {
        return matchType(x, e.reduce_per);
    }).length : 0;
    if (e.op == "equip" && statics(pi, "equip_free").some(function (q) {
        return G.p[pi].art.filter(function (a) {
            return /artifact/.test(a.type || "");
        }).length >= (q.min_art || 0);
    })) {
        n += 99;
    }
    return n;
}

/**
 * cands() with filters.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Effect} e Effect descriptor ({op, when, target, n, ...}).
 * @returns {Array|null}
 */
function candsF(pi, e) {
    var L = cands(pi, e);
    if (!L) {
        return L;
    }
    if (e.not) {
        L = L.filter(function (t) {
            return !t.c || !matchType(t.c, e.not);
        });
    }
    if (e.any_of) {
        L = L.filter(function (t) {
            return t.c && String(e.any_of).split("|").some(function (w) {
                return (t.c.kw || "").indexOf(w) > -1 || matchType(t.c, w);
            });
        });
    }
    if (e.tapped) {
        L = L.filter(function (t) {
            return t.c && t.c.t;
        });
    }
    if (e.color) {
        L = L.filter(function (t) {
            return t.c && (t.c.cost || "").indexOf(e.color) > -1;
        });
    }
    if (e.minmv) {
        L = L.filter(function (t) {
            return !t.c || cmc(t.c) >= num(e.minmv);
        });
    }
    return L;
}

/**
 * No valid target check.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card} c The card.
 * @returns {boolean}
 */
function noTargets(pi, c) {
    if (!/instant|sorcery/.test(c.type || "") && !isInst(c)) {
        return false;
    }
    var L = (c.fx || []).filter(function (e) {
        return (e.when || "spell") == "spell" && e.op != "counter_spell" && e.op != "uncounterable";
    });
    if (!L.length) {
        return onlyCounter(c);
    }
    var ok = false;
    L.forEach(function (e) {
        if (e.if && !(val(e.if, pi) > 0)) {
            return;
        }
        if (e.op == "choose") {
            if (e.list.some(function (s) {
                var q = candsF(pi, s);
                return (q === null || q.length) && (!s.extra || pay(G.p[pi], { cost: s.extra, type: "ability" }, 0));
            })) {
                ok = true;
            }
            return;
        }
        var q = candsF(pi, e);
        if (q === null || q.length) {
            ok = true;
        }
    });
    return !ok;
}
