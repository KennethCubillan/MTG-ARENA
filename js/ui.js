/**
 * @file ui.js
 * @description Rendering and interaction: deck import, boards, zoom, dialogs, keyboard shortcuts, hover preview, banners, sound effects and event wiring. Loaded last because it attaches DOM handlers.
 *
 * Part of MTG Arena (offline Magic: The Gathering 1v1 / Commander simulator).
 * Classic (non-ES-module) script: functions and variables are shared through the
 * global scope so the game also runs when index.html is opened from disk (file://).
 * Depends on: all other modules, index.html element ids
 */

/**
 * Which deck the next import/land picker applies to.
 * @type {string} "me" or "opp".
 */
var impFor = "me";

/**
 * Every log line of the current game as {t: text, c: css class}. The small log box
 * keeps only the last 400 lines; this array feeds the enlarged log and the export.
 * @type {Array<{t: string, c: string}>}
 */
var logLines = [];

/**
 * Last status-bar text that was written to the log (avoids repeating the same line).
 * @type {string}
 */
var lastStat = "";

/**
 * Last phase text that was written to the log (avoids repeating the same line).
 * @type {string}
 */
var lastPh = "";

/**
 * Picks the CSS class for a log line: "ll0" for headings (phases, results), "ll1" otherwise.
 * @param {string} t Log text.
 * @returns {string} CSS class name.
 */
function logClass(t) {
    return /Phase\.?$|^Battle start|^You win|^You lose|^Draw|^You: End|^Turn \d+ - |^Game over/i.test(t) ? "ll0" : "ll1";
}

/**
 * Appends a line to the game log (small box + full history + the enlarged log if open),
 * and fires sound + banner hooks for phase changes.
 * @param {string} t Log text.
 * @param {string} [cls] Optional CSS class override ("ll0", "ll1" or "ll2").
 * @returns {void}
 */
function log(t, cls) {
    sfxLog(t);
    bannerLog(t);
    var c = cls || logClass(t);
    logLines.push({ t: t, c: c });
    if (logLines.length > 5000) {
        logLines.shift();
    }
    var L = $("log");
    if (!L) {
        return;
    }
    var d = document.createElement("div");
    d.className = c;
    d.textContent = t;
    L.appendChild(d);
    while (L.children.length > 400) {
        L.removeChild(L.firstChild);
    }
    L.scrollTop = L.scrollHeight;
    if (isOn("logm")) {
        var f = $("logfull"), d2 = document.createElement("div");
        d2.className = c;
        d2.textContent = t;
        f.appendChild(d2);
        f.scrollTop = f.scrollHeight;
    }
}

/**
 * Shows a status message (what used to live in the hidden #stat bar) in the game log.
 * The hidden element is still updated. Repeated identical messages are logged once.
 * @param {string} t Status text.
 * @returns {void}
 */
function setStatus(t) {
    $("stat").textContent = t;
    if (t && t !== lastStat) {
        log("Status: " + t, "ll2");
    }
    lastStat = t;
}

/**
 * Shows the current turn/phase (what used to live in the hidden #ph bar) in the game log
 * whenever it changes. The hidden element is still updated.
 * @param {string} t Phase text, e.g. "Turn 3 - your main phase 1".
 * @returns {void}
 */
function setPhase(t) {
    $("ph").textContent = t;
    if (t !== lastPh) {
        lastPh = t;
        log(t, "ll0");
    }
}

/**
 * Clears the log (called when a new game starts), including the stored history.
 * @returns {void}
 */
function clearLog() {
    logLines = [];
    lastStat = "";
    lastPh = "";
    $("log").innerHTML = "";
    $("logfull").innerHTML = "";
}

/**
 * Opens the enlarged log dialog with the full history of the current game.
 * @returns {void}
 */
function openLogModal() {
    var f = $("logfull");
    f.innerHTML = "";
    logLines.forEach(function (l) {
        var d = document.createElement("div");
        d.className = l.c;
        d.textContent = l.t;
        f.appendChild(d);
    });
    $("logm").classList.add("on");
    f.scrollTop = f.scrollHeight;
}

/**
 * Closes the enlarged log dialog.
 * @returns {void}
 */
function closeLogModal() {
    $("logm").classList.remove("on");
}

/**
 * Downloads the whole game log as a .txt file.
 * @returns {void}
 */
function exportLog() {
    if (!logLines.length) {
        warn("The log is empty.");
        return;
    }
    var now = new Date(), p2 = function (n) { return (n < 10 ? "0" : "") + n; };
    var stamp = now.getFullYear() + p2(now.getMonth() + 1) + p2(now.getDate()) + "-" + p2(now.getHours()) + p2(now.getMinutes()) + p2(now.getSeconds());
    var text = "MTG Arena game log\nExported: " + now.toLocaleString() + "\n\n" + logLines.map(function (l) { return (l.c == "ll1" ? "  " : "") + l.t; }).join("\n") + "\n";
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    a.download = "mtg-arena-log-" + stamp + ".txt";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/**
 * Click handler for the log box: opens the enlarged log dialog.
 */
$("log").onclick = openLogModal;

/**
 * Click handler for "Export" in the enlarged log: downloads the log as a text file.
 */
$("logx").onclick = exportLog;

/**
 * Click handler for "Close" in the enlarged log.
 */
$("logc").onclick = closeLogModal;

/**
 * Click handler for the enlarged log backdrop (closes it).
 */
$("logm").onclick = function (e) {
    if (e.target == this) {
        closeLogModal();
    }
};

/**
 * Click handler for the "My Deck" button: opens the zip file picker for your deck.
 */
$("imp").onclick = function () {
    impFor = "me";
    $("file").click();
};

/**
 * Click handler for the "Opponent Deck" button: opens the zip file picker for the opponent deck.
 */
$("oimp").onclick = function () {
    impFor = "opp";
    $("file").click();
};

/**
 * Change handler for the file input: reads the zip, loads PNG cards and cards.csv/json, then opens the land picker and starts scanning if needed.
 */
$("file").onchange = function (e) {
    var f = e.target.files[0];
    if (!f) {
        return;
    }
    setStatus("Reading zip...");
    JSZip.loadAsync(f).then(function (z) {
        var pj = [], dj = [];
        z.forEach(function (p, en) {
            if (en.dir || /__MACOSX|\/\./.test(p)) {
                return;
            }
            var b = p.split("/").pop();
            if (/\.png$/i.test(p)) {
                pj.push(en.async("blob").then(function (x) {
                    var n = b.replace(/\.png$/i, "");
                    return { name: n, file: n.toLowerCase(), src: URL.createObjectURL(new Blob([x], { type: "image/png" })) };
                }));
            }
            else if (/\.(csv|json)$/i.test(p)) {
                dj.push(en.async("string").then(function (t) {
                    return parseData(t, /\.json$/i.test(p));
                }));
            }
        });
        return Promise.all([Promise.all(pj), Promise.all(dj)]);
    })
        .then(function (r) {
        var map = {};
        r[1].forEach(function (m) {
            for (var k in m) {
                map[k] = m[k];
            }
        });
        if (!r[0].length) {
            setStatus("No PNG cards found.");
            return;
        }
        var cards = r[0].map(function (c) {
            var d = map[c.file];
            c.known = !!d;
            return fin(c, d || {});
        });
        if (impFor == "opp") {
            odeck = cards;
        }
        else {
            deck = cards;
        }
        ready();
        openLands();
        if (cards.some(function (c) {
            return !c.known;
        })) {
            scan();
        }
    })
        .catch(function () {
        setStatus("Could not read that zip.");
    });
    e.target.value = "";
};

/**
 * Updates the status bar and enables/disables the buttons after a deck import or scan.
 */
function ready() {
    var u = deck.concat(odeck).filter(function (c) {
        return !c.known;
    }).length;
    setStatus("You: " + deck.length + " cards | Opponent: " + (odeck.length ? odeck.length + " cards" : "mirrors you") + (G ? " (press Restart 1v1 to apply)" : "") + (u ? " - " + u + " without data (use Data template)" : " - all cards have data"));
    $("land").disabled = $("go").disabled = $("tp").disabled = !deck.length;
    $("olnd").disabled = !odeck.length;
    $("scan").disabled = !deck.concat(odeck).some(function (c) {
        return !c.known;
    });
}

/**
 * Opens the basic-land picker (only when the deck has fewer than 100 cards).
 */
function openLands() {
    var LL = impFor == "opp" ? odeck : deck;
    if (LL.length >= 100) {
        log((impFor == "opp" ? "Opponent deck" : "Your deck") + " has " + LL.length + " cards - basic lands are only offered below 100 cards.");
        return;
    }
    $("lt").textContent = "Add basic lands - " + (impFor == "opp" ? "opponent deck" : "your deck");
    var r = $("rows");
    r.innerHTML = "";
    LANDS.forEach(function (n) {
        var d = document.createElement("div");
        d.className = "row";
        d.innerHTML = '<label><input type="checkbox" data-n="' + n + '"> ' + n + '</label><input type="number" min="1" max="99" value="4" data-q="' + n + '">';
        r.appendChild(d);
    });
    $("modal").classList.add("on");
}

/**
 * Click handler for "My lands".
 */
$("land").onclick = function () {
    impFor = "me";
    openLands();
};

/**
 * Click handler for "Opp lands".
 */
$("olnd").onclick = function () {
    impFor = "opp";
    openLands();
};

/**
 * Click handler for the land picker "Skip" button.
 */
$("cancel").onclick = function () {
    $("modal").classList.remove("on");
};

/**
 * Click handler for the land picker "Add to deck" button.
 */
$("ok").onclick = function () {
    LANDS.forEach(function (n) {
        if (!document.querySelector('[data-n="' + n + '"]').checked) {
            return;
        }
        var q = num(document.querySelector('[data-q="' + n + '"]').value);
        for (var i = 0; i < q; i++) {
            (impFor == "opp" ? odeck : deck).push(fin({ name: n, src: landSrc(n), known: true }, { type: "basic land" }));
        }
    });
    $("modal").classList.remove("on");
    ready();
};

/**
 * Click handler for "Data template": shows cards.json (after a scan) or a blank CSV template.
 */
$("tp").onclick = function () {
    var sc = deck.concat(odeck).filter(function (c) {
        return c.scanned;
    });
    if (sc.length) {
        $("tt").value = JSON.stringify(sc.map(function (c) {
            return { file: c.name, type: c.type, cost: c.cost, power: c.pw, toughness: c.th, keywords: c.kw, produces: c.prod, effects: c.fx };
        }), null, 1);
        $("tpm").classList.add("on");
        return;
    }
    var s = "file,type,cost,power,toughness,keywords,produces\n";
    deck.forEach(function (c) {
        if (!c.known && LANDS.indexOf(c.name) < 0) {
            s += '"' + c.name.replace(/"/g, '""') + '",,,,,,\n';
        }
    });
    $("tt").value = s;
    $("tpm").classList.add("on");
};

/**
 * Click handler for "Confirm blocks": resolves combat with the chosen blockers.
 */
$("bok").onclick = function () {
    var blk = {};
    Object.keys(BS).forEach(function (k) {
        var f = find(+BS[k]);
        if (f) {
            blk[k] = f.c;
        }
    });
    $("blk").classList.remove("on");
    pause("Blockers declared", function () {
        combat(1, G.pend.filter(alive), blk);
        endCombat(1);
        if (!G.over) {
            oppM2();
        }
        else {
            render();
        }
    });
};

/**
 * Click handler for "End turn": checks hand size, runs end-step triggers and starts the opponent turn.
 */
$("end").onclick = function () {
    if (!G || G.over || G.turn || G.ph == "atk") {
        return;
    }
    if (G.p[0].hand.length > maxHand(0)) {
        warn("Discard down to " + maxHand(0) + " cards first: tap a card in your hand, then choose To Graveyard.");
        return;
    }
    log("You: End of turn.");
    endStep(0, function () {
        aiInstants("end", function () {
            checkWin();
            if (G.over) {
                return render();
            }
            oppTurn();
        });
    });
};

/**
 * Click handler for the Combat button: enters declare-attackers, then confirms the attack and resolves combat.
 */
$("cmb").onclick = function () {
    if (!G || G.over || G.turn) {
        return;
    }
    if (G.ph == "main") {
        G.ph = "atk";
        G.sel = [];
        $("atkall").style.display = "";
        $("atkall").disabled = false;
        log("Combat Phase.");
        combatTriggers(0);
        G.p[0].cre.forEach(function (c) {
            if (c.must && canAtk(c)) {
                G.sel.push(c);
            }
        });
        log("Double-click a creature to attack with it (or tap it > Attack with this), then press Confirm attack.");
    }
    else if (G.ph == "atk") {
        $("atkall").style.display = "none";
        $("atkall").disabled = true;
        var a = G.sel.filter(function (c) {
            return canAtk(c);
        });
        G.p[0].cre.forEach(function (c) {
            if (c.must && canAtk(c) && a.indexOf(c) < 0) {
                a.push(c);
            }
        });
        G.sel = [];
        a = payAttackTax(0, a);
        var fin2 = function () {
            G.ph = "main2";
            log("You: Main Phase 2.");
            G.p[0].cre.forEach(function (c) {
                c.must = false;
            });
            endCombat(0);
            render();
        };
        $("atkall").onclick = function () {
            if (!G || G.over || G.turn || G.ph != "atk") {
                return;
            }
            var all = G.p[0].cre.filter(function (c) {
                return canAtk(c);
            });
            G.p[0].cre.forEach(function (c) {
                if (c.must && canAtk(c) && all.indexOf(c) < 0) {
                    all.push(c);
                }
            });
            if (!all.length) {
                warn("No creatures can attack.");
                return;
            }
            G.sel = all;
            $("atkall").style.display = "none";
            $("atkall").disabled = true;
            render();
        };
        G.ph = "atkres";
        if (a.length) {
            attackTriggers(0, a, function () {
                aiInstants("atk", function () {
                    a = a.filter(alive);
                    combat(0, a, aiBlocks(a));
                    log("Combat resolved.");
                    fin2();
                });
            });
        }
        else {
            fin2();
        }
    }
    render();
};

/**
 * Builds HTML for a card image with tapped/selected state and a P/T or loyalty badge.
 * @param {Card} c The card.
 * @param {string} z Zone key.
 * @returns {string} HTML.
 */
/* render */
function img(c, z) {
    var b = z == "cre" ? '<i>' + c.pw + '/' + (c.th - (c.dmg || 0)) + '</i>' : (c.loy != null ? '<i>' + c.loy + '</i>' : '');
    return '<span class="w' + (c.t ? " t" : "") + (G.sel.indexOf(c) > -1 ? " sel" + (has(c, "vigilance") ? "" : " t") : "") + '"><img data-id="' + c.id + '" src="' + c.src + '" alt="' + c.name + '">' + b + '</span>';
}

/**
 * Builds HTML for the top card of a pile (graveyard/exile) with a count.
 * @param {Array<Card>} a Cards in the pile.
 * @returns {string} HTML.
 */
function pile(a) {
    return a.length ? '<img data-id="' + a[a.length - 1].id + '" src="' + a[a.length - 1].src + '"><b>' + a.length + '</b>' : '';
}

/**
 * Display labels for battlefield zones.
 */
var ZN = { art: "Artifacts / Ench.", cre: "Creatures", land: "Land", gy: "Graveyard", ex: "Exile" };

/**
 * Builds the small coloured circles shown at the upper-left of a land zone.
 * Each circle shows how many untapped mana sources (lands, mana rocks, floating mana)
 * can still produce that colour: W white (Plains), U blue (Island), B black (Swamp),
 * R red (Mountain), G green (Forest), C colourless (Wastes). Colours the player's
 * permanents can never make are hidden; colours with nothing left are dimmed.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @returns {string} HTML.
 */
function manaBadges(pi) {
    var p = G.p[pi], left = {}, seen = {}, pool = (G.pool && G.pool[pi]) || {};
    function add(letters, n, live) {
        (String(letters).match(/[WUBRGC]/g) || []).forEach(function (L) {
            seen[L] = 1;
            if (live) {
                left[L] = (left[L] || 0) + n;
            }
        });
    }
    p.land.concat(p.art, p.cre).forEach(function (x) {
        if (!x.prod && !x.dynp) {
            return;
        }
        var letters = pr(x, p);
        add(letters, amtOf(x, p), !x.t && canMana(x));
    });
    Object.keys(pool).forEach(function (L) {
        if (pool[L] > 0) {
            add(L, pool[L], true);
        }
    });
    var NAME = { W: "White (Plains)", U: "Blue (Island)", B: "Black (Swamp)", R: "Red (Mountain)", G: "Green (Forest)", C: "Colourless (Wastes)" };
    var h = "";
    ["W", "U", "B", "R", "G", "C"].forEach(function (L) {
        if (seen[L]) {
            var n = left[L] || 0;
            h += '<i class="m' + L + (n ? "" : " m0") + '" title="' + NAME[L] + ' mana available: ' + n + '">' + n + '</i>';
        }
    });
    return h ? '<div class="mana">' + h + '</div>' : "";
}

/**
 * Builds the HTML for one player's board, piles, life, command zone, library and hand.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @returns {string} HTML.
 */
function board(pi) {
    var p = G.p[pi], h = "", cc = p.cmdCard;
    ["art", "cre", "land"].forEach(function (z) {
        h += '<div class="z ' + z + '">' + (z == "land" ? manaBadges(pi) : "") + p[z].map(function (c) {
            return img(c, z);
        }).join("") + '<b>' + ZN[z] + '</b></div>';
    });
    ["ex", "gy"].forEach(function (z) {
        h += '<div class="z pile ' + z + '" data-pile="' + pi + ',' + z + '" style="cursor:pointer">' + pile(p[z]) + '<b>' + (p[z].length ? "" : ZN[z]) + '</b></div>';
    });
    h += '<div class="z life"><span>Life</span><em>' + p.life + '</em><div><button class="s" data-l="' + pi + ',-1">-1</button><button class="s" data-l="' + pi + ',1">+1</button></div><small style="color:var(--mu);font-size:9px">CMD dmg: ' + G.cmdDmg[1 - pi][pi] + '</small></div>';
    h += '<div class="z cmd">' + (p.cmd || []).map(function (c) {
        return img(c, "");
    }).join("") + '<span class="tax">TAX +' + commanderTax(cc) + '</span><b>Commander</b></div>';
    var tp = p.lib[p.lib.length - 1], rv = tp && statics(pi, "reveal_top").length;
    h += '<div class="z lib">' + (rv ? '<img data-id="' + tp.id + '" src="' + tp.src + '" style="width:100%">' : 'Library<br>') + '<b style="position:static;font-size:16px;color:#fff">' + p.lib.length + '</b></div>';
    h += '<div class="z hnd">' + (pi == 0 ? p.hand.map(function (c) {
        return img(c, "");
    }).join("") : p.hand.map(function () {
        return '<div class="back"></div>';
    }).join("")) + '<b>On Hand</b></div>';
    return h;
}

/**
 * Re-renders both boards and the status/phase indicators and button states.
 */
function render() {
    hovHide();
    if (!G) {
        return;
    }
    refresh();
    if (PV && isOn("pilem")) {
        viewPile(PV.pi, PV.z);
    }
    $("b0").innerHTML = board(0);
    $("b1").innerHTML = board(1);
    var m = { main: "your main phase 1", atk: "declare attackers", main2: "your main phase 2", opp: "opponent's turn", blk: "declare blockers", hold: "opponent's turn - you may cast an instant", atkres: "combat" };
    setPhase(G.over ? "Game over" : "Turn " + G.n + " - " + m[G.ph]);
    var my = !G.over && G.turn == 0;
    $("cmb").disabled = !(my && (G.ph == "main" || G.ph == "atk"));
    $("cmb").textContent = G.ph == "atk" ? "Confirm attack (Space)" : "Combat (C)";
    $("end").disabled = !(my && (G.ph == "main" || G.ph == "main2"));
}

/**
 * Document click handler.
 */
document.addEventListener("click", function (e) {
    if (!G) {
        return;
    }
    var t = e.target, l = t.getAttribute && t.getAttribute("data-l");
    if (l) {
        var a = l.split(",");
        G.p[+a[0]].life += +a[1];
        checkWin();
        render();
        return;
    }
    var pl = t.closest && t.closest("[data-pile]");
    if (pl && !(t.closest("#pilem"))) {
        var pa = pl.getAttribute("data-pile").split(",");
        viewPile(+pa[0], pa[1]);
        return;
    }
    if (t.tagName == "IMG" && t.dataset.id) {
        var id = +t.dataset.id;
        clearTimeout(zt);
        zt = setTimeout(function () {
            zoom(id);
        }, 230);
    }
});

/**
 * Pending single-click timer (distinguishes click from double-click).
 */
var zt;

/**
 * Opens the card zoom dialog with context actions (cast, attack, activate, tap, move zones...).
 * @param {number} id Unique card id.
 */
/* zoom */
function zoom(id) {
    hovHide();
    var f = find(id);
    if (!f) {
        return;
    }
    var c = f.c;
    $("zi").src = c.src;
    $("zi").style.display = "block";
    $("zi").style.background = "transparent";
    $("zi").style.maxWidth = "100%";
    var zp = $("zpt");
    if (f.z == "cre") {
        zp.textContent = c.pw + "/" + (c.th - (c.dmg || 0));
        zp.style.display = "flex";
    }
    else {
        zp.style.display = "none";
    }
    $("zn").textContent = c.name;
    $("zd").textContent = (f.pi ? "Opponent " : "") + f.z + " | " + (c.known ? (c.type || "?") + (c.cost ? " | " + c.cost : "") + (zoneOf(c) == "cre" ? " | " + c.pw + "/" + c.th : "") + (c.kw ? " | " + c.kw : "") + (c.fx && c.fx.length ? " | effects: " + c.fx.map(function (e) {
        return e.op + (e.n != null ? " " + e.n : "");
    }).join(", ") : "") : "no data");
    var a = $("za");
    a.innerHTML = "";
    function B(t, fn, s) {
        var b = document.createElement("button");
        b.textContent = t;
        if (s) {
            b.className = "s";
        }
        b.onclick = function () {
            fn();
            $("zoom").classList.remove("on");
            render();
        };
        a.appendChild(b);
    }
    var my = f.pi == 0 && !G.over && G.turn == 0, mainOk = G.ph == "main" || G.ph == "main2";
    if (my) {
        if (f.z == "hand") {
            if (c.known) {
                B("Cast / Play", function () {
                    if (!(mainOk || (isInst(c) && G.ph == "atk"))) {
                        warn("You can only play that in your main phases (instants also during combat or the opponent's turn).");
                    }
                    else {
                        castUI(c, "Played");
                    }
                });
            }
            else {
                B("Play as Creature (1/1)", function () {
                    c.type = "creature";
                    c.pw = c.th = c.bpw = c.bth = 1;
                    c.known = true;
                    cast(0, c, "cre");
                });
                B("Play as Artifact/Ench.", function () {
                    cast(0, c, "art");
                });
                B("Play as Land", function () {
                    c.prod = "C";
                    cast(0, c, "land");
                });
            }
        }
        else if (f.z == "cmd") {
            if (mainOk && c.known) {
                B("Cast Commander" + (c.casts ? " (+" + commanderTax(c) + " tax)" : ""), function () {
                    castUI(c, "Cast Commander");
                });
            }
        }
        else if (f.z == "cre" && G.ph == "atk" && canAtk(c)) {
            var on = G.sel.indexOf(c) > -1;
            B(on ? "Remove from attack" : "Attack with this", function () {
                if (on) {
                    G.sel.splice(G.sel.indexOf(c), 1);
                }
                else {
                    G.sel.push(c);
                }
            });
        }
        if (f.z == "lib" && G.p[0].lib[G.p[0].lib.length - 1] === c && canTop(0, c) && mainOk) {
            B("Cast from library top", function () {
                castUI(c, "Cast");
            });
        }
        if ((f.z == "cre" || f.z == "art" || f.z == "land") && mainOk) {
            groups(0, c).forEach(function (g, gi) {
                var a0 = g[0];
                B("Activate" + (a0.loy != null ? " (" + (a0.loy > 0 ? "+" : "") + a0.loy + ")" : a0.when == "tap" ? " (tap)" : "") + (a0.cost ? " " + a0.cost : "") + (a0.sac ? " (sacrifice)" : ""), function () {
                    var m = activate(0, c, gi);
                    if (m) {
                        warn(m);
                    }
                });
            });
        }
        if (f.z == "art" || f.z == "land") {
            B(c.t ? "Untap" : "Tap", function () {
                c.t = !c.t;
            }, 1);
        }
        if (f.z != "hand" && f.z != "gy" && f.z != "ex" && f.z != "cmd") {
            B("Back to hand", function () {
                move(id, "hand");
            }, 1);
        }
        if (f.z == "gy" || f.z == "ex") {
            B("Return to hand", function () {
                move(id, "hand");
            }, 1);
            if (G.p[0].cmdCard === c) {
                B("Cast Commander" + (c.casts ? " (+{" + commanderTax(c) + "} tax)" : ""), function () {
                    if (!(mainOk || isInst(c))) {
                        warn("You can only cast your Commander in your main phases.");
                    }
                    else {
                        recastCommander(c);
                    }
                    render();
                });
            }
        }
        if (f.z != "gy" && f.z != "cmd") {
            B("To Graveyard", function () {
                move(id, "gy");
            }, 1);
        }
        if (f.z != "ex" && f.z != "cmd") {
            B("Exile", function () {
                move(id, "ex");
            }, 1);
        }
    }
    if (f.pi == 0 && !G.over && G.turn == 0 && mainOk && (f.z == "gy" || f.z == "ex") && ((c.fx || []).some(function (e) {
        return e.op == "cast_zone" && (!e.req || G.p[0].cre.some(function (x) {
            return matchType(x, e.req);
        }));
    }) || (f.z == "gy" && G.gycast && G.gycast[0] === G.n && /zombie/.test(c.type || "") && /creature/.test(c.type || "")))) {
        B("Cast from " + (f.z == "gy" ? "graveyard" : "exile"), function () {
            castUI(c, "Cast");
        });
    }
    if (f.pi == 1 && !G.over && (f.z == "gy" || f.z == "ex") && G.p[1].cmdCard === c) {
        var oppMain = G.ph == "opp" || G.ph == "opp2";
        B("Cast Commander" + (c.casts ? " (+{" + commanderTax(c) + "} tax)" : ""), function () {
            if (!(oppMain || isInst(c))) {
                warn("You can only cast your Commander in your main phases.");
            }
            else {
                recastCommander(c);
            }
            render();
        });
    }
    if (!G.over && G.turn == 0 && mainOk && f.z == "ex" && c.hostage != null && c.hby == 0 && !c.hnc) {
        B("Cast (any mana type)", function () {
            c.anymana = 1;
            castUI(c, "Cast");
        });
    }
    if (f.pi == 0 && !G.over && f.z == "hand" && c.known && (G.turn == 0 || G.hold)) {
        var cy = cycOf(c);
        if (cy) {
            B("Cycle " + cy.cost, function () {
                cycle(0, c, cy);
            });
        }
        var ha = (c.fx || []).filter(function (e) {
            return e.when == "hand_act";
        });
        if (ha.length) {
            B("Channel " + ha[0].cost, function () {
                handAct(c, ha);
            }, 1);
        }
        var av = (c.fx || []).filter(function (e) {
            return e.when == "adventure";
        });
        if (av.length) {
            B("Cast " + (av[0].label || "adventure") + " " + av[0].cost, function () {
                castAdv(c, av);
            }, 1);
        }
    }
    if (f.pi == 0 && !G.over && G.turn == 0 && mainOk && f.z == "gy") {
        var ga = (c.fx || []).filter(function (e) {
            return e.when == "gy_act";
        });
        if (ga.length && (!ga[0].req || val(ga[0].req, 0) > 0)) {
            B("Activate from graveyard " + (ga[0].cost || ""), function () {
                gyAct(c, ga);
            });
        }
    }
    if (f.pi == 0 && !G.over && G.turn == 0 && mainOk && f.z == "ex" && c.adv) {
        B("Cast creature from exile", function () {
            castUI(c, "Cast");
        });
    }
    if (f.pi == 0 && !G.over && G.hold && f.z == "hand" && c.known && isInst(c)) {
        B("Cast instant", function () {
            castUI(c, "Cast", function () {
                if (G.hold) {
                    showHold();
                }
            });
        });
    }
    if (f.pi == 1 && f.z == "cmd" && !G.over) {
        var oppMain = G.ph == "opp" || G.ph == "opp2";
        if (G.turn == 1 && canAtk(c)) {
            var on = G.sel.indexOf(c) > -1;
            B(on ? "Remove from attack" : "Attack with this", function () {
                if (on) {
                    G.sel.splice(G.sel.indexOf(c), 1);
                }
                else {
                    G.sel.push(c);
                }
            });
        }
        if (oppMain) {
            groups(1, c).forEach(function (g, gi) {
                var a0 = g[0];
                B("Activate" + (a0.loy != null ? " (" + (a0.loy > 0 ? "+" : "") + a0.loy + ")" : a0.when == "tap" ? " (tap)" : "") + (a0.cost ? " " + a0.cost : "") + (a0.sac ? " (sacrifice)" : ""), function () {
                    var m = activate(1, c, gi);
                    if (m) {
                        warn(m);
                    }
                });
            });
        }
    }
    B("Close", function () { }, 1);
    $("zoom").classList.add("on");
}

/**
 * Click handler for the zoom dialog backdrop (closes it).
 */
$("zoom").onclick = function (e) {
    if (e.target == this) {
        this.classList.remove("on");
    }
};

/**
 * Click handler for "Scan cards".
 */
$("scan").onclick = scan;

/**
 * Dialog to pick and order library cards for a tutor effect.
 * @param {Effect} e Effect descriptor ({op, when, target, n, ...}).
 * @param {Function} cb Continuation invoked with the result.
 */
function tutorUI(e, cb) {
    var L = tutorPool(0, e), sel = [];
    if (!L.length) {
        log("No matching cards in your library.");
        return cb([]);
    }
    var b = $("tgb"), g = document.createElement("div"), ts = document.createElement("div"), ok = document.createElement("button");
    b.innerHTML = "";
    $("tg").querySelector("h3").textContent = "Search your library";
    g.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;max-height:50vh;overflow:auto";
    ts.className = "st";
    ts.textContent = "Tap cards in the order you want them on top (#1 = top). Tap again to remove.";
    function paint() {
        g.innerHTML = "";
        L.forEach(function (c) {
            var i = sel.indexOf(c), w = document.createElement("span");
            w.className = "w" + (i > -1 ? " sel" : "");
            w.innerHTML = '<img data-hovsrc="' + c.src + '" src="' + c.src + '" style="width:64px;border-radius:4px">' + (i > -1 ? "<i>#" + (i + 1) + "</i>" : "");
            w.onclick = function () {
                var k = sel.indexOf(c);
                if (k > -1) {
                    sel.splice(k, 1);
                }
                else if (!e.max || sel.length < e.max) {
                    sel.push(c);
                }
                paint();
            };
            g.appendChild(w);
        });
    }
    paint();
    ok.textContent = "Confirm";
    ok.onclick = function () {
        $("tg").classList.remove("on");
        cb(sel);
    };
    b.appendChild(ts);
    b.appendChild(g);
    b.appendChild(ok);
    $("tg").classList.add("on");
}

/**
 * Click handler for "Continue" while holding priority.
 */
$("cont").onclick = function () {
    $("holdm").classList.remove("on");
    if (G && G.resume) {
        var r = G.resume;
        G.resume = null;
        r();
    }
};

/**
 * Document double-click handler: toggles attackers during declare-attackers, otherwise opens zoom.
 */
document.addEventListener("dblclick", function (e) {
    if (!G) {
        return;
    }
    var t = e.target;
    if (!(t.tagName == "IMG" && t.dataset.id)) {
        return;
    }
    if (t.closest && t.closest("[data-pile]") && !t.closest("#pilem")) {
        return;
    }
    clearTimeout(zt);
    var id = +t.dataset.id, f = find(id);
    if (f && f.pi == 0 && (f.z == "hand" || f.z == "cmd") && f.c.known && !G.over && G.turn == 0 && !anyModal()) {
        var okPhase = G.ph == "main" || G.ph == "main2" || (f.z == "hand" && isInst(f.c) && G.ph == "atk");
        if (!okPhase) {
            warn("You can only play that in your main phases (instants also during combat).");
        }
        else {
            castUI(f.c, f.z == "cmd" ? "Cast Commander" : "Played");
        }
        return;
    }
    if (f && f.pi == 0 && f.z == "cre" && G.ph == "atk" && G.turn == 0 && !G.over && canAtk(f.c)) {
        var i = G.sel.indexOf(f.c);
        if (i > -1) {
            G.sel.splice(i, 1);
        }
        else {
            G.sel.push(f.c);
        }
        render();
    }
    else if (f && f.pi == 0 && f.z == "cre" && G.ph == "atk" && G.turn == 0 && !G.over) {
        warn(atkWhy(f.c));
    }
    else if (f) {
        zoom(id);
    }
});

/**
 * Asks the player to choose a card (dialog); AI picks automatically.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {Card[]} L Choices.
 * @param {string} title Dialog title.
 * @param {Function} cb Continuation invoked with the result.
 * @param {boolean} [best] AI picks the strongest instead of the weakest.
 */
function chooseCard(pi, L, title, cb, best) {
    if (pi == 1 || !L.length) {
        var s = L.slice().sort(function (a, b) {
            return (a.pw + a.th) - (b.pw + b.th);
        });
        return cb(best ? s[s.length - 1] : s[0]);
    }
    var b = $("tgb");
    b.innerHTML = "";
    $("tg").querySelector("h3").textContent = title;
    var g = document.createElement("div");
    g.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;max-height:60vh;overflow:auto";
    L.forEach(function (x) {
        var w = document.createElement("span");
        w.className = "w";
        w.style.cursor = "pointer";
        w.title = x.name;
        var pt = (/creature/.test(x.type || "") && x.bpw != null) ? "<i>" + x.pw + "/" + (x.th - (x.dmg || 0)) + "</i>" : "";
        w.innerHTML = '<img data-hovsrc="' + x.src + '" src="' + x.src + '" style="width:82px;border-radius:5px">' + pt;
        w.onclick = function () {
            $("tg").classList.remove("on");
            cb(x);
        };
        g.appendChild(w);
    });
    b.appendChild(g);
    $("tg").classList.add("on");
}

/**
 * Shows the game-over dialog.
 */
function showEnd() {
    var d = G.dead, lose = d[0] && !d[1], draw = d[0] && d[1], why = (G.p[0].life <= 0 || G.p[1].life <= 0) ? "" : " (a library ran out of cards)";
    $("et").textContent = draw ? "Draw!" : lose ? "You lose!" : "You win!";
    $("et").style.color = draw ? "" : lose ? "#c0392b" : "#27ae60";
    $("es").textContent = "Turn " + G.n + " - You: " + G.p[0].life + " life, Opponent: " + G.p[1].life + " life" + why;
    $("endm").classList.add("on");
}

/**
 * Click handler for "Play again".
 */
$("ea").onclick = function () {
    $("endm").classList.remove("on");
    ["imp", "oimp", "land", "olnd", "scan", "tp"].forEach(function (id) {
        var b = $(id);
        if (b) {
            b.style.display = "";
        }
    });
    askLife();
};

/**
 * Click handler for "Close" on the end-of-game dialog.
 */
$("ec").onclick = function () {
    $("endm").classList.remove("on");
    ["imp", "oimp", "land", "olnd", "scan", "tp"].forEach(function (id) {
        var b = $(id);
        if (b) {
            b.style.display = "";
        }
    });
};

/**
 * Binary choice dialog.
 * @param {string} q Question.
 * @param {string} a First label.
 * @param {string} b Second label.
 * @param {Function} cb Continuation invoked with the result.
 */
function askYN(q, a, b, cb) {
    var el = $("tgb");
    el.innerHTML = "";
    $("tg").querySelector("h3").textContent = q;
    [[a, true], [b, false]].forEach(function (p) {
        var x = document.createElement("button");
        x.className = "s";
        x.textContent = p[0];
        x.onclick = function () {
            $("tg").classList.remove("on");
            cb(p[1]);
        };
        el.appendChild(x);
    });
    $("tg").classList.add("on");
}

/**
 * Scry dialog.
 * @param {number} n Cards.
 * @param {Function} cb Continuation invoked with the result.
 */
function scryUI(n, cb) {
    var L = G.p[0].lib.slice(-n).reverse(), sel = [];
    if (!L.length) {
        return cb([]);
    }
    var b = $("tgb"), g = document.createElement("div"), ts = document.createElement("div"), ok = document.createElement("button");
    b.innerHTML = "";
    $("tg").querySelector("h3").textContent = "Scry " + n;
    g.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;max-height:50vh;overflow:auto";
    ts.className = "st";
    ts.textContent = "Tap cards to put them on the bottom. The rest stay on top in this order (left = top).";
    function paint() {
        g.innerHTML = "";
        L.forEach(function (c) {
            var i = sel.indexOf(c), w = document.createElement("span");
            w.className = "w" + (i > -1 ? " sel" : "");
            w.innerHTML = '<img data-hovsrc="' + c.src + '" src="' + c.src + '" style="width:64px;border-radius:4px">' + (i > -1 ? "<i>bottom</i>" : "");
            w.onclick = function () {
                var k = sel.indexOf(c);
                if (k > -1) {
                    sel.splice(k, 1);
                }
                else {
                    sel.push(c);
                }
                paint();
            };
            g.appendChild(w);
        });
    }
    paint();
    ok.textContent = "Confirm";
    ok.onclick = function () {
        $("tg").classList.remove("on");
        cb(sel);
    };
    b.appendChild(ts);
    b.appendChild(g);
    b.appendChild(ok);
    $("tg").classList.add("on");
}

/**
 * Human cast flow with instant response and effects.
 * @param {Card} c The card.
 * @param {string} verb Log verb.
 * @param {Function} [after] Continuation.
 */
function castUI(c, verb, after) {
    castSpell(0, c, function (m, ct) {
        if (m) {
            warn(m);
        }
        else {
            log(ct ? c.name + " was countered." : verb + " " + c.name + ".");
        }
        if (!m && !ct) {
            aiInstants("any", function () {
                if (after) {
                    G.afterFx = after;
                }
                runFx(0, c);
                render();
            });
        }
        else {
            if (after) {
                after();
            }
            render();
        }
    });
}

/**
 * Last starting life total entered by the player.
 */
var lastLife = 40;

/**
 * Opens starting-life dialog.
 */
function askLife() {
    $("endm").classList.remove("on");
    $("lifein").value = lastLife;
    $("lifem").classList.add("on");
    setTimeout(function () {
        $("lifein").focus();
        $("lifein").select();
    }, 50);
}

/**
 * Click handler for "Start 1v1": asks for starting life.
 */
$("go").onclick = askLife;

/**
 * Preset starting life 20.
 */
$("l20").onclick = function () {
    $("lifein").value = 20;
};

/**
 * Preset starting life 40.
 */
$("l40").onclick = function () {
    $("lifein").value = 40;
};

/**
 * Starts the game with the entered life total.
 */
$("lifeok").onclick = function () {
    var v = Math.max(1, Math.min(999, num($("lifein").value) || 20));
    lastLife = v;
    startGame(v);
};

/**
 * Cancels the starting-life dialog.
 */
$("lifecancel").onclick = function () {
    $("lifem").classList.remove("on");
    if (G && G.over) {
        $("endm").classList.add("on");
    }
};

/**
 * Enter key starts the game.
 */
$("lifein").onkeydown = function (e) {
    if (e.key == "Enter") {
        $("lifeok").onclick();
    }
};

/**
 * Sound state: enabled flag, Web Audio context, master gain and noise buffer.
 */
/* sound effects (synthesized with Web Audio, no audio files) */
var SND = {
    on: true,
    ctx: null,
    m: null,
    nz: null,
    first: false
};

/**
 * Restores the saved sound preference from localStorage (defaults to on).
 */
try {
    SND.on = localStorage.getItem("mtgsnd") !== "0";
}
catch (e) { }

/**
 * Lazily creates the Web Audio context.
 * @returns {AudioContext|null}
 */
function actx() {
    try {
        if (!SND.ctx) {
            var C = window.AudioContext || window.webkitAudioContext;
            SND.ctx = new C();
            SND.m = SND.ctx.createGain();
            SND.m.gain.value = .55;
            SND.m.connect(SND.ctx.destination);
            var b = SND.ctx.createBuffer(1, SND.ctx.sampleRate, SND.ctx.sampleRate), d = b.getChannelData(0);
            for (var i = 0; i < d.length; i++) {
                d[i] = Math.random() * 2 - 1;
            }
            SND.nz = b;
        }
        if (SND.ctx.state == "suspended") {
            SND.ctx.resume();
        }
        return SND.ctx;
    }
    catch (e) {
        return null;
    }
}

/**
 * Creates a low-pass filter to master.
 * @param {AudioContext} c Context.
 * @param {number} f Cutoff Hz.
 * @returns {BiquadFilterNode}
 */
function lp(c, f) {
    var b = c.createBiquadFilter();
    b.type = "lowpass";
    b.frequency.value = f;
    b.connect(SND.m);
    return b;
}

/**
 * Plays an enveloped tone.
 * @param {AudioContext} c Context.
 * @param {string} type Waveform.
 * @param {number} f0 Start Hz.
 * @param {number} f1 End Hz or 0.
 * @param {number} t Start time.
 * @param {number} a Attack.
 * @param {number} d Decay.
 * @param {number} pk Peak gain.
 * @param {AudioNode} [dest] Destination.
 */
function tn(c, type, f0, f1, t, a, d, pk, dest) {
    var o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1) {
        o.frequency.exponentialRampToValueAtTime(f1, t + a + d);
    }
    g.gain.setValueAtTime(.0001, t);
    g.gain.exponentialRampToValueAtTime(pk, t + a);
    g.gain.exponentialRampToValueAtTime(.0001, t + a + d);
    o.connect(g);
    g.connect(dest || SND.m);
    o.start(t);
    o.stop(t + a + d + .05);
}

/**
 * Plays filtered noise burst.
 * @param {AudioContext} c Context.
 * @param {number} t Start.
 * @param {number} d Duration.
 * @param {number} pk Peak gain.
 * @param {number} f Frequency.
 * @param {number} q Q.
 * @param {string} [type] Filter type.
 */
function nzb(c, t, d, pk, f, q, type) {
    var s = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain();
    s.buffer = SND.nz;
    fl.type = type || "bandpass";
    fl.frequency.value = f;
    fl.Q.value = q || 1;
    g.gain.setValueAtTime(pk, t);
    g.gain.exponentialRampToValueAtTime(.0001, t + d);
    s.connect(fl);
    fl.connect(g);
    g.connect(SND.m);
    s.start(t);
    s.stop(t + d + .05);
}

/**
 * Synthesizes a vocal shout.
 * @param {AudioContext} c Context.
 * @param {number} t Start.
 * @param {number} f0 Start Hz.
 * @param {number} f1 End Hz.
 * @param {number[]} fm Formants.
 * @param {number} dur Duration.
 * @param {number} pk Gain.
 * @param {number} breath Breath noise gain.
 */
function shout(c, t, f0, f1, fm, dur, pk, breath) {
    var o = c.createOscillator(), g = c.createGain();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(.0001, t);
    g.gain.exponentialRampToValueAtTime(pk, t + .03);
    g.gain.setValueAtTime(pk, t + dur * .55);
    g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    fm.forEach(function (f) {
        var b = c.createBiquadFilter();
        b.type = "bandpass";
        b.frequency.value = f;
        b.Q.value = 7;
        o.connect(b);
        b.connect(g);
    });
    g.connect(SND.m);
    o.start(t);
    o.stop(t + dur + .05);
    if (breath) {
        nzb(c, t, dur * .6, breath, 2500, .8);
    }
}

/**
 * Plays a named sound effect.
 * @param {string} n "click", "intro", "main" or "combat".
 * @param {boolean} [opp] Opponent pitch.
 * @param {number} [delay] Seconds.
 */
function sfx(n, opp, delay) {
    if (!SND.on) {
        return;
    }
    var c = actx();
    if (!c) {
        return;
    }
    var t = c.currentTime + (delay || 0), k = opp ? .78 : 1;
    if (n == "click") {
        tn(c, "sine", 900 + Math.random() * 500, 500, t, .002, .05, .28);
        nzb(c, t, .025, .05, 4000, 1, "highpass");
    }
    else if (n == "intro") {
        [[523.25, 0], [783.99, .15], [659.25, .3], [1046.5, .46]].forEach(function (p) {
            tn(c, "triangle", p[0], 0, t + p[1], .01, .5, .3);
            tn(c, "sine", p[0] * 2, 0, t + p[1], .01, .35, .1);
        });
        [523.25, 659.25, 783.99, 1046.5].forEach(function (f) {
            tn(c, "triangle", f, 0, t + .8, .02, 1.5, .22);
            tn(c, "sine", f * 2, 0, t + .8, .02, 1.2, .07);
        });
    }
    else if (n == "main") {
        shout(c, t, 150 * k, 105 * k, [520 * k, 1000 * k], .26, .5, 0);
        shout(c, t + .34, 185 * k, 120 * k, [750 * k, 1250 * k], .34, .5, .12);
    }
    else if (n == "combat") {
        tn(c, "sawtooth", 98 * k, 131 * k, t, .25, .55, .18, lp(c, 700));
        [0, .24].forEach(function (o) {
            tn(c, "sine", 170, 42, t + .05 + o, .002, .22, .9);
            nzb(c, t + .05 + o, .12, .35, 180, .7, "lowpass");
        });
        [820, 1230, 1730].forEach(function (f) {
            tn(c, "square", f * k, f * k * .97, t + .5, .001, .28, .07);
        });
        nzb(c, t + .5, .2, .18, 5000, 1.5, "highpass");
    }
}

/**
 * Maps log lines to sounds.
 * @param {string} t Log text.
 */
function sfxLog(t) {
    t = String(t);
    if (/Main Phase 1\.?$/.test(t)) {
        sfx("main", /^Opponent/.test(t), .08);
    }
    else if (/Combat Phase\.?$/.test(t)) {
        sfx("combat", /^Opponent/.test(t), .08);
    }
}

/**
 * Document click handler.
 */
document.addEventListener("click", function (e) {
    if (!SND.on || !actx()) {
        return;
    }
    if (!SND.first) {
        SND.first = 1;
        sfx("intro");
    }
    else {
        sfx("click");
    }
}, true);

/**
 * Initial label for the sound button.
 */
$("snd").textContent = "Sound: " + (SND.on ? "On" : "Off");

/**
 * Toggles sound on/off and stores the choice in localStorage.
 */
$("snd").onclick = function () {
    SND.on = !SND.on;
    try {
        localStorage.setItem("mtgsnd", SND.on ? "1" : "0");
    }
    catch (e) { }
    this.textContent = "Sound: " + (SND.on ? "On" : "Off");
    if (SND.on) {
        sfx("click");
    }
};

/**
 * Whether a modal is open.
 * @returns {boolean}
 */
/* keyboard shortcuts + hover preview */
function anyModal() {
    return ["modal", "zoom", "tg", "tpm", "blk", "lifem", "endm", "holdm", "pilem", "logm"].some(function (i) {
        var m = $(i);
        return m && m.classList && m.classList.contains && m.classList.contains("on");
    });
}

/**
 * Whether a modal is open by id.
 * @param {string} i Element id.
 * @returns {boolean}
 */
function isOn(i) {
    var m = $(i);
    return !!(m && m.classList && m.classList.contains && m.classList.contains("on"));
}

/**
 * Clicks a button if enabled.
 * @param {string} id Button id.
 * @param {Function} [cond] Extra condition.
 */
function clickBtn(id, cond) {
    var b = $(id);
    if (b && !b.disabled && (!cond || cond())) {
        b.click();
    }
    else if (id == "cmb") {
        warn("You can only start combat in your first main phase, on your turn.");
    }
    else if (id == "end") {
        warn("You can only end the turn during your own main phases.");
    }
}

/**
 * Space key handler.
 */
function confirmKey() {
    if (isOn("holdm")) {
        return clickBtn("holdc");
    }
    if (isOn("lifem")) {
        return clickBtn("lifeok");
    }
    if (isOn("endm")) {
        return clickBtn("ea");
    }
    if (!G) {
        return;
    }
    if (isOn("blk")) {
        return clickBtn("bok");
    }
    if (isOn("tg")) {
        var ch = $("tgb").children || [];
        for (var i = ch.length - 1; i >= 0; i--) {
            if (ch[i].textContent === "Confirm") {
                ch[i].click();
                return;
            }
        }
        return;
    }
    if (anyModal()) {
        return;
    }
    if ($("cont").style.display != "none") {
        return clickBtn("cont");
    }
    if (G.ph == "atk") {
        return clickBtn("cmb");
    }
}

/**
 * Battlefield card width in px (creatures, artifacts/enchantments, lands). Numpad + / - change it.
 */
var cardW = 40, CARD_MIN = 24, CARD_MAX = 140, CARD_STEP = 4;

/**
 * Sets the battlefield card width (clamped) through the --cw CSS variable.
 * @param {number} w Width in px.
 * @returns {void}
 */
function setCardSize(w) {
    cardW = Math.max(CARD_MIN, Math.min(CARD_MAX, w));
    document.documentElement.style.setProperty("--cw", cardW + "px");
    try {
        localStorage.setItem("mtg_cw", String(cardW));
    }
    catch (x) { }
}

/* initial size: saved choice, else the CSS default (smaller on phones) */
(function () {
    var saved = 0;
    try {
        saved = parseInt(localStorage.getItem("mtg_cw"), 10) || 0;
    }
    catch (x) { }
    if (saved) {
        setCardSize(saved);
    }
    else {
        cardW = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--cw"), 10) || 40;
    }
}());

/* on-screen buttons for phones (numpad + / - equivalents) and full screen */
$("szm").onclick = function () { setCardSize(cardW - CARD_STEP); };
$("szp").onclick = function () { setCardSize(cardW + CARD_STEP); };
$("fs").onclick = function () {
    var d = document, el = d.documentElement;
    if (d.fullscreenElement) {
        d.exitFullscreen();
    }
    else if (el.requestFullscreen) {
        el.requestFullscreen().catch(function () { });
    }
};

/**
 * Keyboard shortcuts: Numpad +/- = card size, Space = confirm/continue, C = combat, A = attack with all, E = end turn, Esc = close dialogs.
 */
document.addEventListener("keydown", function (e) {
    var t = e.target, tag = t && t.tagName;
    if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
    }
    if (tag == "INPUT" || tag == "TEXTAREA" || tag == "SELECT") {
        return;
    }
    var k = e.key;
    if (e.code == "NumpadAdd" || e.code == "NumpadSubtract") {
        e.preventDefault();
        setCardSize(cardW + (e.code == "NumpadAdd" ? CARD_STEP : -CARD_STEP));
        return;
    }
    if (k == "Escape") {
        if (isOn("logm")) {
            closeLogModal();
            return;
        }
        if (isOn("zoom")) {
            $("zoom").classList.remove("on");
        }
        else if (isOn("pilem")) {
            $("pilem").classList.remove("on");
            PV = null;
        }
        return;
    }
    if (k == " " || e.code == "Space") {
        e.preventDefault();
        confirmKey();
        return;
    }
    if (!G || anyModal()) {
        return;
    }
    if (k == "c" || k == "C") {
        e.preventDefault();
        clickBtn("cmb", function () {
            return G.ph == "main";
        });
    }
    else if (k == "a" || k == "A") {
        e.preventDefault();
        clickBtn("atkall", function () {
            return G.ph == "atk";
        });
    }
    else if (k == "e" || k == "E") {
        e.preventDefault();
        clickBtn("end");
    }
});

/**
 * Prevents the page scrolling on Space.
 */
document.addEventListener("keyup", function (e) {
    if (e.key == " " || e.code == "Space") {
        var t = e.target;
        if (!t || (t.tagName != "INPUT" && t.tagName != "TEXTAREA")) {
            e.preventDefault();
        }
    }
});

/**
 * Whether the hover card preview is visible.
 */
var hovOn = false;

/**
 * Shows hover preview.
 * @param {string} src Image.
 * @param {number} x Pointer x.
 * @param {Card} [c] Creature for P/T.
 */
function hovShow(src, x, c) {
    var h = $("hov");
    $("hovimg").src = src;
    var pt = $("hpt");
    if (c) {
        pt.textContent = c.pw + "/" + (c.th - (c.dmg || 0));
        pt.style.display = "flex";
    }
    else {
        pt.style.display = "none";
    }
    h.className = x < window.innerWidth / 2 ? "r" : "l";
    h.style.display = "block";
    hovOn = true;
}

/**
 * Hides hover preview.
 */
function hovHide() {
    var h = $("hov");
    if (h) {
        h.style.display = "none";
    }
    hovOn = false;
}

/**
 * Shows the large hover preview for a card image.
 */
document.addEventListener("mouseover", function (e) {
    if (window.matchMedia && window.matchMedia("(hover: none)").matches) {
        return;
    }
    var t = e.target;
    if (t && t.tagName == "IMG" && t.dataset && t.dataset.hovsrc) {
        hovShow(t.dataset.hovsrc, e.clientX);
        return;
    }
    if (!G || !t || t.tagName != "IMG" || !t.dataset || !t.dataset.id) {
        return;
    }
    if (anyModal() && !t.dataset.hov) {
        return;
    }
    var f = find(+t.dataset.id);
    if (f) {
        hovShow(f.c.src, e.clientX, f.z == "cre" ? f.c : null);
    }
});

/**
 * Hides the hover preview.
 */
document.addEventListener("mouseout", function (e) {
    var t = e.target;
    if (t && t.tagName == "IMG" && t.dataset && (t.dataset.id || t.dataset.hovsrc)) {
        hovHide();
    }
});

/**
 * Keeps the hover preview on the opposite side of the cursor.
 */
document.addEventListener("mousemove", function (e) {
    if (hovOn) {
        $("hov").className = e.clientX < window.innerWidth / 2 ? "r" : "l";
    }
});

/**
 * Document click handler.
 */
document.addEventListener("click", hovHide, true);

/**
 * Pile viewer state ({pi, z}) while open, otherwise null.
 */
/* v8: instant popup, pile viewer, target check */
var PV = null;

/**
 * Instant-speed prompt.
 * @param {string} [label] Step.
 */
function showHold(label) {
    var P = G.p[0], L = P.hand.filter(function (c) {
        return c.known && isInst(c) && !onlyCounter(c) && pay(P, pc(c), 0) && !noTargets(0, c);
    });
    if (!L.length) {
        $("holdm").classList.remove("on");
        if (G.resume) {
            var r = G.resume;
            G.resume = null;
            r();
        }
        return;
    }
    $("holdt").textContent = label || G.holdLabel || "Opponent's turn";
    var h = $("holdl");
    h.innerHTML = "";
    L.forEach(function (c) {
        var b = document.createElement("button");
        b.className = "s";
        b.style.cssText = "padding:4px;display:flex;flex-direction:column;align-items:center;gap:2px;font-size:11px";
        var i = document.createElement("img");
        i.src = c.src;
        i.style.cssText = "width:92px;border-radius:5px";
        i.dataset.hovsrc = c.src;
        var sp = document.createElement("span");
        sp.textContent = c.name.replace(/^\d+_/, "") + " " + (c.cost || "");
        b.appendChild(i);
        b.appendChild(sp);
        b.onclick = function (ev) {
            if (ev && ev.stopPropagation) {
                ev.stopPropagation();
            }
            $("holdm").classList.remove("on");
            castUI(c, "Cast", function () {
                if (G.hold) {
                    showHold();
                }
            });
        };
        h.appendChild(b);
    });
    $("holdm").classList.add("on");
}

/**
 * Click handler for "Continue" in the instant-speed dialog.
 */
$("holdc").onclick = function () {
    $("holdm").classList.remove("on");
    if (G && G.resume) {
        var r = G.resume;
        G.resume = null;
        r();
    }
};

/**
 * Opens pile viewer.
 * @param {number} pi Player index (0 = you, 1 = opponent).
 * @param {string} z "gy" or "ex".
 */
function viewPile(pi, z) {
    PV = { pi: pi, z: z };
    var L = G.p[pi][z], h = $("pilel");
    $("pilet").textContent = (pi ? "Opponent" : "Your") + " " + (z == "gy" ? "graveyard" : "exile") + " (" + L.length + " cards)";
    h.innerHTML = L.length ? "" : "Empty";
    L.slice().reverse().forEach(function (c) {
        var i = document.createElement("img");
        i.src = c.src;
        i.alt = c.name;
        i.title = c.name;
        i.dataset.id = c.id;
        i.dataset.hov = "1";
        i.style.cssText = "width:110px;border-radius:6px;cursor:pointer";
        h.appendChild(i);
    });
    $("pilem").classList.add("on");
}

/**
 * Click handler for the pile viewer "Close" button.
 */
$("pilex").onclick = function () {
    $("pilem").classList.remove("on");
    PV = null;
};

/**
 * Click handler for the pile viewer backdrop (closes it).
 */
$("pilem").onclick = function (e) {
    if (e.target == this) {
        this.classList.remove("on");
        PV = null;
    }
};

/**
 * Queue of pending center-screen banners. Whether a banner is currently showing.
 */
/* center banners: green = you, blue = opponent */
var banQ = [], banBusy = false;

/**
 * Queues a banner.
 * @param {string} txt Text.
 * @param {string} side "g" or "b".
 * @param {boolean} [reset] Clear queue.
 */
function ban(txt, side, reset) {
    if (reset) {
        banQ.length = 0;
    }
    banQ.push([txt, side]);
    if (!banBusy) {
        banNext();
    }
}

/**
 * Shows next banner.
 */
function banNext() {
    var it = banQ.shift();
    if (!it) {
        banBusy = false;
        return;
    }
    banBusy = true;
    var b = $("ban");
    b.textContent = it[0];
    b.className = it[1] + " on";
    var d = banQ.length > 2 ? 420 : 950, tm = setTimeout(function () {
        b.className = it[1];
        var t2 = setTimeout(banNext, 240);
        if (t2 && t2.unref) {
            t2.unref();
        }
    }, d);
    if (tm && tm.unref) {
        tm.unref();
    }
}

/**
 * Banners from log lines.
 * @param {string} t Log text.
 */
function bannerLog(t) {
    t = String(t);
    if (/^You: Main Phase 1\.?$/.test(t)) {
        ban("Your Turn", "g", true);
        ban("Phase One", "g");
    }
    else if (/^Opponent: Main Phase 1\.?$/.test(t)) {
        ban("Opponent Turn", "b", true);
        ban("Phase One", "b");
    }
    else if (/^Combat Phase\.?$/.test(t)) {
        ban("Combat Mode", "g");
    }
    else if (/^Opponent: Combat Phase\.?$/.test(t)) {
        ban("Combat Mode", "b");
    }
    else if (/^You: Main Phase 2\.?$/.test(t)) {
        ban("Phase Two", "g");
    }
    else if (/^Opponent: Main Phase 2\.?$/.test(t)) {
        ban("Phase Two", "b");
    }
}

/**
 * Blocks chosen in the block dialog (attacker id -> blocker id). Attackers in the block dialog. Potential blockers in the block dialog.
 */
/* v10: blockers with pictures, warnings, commander helpers */
var BS = {}, BA = [], BC = [];

/**
 * Creates card element.
 * @param {Card} c The card.
 * @param {string} [label] Unused.
 * @returns {HTMLElement}
 */
function cardEl(c, label) {
    var w = document.createElement("span");
    w.className = "w";
    w.title = c.name;
    w.innerHTML = '<img data-id="' + c.id + '" data-hov="1" src="' + c.src + '" alt="">' + ((/creature/.test(c.type || "") && c.bpw != null) ? "<i>" + c.pw + "/" + (c.th - (c.dmg || 0)) + "</i>" : "");
    return w;
}

/**
 * Renders blocker picker.
 */
function drawBlocks() {
    var bl = $("bl");
    bl.innerHTML = "";
    BA.forEach(function (a, i) {
        var row = document.createElement("div");
        row.style.cssText = "display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:10px 0;padding-bottom:8px;border-bottom:1px solid var(--bd)";
        var lab = document.createElement("span");
        lab.className = "st";
        lab.textContent = "#" + (i + 1) + " attacker";
        row.appendChild(lab);
        row.appendChild(cardEl(a));
        var arr = document.createElement("span");
        arr.className = "st";
        arr.textContent = "blocked by:";
        row.appendChild(arr);
        var none = document.createElement("button");
        none.className = BS[a.id] ? "s" : "";
        none.textContent = "No block";
        none.onclick = function (ev) {
            if (ev && ev.stopPropagation) {
                ev.stopPropagation();
            }
            delete BS[a.id];
            drawBlocks();
        };
        row.appendChild(none);
        BC.filter(function (b) {
            return canBlk(b, a);
        }).forEach(function (b) {
            var el = cardEl(b);
            if (BS[a.id] == b.id) {
                el.className += " sel";
            }
            else if (Object.keys(BS).some(function (k) {
                return BS[k] == b.id;
            })) {
                el.style.opacity = ".4";
            }
            el.onclick = function (ev) {
                if (ev && ev.stopPropagation) {
                    ev.stopPropagation();
                }
                if (BS[a.id] == b.id) {
                    delete BS[a.id];
                }
                else {
                    Object.keys(BS).forEach(function (k) {
                        if (BS[k] == b.id) {
                            delete BS[k];
                        }
                    });
                    BS[a.id] = b.id;
                }
                drawBlocks();
            };
            row.appendChild(el);
        });
        bl.appendChild(row);
    });
}

/**
 * Timer id hiding the warning toast.
 */
var warnT;

/**
 * Shows warning toast.
 * @param {string} msg Message.
 */
function warn(msg) {
    var w = $("warn");
    if (!w) {
        return;
    }
    w.textContent = "\u26A0 " + msg;
    w.className = "on";
    clearTimeout(warnT);
    warnT = setTimeout(function () {
        w.className = "";
    }, 2900);
    if (warnT && warnT.unref) {
        warnT.unref();
    }
}

/**
 * Explains why a creature cannot attack.
 * @param {Card} c The card.
 * @returns {string}
 */
function atkWhy(c) {
    if (c.t) {
        return "That creature is tapped, so it can't attack.";
    }
    if (has(c, "defender")) {
        return "Creatures with defender can't attack.";
    }
    if (!(c.since < G.n || has(c, "haste"))) {
        return "That creature entered this turn (summoning sickness) and has no haste, so it can't attack yet.";
    }
    if (c.pw <= 0) {
        return "A creature with 0 power can't attack.";
    }
    return "That creature can't attack right now.";
}
