#!/usr/bin/env python3
# p243 live sweep — plate world-view floor + nav scrim on PROD.
# Proves: SW v229 / BUILD p243 / aoi-hatch ?v=p243 / css ?v=p243 assets live;
# crisis AOR billboard scale >= floor at AOR and world (18 Mm) views;
# nav-widget scrim applied; zero pageerrors. Gates on V readiness, tolerates
# the SW-controllerchange reload that resets globals mid-boot.
import json, time
from playwright.sync_api import sync_playwright

BASE = "https://kgsbdoc.netlify.app"
SW_EXEC = "/root/.cache/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-linux64/chrome-headless-shell"
RES = {}

def save():
    open("/tmp/p243_live_result.json", "w").write(json.dumps(RES, indent=1))

def gate(pg, secs=40):
    t0 = time.time()
    while time.time() - t0 < secs:
        try:
            if pg.evaluate("!!window.V && typeof window.bdocCrisisZone==='function' && !!(window.V.scene&&window.V.scene.primitives)"):
                return True
        except Exception:
            pass
        time.sleep(1)
    return False

def ev(pg, x):
    try:
        return pg.evaluate(x)
    except Exception as e:
        RES.setdefault("ev_errs", []).append(str(e)[:120]); save()

def parse_key(pg, code):
    """evaluate + tolerant-parse a JSON.stringify()ing snippet."""
    try:
        raw = pg.evaluate(code)
        if isinstance(raw, str):
            return json.loads(raw)
        return raw
    except Exception as e:
        RES.setdefault("ev_errs", []).append(str(e)[:120]); save()
        return None

# prod Cesium is a MINIFIED bundle — constructor names like Ac/Pf/h0 defeat
# instanceof. Enumerate every collection numerically instead.
BB = ("(function(){var pr=V.scene.primitives,f=[],fn=function(x){return x&&x.constructor&&x.constructor.name};"
      "var fovy=(V.camera.frustum.fovy||(V.camera.frustum.fov||0))*180/Math.PI;"
      "for(var i=0;i<pr.length;i++){var pm=pr.get(i);if(!pm||typeof pm.length!=='number'||pm.length<=0)continue;"
      "for(var j=0;j<pm.length;j++){var bb=(pm.get&&pm.get(j));if(!bb||typeof bb!=='object')continue;"
      "if(!('show' in bb)||!('scale' in bb))continue;"
      "var im;try{im=bb.image}catch(e){}"
      "f.push([bb.show,+(+bb.scale).toFixed(4),(im&&im.width)||0,(im&&im.height)||0,fn(bb)])}}"
      "return JSON.stringify({fovy:+fovy.toFixed(1),bb:f})})")

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path=SW_EXEC,
                          args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
    pg = b.new_page(viewport={"width": 1440, "height": 900})
    pg.on("pageerror", lambda e: (RES.setdefault("pageerrors", []).append(str(e)[:120]), save()))

    # 1. asset-pinning sweep (HTTP, cheap)
    sw_txt = pg.request.get(BASE + "/service-worker.js").text()
    RES["sw_version_live"] = "PASS" if "const SW_VERSION = 'bdoc-v229'" in sw_txt else "FAIL"

    html = ""
    r1 = pg.request.get(BASE + "/")
    if r1.ok:
        html = r1.text()
    RES["build_pill_live"] = "PASS" if ">BUILD p243<" in html else "FAIL"
    RES["aoi_pin_243_live"] = "PASS" if "js/bdoc-aoi-hatch.js?v=p243" in html else "FAIL"
    RES["css_pin_243_live"] = "PASS" if "css/bdoc.css?v=p243" in html else "FAIL"
    sw_pre = "PASS" if all(x in sw_txt for x in
                           ["'/js/bdoc-aoi-hatch.js?v=p243'", "'/css/bdoc.css?v=p243'"]) else "FAIL"
    RES["sw_precache_parity_live"] = sw_pre

    # 2. behaviour sweep
    pg.goto(BASE + "/", wait_until="commit", timeout=90000)
    RES["gated_boot"] = gate(pg); save()
    pg.wait_for_timeout(2500)
    # the aoi-hatch module binds its wrapper asynchronously after boot —
    # poll until window.bdocCrisisZone.__aoiWrapped is true (≤15 s).
    RES["wrapped"] = False
    for _ in range(15):
        if ev(pg, "!!window.bdocCrisisZone && window.bdocCrisisZone.__aoiWrapped === true"):
            RES["wrapped"] = True
            break
        pg.wait_for_timeout(1000)
    save()
    ev(pg, "(function(){try{bdocCrisisZone('ukraine');return 'called'}catch(e){return 'THREW:'+e.message}})()")
    # poll until the 640px plate canvas shows up in scene primitives (≤12 s)
    RES["plate_seen_aor"] = False
    for _ in range(12):
        d = parse_key(pg, BB)
        if d and any(x[2] == 640 and x[3] == 640 for x in d.get("bb", [])):
            RES["plate_seen_aor"] = True
            break
        pg.wait_for_timeout(1000)
    if not gate(pg):
        RES["gated_after_reload"] = False; save()
    RES["state_aor"] = ev(pg, BB); save()
    ev(pg, "V.camera.setView({destination:Cesium.Cartesian3.fromDegrees(31.17,48.38,18000000)})")
    RES["plate_seen_world"] = False
    for _ in range(8):
        pg.wait_for_timeout(1000)
        d = parse_key(pg, BB)
        if d and any(x[2] == 640 and x[3] == 640 for x in d.get("bb", [])):
            RES["plate_seen_world"] = True
            break
    if gate(pg):
        RES["state_world"] = ev(pg, BB)
        RES["nav_scrim"] = ev(pg, "(function(){var s=getComputedStyle(document.getElementById('nav-widget'));"
                                  "return JSON.stringify({pad:s.paddingTop,bg:(s.backgroundImage||'none').slice(0,60)})})()")
    b.close()

# 3. floor arithmetic on the live readings
def parse(k):
    raw = RES.get(k)
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except Exception:
            return None
    return raw

for k in ("state_aor", "state_world"):
    d = parse(k)
    if d:
        plates = [x for x in d.get("bb", []) if x[2] == 640 and x[3] == 640]
        RES[k + "_plate_px"] = [{ "show": x[0], "scale": x[1], "px": round(x[1] * 640, 1)} for x in plates]
        if plates:
            px = plates[0][1] * 640
            RES[k + "_floor_ok"] = "PASS" if px >= 131.5 else "FAIL"

RES["done"] = time.strftime("%H:%M:%S")
save()
print(json.dumps(RES, indent=1))
