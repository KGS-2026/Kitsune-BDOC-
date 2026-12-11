#!/usr/bin/env python3
"""ATLAS INDEXER for Kitsune-BDOC — builds ATLAS_MAP.md / ATLAS_HOTSPOTS.md (+diff summary).

Choice: Python stdlib (no tree-sitter). Why: (1) zero new package.json deps — Netlify builds
stay untouched; (2) matches our existing QA toolchain (pw venv, perf_measure.py); (3) this repo
is vanilla JS — regex + brace-matching extracts signatures reliably, no TS/JSX macro complexity.
Usage:  python3 atlas_index.py [--quiet] [--watch[=secs]]
"""
import os, re, sys, json, time, argparse

ROOT = os.path.dirname(os.path.abspath(__file__))
DEPLOY = os.path.join(ROOT, "BDOC Deploy")
CACHE = os.path.join(ROOT, ".atlas_last.json")
EXCL_DIRS = {"dist-electron", ".netlify", "node_modules", ".git", "__pycache__", "archive"}
BUILTIN_NOISE = set("""fetch console Math JSON Object Array String Number Promise Date isNaN setTimeout setInterval
clearTimeout clearInterval requestAnimationFrame parseInt parseFloat encodeURIComponent decodeURIComponent localStorage
document window navigator location history alert atob btoa structuredClone AbortController URL FormData Blob
require module exports process Buffer crypto it describe test assert expect beforeEach afterEach vi node:not node:assert
if for while switch return catch typeof new delete in of and or not none""".split())

HTML_JS_INL = re.compile(r"<script(?![^>]*\bsrc=)[^>]*>(.*?)</script>", re.S | re.I)
SCRIPT_SRC = re.compile(r"<script[^>]*\bsrc=[\"']([^\"']+)[\"']", re.I)
LINK_CSS = re.compile(r"<link[^>]*\brel=[\"']stylesheet[\"'][^>]*\bhref=[\"']([^\"']+)[\"']", re.I)
TITLE = re.compile(r"<title[^>]*>(.*?)</title>", re.S | re.I)
META_D = re.compile(r"<meta[^>]*name=[\"']description[\"'][^>]*content=[\"']([^\"']{4,140})", re.I)
ONCLICK_IDS = re.compile(r"(?:getElementById|querySelector)\(\s*[\"']#?([A-Za-z_][\w-]*)")
FILE_ID = re.compile(r"id=[\"']([A-Za-z_][\w-]*)[\"']")

FN_PATTERNS = [
    re.compile(r"^[ \t]*(?:async\s+)?function\s+(\w+)\s*\(([^)]*)\)"),
    re.compile(r"^[ \t]*(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?(?:function\s*\*?\s*\(([^)]*)\)|\(([^)]*)\)\s*=>|(\w+)\s*=>)"),
    re.compile(r"^[ \t]*class\s+(\w+)(?:\s+extends\s+(\w+))?"),
    re.compile(r"^[ \t]*(\w+)\s*:\s*(?:async\s*)?function\s*[^)]*\(([^)]*)\)"),
]
CALL_RX_CACHE = {}
def rx_for(name):
    rx = CALL_RX_CACHE.get(name)
    if rx is None:
        rx = re.compile(r"(?<![.\w$])" + re.escape(name) + r"\s*\(")
        CALL_RX_CACHE[name] = rx
    return rx

def collect_files():
    out = []
    for dp, dn, fn in os.walk(ROOT):
        dn[:] = [d for d in dn if d not in EXCL_DIRS and d != "dist"]
        for f in fn:
            if f.endswith((".js", ".mjs", ".html", ".css", ".py")):
                out.append(os.path.join(dp, f))
    return sorted(out)

def js_symbols(src, start_line=1):
    syms, lines = [], src.split("\n")
    for i, ln in enumerate(lines):
        for rx in FN_PATTERNS:
            m = rx.match(ln)
            if not m:
                continue
            name = m.group(1)
            args = next((g for g in m.groups()[1:] if g), "")
            kind = "class" if "class" in ln[:12] else ("method" if ":" in ln[:30] else "fn")
            # brace-match forward from here for span (cap 400 lines for speed)
            depth, end = 0, i
            for j in range(i, min(i + 400, len(lines))):
                depth += lines[j].count("{") - lines[j].count("}")
                if depth <= 0 and j > i:
                    end = j; break
            else:
                end = min(i + 60, len(lines) - 1)
            # description: nearest preceding comment
            desc = ""
            for k in range(i - 1, max(i - 4, -1), -1):
                mm = re.match(r"\s*(?://|#|\*)\s?(.+)", lines[k])
                if mm and not mm.group(1).startswith(("eslint", "globals", "──", "══")) \
                   and "──" not in mm.group(1) and len(mm.group(1).strip()) >= 6:
                    desc = mm.group(1).strip()[:110]; break
                if lines[k].strip() and not mm: break
            syms.append(dict(name=name, kind=kind, args=args.strip()[:80],
                             line=start_line + i, end=start_line + end, desc=desc))
            break
    return syms

def file_desc(rel, src):
    head = src[:4000]
    m = re.match(r"\s*(?://|#|/\*)\s?(.{8,110})", head)
    if m: return m.group(1).strip()
    return ""

def main(argv):
    ap = argparse.ArgumentParser()
    ap.add_argument("--quiet", action="store_true")
    ap.add_argument("--watch", nargs="?", const=30, type=int)
    a = ap.parse_args(argv)
    t0 = time.time()
    files = collect_files()

    per_file = {}   # rel -> dict(kind, desc, symbols[(name,args,line,end,desc)], refs, meta)
    for p in files:
        rel = os.path.relpath(p, ROOT)
        try:
            src = open(p, encoding="utf-8", errors="replace").read()
        except Exception:
            continue
        if rel.endswith((".js", ".mjs")):
            syms = js_symbols(src)
            refs = sorted({s["name"] for s in syms})[:24]
            per_file[rel] = dict(kind="js", loc=src.count("\n") + 1, syms=syms,
                                 desc=file_desc(rel, src), refs=refs)
        elif rel.endswith(".html"):
            ti = TITLE.search(src); md = META_D.search(src)
            desc = (ti.group(1).strip()[:100] if ti else "") + (" — " + md.group(1) if md else "")
            ext_scripts = [os.path.basename(s).split("?")[0] for s in SCRIPT_SRC.findall(src)]
            css = [os.path.basename(c).split("?")[0] for c in LINK_CSS.findall(src)]
            inline = " ".join(HTML_JS_INL.findall(src))
            ids_used = sorted(set(ONCLICK_IDS.findall(inline)))[:60]
            ids_defined = set(FILE_ID.findall(src))
            onclicks = len(re.findall(r"onclick=", src))
            syms = js_symbols(inline)  # top-level inline fns (togLy, armWarRoom...)
            for s in syms: s["line"] = 0
            per_file[rel] = dict(kind="html", loc=src.count("\n") + 1, syms=syms,
                                 desc=desc.strip(" — "), ext_scripts=ext_scripts, css=css,
                                 ids=ids_used, onclicks=onclicks,
                                 orphan_ids=len(set(ids_used) - ids_defined))
        elif rel.endswith(".css"):
            blocks = re.findall(r"(?:^|\n)\s*((?:\.|#|@keyframes\s+\w+|body|:root)[\w.,\s:#()\[\]>\"'-]{2,90})\{",
                                src)
            majors = []
            for sel in blocks:
                sel = " ".join(sel.split())[:60]
                if "," in sel or "{" in sel: sel = sel.split(",")[0].strip()
                majors.append(sel)
            per_file[rel] = dict(kind="css", loc=src.count("\n") + 1, desc=file_desc(rel, src),
                                 blocks=majors[:40])
        else:  # .py
            syms = [dict(name=m.group(1), kind="fn", args=(m.group(2) or "").strip()[:70],
                         line=src[:m.start()].count("\n") + 1, end=0,
                         desc=(m.lastindex and "") or "")
                    for m in re.finditer(r"^def\s+(\w+)\s*\(([^)]*)\)", src, re.M)]
            cls = [dict(name=m.group(1), kind="class", args="", line=src[:m.start()].count("\n") + 1,
                        end=0, desc="") for m in re.finditer(r"^class\s+(\w+)", src, re.M)]
            per_file[rel] = dict(kind="py", loc=src.count("\n") + 1, syms=cls + syms,
                                 desc=file_desc(rel, src), refs=[])

    # ---- cross-project call graph (single tokenization pass) ----
    all_names = {s["name"]: rel for rel, d in per_file.items() if d["kind"] in ("js", "html")
                 for s in d.get("syms", [])}
    bodies = {}
    for rel, d in per_file.items():
        if d["kind"] in ("js", "html"):
            try:
                bodies[rel] = open(os.path.join(ROOT, rel), encoding="utf-8", errors="replace").read()
            except Exception:
                bodies[rel] = ""
    from collections import Counter, defaultdict
    tok = {rel: Counter(re.findall(r"[A-Za-z_$][\w$]*", body)) for rel, body in bodies.items() if body}
    occ = defaultdict(dict)   # name -> {rel: count}
    for rel, cnt in tok.items():
        for t, c in cnt.items():
            occ[t][rel] = occ[t].get(rel, 0) + c
    # denoise: only camelCase/SCREAMING symbols (repo convention) join the graph
    NAMES = {n for n in all_names if len(n) >= 4 and any(c.isupper() or c == "_" for c in n)
             and n not in BUILTIN_NOISE}
    fan_in, fan_out = {}, {}
    for n in all_names:
        home = all_names[n]
        fi = ({rel: c for rel, c in occ.get(n, {}).items() if rel != home and c > 0}
              if n in NAMES else {})
        fan_in[n] = {r: c for r, c in fi.items()}
        fan_out[n] = ([c for c in tok.get(home, {}) if c in NAMES and c != n][:12]
                      if n in NAMES else [])

    # ---- hotspots ----
    scores = []
    for n in NAMES:
        home = all_names[n]
        if "/tests/" in home or home.endswith(".test.js"): continue
        d = next((s for s in per_file[home]["syms"] if s["name"] == n), None)
        loc = (d["end"] - d["line"]) if d else 0
        fi, fo = len(fan_in[n]), len(fan_out[n])
        if fi + fo < 3 and loc < 50: continue
        score = min(loc, 300) / 3 + fi * 4 + fo * 2
        scores.append((score, n, home, loc, fi, fo))
    scores.sort(reverse=True)

    # ---- assemble ATLAS_MAP.md ----
    groups = {}
    for rel in sorted(per_file):
        top = rel.replace("BDOC Deploy/", "")
        key = "core (index/SW/config)" if top in ("index.html", "service-worker.js", "package.json") \
            else os.path.dirname(top) or "root"
        groups.setdefault(key, []).append(rel)
    L = []
    tot_syms = sum(len(d.get("syms", [])) for d in per_file.values())
    L.append("# ATLAS MAP — Kitsune-BDOC (generated by atlas_index.py — DO NOT HAND-EDIT)")
    L.append(f"> Generated {time.strftime('%Y-%m-%d %H:%M')} · {len(files)} indexed files · {tot_syms} top-level symbols · {round(sum(d['loc'] for d in per_file.values())):,} LOC\n")
    L.append("## §A QUICK ORIENTATION — read this + §A tree first (~2 KB), THEN jump to your module section\n")
    L.append("""STACK: Vanilla JS + CesiumJS 1.146 (CDN) globe · DOMPurify · no frontend framework.
BACKEND: Netlify Functions (Node, /netlify/functions/*) · Supabase (auth/db/storage, anon in client,
service key only server-side) · Stripe (checkout/portal/webhook) · proxies shield third-party keys.
DESKTOP: Electron 31 (dev) — dist-electron/ is BUILD ARTIFACT, never hand-edit.
BOOT: index.html (14.8k lines: markup + inline controllers + presets) → js/cesium-init.js (globe/
camera/layers boot) → js/bdoc-basemap.js (imagery/basePlan) → js/data.js + proxies (feeds).
INvariants: every shipped file pinned `?v=pNNN` in index.html AND precached in service-worker.js;
SW_VERSION=bdoc-vNNN bumps with prev-chain; pill BUILD pNNN + changelog; suite `npm test` must pass.
RULES: server-side keys only · esc()/DOMPurify on injects · docs/ not publicly served ·
see CLAUDE.md for mandatory sequence; state in ATLAS_STATE.md; danger zones in ATLAS_HOTSPOTS.md.
Conventions: netlify functions = one dir per endpoint + shared _lib/ · modules in js/modules/*
register layer factory + LAYER_META · tests in tests/*.test.js map 1:1 to shipped features.\n""")
    L.append("## §B FILE TREE (one-line purpose per file)\n```")
    for key in sorted(groups):
        L.append(f"# {key}/")
        for rel in groups[key]:
            d = per_file[rel]; top = rel.replace("BDOC Deploy/", "")
            ds = d["desc"] or (f"{d['loc']} lines")
            extra = ""
            if d["kind"] == "html": extra = f" | onclick={d['onclicks']} orphanIds={d['orphan_ids']} scripts={d['ext_scripts'][:4]}"
            if d["kind"] in ("js", "html"): extra += f" | {len(d['syms'])} syms"
            if d["kind"] == "css": extra = f" | blocks: {', '.join(d['blocks'][:5])}"
            L.append(f"{top:<58} {ds[:96]}{extra}")
    L.append("```\n")
    L.append("## §C MODULE SECTIONS — locate here, read ONLY the file+lines named\n")
    for key in sorted(groups):
        interesting = [r for r in groups[key] if per_file[r]["kind"] in ("js", "html", "py")]
        cssf = [r for r in groups[key] if per_file[r]["kind"] == "css"]
        if not interesting and not cssf: continue
        L.append(f"### {key}")
        for rel in interesting:
            d = per_file[rel]
            if not d["syms"]: continue
            L.append(f"**{rel}** — {d['desc'][:96] if d['desc'] else ''}")
            for s in d["syms"]:
                fi = fan_in.get(s["name"], {})
                sig = f"{s['kind']} {s['name']}({s['args']})"
                line = f"L{s['line']}" + (f"-{s['end']}" if s["end"] and s["end"] > s["line"] + 2 else "")
                cal = ",".join(fan_out.get(s["name"], [])[:5])
                by = [r.replace("BDOC Deploy/", "") for r in list(fi.keys())[:3]]
                bys = "+".join(by) + (f"+{len(fi)-3}more" if len(fi) > 3 else "")
                bits = [f"  `{sig}` *{rel.replace('BDOC Deploy/','')}:{line}*"]
                if s["desc"]: bits.append(f"— {s['desc']}")
                if cal: bits.append(f"CALS[{cal}]")
                if bys: bits.append(f"USED-BY[{bys}]")
                L.append(" ".join(bits))
        for rel in cssf:
            d = per_file[rel]
            L.append(f"**{rel}** — {d['desc'][:90]} blocks: {', '.join(d['blocks'][:12])}")
        L.append("")
    MAP = "\n".join(L)

    # ---- hotspots file ----
    H = ["# ATLAS HOTSPOTS — top danger zones (most-connected / longest). Change with care + suite."]
    H.append("| # | Function | File:Line | LOC | Fan-In | Fan-Out | Why dangerous |")
    H.append("| - | - | - | - | - | - | - |")
    WHY = {"togLy": "every layer toggle routes here; wipes = layer loss", "setBasemap": "style swaps touch all imagery",
           "collect": "feed assembly", "handler": "endpoint entry"}
    for i, (sc, n, home, loc, fi, fo) in enumerate(scores[:10], 1):
        dd = next((s for s in per_file[home]["syms"] if s["name"] == n), None)
        ln = f"L{dd['line']}" if dd else ""
        why = WHY.get(n, "high blast radius: many callers/results depend on it")
        H.append(f"| {i} | `{n}()` | {home}:{ln} | {loc} | {fi} | {fo} | {why} |")
    H.append("\nHot FILES (size/xref pressure): " +
             ", ".join(f"{os.path.basename(f)}" for _, f in
                       sorted(((d["loc"], rel) for rel, d in per_file.items()
                               if d["kind"] in ("js", "html")), reverse=True)[:5]))
    HOT = "\n".join(H)

    map_path = os.path.join(ROOT, "ATLAS_MAP.md")
    old_map = open(map_path).read() if os.path.exists(map_path) else ""
    open(map_path, "w").write(MAP)
    open(os.path.join(ROOT, "ATLAS_HOTSPOTS.md"), "w").write(HOT)

    # ---- diff summary vs cache ----
    snap = {rel: [s["name"] for s in d.get("syms", [])] for rel, d in per_file.items()}
    ch = {"NEW": [], "GONE": []}
    if os.path.exists(CACHE):
        last = json.load(open(CACHE))
        for rel, names in snap.items():
            oldn = set(last.get(rel, []))
            add = set(names) - oldn
            rem = oldn - set(names)
            if add: ch["NEW"].append(f"{rel}: +{',+'.join(sorted(add))}"[:100])
            if rem: ch["GONE"].append(f"{rel}: -{','.join(sorted(rem))}"[:80])
        for rel, names in last.items():
            if rel not in snap and names:
                ch["GONE"].append(f"{rel}: file dropped")
    json.dump(snap, open(CACHE, "w"))
    dt = time.time() - t0
    if not a.quiet:
        print(f"ATLAS regenerated in {dt:.1f}s — {len(files)} files, {tot_syms} symbols, MAP {len(MAP):,}B ({len(old_map):,}B before)")
        for x in ch["NEW"][:12]: print("  +" + x)
        for x in ch["GONE"][:8]: print("  -" + x)
        if not (ch["NEW"] or ch["GONE"]): print("  (symbol set unchanged)")

    if a.watch:
        mt = {}
        def stamps():
            return {f: os.stat(f).st_mtime for f in files}
        mt = stamps()
        print(f"[watch] every {a.watch}s, Ctrl-C to stop")
        while True:
            time.sleep(a.watch)
            ns = stamps()
            if ns != mt:
                mt = ns
                print("[watch] change detected → regenerating")
                main(["--quiet"])

    return dt, len(files), tot_syms, MAP, HOT, ch

if __name__ == "__main__":
    main(sys.argv[1:])
