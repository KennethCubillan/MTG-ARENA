/**
 * @file zip.js
 * @description Tiny offline zip reader (replaces the JSZip CDN script so the game works with no internet,
 * e.g. on a phone). Implements only what the app uses: JSZip.loadAsync(file), zip.forEach(fn(path, entry)),
 * entry.dir, entry.async("string" | "base64" | "blob"). Supports stored and deflate entries via the
 * browser's built-in DecompressionStream (Chrome / Android WebView 80+).
 */
(function () {
    "use strict";

    function u16(v, o) { return v[o] | (v[o + 1] << 8); }
    function u32(v, o) { return (v[o] | (v[o + 1] << 8) | (v[o + 2] << 16) | (v[o + 3] << 24)) >>> 0; }

    function inflateRaw(bytes) {
        if (typeof DecompressionStream === "undefined") {
            return Promise.reject(new Error("DecompressionStream not supported"));
        }
        var ds = new DecompressionStream("deflate-raw");
        var stream = new Blob([bytes]).stream().pipeThrough(ds);
        return new Response(stream).arrayBuffer().then(function (b) { return new Uint8Array(b); });
    }

    function toBase64(u8) {
        var s = "", CH = 0x8000;
        for (var i = 0; i < u8.length; i += CH) {
            s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
        }
        return btoa(s);
    }

    function makeEntry(buf, v, e) {
        return {
            name: e.name,
            dir: /\/$/.test(e.name),
            async: function (type) {
                var o = e.local;
                if (u32(v, o) !== 0x04034b50) {
                    return Promise.reject(new Error("bad local header"));
                }
                var start = o + 30 + u16(v, o + 26) + u16(v, o + 28);
                var raw = v.subarray(start, start + e.csize);
                var p = e.method === 0 ? Promise.resolve(raw) : e.method === 8 ? inflateRaw(raw) : Promise.reject(new Error("unsupported compression"));
                return p.then(function (u8) {
                    if (type === "base64") { return toBase64(u8); }
                    if (type === "blob") { return new Blob([u8]); }
                    if (type === "uint8array") { return u8; }
                    return new TextDecoder("utf-8").decode(u8).replace(/^\uFEFF/, "");
                });
            }
        };
    }

    function parse(buf) {
        var v = new Uint8Array(buf), i, eocd = -1;
        for (i = v.length - 22; i >= Math.max(0, v.length - 65557); i--) {
            if (u32(v, i) === 0x06054b50) { eocd = i; break; }
        }
        if (eocd < 0) { throw new Error("not a zip"); }
        var n = u16(v, eocd + 10), p = u32(v, eocd + 16), files = {}, dec = new TextDecoder("utf-8");
        for (i = 0; i < n; i++) {
            if (u32(v, p) !== 0x02014b50) { throw new Error("bad central directory"); }
            var nl = u16(v, p + 28), xl = u16(v, p + 30), cl = u16(v, p + 32);
            var e = {
                method: u16(v, p + 10), csize: u32(v, p + 20), local: u32(v, p + 42),
                name: dec.decode(v.subarray(p + 46, p + 46 + nl))
            };
            files[e.name] = makeEntry(buf, v, e);
            p += 46 + nl + xl + cl;
        }
        return {
            files: files,
            forEach: function (fn) { Object.keys(files).forEach(function (k) { fn(k, files[k]); }); }
        };
    }

    if (!window.JSZip) {
        window.JSZip = {
            loadAsync: function (file) {
                var rd = file.arrayBuffer ? file.arrayBuffer() : new Response(file).arrayBuffer();
                return rd.then(parse);
            }
        };
    }
}());
