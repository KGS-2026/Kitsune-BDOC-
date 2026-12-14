// ============================================================
// BDOC PHASE 2 MODULE: cesium-init.js
// Cesium.Viewer construction + atmosphere/skybox/lighting/imagery layers
// Extracted from index.html lines 1267-1916 (Turn 12, 2026-04-22)
// Loaded AFTER the inline shell <script> so CFG, `let V`, and helper functions
// (togL, etc.) are all defined by the time this top-level code runs.
// `var toggle3DTerrain`/`var setBasemap` etc. land on `window` because they're
// at top level here (originally inside a try{} where var-hoisting kept them global).
// Depends on:
//   CFG, V (let V from shell — assigned via shared Script lexical env),
//   Cesium (global from cesium.js), document, window, EventLog, console
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
// ═══════════════════════════════════════════
// SECTION 7: CESIUM INIT
// ═══════════════════════════════════════════
// P156b: one colour grade for the satellite base layer, used at init and by setBasemap().
// p68's grade (sat 1.25 / contrast 1.12–1.16 / gamma 0.92) read as over-processed next to
// Google Earth; this is a light lift that keeps the photo looking like a photo.
window.BDOC_SAT_GRADE={brightness:0.88,contrast:1.02,saturation:0.82,gamma:1.12}; // imagery-fix-p1: glare clamp — exposure down, desaturate, lift mids via gamma
// P156g: a touch long-press opens the context menu (index.html); its release must not ALSO
// act as a tap (select an entity, place a marker, finish a map pick). Every LEFT_CLICK handler
// — the Viewer's own selection, battle tools, Mesh World, Network Builder — goes through
// setInputAction, so one guard here covers them all. Installed before the Viewer is built.
(function(){
  try{
    const P=Cesium.ScreenSpaceEventHandler.prototype,orig=P.setInputAction;
    P.setInputAction=function(action,type,modifier){
      if(type===Cesium.ScreenSpaceEventType.LEFT_CLICK&&typeof action==='function'){
        const a=action;
        action=function(){const lp=window._bdocLongPress;if(lp&&(lp.active||Date.now()<lp.until))return;return a.apply(this,arguments)};
      }
      return orig.call(this,action,type,modifier);
    };
  }catch(e){console.warn('[P156g click guard]',e)}
})();
// ── P154: HORIZON-AWARE DEPTH TEST (bug: "markers visible through the earth") ──
// ~180 markers set disableDepthTestDistance to 5e6 m or Infinity so clamped icons
// are never swallowed by terrain. Side effect: anything within that distance draws
// THROUGH the planet once it slips past the horizon (Infinity = always). Fix in one
// place: every large/infinite value is swapped for ONE shared dynamic property whose
// value is the camera's current horizon distance. Inside the horizon → depth test off
// (terrain can't eat clamped icons); beyond it → normal depth test, globe occludes.
// Set before any entity exists; covers billboards, points and labels everywhere.
window.BDOC_DDTD=(function(){
  const p={_v:5e6,get isConstant(){return false},definitionChanged:new Cesium.Event(),
    getValue(){return this._v},equals(o){return o===this},clone(){return this}};
  const R=6378137;
  p.update=function(h){
    h=Math.max(1,h||1);
    // straight-line distance from camera to its geometric horizon, minus 2% margin
    p._v=Math.min(5e6,Math.sqrt((R+h)*(R+h)-R*R)*0.98);
  };
  // Cesium's graphics properties are non-configurable accessors, but every graphics
  // constructor funnels its options through prototype.merge() — wrap that.
  function swap(g){
    try{
      const cur=g.disableDepthTestDistance;
      if(!cur||cur===p||!cur.isConstant)return;
      const n=cur.getValue();
      if(typeof n==='number'&&n>=1e6)g.disableDepthTestDistance=p;
    }catch(_){}
  }
  [Cesium.BillboardGraphics,Cesium.PointGraphics,Cesium.LabelGraphics].forEach(function(G){
    try{
      const om=G.prototype.merge;
      if(typeof om!=='function')return;
      G.prototype.merge=function(src){om.call(this,src);swap(this);};
    }catch(e){console.warn('[P154 depth patch]',e)}
  });
  return p;
})();
// p226: no Cesium ion. The free ion plan is for personal, non-commercial use, and the token used to sit
// in index.html. CesiumJS also ships Cesium's own demo ion and ArcGIS tokens as defaults; both are
// blanked so no layer can quietly fall back to them. Map sources: js/bdoc-basemap.js.
try{Cesium.Ion.defaultAccessToken='';if(Cesium.ArcGisMapService)Cesium.ArcGisMapService.defaultAccessToken=''}catch(_){}
const _BM=window.BDOCBasemap||null;
try{
// imagery-fix-p1 (P3): one compact corner credit stamp — every map credit collects into
// #bdocMapCredits (bottom-right, one line, 10px). The 'Data attribution' expand link and
// the lightbox stay intact, so provider attributions remain one click away (compliant).
let _creditBox=document.getElementById('bdocMapCredits');
if(!_creditBox){_creditBox=document.createElement('div');_creditBox.id='bdocMapCredits';document.body.appendChild(_creditBox);}
V=new Cesium.Viewer('cesiumContainer',{animation:false,baseLayerPicker:false,fullscreenButton:false,vrButton:false,geocoder:false,homeButton:false,infoBox:true,sceneModePicker:false,selectionIndicator:true,timeline:false,navigationHelpButton:false,creditContainer:_creditBox,contextOptions:{webgl:{preserveDrawingBuffer:true}},baseLayer:new Cesium.ImageryLayer(new Cesium.UrlTemplateImageryProvider({url:_BM?_BM.GIBS_BMNG:'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_NextGeneration/default/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg',maximumLevel:8}))});
// p210: the credit bar is back. It used to go into a detached <div> (and css hid .cesium-viewer-bottom),
// so no map credit ever showed. Cesium's own bar shows its logo and a "Data attribution" link
// listing every active layer's credit.
// p226: the credit line now names whatever the map is drawn from (Esri, NASA/USGS, Natural Earth,
// AWS Terrain Tiles) and changes with it; js/bdoc-basemap.js keeps one on-screen credit per source.
try{if(_BM)_BM.setCredit(Cesium,V,'base',_BM.CREDIT.nasa)}catch(_ce){console.warn('[BDOC] credit line',_ce)}
// imagery-fix-p1: US counties appear when the operator zooms in (camera-gated, not a boot cost)
try{
  let _countyOn=false;
  V.camera.percentageChanged=0.08;
  V.camera.changed.addEventListener(function(){
    try{
      if(!window.BDOCBasemap||!window.BDOCBasemap.setCountiesShow)return;
      const h=V.camera.positionCartographic.height;
      const on=_countyOn?(h<3.0e6):(h<2.2e6); /* p241 hysteresis */
      if(on!==_countyOn){_countyOn=on;window.BDOCBasemap.setCountiesShow(Cesium,V,on);}
      try{ if(window.BDOCBasemap.countyBoost){ const hh=V.camera.positionCartographic.height; window.BDOCBasemap.countyBoost(hh<4.0e5?2.6:1.0, hh<4.0e5?0.66:0.5); } }catch(_){}
      try{ if(window.BDOCBasemap.borderBoost){ window.BDOCBasemap.borderBoost(V.camera.positionCartographic.height); } }catch(_){} /* p246 border swell */
      try{ if(window.BDOCBasemap.labelHorizon){ window.BDOCBasemap.labelHorizon(Cesium,V); } }catch(_){} /* p251 limb labels */
    }catch(_){}
  });
}catch(_ce){console.warn('[BDOC] county gate',_ce)}
// p251 ENTITY-EVENT WATCHDOG. Every suspendEvents() window in BDOC is synchronous, so a timer tick
// can never land inside a legitimate one: a non-zero count here is a leak (a stray suspend, or a
// throw inside a batch). A leak stops EVERY entity added afterwards from ever being drawn; p233 to
// p250 lost aircraft, ships, quakes, alerts and cyber pins that way. Heal it and say so.
try{
  let _entLeakSeen=0;
  setInterval(function(){
    try{
      const ec=V&&V.entities;if(!ec)return;
      if((ec._suspendCount|0)>0){
        if(++_entLeakSeen<2)return;
        let guard=64;while((ec._suspendCount|0)>0&&guard--)ec.resumeEvents();
        console.warn('[BDOC] entity events were left suspended; resumed');
        try{V.scene.requestRender()}catch(_){}
      }
      _entLeakSeen=0;
    }catch(_){}
  },2500);
}catch(_){}
const s=V.scene;
// ── P119: ADAPTIVE RENDER GOVERNOR ──────────────────────────────
// Teardown finding: scene.requestRenderMode was false, so Cesium redrew at full
// framerate forever with nothing moving — pins the GPU on a laptop and is pure
// heat on a wall display left up all shift.
//
// Naive fix (requestRenderMode=true globally) breaks animated layers: SGP4
// satellites and ADS-B aircraft interpolate against the clock, and on-demand
// rendering makes them visibly choppy. So this is refcounted instead:
// continuous render ONLY while an animated layer is actually on.
//   BDOCRender.hold('sats')    -> continuous render while satellites are live
//   BDOCRender.release('sats') -> drop back to on-demand when the last holder exits
//   BDOCRender.kick()          -> one-shot redraw after a data/style update
try{
  s.requestRenderMode=true;
  // 30s: idle scenes re-render at most twice a minute so sun/lighting and the
  // day/night terminator keep drifting, while still saving ~99% of idle GPU.
  // (Audit fix: Infinity froze lighting entirely; 0.5 defeated requestRenderMode.)
  s.maximumRenderTimeChange=30;
  window.BDOCRender={
    _holds:new Set(),
    hold(tag){ this._holds.add(tag); this._apply(); },
    release(tag){ this._holds.delete(tag); this._apply(); },
    kick(){ try{ V.scene.requestRender(); }catch(_){ } },
    _apply(){
      const live=this._holds.size>0;
      try{
        V.scene.requestRenderMode=!live;
        if(live)V.scene.requestRender();
      }catch(_){ }
    },
    get active(){ return Array.from(this._holds); }
  };
  // Any camera move or entity mutation already triggers Cesium's own
  // requestRender(); this covers imagery tile loads settling in.
  // P154: a single kick when the queue hits 0 was not enough — Cesium uploads and
  // reprojects the last imagery textures over the NEXT few frames, so on-demand mode
  // froze on a half-drawn globe (blank navy streets/topo at city zoom, terrain with
  // holes) until the user nudged the camera. Hold continuous render for the whole
  // load and ~1.2 s past the drain, then drop back to on-demand.
  let _tileRelease=null;
  V.scene.globe.tileLoadProgressEvent.addEventListener(n=>{
    if(n>0){
      if(_tileRelease){clearTimeout(_tileRelease);_tileRelease=null;}
      if(!window.BDOCRender._holds.has('tiles'))window.BDOCRender.hold('tiles');
    }else if(window.BDOCRender._holds.has('tiles')&&!_tileRelease){
      _tileRelease=setTimeout(()=>{_tileRelease=null;window.BDOCRender.release('tiles');window.BDOCRender.kick();},1200);
    }
  });
  // Kill rendering when tab is backgrounded (PWA + Meshtastic battery win)
  document.addEventListener('visibilitychange',()=>{
    try{
      V.useDefaultRenderLoop=!document.hidden;
      if(!document.hidden)window.BDOCRender.kick();
    }catch(_){ }
  });
}catch(e){console.warn('[RenderGovernor] init failed, falling back to continuous render',e);try{V.scene.requestRenderMode=false}catch(_){}}
// P154: horizon-aware depth test value tracks the camera every frame (one sqrt).
try{V.scene.preRender.addEventListener(()=>{try{window.BDOC_DDTD.update(V.camera.positionCartographic.height)}catch(_){}})}catch(_){}
// ── INFOBOX SCRIPT FIX (Cesium 1.104) ──
// Cesium sandboxes the infoBox iframe as "allow-same-origin allow-popups allow-forms"
// — deliberately OMITTING allow-scripts as an XSS guard. That kills every onclick
// button inside entity description cards (Zoom In/Out, Go Back, SAT VIEW, etc.).
// All card HTML is built by OUR code from trusted API data (escaped via esc()),
// so re-enabling scripts is safe here. The frame exists immediately after viewer
// construction; set the sandbox once and force a reload so it takes effect.
// p180: + allow-popups-to-escape-sandbox. Without it a tab opened from a card ("OPEN SOURCE →",
// "Copernicus ↗") inherits this sandbox, and Chrome refuses any page that sends a
// Cross-Origin-Opener-Policy header in a sandboxed tab: atlas.ripe.net showed
// "refused to connect" (ERR_BLOCKED_BY_RESPONSE). The links keep rel="noopener noreferrer".
try{
  if(V.infoBox&&V.infoBox.frame){
    V.infoBox.frame.setAttribute('sandbox','allow-same-origin allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms');
    V.infoBox.frame.src='about:blank';
  }
}catch(e){console.warn('[infoBox sandbox fix]',e)}
// ── P154: DOUBLE-CLICK NO LONGER HIJACKS THE CAMERA ──
// Cesium's stock double-click sets viewer.trackedEntity on whatever is under the
// cursor. Finishing an FSCL/phase line with a double-click therefore locked the
// camera onto the vertex just placed, and a bullseye's invisible ring fill caught
// every "double-click off target" and re-locked it ("won't detach"). New rules:
//   • drawing (battle mode) owns double-click — camera is never touched
//   • moving tracks (aircraft/ships/sats) still follow on double-click
//   • static or user-drawn markers: smooth zoom toward them, no lock
//   • double-click empty map or press ESC → release any lock
try{
  const _dbl=V.cesiumWidget.screenSpaceEventHandler;
  const _release=function(){
    if(V.trackedEntity){V.trackedEntity=undefined;}
    try{const ti=document.getElementById('trackIndicator');if(ti)ti.remove()}catch(_){}
    try{if(typeof _trackedHex!=='undefined')_trackedHex=null}catch(_){}
  };
  window.BDOC_releaseCamera=_release;
  _dbl.removeInputAction(Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
  _dbl.setInputAction(function(e){
    if(typeof battleMode!=='undefined'&&battleMode)return;
    let ent=null;
    try{const pk=V.scene.pick(e.position);if(pk&&pk.id instanceof Cesium.Entity)ent=pk.id;}catch(_){}
    if(!ent){_release();return;}
    const now=V.clock.currentTime;
    let pos=null;try{pos=ent.position&&ent.position.getValue(now)}catch(_){}
    const userDrawn=!!(window.BDOCUndo&&BDOCUndo.owns&&BDOCUndo.owns(ent));
    const moving=!!(ent.position&&!ent.position.isConstant);
    if(pos&&moving&&!userDrawn&&(ent.billboard||ent.point||ent.model)){V.trackedEntity=ent;return;}
    _release();
    if(pos){
      const c=Cesium.Cartographic.fromCartesian(pos);
      const h=Math.max(1500,V.camera.positionCartographic.height*0.45);
      V.camera.flyTo({destination:Cesium.Cartesian3.fromRadians(c.longitude,c.latitude,h),duration:1.0});
    }
  },Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);
  document.addEventListener('keydown',function(ev){
    if(ev.key!=='Escape')return;
    const t=ev.target&&ev.target.tagName;if(t==='INPUT'||t==='TEXTAREA')return;
    if(V.trackedEntity){_release();try{af('var(--t2)','Camera released')}catch(_){}}
  });
}catch(e){console.warn('[P154 dblclick]',e)}
// ── UNIVERSAL SELECTION SAFETY NET ──
// PDF #1 issue ("nothing propagates when selected"): the infoBox engine works, but
// individual layers create click-targets that are missing a name (→ UUID title looks
// broken) and/or a description (→ blank popup body reads as "nothing happened").
// Rather than audit 40+ layers, backfill at the single selection chokepoint: whenever
// an entity is selected, ensure it has a readable title and a non-empty popup body
// synthesized from whatever data the entity carries (name, position, properties).
try{
  V.selectedEntityChanged.addEventListener(function(ent){
    if(!ent)return;
    // 1) Title fallback — never show a raw UUID. Cesium shows entity.id as the
    // infoBox title when name is empty, which surfaces our generated UUIDs.
    try{
      if(!ent.name){
        let t=null;
        if(ent.label&&ent.label.text){try{t=ent.label.text.getValue(V.clock.currentTime);}catch(_){}}
        if(!t&&ent.properties&&ent.properties.name){try{t=ent.properties.name.getValue(V.clock.currentTime);}catch(_){}}
        if(t)ent.name=(''+t).split('\n')[0].slice(0,48);
      }
    }catch(_){}
    // 2) Description fallback — synthesize a minimal card if the layer gave none.
    try{
      let hasDesc=false;
      if(ent.description){try{hasDesc=!!(ent.description.getValue(V.clock.currentTime)||'').trim();}catch(_){hasDesc=true;}}
      if(!hasDesc){
        const now=V.clock.currentTime;
        let title=ent.name; if(!title&&ent.label&&ent.label.text){try{title=ent.label.text.getValue(now);}catch(_){}}
        title=title?(''+title).split('\n')[0]:'Selected Object';
        let lat=null,lon=null;
        try{const p=ent.position&&ent.position.getValue(now);if(p){const c=Cesium.Cartographic.fromCartesian(p);lat=Cesium.Math.toDegrees(c.latitude);lon=Cesium.Math.toDegrees(c.longitude);}}catch(_){}
        let rows='';
        if(lat!=null&&lon!=null)rows+='<tr><td style="color:#4a5068;padding:3px 8px 3px 0">POSITION</td><td style="color:#c8ccd6">'+lat.toFixed(4)+'\u00B0, '+lon.toFixed(4)+'\u00B0</td></tr>';
        try{ if(ent.properties&&ent.properties.propertyNames){
          ent.properties.propertyNames.slice(0,8).forEach(function(pn){
            let v=null;try{v=ent.properties[pn].getValue(now);}catch(_){}
            if(v!=null&&typeof v!=='object'){const safe=(''+v).replace(/[<>&]/g,'').slice(0,80);rows+='<tr><td style="color:#4a5068;padding:3px 8px 3px 0">'+(''+pn).toUpperCase().replace(/[<>&]/g,'').slice(0,24)+'</td><td style="color:#c8ccd6">'+safe+'</td></tr>';}
          });
        }}catch(_){}
        ent.description='<div style="font-family:\'JetBrains Mono\',monospace;font-size:11px;max-width:380px;background:#0a0e14;padding:14px;border-radius:2px;border:1px solid #1e2436;color:#c8ccd6">'
          +'<div style="color:#E8B349;font-size:14px;font-weight:700;letter-spacing:1px;margin-bottom:8px;padding-bottom:8px;border-bottom:1px solid #1e2436">'+(''+title).replace(/[<>&]/g,'').slice(0,60)+'</div>'
          +'<table style="width:100%;border-collapse:collapse;font-size:10px">'+(rows||'<tr><td style="color:#4a5068">No additional metadata available for this marker.</td></tr>')+'</table>'
          +'<div style="margin-top:8px;font-size:7px;color:#1e2436;letter-spacing:1px;text-align:right">KITSUNE BDOC</div></div>';
      }
    }catch(_){}
    // 3) p159b — DATA AGE on every selected live entity (HANDOFF open item #2).
    // An analyst must know whether a track is 40 s or 40 min old. p229 A4: entities
    // are stamped `_bdocAt` when they ARRIVE (collection watchers installed right
    // after this hook), and the popup gets an "AS OF" row. Entities carrying their
    // own timestamp property use that. The old per-collection `_bdocLoadedAt` was
    // written HERE, at click time, reset whenever the shared V.entities count had
    // changed — every marker without its own time happily reported "0 s old" for
    // as long as it lived.
    try{
      const col=ent.entityCollection;
      if(col){
        let at=ent._bdocAt||null;
        if(ent.properties){
          for(const k of ['ts','time','seen','timestamp','last_seen','lastSeen','acq_time','acq_date','updated','date']){
            try{const v=ent.properties[k]&&ent.properties[k].getValue(V.clock.currentTime);
              if(v){const d=(typeof v==='number')?new Date(v<2e10?v*1000:v):new Date(v);if(!isNaN(d))at=d.getTime();if(at)break;}
            }catch(_){}
          }
        }
        if(!at){
          // p229 A4: no arrival stamp and no own time — say so, don't invent one.
          const row='<div data-bdoc-age="1" style="margin-top:10px;padding-top:8px;border-top:1px solid rgba(255,255,255,0.08);font-family:\'JetBrains Mono\',monospace;font-size:10px;color:#8B919A;display:flex;justify-content:space-between;gap:12px"><span>AS OF UNKNOWN</span><span style="color:#8B919A">\u25CF age unknown</span></div>';
          let d='';try{d=ent.description?(ent.description.getValue(V.clock.currentTime)||''):'';}catch(_){d='';}
          if(d&&d.indexOf('data-bdoc-age')<0){const i=d.lastIndexOf('</div>');ent.description=(i>0)?d.slice(0,i)+row+d.slice(i):d+row;}
          return;
        }
        const ageS=Math.max(0,Math.round((Date.now()-at)/1000));
        const age=ageS<90?ageS+' s':ageS<5400?Math.round(ageS/60)+' min':ageS<172800?(ageS/3600).toFixed(1)+' h':Math.round(ageS/86400)+' d';
        const tone=ageS<300?'#3FB950':ageS<3600?'#E8B349':'#DA3633';
        const iso=new Date(at).toISOString().replace('T',' ').slice(0,19)+'Z';
        const row='<div data-bdoc-age="1" style="margin-top:10px;padding-top:8px;border-top:1px solid rgba(255,255,255,0.08);font-family:\'JetBrains Mono\',monospace;font-size:10px;color:#8B919A;display:flex;justify-content:space-between;gap:12px"><span>AS OF '+iso+'</span><span style="color:'+tone+'">\u25CF '+age+' old</span></div>';
        let d='';try{d=ent.description?(ent.description.getValue(V.clock.currentTime)||''):'';}catch(_){d='';}
        if(d&&d.indexOf('data-bdoc-age')<0){
          const i=d.lastIndexOf('</div>');
          ent.description=(i>0)?d.slice(0,i)+row+d.slice(i):d+row;
        }
      }
    }catch(_){}
  });
}catch(e){console.warn('[selection safety net]',e)}
// p229 A4 — arrival stamping. Record WHEN each entity actually landed so the popup's
// "AS OF" tells the truth. Sources that MOVE an existing entity instead of replacing
// it (adsb planes, vessels, satellites) keep their arrival stamp unless the module
// sets _bdocAt itself on update — layers re-added per poll re-stamp automatically.
try{
  const __stampCol=function(col){
    if(!col||col.__bdocStamp)return;
    col.__bdocStamp=true;
    const mark=function(e){try{e._bdocAt=e._bdocAt||Date.now();}catch(_){}}
    try{col.values.forEach(mark);}catch(_){}
    try{col.collectionChanged.addEventListener(function(c,added){const t=Date.now();(added||[]).forEach(mark);try{c._bdocArrivedAt=t}catch(_){}});}catch(_){}
  };
  __stampCol(V.entities);
  if(V.dataSources){
    V.dataSources.dataSourceAdded.addEventListener(function(c,ds){
      try{const t=Date.now();(ds.entities.values||[]).forEach(function(e){e._bdocAt=e._bdocAt||t;});__stampCol(ds.entities);}catch(_){}
    });
  }
}catch(e){console.warn('[A4 arrival stamps]',e)}
// ── GOOGLE EARTH-GRADE RENDERING ──
s.backgroundColor=Cesium.Color.fromCssColorString('#000000');
s.globe.baseColor=Cesium.Color.fromCssColorString('#0a1628'); // Deep ocean blue when tiles haven't loaded
s.globe.showGroundAtmosphere=true;s.globe.enableLighting=true;s.globe.depthTestAgainstTerrain=true;
s.fog.enabled=true;s.fog.density=0.000015;s.fog.minimumBrightness=0.03; // p68: halved density — was hazing terrain at country zoom
// Atmosphere scattering — match Google Earth's clean blue limb
s.globe.atmosphereLightIntensity=6.0; // p68: 10.0 washed the limb milky-white; 6.0 keeps blue glow w/o bleaching imagery
s.globe.atmosphereRayleighCoefficient=new Cesium.Cartesian3(5.5e-6,13.0e-6,28.4e-6);
s.globe.atmosphereMieCoefficient=new Cesium.Cartesian3(21e-6,21e-6,21e-6);
s.globe.atmosphereMieAnisotropy=0.9;
s.globe.lightingFadeOutDistance=1e7;s.globe.lightingFadeInDistance=2e7;
s.globe.nightFadeOutDistance=1e7;s.globe.nightFadeInDistance=5e7;
// Sky atmosphere — clean blue glow, no color artifacts
s.skyAtmosphere.hueShift=0.0;s.skyAtmosphere.saturationShift=0.0;s.skyAtmosphere.brightnessShift=0.0;
s.skyAtmosphere.show=true;
// ── P111: GPU-ADAPTIVE QUALITY LADDER (Radio Garden technique, ported to Cesium) ──
// Three-tier: Tier 1 (weak mobile) → low res, Tier 2 (mid) → standard, Tier 3 (desktop/M-series) → retina.
// Radio Garden proved this doubles/triples frame rate on weak hardware with imperceptible visual cost.
// detect-gpu (MIT) not available as CDN module here — use WebGL renderer heuristic instead.
(function applyGPUQuality() {
  try {
    const canvas = V.scene.canvas;
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    const renderer = (gl && (gl.getExtension('WEBGL_debug_renderer_info') || {UNMASKED_RENDERER_WEBGL: null})) || {};
    const rStr = (renderer.UNMASKED_RENDERER_WEBGL ? gl.getParameter(renderer.UNMASKED_RENDERER_WEBGL) : '') || '';
    // Tier detection: Tier 3 = discrete GPU / Apple Silicon, Tier 1 = mobile/integrated
    // P163i: iPadOS Safari sends a Mac desktop user agent ("Macintosh"), so /ipad/ never
    // matched and every iPad got Tier 3 — 2x retina, 400-tile cache, sibling preloading on
    // top of 4x MSAA — which runs past Safari's per-tab memory limit and kills the page.
    // A "Mac" with a multi-touch screen is an iPad.
    const isIPadOS = /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;
    const isMobile = /android|iphone|ipad|mobile/i.test(navigator.userAgent) || isIPadOS;
    const isLowGPU = /Mali-G[0-9]{2}[^0-9]|Mali-T|PowerVR|SGX|Adreno [0-9]{3}[^0-9]/i.test(rStr) || isMobile;
    // p229 A2: the old "not-low implies high" made tier 2 UNREACHABLE — every desktop,
    // including weak integrated GPUs and software renderers, was handed the tier-3
    // settings (finest tiles, 4x MSAA, 2x res). SwiftRenderer/software = weakest tier.
    const isSoftGPU = /SwiftShader|llvmpipe|Software|Basic Render/i.test(rStr);
    const isHighGPU = /NVIDIA|Radeon RX|GeForce|Intel Iris|Apple M[0-9]|Intel.*Arc/i.test(rStr) && !isSoftGPU;
    const tier = (isSoftGPU || isLowGPU) ? 1 : (isHighGPU ? 3 : 2);
    const dpr = window.devicePixelRatio || 1;
    // Quality settings per tier
    const Q = {
      1: { resScale: Math.min(dpr, 1.0), sse: 2.5, fog: 0.000025 },   // weak mobile — cut res, coarser tiles
      2: { resScale: Math.min(dpr, 1.5), sse: 2.0, fog: 0.000015 },   // mid — current defaults
      3: { resScale: Math.min(dpr, 2.0), sse: 1.5, fog: 0.000010 },   // desktop/retina
    };
    const q = Q[tier];
    V.scene.globe.maximumScreenSpaceError = q.sse;
    V.resolutionScale = q.resScale;
    V.scene.fog.density = q.fog;
    window._bdocGPUTier = tier;
    console.log('[BDOC P111] GPU tier', tier, '| resScale', q.resScale, '| SSE', q.sse, '| renderer:', rStr.slice(0, 60) || '(hidden)');
    EventLog.add('info', 'GPU quality tier ' + tier + ' applied');
  } catch(e) { console.warn('[BDOC P111] GPU ladder:', e.message); }
})();

// P154: tile cache sized to the GPU tier. Cesium's default (100 tiles) evicts terrain +
// imagery the moment you pan back, so 3D terrain re-downloads and re-meshes on every
// pass ("terrain not fully rendering / loading slow"). Siblings preloaded on desktop
// so panning reveals already-meshed tiles instead of holes.
try{
  const _t=window._bdocGPUTier||2;
  s.globe.tileCacheSize=_t>=3?400:_t===2?250:120;
  s.globe.preloadSiblings=_t>=3;
  s.globe.preloadAncestors=true;
}catch(e){console.warn('[P154 tile cache]',e)}
// Anti-aliasing
// P156b: 4x MSAA on WebGL2 (Cesium's default there), FXAA only as the WebGL1 fallback.
// FXAA on top of MSAA re-blurred every imagery texel and label edge — the main reason the
// globe looked soft next to Google Earth. Settings → Antialiasing can still pick FXAA.
// p229 A3: tier 1 (phones/tablets — the P163i iPads) pays a heavy fragment cost for 4x
// MSAA; it now boots with MSAA 1 + FXAA. Desktop tiers keep the P156b look untouched.
try{
  const _t1=(window._bdocGPUTier||2)===1;
  if(s.context.webgl2){s.msaaSamples=_t1?1:4;s.postProcessStages.fxaa.enabled=_t1;}
  else{s.postProcessStages.fxaa.enabled=true;}
  const _aa=document.getElementById('setAA');if(_aa)_aa.value=s.context.webgl2?'msaa':'fxaa';
}catch(e){console.warn('[P156b AA]',e);s.postProcessStages.fxaa.enabled=true;}
// ═══ BLOOM — glow on bright markers/city-lights (spike 2026-06-25, the "alive" aesthetic) ═══
// Only pixels brighter than threshold bloom, so terrain/ocean stay crisp; bright billboards/lights glow.
try{
  const _bloom=s.postProcessStages.bloom;
  _bloom.enabled=true;
  _bloom.uniforms.glowOnly=false;
  _bloom.uniforms.contrast=119;      // p68 re-tune: old 232/0.45/2.7/6.3 bloomed the whole daylight hemisphere → washed-out look
  _bloom.uniforms.brightness=-0.3;   // p68: negative brightness = only genuinely bright pixels (markers/lights) glow
  _bloom.uniforms.delta=0.9;
  _bloom.uniforms.sigma=3.0;
  _bloom.uniforms.stepSize=1.0;
  // ═══ P110: ZOOM-ADAPTIVE BLOOM ═══
  // Static bloom washes out bright terrain (snow/sunlit rock) at close zoom because those
  // pixels cross the fixed threshold. Scale bloom by camera height: high altitude keeps the
  // "alive" city-lights glow; close in, crush brightness/contrast/sigma so only genuine
  // point-lights & markers bloom and terrain reads crisp. Travon 2026-08: "bloom too much zoomed in."
  try{
    const _clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
    const _tuneBloom=()=>{
      const h=V.camera.positionCartographic.height;           // metres above ellipsoid
      // P110d (Travon 2026-08, FOURTH pass — still too much bloom zoomed in per screenshot):
      // raise the hard-off cutoff from 40km to 120km, and start the fade band higher so the
      // glow only returns at real orbital-ish altitude. Terrain stays crisp through city-zoom.
      // P154: light basemaps (streets/topo/terrain) are already near-white — any bloom
      // turns them into a white sheet at regional zoom. Bloom is a dark-map effect only.
      if(h<120000||window._bdocBloomOff||window._bdocFilterBloomOff){ _bloom.enabled=false; return; }
      _bloom.enabled=true;
      // 120km → 600km fade band back to the original "alive" look.
      // P156b: lighter — higher threshold and tighter radius, so markers and city lights
      // still glow but the sunlit hemisphere no longer picks up a soft haze.
      const t=_clamp((h-120000)/(600000-120000),0,1);
      _bloom.uniforms.brightness=-0.7+0.25*t;   // -0.70 near band → -0.45 far (was -0.60 → -0.30)
      _bloom.uniforms.contrast=130-11*t;         // 130 near → 119 far (original)
      _bloom.uniforms.sigma=1.2+1.0*t;           // 1.2 near → 2.2 far (was 1.4 → 3.0)
    };
    _tuneBloom();
    window._bdocRetuneBloom=function(){_tuneBloom();try{V.scene.requestRender()}catch(_){}};
    V.camera.changed.addEventListener(_tuneBloom);
    V.camera.percentageChanged=0.15;             // fire changed more readily on zoom
  }catch(e){console.warn('[BDOC bloom adaptive]',e)}
}catch(e){console.warn('[BDOC bloom]',e)}
// ═══ P68: PROFESSIONAL IMAGERY COLOR GRADE ═══
// Stock ESRI World Imagery renders a little flat in Cesium. P156b toned p68's heavy grade
// down to a light lift (window.BDOC_SAT_GRADE, top of file) so it still reads as a photo.
// Base layer only — data overlays unaffected.
try{
  const _base=V.imageryLayers.get(0);
  if(_base)Object.assign(_base,window.BDOC_SAT_GRADE); // P156b: was sat 1.25 / contrast 1.12 / gamma 0.92 / brightness 1.02
}catch(e){console.warn('[BDOC color grade]',e)}
// ═══ CAMERA CONTROLLER — Google-Earth-style joystick feel ═══
// Phase 14 fix (2026-05-12): Cesium defaults park tilt on middle-click — most users have no middle button.
// Map RIGHT_DRAG + CTRL+LEFT_DRAG + PINCH onto tilt. Clamp zoom range. Tune inertia so the camera doesn't snap-stop.
try{
  const ssc=s.screenSpaceCameraController;
  ssc.minimumZoomDistance=1.5;
  ssc.maximumZoomDistance=25000000;
  ssc.enableTilt=true;
  ssc.enableLook=true;
  ssc.enableRotate=true;
  ssc.enableTranslate=true;
  ssc.enableZoom=true;
  ssc.inertiaSpin=0.5;
  ssc.inertiaTranslate=0.5;
  ssc.inertiaZoom=0.6;
  ssc.tiltEventTypes=[
    Cesium.CameraEventType.RIGHT_DRAG,
    Cesium.CameraEventType.PINCH,
    {eventType:Cesium.CameraEventType.LEFT_DRAG,modifier:Cesium.KeyboardEventModifier.CTRL}
  ];
  ssc.zoomEventTypes=[Cesium.CameraEventType.WHEEL,Cesium.CameraEventType.PINCH];
  ssc.rotateEventTypes=[Cesium.CameraEventType.LEFT_DRAG];
  ssc.lookEventTypes=[
    {eventType:Cesium.CameraEventType.LEFT_DRAG,modifier:Cesium.KeyboardEventModifier.SHIFT}
  ];
  console.log('[BDOC] Camera controller configured — RIGHT_DRAG tilt, SHIFT+LEFT look-around');
}catch(camErr){console.warn('[BDOC] Camera controller config failed:',camErr.message)}
// ═══ HD MILKY WAY SKYBOX (v2 — pixel-accurate dense starfield) ═══
(function(){
// P76: was a hard 2048. Six faces of 2048^2 RGBA is ~100 MB of canvas memory
// before texture upload, which throws on integrated GPUs and iPads -- and the
// resulting exception was being reported to users as a bad Cesium token.
// Scale the skybox to what the device can actually afford.
const SZ=(function(){
  try{
    var mem=navigator.deviceMemory||4;
    // P163i: iPadOS reports as a Mac; a Mac with a multi-touch screen is an iPad.
    var mobile=/android|iphone|ipad|mobile/i.test(navigator.userAgent)||(/Macintosh/.test(navigator.userAgent)&&navigator.maxTouchPoints>1);
    if(mobile||mem<=2)return 512;
    if(mem<=4)return 1024;
    return 2048;
  }catch(_){return 1024}
})();
function H(s,i){return((Math.sin(s+i*127.1)*43758.5453)%1+1)%1;}
function H2(s,i){return((Math.sin(s+i*269.5)*17624.87)%1+1)%1;}
function H3(s,i){return((Math.sin(s+i*431.3)*28947.12)%1+1)%1;}
function mkFace(seed,mwI,mwY,mwH){
var c=document.createElement('canvas');c.width=c.height=SZ;
var ctx=c.getContext('2d');
// Black space
ctx.fillStyle='#000003';ctx.fillRect(0,0,SZ,SZ);
var id=ctx.getImageData(0,0,SZ,SZ),d=id.data;
// --- Pass 1: Milky Way glow (paint before stars so stars sit on top) ---
if(mwI>0){
var cy=SZ*mwY,bh=SZ*mwH;
// Precompute wave per x — avoids 4M+ redundant Math.sin calls (saves ~800ms across 6 faces)
var waveArr=new Float32Array(SZ);
for(var wx=0;wx<SZ;wx++) waveArr[wx]=Math.sin(wx*0.003+seed)*0.3+0.7;
for(var y=0;y<SZ;y++){
var dy=Math.abs(y-cy)/(bh*0.5);
if(dy>1)continue;
var band=Math.exp(-dy*dy*3)*mwI;
for(var x2=0;x2<SZ;x2++){
var p=(y*SZ+x2)*4;
// Warm MW glow
var wave=waveArr[x2];
var glow=band*wave;
d[p]+=Math.min(255-d[p],glow*28|0);
d[p+1]+=Math.min(255-d[p+1],glow*24|0);
d[p+2]+=Math.min(255-d[p+2],glow*18|0);
}
}
// Nebula patches — very subtle colored regions
for(var n=0;n<6;n++){
var nx=H(seed+900,n)*SZ,ny=cy-bh*0.25+H2(seed+900,n)*bh*0.5;
var nr=40+H3(seed+900,n)*80;
var cr=n%3===0?35:n%3===1?15:25,cg=n%3===0?12:n%3===1?20:10,cb=n%3===0?8:n%3===1?35:28;
for(var py=Math.max(0,ny-nr|0);py<Math.min(SZ,ny+nr|0);py++){
for(var px=Math.max(0,nx-nr|0);px<Math.min(SZ,nx+nr|0);px++){
var dd=Math.sqrt((px-nx)*(px-nx)+(py-ny)*(py-ny));
if(dd>nr)continue;
var f=Math.exp(-dd*dd/(nr*nr*0.3))*mwI*0.4;
var pp=(py*SZ+px)*4;
d[pp]+=Math.min(255-d[pp],f*cr|0);
d[pp+1]+=Math.min(255-d[pp+1],f*cg|0);
d[pp+2]+=Math.min(255-d[pp+2],f*cb|0);
}}
}
}
// --- Pass 2: Background star dust — 40000 single-pixel faint stars ---
for(var i=0;i<40000;i++){
var sx=H(seed,i)*SZ|0,sy=H2(seed,i)*SZ|0;
if(sx<0||sx>=SZ||sy<0||sy>=SZ)continue;
var br=H3(seed,i);
var a=20+br*60|0;
var p2=(sy*SZ+sx)*4;
d[p2]=Math.min(255,d[p2]+a);d[p2+1]=Math.min(255,d[p2+1]+a);d[p2+2]=Math.min(255,d[p2+2]+a);
}
// --- Pass 3: Bright stars — 800 visible stars, 1-2px ---
for(var i=0;i<800;i++){
var sx=H(seed+5000,i)*SZ|0,sy=H2(seed+5000,i)*SZ|0;
if(sx<1||sx>=SZ-1||sy<1||sy>=SZ-1)continue;
var br=H3(seed+5000,i);
var a2=120+br*135|0;
// Color temperature
var tc=H(seed+8000,i);
var r2=a2,g2=a2,b2=a2;
if(tc>0.92){r2=a2*0.75|0;g2=a2*0.85|0;b2=a2;}// blue-white
else if(tc>0.84){r2=a2;g2=a2*0.9|0;b2=a2*0.7|0;}// warm yellow
else if(tc>0.80){r2=a2;g2=a2*0.7|0;b2=a2*0.5|0;}// orange
var p3=(sy*SZ+sx)*4;
d[p3]=Math.min(255,r2);d[p3+1]=Math.min(255,g2);d[p3+2]=Math.min(255,b2);d[p3+3]=255;
// Top 15% brightest get a 1px cross for subtle sparkle
if(br>0.85){
var arms=[[0,-1],[0,1],[-1,0],[1,0]];
for(var ai=0;ai<4;ai++){var ap=((sy+arms[ai][1])*SZ+(sx+arms[ai][0]))*4;
d[ap]=Math.min(255,d[ap]+(a2*0.3|0));d[ap+1]=Math.min(255,d[ap+1]+(a2*0.3|0));d[ap+2]=Math.min(255,d[ap+2]+(a2*0.3|0));}
}
}
// --- Pass 4: MW dense star clusters (extra pixels in band) ---
if(mwI>0){
var cy2=SZ*mwY,bh2=SZ*mwH;
for(var i=0;i<20000*mwI;i++){
var sx=H(seed+20000,i)*SZ|0;
var sy=cy2-bh2*0.3+H2(seed+20000,i)*bh2*0.6|0;
if(sx<0||sx>=SZ||sy<0||sy>=SZ)continue;
var a3=15+H3(seed+20000,i)*50|0;
var p4=(sy*SZ+sx)*4;
d[p4]=Math.min(255,d[p4]+a3);d[p4+1]=Math.min(255,d[p4+1]+a3);d[p4+2]=Math.min(255,d[p4+2]+(a3*0.85|0));
}
}
ctx.putImageData(id,0,0);
return c;
}
s.skyBox=new Cesium.SkyBox({sources:{
positiveX:mkFace(1,0.85,0.48,0.45),
negativeX:mkFace(2,0.65,0.52,0.42),
positiveY:mkFace(3,0.25,0.85,0.30),
negativeY:mkFace(4,0.15,0.15,0.25),
positiveZ:mkFace(5,1.0,0.50,0.50),
negativeZ:mkFace(6,0.45,0.50,0.40)
}});
s.sun.glowFactor=2.5;s.sun.show=true;
s.moon.show=true;s.moon.textureUrl=undefined; // Use Cesium default moon texture
console.log('[BDOC] HD Milky Way skybox v2 — 6 faces @ '+SZ+'px, 60k+ stars/face');
})();
}catch(e){
  // P76: this used to say "Replace YOUR_CESIUM_ION_TOKEN", which was wrong for
  // every cause except an actually-bad token, and sent people chasing a
  // billing/API-key problem that did not exist. Report what really happened.
  console.error('[BDOC] globe init failed:', e);
  const c=document.getElementById('cesiumContainer');
  var _why='Unknown initialisation error';
  var _fix='Check the browser console for the full error.';
  try{
    var _probe=document.createElement('canvas');
    var _gl=_probe.getContext('webgl2')||_probe.getContext('webgl');
    var _msg=String((e&&e.message)||e||'');
    if(!_gl){
      _why='WebGL is not available in this browser';
      _fix='Enable hardware acceleration, or update your graphics driver.';
    }else if(/token|401|403|unauthor/i.test(_msg)){
      _why='A map service refused the request';
      _fix='Check ESRI_API_KEY in the Netlify settings, or remove it to use the NASA/USGS maps.';
    }else if(/memory|out of|allocat|texture|context lost/i.test(_msg)){
      _why='Ran out of GPU/graphics memory while building the scene';
      _fix='Close other tabs and reload. Low-memory devices fall back automatically.';
    }else if(/network|fetch|load|CORS/i.test(_msg)){
      _why='A required map resource failed to download';
      _fix='Check your connection; BDOC will use cached data if available.';
    }
  }catch(_){}
  c.style.background='radial-gradient(ellipse at 50% 45%,#141830 0%,#0a0e1a 60%)';
  c.innerHTML='<div style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);text-align:center;font-family:JetBrains Mono,monospace;max-width:460px">'
    +'<div style="font-size:56px;margin-bottom:14px">\uD83C\uDF0D</div>'
    +'<div style="font-size:11px;letter-spacing:3px;color:#888">GLOBE UNAVAILABLE</div>'
    +'<div style="font-size:10px;color:#E8B349;margin-top:10px">'+_why+'</div>'
    +'<div style="font-size:9px;color:#666;margin-top:6px">'+_fix+'</div>'
    +'<div style="font-size:8px;color:#444;margin-top:10px;font-family:monospace">'
    +String((e&&e.message)||e||'').slice(0,140).replace(/</g,'&lt;')+'</div>'
    +'</div>';
}
// ── NON-FATAL SUBSYSTEMS (isolated try/catch — failures logged, viewer survives) ──
try{
// ═══ 3D TERRAIN + BUILDINGS (toggle via left panel buttons) ═══
// Terrain is toggled via existing 3D TERRAIN button — not forced at init to avoid breaking imagery
// var (not let): must escape this try{} block to be visible from setBasemap()/toggle3DTerrain() in sibling try blocks
var _buildingsTileset=null;
const s=V.scene;
const il=s.globe.imageryLayers.get(0);
il._bdocBase=true; // p229 A1: ownership tag for setBasemap() removal. WAS _isBaseLayer — Cesium's ImageryLayer has a PRIVATE property of that exact name and rewrites it in ImageryLayerCollection._update on every change (lowest shown layer=true, everything else=false), so the mark was erased and the swap could never find old layers.
// P156b: shared satellite grade (was p68's 1.03 / 1.16 / 1.25 / 0.92 — over-processed)
Object.assign(il,window.BDOC_SAT_GRADE);
// ═══ PERSISTENT BORDERS + LABELS OVERLAY ═══
// Single high-res label layer — no stacking, no blur
// var (not let): setBasemap() lives in a sibling try{} block and needs access — let would block-scope these
var _bordersLayer=null,_labelsLayer=null;
(function initBordersOverlay(){
  // p226: was Esri's keyless World_Boundaries_and_Places tiles. Now one object with .show: Esri's
  // imagery labels when ESRI_API_KEY is set, Natural Earth borders and country names without it.
  // On by default, as before; setBasemap() applies the BORDERS toggle once the user changes map.
  if(!_BM)return;
  _labelsLayer=_BM.createBorders(Cesium,V);
  _bordersLayer=_labelsLayer;
  // imagery-fix-p1 (P0 fix): p226 never resolved the borders SOURCE at boot — useSource
  // was only reachable via the Esri-failure path, so mode stayed '' and the self-hosted
  // Natural Earth lines never rendered. Resolve NOW: no-key default (keyed upgrades
  // re-resolve inside setBasemap).
  try{ if(_bordersLayer&&_bordersLayer.useSource) _bordersLayer.useSource(null); }catch(_){}
})();
// ── P119: FIRST-PAINT FIX — no more black sphere ────────────────
// Teardown finding: camera parked at 18,000 km over lon 50 with enableLighting=true
// meant a cold load frequently landed on the NIGHT hemisphere — first frame was a
// black ball with floating labels, which reads as "broken app".
// Fix (teardown's preferred option b): open on the user's saved AOI if we have one;
// otherwise pick a starting longitude that is currently in DAYLIGHT, so land always
// reads on first paint. Subsolar longitude ~= 180 - (UTC_minutes / 1440 * 360).
(function(){
  let dest=null,alt=18000000;
  try{
    const a=JSON.parse(localStorage.getItem('bdoc_home_aoi')||'null');
    if(a&&typeof a.lat==='number'&&typeof a.lon==='number'&&(Date.now()-(a.ts||0))<30*86400*1000){
      dest={lon:a.lon,lat:a.lat};alt=2000000;   // open on their AO, not the whole globe
    }
  }catch(_){ }
  if(!dest){
    const d=new Date();
    const utcMin=d.getUTCHours()*60+d.getUTCMinutes();
    let sunLon=180-(utcMin/1440)*360;              // longitude of local solar noon
    if(sunLon>180)sunLon-=360; if(sunLon<-180)sunLon+=360;
    dest={lon:sunLon,lat:20};
  }
  try{
    V.camera.flyTo({destination:Cesium.Cartesian3.fromDegrees(dest.lon,dest.lat,alt),duration:0});
  }catch(e){
    V.camera.flyTo({destination:Cesium.Cartesian3.fromDegrees(50,25,18000000),duration:0});
  }
})();
// ═══ CESIUM RENDER ERROR RECOVERY (Phase 15c 2026-05-13) ═══
// Multi-stage recovery: removes last primitive (3D tilesets) → last entity (markers/polylines)
// → nukes problem layers as a last resort. Throttled to avoid recovery-loop death spiral.
(function(){
  let recoveryAttempts=0;
  let lastRecoveryT=0;
  // Phase 15f: clear Cesium's built-in error overlay + nudge re-render — runs after every recovery
  function clearErrorOverlayAndRetry(){
    setTimeout(()=>{
      try{
        const container=document.getElementById('cesiumContainer');
        if(container){
          const errPanels=container.querySelectorAll('.cesium-widget-errorPanel');
          errPanels.forEach(p=>p.remove());
        }
        if(V&&V.scene&&V.scene.requestRender)V.scene.requestRender();
      }catch(_){}
    },120);
  }
  V.scene.renderError.addEventListener(function(scene,error){
    const now=performance.now();
    if(now-lastRecoveryT<500){return} // debounce — Cesium re-fires error on next frame
    lastRecoveryT=now;
    recoveryAttempts++;
    console.error('[BDOC] Cesium render error #'+recoveryAttempts+':',error);
    EventLog.add('crit','Cesium render error #'+recoveryAttempts+': '+error.message);
    af('var(--rd)','RENDER ERROR: '+error.message.substring(0,80)+' — recovering ('+recoveryAttempts+'/5)…');

    let recovered=false;

    // STAGE 1: remove last-added 3D tileset primitive
    try{
      const prims=V.scene.primitives;
      for(let i=prims.length-1;i>=0;i--){
        const p=prims.get(i);
        if(p instanceof Cesium.Cesium3DTileset){
          console.warn('[BDOC] Removing last 3D tileset to recover:',p);
          try{
            if(typeof _google3dOn!=='undefined'&&_googleTileset===p){_google3dOn=false;_googleTileset=null;const b=document.getElementById('btnGoogle3d');if(b)b.classList.remove('bm-active')}
            if(typeof _3dBuildingsOn!=='undefined'&&_buildingsTileset===p){_3dBuildingsOn=false;_buildingsTileset=null;const b=document.getElementById('btn3d');if(b)b.classList.remove('bm-active')}
          }catch(_){}
          prims.remove(p);
          af('var(--yl)','Removed problematic 3D tileset — toggle it back on to retry');
          recovered=true;
          break;
        }
      }
    }catch(e){console.error('[BDOC] Primitive recovery failed:',e)}

    // STAGE 1.5: scan all entities for invalid / NaN / Infinity positions — primary cause of RangeError crash
    if(!recovered){
      try{
        const ents=V.entities.values;
        const t=V.clock.currentTime;
        const bad=[];
        // Cap scan at 2000 entities to avoid blocking the main thread
        const scanLimit=Math.min(ents.length,2000);
        for(let i=0;i<scanLimit;i++){
          try{
            const e=ents[i];
            if(e&&e.position){
              const pos=typeof e.position.getValue==='function'?e.position.getValue(t):e.position;
              if(pos instanceof Cesium.Cartesian3){
                const carto=Cesium.Cartographic.fromCartesian(pos);
                if(!carto||!isFinite(carto.latitude)||!isFinite(carto.longitude)||!isFinite(carto.height)){
                  bad.push(e);
                }
              }
            }
          }catch(_){/* non-position entity — skip */}
        }
        if(bad.length>0){
          bad.forEach(e=>{try{V.entities.remove(e)}catch(_){}});
          console.warn('[BDOC] Stage 1.5: removed '+bad.length+' entities with invalid positions');
          af('var(--yl)','Removed '+bad.length+' entities with invalid coordinates — render restored');
          recovered=true;
        }
      }catch(e){console.error('[BDOC] Stage 1.5 entity scan failed:',e)}
    }

    // STAGE 2: remove last-added entity if no tileset/invalid-entity was removed
    if(!recovered){
      try{
        const ents=V.entities.values;
        if(ents.length>0){
          // p229 A5: walk back to the last NON-user entity — recovery used to eat the
          // operator's drawings/units (whatever happened to be last in the bag).
          let li=-1;
          for(let i=ents.length-1;i>=0;i--){
            const owns=(window.BDOCUndo&&typeof window.BDOCUndo.owns==='function');
            if(!owns||!window.BDOCUndo.owns(ents[i])){li=i;break}
          }
          if(li>=0){
            const last=ents[li];
            console.warn('[BDOC] Removing last entity to recover:',last.id||'(no id)');
            V.entities.remove(last);
            recovered=true;
          }
        }
      }catch(e){console.error('[BDOC] Entity recovery failed:',e)}
    }

    // STAGE 3: if recovery has failed 5+ times, nuke everything
    if(recoveryAttempts>=5){
      console.error('[BDOC] Recovery exhausted — nuking all primitives + entities');
      af('var(--rd)','RENDER RESET — clearing all overlays. Reload if globe stays black.');
      // p229 A5: the wipe no longer takes the operator's own work with it —
      // user-owned entities (BDOCUndo-tracked drawings) survive the reset.
      try{
        const es=V.entities.values.slice();let rm=0;
        for(const en of es){
          try{
            if(window.BDOCUndo&&typeof window.BDOCUndo.owns==='function'&&window.BDOCUndo.owns(en))continue;
            V.entities.remove(en);rm++;
          }catch(_){}
        }
        console.warn('[BDOC] wiped '+rm+' entities (user work kept)');
      }catch(_){}
      try{
        const prims=V.scene.primitives;
        for(let i=prims.length-1;i>=0;i--){
          const p=prims.get(i);
          if(p instanceof Cesium.Cesium3DTileset)prims.remove(p);
        }
      }catch(_){}
      recoveryAttempts=0;
    }

    // ALWAYS run STAGE 4 after any recovery attempt
    clearErrorOverlayAndRetry();
  });

  // ── P111: webglcontextlost/restored recovery (Radio Garden technique) ──
  // Mobile Chrome drops WebGL contexts on tab switch. Without this the globe goes permanently
  // blank — users close the tab thinking the app is broken. Radio Garden re-adds all layers
  // on webglcontextrestored; we do the same by re-triggering layer refreshes.
  V.scene.canvas.addEventListener('webglcontextlost', function(e) {
    e.preventDefault();
    console.warn('[BDOC P111] WebGL context lost — waiting for restore');
    EventLog.add('crit', 'WebGL context lost (tab suspend or GPU reset) — will auto-recover');
    af('var(--yl)', 'WebGL context lost — recovering...');
    // P154 ("randomly shutting down"): Cesium never rebuilds its GPU resources after a
    // context loss — even when the browser restores the context the globe stays black.
    // The only real recovery is a reload. The deep-link hash already carries camera +
    // active layers, so the operator lands back exactly where they were. Loop guard:
    // at most 3 auto-reloads per 10 minutes, then hand control to the user.
    try{
      const now=Date.now();
      let hist=[];try{hist=JSON.parse(sessionStorage.getItem('bdoc_ctx_reloads')||'[]').filter(t=>now-t<600000)}catch(_){}
      const ov=document.createElement('div');
      ov.id='bdocCtxLost';
      ov.style.cssText='position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;background:rgba(5,8,14,0.92);font-family:var(--m,monospace);color:#E6E9EE;text-align:center';
      if(hist.length<3){
        hist.push(now);try{sessionStorage.setItem('bdoc_ctx_reloads',JSON.stringify(hist))}catch(_){}
        try{const _dl=window.BDOC&&window.BDOC.DeepLink;if(_dl&&_dl.save)_dl.save()}catch(_){}
        // self-contained snapshot (doesn't depend on the deep-link hash being current)
        try{
          const c=V.camera.positionCartographic;
          const on=(typeof layers!=='undefined')?Object.keys(layers).filter(k=>layers[k]):[];
          sessionStorage.setItem('bdoc_ctx_restore',JSON.stringify({t:Date.now(),lon:Cesium.Math.toDegrees(c.longitude),lat:Cesium.Math.toDegrees(c.latitude),h:c.height,heading:V.camera.heading,pitch:V.camera.pitch,layers:on,basemap:(typeof _currentBasemap!=='undefined')?_currentBasemap:null}));
        }catch(_){}
        ov.innerHTML='<div><div style="font-size:13px;font-weight:700;letter-spacing:2px;color:#E8B349">GPU RESET DETECTED</div><div style="font-size:11px;margin-top:8px;color:#AEB4BE">Restoring the globe and your view in 2 s…</div></div>';
        document.body.appendChild(ov);
        setTimeout(function(){location.reload()},2000);
      }else{
        ov.innerHTML='<div><div style="font-size:13px;font-weight:700;letter-spacing:2px;color:#DA3633">GPU KEEPS RESETTING</div><div style="font-size:11px;margin:8px 0 14px;color:#AEB4BE;max-width:420px;line-height:1.5">The graphics driver dropped the globe 3 times in 10 minutes. Close other GPU-heavy tabs, plug in power, or turn off Google 3D / 3D buildings, then reload.</div><button onclick="location.reload()" style="padding:8px 18px;background:#0a2a2a;color:#E6E9EE;border:1px solid #2D72D2;border-radius:3px;cursor:pointer;font-family:inherit">RELOAD NOW</button></div>';
        document.body.appendChild(ov);
      }
    }catch(_){}
  });
  V.scene.canvas.addEventListener('webglcontextrestored', function() {
    console.warn('[BDOC P111] WebGL context restored — triggering layer refresh');
    EventLog.add('info', 'WebGL context restored — refreshing layers');
    af('var(--gn)', 'Globe restored — refreshing layers');
    // Give Cesium 2s to fully reinitialize its GL state, then nudge active layers to redraw
    setTimeout(function() {
      try { if(V && V.scene) V.scene.requestRender(); } catch(_) {}
      // Re-trigger currently active layers — they'll re-fetch and re-add entities
      if(typeof loadEQ === 'function' && layers && layers.eq)   try { loadEQ(); } catch(_) {}
      if(typeof loadFires === 'function' && layers && layers.fire) try { loadFires(); } catch(_) {}
      if(typeof loadAircraft === 'function' && layers && layers.air) try { loadAircraft(); } catch(_) {}
    }, 2000);
  });

  // P154: after an automatic GPU-reset reload, put the operator back where they were.
  try{
    const snap=JSON.parse(sessionStorage.getItem('bdoc_ctx_restore')||'null');
    if(snap&&Date.now()-snap.t<120000){
      sessionStorage.removeItem('bdoc_ctx_restore');
      setTimeout(function(){
        try{V.camera.cancelFlight();V.camera.setView({destination:Cesium.Cartesian3.fromDegrees(snap.lon,snap.lat,snap.h),orientation:{heading:snap.heading||0,pitch:snap.pitch||-Math.PI/2,roll:0}});}catch(_){}
        try{if(snap.basemap&&typeof setBasemap==='function'&&snap.basemap!==_currentBasemap)setBasemap(snap.basemap)}catch(_){}
        // p229 A6: row.click() is a TOGGLE — after a GPU-reset reload a row restored
        // twice, or judged against an unloaded paid tier, flipped the wrong way (same
        // class of bug as p188). bdocLayerOn only ever turns a layer ON; anything the
        // paid tier needs is re-offered by p188's restore-on-tier-change in auth.js.
        try{(snap.layers||[]).forEach(function(k){if(typeof layers!=='undefined'&&!layers[k]){if(typeof window.bdocLayerOn==='function')window.bdocLayerOn(k);else{const row=document.querySelector('.ly[data-layer="'+k+'"]');if(row)row.click();}}})}catch(_){}
        try{af('var(--gn)','Globe restored after GPU reset — view and layers recovered')}catch(_){}
      },4500);
    }
  }catch(_){}
  window.BDOC.diagnoseRender=function(){
    const prims=V.scene.primitives;
    const tilesets=[];
    for(let i=0;i<prims.length;i++){
      const p=prims.get(i);
      if(p instanceof Cesium.Cesium3DTileset){
        tilesets.push({index:i,ready:p.ready,boundingSphere:p.boundingSphere,url:p.resource&&p.resource.url||'?'});
      }
    }
    const report={
      entityCount:V.entities.values.length,
      primitiveCount:prims.length,
      tilesets,
      cameraHeight:V.camera.positionCartographic&&V.camera.positionCartographic.height,
      depthTestAgainstTerrain:V.scene.globe.depthTestAgainstTerrain,
      recoveryAttempts
    };
    console.table(report.tilesets);
    console.log('[BDOC diagnoseRender]',report);
    return report;
  };
})();
// ═══ NAVIGATION WIDGET — Google Earth-style controls ═══
// var (not const): inline onclick handlers (zoom in/out, globe-home) and keydown listener live in different scope and need access — const would block-scope this to the try{}
var CamCtrl={
  tilt(delta){if(!V)return;V.camera.lookUp(delta)},
  tiltUp(){this.tilt(Cesium.Math.toRadians(15))},
  tiltDown(){this.tilt(Cesium.Math.toRadians(-15))},
  rotate(delta){if(!V)return;V.camera.rotateRight(delta)},
  rotateLeft(){this.rotate(Cesium.Math.toRadians(-15))},
  rotateRight(){this.rotate(Cesium.Math.toRadians(15))},
  resetNorth(){
    if(!V)return;
    const pos=V.camera.positionCartographic;
    V.camera.flyTo({
      destination:Cesium.Cartesian3.fromRadians(pos.longitude,pos.latitude,pos.height),
      orientation:{heading:0,pitch:V.camera.pitch,roll:0},
      duration:0.6
    });
  },
  resetTilt(){
    if(!V)return;
    const pos=V.camera.positionCartographic;
    V.camera.flyTo({
      destination:Cesium.Cartesian3.fromRadians(pos.longitude,pos.latitude,pos.height),
      orientation:{heading:V.camera.heading,pitch:Cesium.Math.toRadians(-45),roll:0},
      duration:0.8
    });
  },
  topDown(){
    if(!V)return;
    const pos=V.camera.positionCartographic;
    V.camera.flyTo({
      destination:Cesium.Cartesian3.fromRadians(pos.longitude,pos.latitude,pos.height),
      orientation:{heading:V.camera.heading,pitch:Cesium.Math.toRadians(-90),roll:0},
      duration:0.8
    });
  },
  goGlobal(){
    if(!V)return;
    V.camera.flyTo({
      destination:Cesium.Cartesian3.fromDegrees(50,25,18000000),
      orientation:{heading:0,pitch:Cesium.Math.toRadians(-90),roll:0},
      duration:1.5
    });
  },
  zoomIn(){
    if(!V)return;
    const pos=V.camera.positionCartographic;
    const h=Math.max(pos.height*0.6,100);
    V.camera.flyTo({
      destination:Cesium.Cartesian3.fromRadians(pos.longitude,pos.latitude,h),
      orientation:{heading:V.camera.heading,pitch:V.camera.pitch,roll:0},
      duration:0.4
    });
  },
  zoomOut(){
    if(!V)return;
    const pos=V.camera.positionCartographic;
    const h=Math.min(pos.height*1.7,40000000);
    V.camera.flyTo({
      destination:Cesium.Cartesian3.fromRadians(pos.longitude,pos.latitude,h),
      orientation:{heading:V.camera.heading,pitch:V.camera.pitch,roll:0},
      duration:0.4
    });
  },
  zoomToHeight(h){
    if(!V)return;
    h=Math.max(100,Math.min(40000000,h));
    const pos=V.camera.positionCartographic;
    V.camera.flyTo({
      destination:Cesium.Cartesian3.fromRadians(pos.longitude,pos.latitude,h),
      orientation:{heading:V.camera.heading,pitch:V.camera.pitch,roll:0},
      duration:0.3
    });
  }
};
// Unified flyTo helper
function flyToTarget(lon,lat,alt,dur){
  if(!V)return;
  dur=dur||1.2;
  const pitch=alt<100000?-45:alt<500000?-60:-90;
  V.camera.flyTo({
    destination:Cesium.Cartesian3.fromDegrees(lon,lat,alt),
    orientation:{heading:Cesium.Math.toRadians(0),pitch:Cesium.Math.toRadians(pitch),roll:0},
    duration:dur,
    easingFunction:Cesium.EasingFunction.CUBIC_IN_OUT
  });
}
window.CamCtrl=CamCtrl;
window.flyToTarget=flyToTarget;

// ═══ NAV WIDGET INTERACTION HANDLERS ═══
(function(){
  const compassEl=document.getElementById('nw-compass');
  const compassRing=document.getElementById('nw-compass-ring');
  const lookEl=document.getElementById('nw-look');
  const lookKnob=document.getElementById('nw-look-knob');
  const zslider=document.getElementById('nw-zslider');
  const zthumb=document.getElementById('nw-zthumb');
  if(!compassEl||!lookEl||!zslider)return;

  // — COMPASS RING: drag to rotate heading —
  let compassDrag=false,compassStartAngle=0,compassStartHeading=0;
  function compassAngle(e){
    const r=compassEl.getBoundingClientRect();
    const cx=r.left+r.width/2, cy=r.top+r.height/2;
    return Math.atan2(e.clientY-cy,e.clientX-cx);
  }
  compassEl.addEventListener('mousedown',function(e){
    e.preventDefault();
    // Click near center = reset north
    const r=compassEl.getBoundingClientRect();
    const dx=e.clientX-(r.left+r.width/2),dy=e.clientY-(r.top+r.height/2);
    if(Math.sqrt(dx*dx+dy*dy)<12){CamCtrl.resetNorth();return}
    compassDrag=true;
    compassStartAngle=compassAngle(e);
    compassStartHeading=V?V.camera.heading:0;
  });
  document.addEventListener('mousemove',function(e){
    if(!compassDrag||!V)return;
    const delta=compassAngle(e)-compassStartAngle;
    const newHeading=compassStartHeading+delta;
    const pos=V.camera.positionCartographic;
    V.camera.setView({
      destination:Cesium.Cartesian3.fromRadians(pos.longitude,pos.latitude,pos.height),
      orientation:{heading:newHeading,pitch:V.camera.pitch,roll:0}
    });
  });
  document.addEventListener('mouseup',function(){compassDrag=false});

  // Update compass ring rotation to match camera heading
  function updateCompass(){
    if(!V)return;
    const deg=Cesium.Math.toDegrees(V.camera.heading);
    compassRing.style.transform='rotate('+(-deg)+'deg)';
  }
  updateCompass();
  // p229 A8: the old self-rescheduling rAF loop spun at 60 fps FOREVER, even on a
  // motionless map. camera.changed fires only when the view actually moves.
  try{
    V.camera.percentageChanged=0.01;
    V.camera.changed.addEventListener(updateCompass);
  }catch(e){requestAnimationFrame(function loop(){updateCompass();requestAnimationFrame(loop)})}

  // — LOOK-AROUND JOYSTICK: drag to tilt + rotate —
  // Phase 14 fix (2026-05-12): old impl applied rotation per mousemove event (1000Hz on gaming mice = instant snap).
  // New impl stores joystick offset and applies rotation in a rAF loop at 60fps, scaled by frame delta.
  let lookDrag=false,lookCX=0,lookCY=0,lookOffX=0,lookOffY=0,lookLastT=0;
  const LOOK_MAX_R=24;
  // Per-second rotation rates at max deflection (radians/sec). Tuned for Google-Earth feel.
  const LOOK_ROT_RATE=0.9;  // ~52°/sec max heading rate
  const LOOK_TILT_RATE=0.7; // ~40°/sec max tilt rate
  lookEl.addEventListener('mousedown',function(e){
    e.preventDefault();
    lookDrag=true;
    lookOffX=0;lookOffY=0;
    const r=lookEl.getBoundingClientRect();
    lookCX=r.left+r.width/2;
    lookCY=r.top+r.height/2;
    lookLastT=performance.now();
  });
  document.addEventListener('mousemove',function(e){
    if(!lookDrag)return;
    const dx=e.clientX-lookCX,dy=e.clientY-lookCY;
    lookOffX=Math.max(-LOOK_MAX_R,Math.min(LOOK_MAX_R,dx));
    lookOffY=Math.max(-LOOK_MAX_R,Math.min(LOOK_MAX_R,dy));
    lookKnob.style.transform='translate('+lookOffX+'px,'+lookOffY+'px)';
  });
  document.addEventListener('mouseup',function(){
    if(lookDrag){
      lookDrag=false;
      lookOffX=0;lookOffY=0;
      lookKnob.style.transform='translate(0,0)';
    }
  });
  // rAF loop: applies rotation rate × frame delta. Independent of mouse polling rate.
  function lookTick(t){
    if(lookDrag&&V&&(lookOffX!==0||lookOffY!==0)){
      const dt=Math.min(0.05,(t-lookLastT)/1000); // cap dt @ 50ms (prevents huge jump after tab switch)
      lookLastT=t;
      const xFrac=lookOffX/LOOK_MAX_R,yFrac=lookOffY/LOOK_MAX_R;
      try{
        if(xFrac!==0)V.camera.rotateRight(xFrac*LOOK_ROT_RATE*dt);
        if(yFrac!==0)V.camera.lookUp(-yFrac*LOOK_TILT_RATE*dt);
      }catch(_){}
    }else{
      lookLastT=t;
    }
    // p229 A8: the loop lives only while the stick is being dragged — it used to
    // spin at 60 fps from page load to unload doing nothing.
    if(lookDrag)requestAnimationFrame(lookTick);else window.__bdocLookLoop=false;
  }
  // (loop is kicked by the mousedown handler above when first needed)
  if(!window.__bdocLookLoop){window.__bdocLookLoop=true;requestAnimationFrame(lookTick);}

  // — ZOOM SLIDER —
  const MIN_H=200,MAX_H=40000000;
  let zDrag=false;
  function heightToSliderPct(h){
    // Log scale: slider 0=top(close) to 1=bottom(far)
    const logMin=Math.log(MIN_H),logMax=Math.log(MAX_H);
    return (Math.log(Math.max(MIN_H,Math.min(MAX_H,h)))-logMin)/(logMax-logMin);
  }
  function sliderPctToHeight(pct){
    const logMin=Math.log(MIN_H),logMax=Math.log(MAX_H);
    return Math.exp(logMin+pct*(logMax-logMin));
  }
  function updateZoomThumb(){
    if(!V||!zthumb||!zslider)return;
    const pct=heightToSliderPct(V.camera.positionCartographic.height);
    const sliderH=zslider.offsetHeight-16;
    zthumb.style.top=(4+pct*sliderH)+'px';
  }
  updateZoomThumb();
  // p229 A8: redraw on camera movement instead of a permanent 60 fps rAF loop
  // that also read page layout (offsetHeight) every single frame.
  try{V.camera.changed.addEventListener(updateZoomThumb);}catch(e){requestAnimationFrame(function loop(){updateZoomThumb();requestAnimationFrame(loop)})}

  function zoomFromEvent(e){
    const r=zslider.getBoundingClientRect();
    const pct=Math.max(0,Math.min(1,(e.clientY-r.top-4)/(r.height-16)));
    CamCtrl.zoomToHeight(sliderPctToHeight(pct));
  }
  zslider.addEventListener('mousedown',function(e){e.preventDefault();zDrag=true;zoomFromEvent(e)});
  document.addEventListener('mousemove',function(e){if(zDrag)zoomFromEvent(e)});
  document.addEventListener('mouseup',function(){zDrag=false});

  // — RIGHT PANEL open/close: update widget position —
  const nw=document.getElementById('nav-widget');
  if(nw){
    // P154: was observing EVERY attribute/child mutation in the whole document
    // (clocks, tickers, Cesium credits…) — thousands of callbacks a minute for
    // one class flip. Watch only the AI panel's class attribute.
    // AI panel collapsed (mini) or closed → the nav widget shrinks and parks in
    // the top-right corner, out of the map's way (Travon bug #16).
    const _syncNw=function(){
      const rp=document.getElementById('rp');
      const shut=!!(rp&&rp.classList.contains('shut'));
      const mini=!!(rp&&rp.classList.contains('mini'));
      nw.classList.toggle('rp-closed',shut);
      nw.classList.toggle('rp-mini',mini&&!shut);
      nw.classList.toggle('nw-parked',shut||mini);
    };
    const _rpEl=document.getElementById('rp');
    if(_rpEl)new MutationObserver(_syncNw).observe(_rpEl,{attributes:true,attributeFilter:['class']});
    _syncNw();
  }
})();
// Auto-untrack when user selects a different entity
// [Phase 3 Turn 8] layers-air.js is lazy — guard refs so this listener doesn't throw before it loads.
V.selectedEntityChanged.addEventListener(function(){
  try{
    if(typeof _trackedHex==='undefined'||!_trackedHex||!V.selectedEntity)return;
    if(typeof _milEntMap==='undefined'||typeof _airEntMap==='undefined')return;
    const isTracked=(_milEntMap.get(_trackedHex)===V.selectedEntity||_airEntMap.get(_trackedHex)===V.selectedEntity);
    if(!isTracked&&typeof untrackAircraft==='function')untrackAircraft();
  }catch(_){/* layers-air.js not loaded yet */}
});
}catch(e){console.warn('[BDOC] Base layers / Nav widget init failed:',e.message)}
try{
// ═══════════════════════════════════════════
// BASEMAP SWITCHER (Satellite, Hybrid, Terrain, Streets, Topo, Dark)
// ═══════════════════════════════════════════
let _currentBasemap='satellite';
// ── P77 BASEMAP FIX ─────────────────────────────────────────────────────────
// Two providers were serving BLOCK TILES, not imagery. This is the real source
// of the "API KEY REQUIRED" text tiled across the globe (not the Cesium token, which
// p226 removed along with every ion asset).
//
//   basemaps.cartocdn.com  -> 256x256 PNG reading "API KEY REQUIRED
//                             carto.com/basemaps/apikey". Carto ended keyless
//                             public basemap access; every tile is identical.
//   tile.openstreetmap.org -> HTTP 200 with a "403 Access blocked / App is not
//                             following the tile usage policy" image. OSM
//                             blocks clients that do not send an identifying
//                             User-Agent or Referer. Verified: the same URL
//                             with a UA returns real, varied tiles.
//
// P77's replacements were Esri's keyless server.arcgisonline.com basemaps. p226: Esri licenses those
// only through an ArcGIS account and access token, so the styles below now come from
// js/bdoc-basemap.js: Esri (static basemap tiles + World Imagery) when ESRI_API_KEY is set in
// Netlify, otherwise public-domain NASA Blue Marble worldwide with USGS National Map imagery/topo
// over the U.S. OpenTopoMap (a volunteer server) is gone from Terrain: Esri Outdoor, or USGS Topo,
// with hillshade drawn from the AWS terrain tiles. Each entry is the colour grade for that style.
const BASEMAPS={
  dark:{brightness:1.15,contrast:1.2,saturation:0.5},
  satellite:Object.assign({},window.BDOC_SAT_GRADE),
  hybrid:Object.assign({},window.BDOC_SAT_GRADE),
  // P154: light basemaps flagged isLight (bloom off) and toned ~10% down so labels and
  // roads keep contrast instead of clipping to white under the sun lighting.
  terrain:{brightness:0.92,contrast:1.08,saturation:0.85,gamma:1.05},
  streets:{brightness:0.88,contrast:1.12,saturation:1.05,gamma:1.08},
  topo:{brightness:0.9,contrast:1.12,saturation:0.95,gamma:1.06}
};
let _basemapSeq=0;
function _bmEsriFailed(){
  // Esri tiles kept failing (bad or restricted key, quota, outage): the rest of this visit uses the
  // NASA/USGS map, and the borders layer moves to Natural Earth.
  if(!window.BDOCBasemap)return;
  BDOCBasemap.markEsriFailed();
  af('var(--yl)','Esri map tiles are not loading; switched to the NASA/USGS map');
  setBasemap(_currentBasemap,{quiet:true});
  try{if(_bordersLayer&&_bordersLayer.useSource)_bordersLayer.useSource(null)}catch(_){}
}
// p252: ONE source of truth for map-style UI — every affordance derives from this, and a
// style change persists so boot restores it (the drawer no longer hardcodes 'satellite').
function _syncBasemapUI(name){
  document.querySelectorAll('.bm-btn[data-bm]').forEach(b=>b.classList.toggle('bm-active',b.dataset.bm===name));
  try{localStorage.setItem('bdoc_basemap',name)}catch(_){}
  try{window.dispatchEvent(new CustomEvent('bdoc:basemap',{detail:name}))}catch(_){}
}
function setBasemap(name,opt){
  if(!V||!BASEMAPS[name]||!window.BDOCBasemap)return;
  const BM=window.BDOCBasemap,quiet=!!(opt&&opt.quiet);
  const plan=BM.basePlan(name,BM.esriState());
  // p252: sync UI FIRST — a null plan used to bail and strand the icons; the wipe was
  // global .bm-btn (it also killed btnTerrain/btn3d states — they're .bm-btn sans data-bm).
  _syncBasemapUI(name);
  if(!plan)return;
  const seq=++_basemapSeq;
  _currentBasemap=name;
  // Build the new layers first and swap after, so the old map stays up while Esri's service
  // description loads. A newer click wins: stale builds remove their own layers.
  BM.addBaseLayers(Cesium,V,plan,_bmEsriFailed).then(res=>{
    const il2=V.imageryLayers;
    if(seq!==_basemapSeq){res.layers.forEach(l=>{try{il2.remove(l)}catch(_){}});return}
    for(let i=il2.length-1;i>=0;i--){const l=il2.get(i);if((l._bdocBase||l._isLabelsOverlay)&&res.layers.indexOf(l)<0)il2.remove(l)}
    const g=BASEMAPS[name];
    res.layers.forEach(l=>{
      if(!l._bdocBase||l._bdocGraded)return;
      if(typeof g.brightness==='number')l.brightness=g.brightness;
      if(typeof g.contrast==='number')l.contrast=g.contrast;
      if(typeof g.saturation==='number')l.saturation=g.saturation;
      if(g.gamma)l.gamma=g.gamma;
    });
    // Terrain style: hillshade drawn from the AWS terrain tiles, just above the base layers.
    if(plan.hillshade){
      try{
        const hl=il2.addImageryProvider(BM.createHillshadeProvider(Cesium));
        hl.alpha=0.35;hl._isLabelsOverlay=true;
        while(il2.indexOf(hl)>0&&!il2.get(il2.indexOf(hl)-1)._bdocBase)il2.lower(hl);
      }catch(e){console.warn('[BDOC] hillshade for terrain style',e)}
    }
    // A style that already carries place labels hides the separate borders layer (no double labels).
    try{
      if(_bordersLayer){
        // p253: reference lines NEVER vanish by style — label-carrying plans no longer suppress
        // the borders layer (a missing Ohio on Streets read as data loss); double place-names on
        // label styles are the lesser evil vs. borders that come and go. Still flag-driven so the
        // BORDERS chip stays the single off switch.
        _bordersLayer.show=!!layers.borders;
        if(_bordersLayer.suppress)_bordersLayer.suppress(false);
        // imagery-fix-p1: resolve the borders source on EVERY style change, not just failures
        const _es=BM.esriState&&BM.esriState();
        if(_bordersLayer.useSource)_bordersLayer.useSource((_es&&_es.key)?_es:null);
      }
    }catch(_){}
    BM.setCredit(Cesium,V,'base',res.credit);
    const isDark=(name==='dark'||plan.isDark);
    V.scene.backgroundColor=isDark?Cesium.Color.fromCssColorString('#0a0e1a'):Cesium.Color.fromCssColorString('#1a2332');
    V.scene.globe.baseColor=isDark?Cesium.Color.fromCssColorString('#0A0F16'):Cesium.Color.fromCssColorString('#2a3a4a');
    // imagery-fix-p1: TRUE VECTOR DARK (no-key) — flat land fill, no photography underneath
    try{
      if(plan.vectorFlat){
        V.scene.globe.baseColor=Cesium.Color.fromCssColorString('#0B1017');
        if(BM.setLandFillShow)BM.setLandFillShow(Cesium,V,true);
      } else if(BM.setLandFillShow){ BM.setLandFillShow(Cesium,V,false); }
    }catch(e){console.warn('[BDOC] vector-dark',e)}
    // imagery-fix-p1: US counties — zoom-gated (once loaded, show only when close)
    try{
      if(BM.setCountiesShow){
        const h=V.camera.positionCartographic.height;
        const wantCounty=isDark?h<3.0e6:h<2.0e6;
        BM.setCountiesShow(Cesium,V,wantCounty); /* p241: single-gate doctrine - watcher owns hysteresis, streets no longer vetoes counties */
      }
    }catch(_){}
    window._bdocBloomOff=!!plan.isLight;
    try{if(window._bdocRetuneBloom)window._bdocRetuneBloom()}catch(_){}
    try{window.BDOCRender&&window.BDOCRender.kick()}catch(_){}
    if(!quiet){
      EventLog.add('info',`Basemap: ${name.charAt(0).toUpperCase()+name.slice(1)}`);
      af('var(--bl)',`Map style: ${name.toUpperCase()}`);
    }
  }).catch(e=>{
    console.warn('[BDOC] basemap',name,e);
    if(seq!==_basemapSeq)return;
    // Esri refused the key or the service description (most often a 401/403): fall back once.
    if(plan.layers.some(x=>x.esri)){_bmEsriFailed();return}
    af('var(--rd)','Map style failed to load: '+(e&&e.message?e.message:e));
  });
}
// p226: once the config answers, upgrade to Esri (ESRI_API_KEY set) or add the USGS U.S. layers to the
// NASA map (no key). The borders layer picks its source at the same time.
try{
  if(window.BDOCBasemap)BDOCBasemap.ready().then(esri=>{
    setBasemap(_currentBasemap,{quiet:true});
    try{if(_bordersLayer&&_bordersLayer.useSource)_bordersLayer.useSource(esri)}catch(_){}
  });
}catch(e){console.warn('[BDOC] basemap ready',e)}
// ═══ 3D TOGGLE FUNCTIONS ═══
let _3dBuildingsOn=false,_3dTerrainOn=false;
// p226: OSM 3D Buildings came from Cesium ion (asset 96188), and ion's free plan is non-commercial.
// The button is hidden; this only explains why, until BDOC has an ion Commercial plan ($149/mo) and
// a token served from an environment variable (never in the page).
var toggle3DBuildings=async function toggle3DBuildings(){
  _3dBuildingsOn=false;
  af('var(--yl)','3D Buildings are off for now; they return with BDOC’s commercial 3D map licence');
  const btn=document.getElementById('btn3d');
  if(btn)btn.classList.remove('bm-active');
};
// p252: boot restores the last map style the user chose (setBasemap persists it). Quiet:
// no toast, but the drawer buttons still resync through _syncBasemapUI.
try{
  const _savedBM=localStorage.getItem('bdoc_basemap');
  if(_savedBM&&BASEMAPS[_savedBM]&&_savedBM!==_currentBasemap)setBasemap(_savedBM,{quiet:true});
}catch(_){}
// var-assigned async function expression (not `async function` declaration): legacy block-scope hoisting in try{} works for `function` decls but NOT for `async function` decls — so the inline onclick="toggle3DTerrain()" hits ReferenceError. var-binding hoists the name and lets the assignment land at try-block exec time.
// p226: terrain is AWS Terrain Tiles (free, commercial use allowed with source credits), built by
// js/bdoc-basemap.js. It used to be Cesium World Terrain through ion with the hard-coded token.
var toggle3DTerrain=async function toggle3DTerrain(){
  if(!V)return;
  _3dTerrainOn=!_3dTerrainOn;
  const btn=document.getElementById('btnTerrain');
  const revert=(msg)=>{
    try{V.terrainProvider=new Cesium.EllipsoidTerrainProvider()}catch(_){}
    try{V.scene.globe.depthTestAgainstTerrain=true}catch(_){}
    _3dTerrainOn=false;
    if(btn)btn.classList.remove('bm-active');
    af('var(--rd)',msg);
  };
  if(_3dTerrainOn){
    try{
      if(!window.BDOCBasemap){revert('3D Terrain: map module did not load');return}
      const tp=BDOCBasemap.createTerrainProvider(Cesium);
      // Suspend depth-test while tiles hydrate — otherwise imagery is culled against an empty depth buffer and the surface goes transparent.
      V.scene.globe.depthTestAgainstTerrain=false;
      // One missing tile is upsampled from its parent. Eight failures inside 30 s means the source
      // is down or blocked: drop back to the smooth globe instead of a patchwork.
      BDOCBasemap.watchErrors(tp,8,30000,()=>{
        if(!_3dTerrainOn||V.terrainProvider!==tp)return;
        console.warn('[BDOC] Terrain tiles failing',tp.stats);
        revert('3D Terrain: elevation tiles are not loading; showing the flat globe');
      });
      V.terrainProvider=tp;
      V.scene.requestRender();
      // Re-enable depth-test once tiles have actually loaded — not a guessed 2-second timer.
      // Hook tileLoadProgressEvent: fires with queue length. When it hits 0, the visible area is hydrated.
      let restored=false;
      const onProgress=function(remaining){
        if(restored||!_3dTerrainOn)return;
        if(remaining===0){
          restored=true;
          try{V.scene.globe.tileLoadProgressEvent.removeEventListener(onProgress)}catch(_){}
          try{V.scene.globe.depthTestAgainstTerrain=true;V.scene.requestRender()}catch(_){}
          console.log('[BDOC] Terrain loaded (AWS Terrain Tiles)');
          af('var(--bl)','3D Terrain: ON — zoom into mountains to see elevation');
        }
      };
      try{V.scene.globe.tileLoadProgressEvent.addEventListener(onProgress)}catch(_){}
      // Safety fallback: if progress event never reports 0 (offline / blocked), restore after 4s.
      setTimeout(()=>{
        if(restored||!_3dTerrainOn)return;
        restored=true;
        try{V.scene.globe.tileLoadProgressEvent.removeEventListener(onProgress)}catch(_){}
        try{V.scene.globe.depthTestAgainstTerrain=true;V.scene.requestRender()}catch(_){}
        console.log('[BDOC] Terrain fallback timer restored depth-test');
        af('var(--bl)','3D Terrain: ON — zoom into mountains to see elevation');
      },4000);
    }catch(e){
      console.warn('[BDOC] Terrain failed:',e);
      revert('3D Terrain: failed to load — '+e.message);
      return;
    }
  }else{
    V.terrainProvider=new Cesium.EllipsoidTerrainProvider();
    V.scene.globe.depthTestAgainstTerrain=true;
    af('var(--bl)','3D Terrain: OFF');
  }
  if(btn)btn.classList.toggle('bm-active',_3dTerrainOn);
};

// ═══ GOOGLE PHOTOREAL 3D TILES ═══
// p210: OFF until BDOC is on a Cesium ion Commercial plan. Google's tiles reach BDOC through ion,
// and ion's free Community plan is for personal, non-commercial use only. Google also requires
// its logo and per-tile credits on screen. Set to true only once the ion Commercial plan is active.
// p226: the ion loader that followed is gone along with the ion token. Bringing 3D Photo back means
// the ion Commercial plan, a token served from an environment variable, and the loader re-added.
const GOOGLE3D_ENABLED=false;
async function toggleGoogle3D(){
  if(!GOOGLE3D_ENABLED){af('var(--yl)','3D Photo is switched off for now; it returns with BDOC’s commercial 3D map licence');return}
}
// Phase 15 fix (2026-05-13): function decl inside try{} block is NOT hoisted to window in strict mode.
// Inline onclick="toggleGoogle3D()" was hitting ReferenceError. Explicit export resolves it.
window.toggleGoogle3D=toggleGoogle3D;
// p226: the "ION 2521176" button and its loader are removed (a Cesium ion asset, same licence problem).
// Phase 15: export the other inline-onclicked basemap/3D toggles too — same try{} block-scope issue
try{if(typeof toggle3DBuildings==='function')window.toggle3DBuildings=toggle3DBuildings}catch(_){}
try{if(typeof toggle3DTerrain==='function')window.toggle3DTerrain=toggle3DTerrain}catch(_){}
try{if(typeof setBasemap==='function')window.setBasemap=setBasemap}catch(_){}
}catch(e){console.warn('[BDOC] Basemap / 3D layers init failed:',e.message)}
// setTimeSpeed lives in the sibling try{} block — export after its declaration runs at top level
try{if(typeof setTimeSpeed==='function')window.setTimeSpeed=setTimeSpeed}catch(_){}

// ═══════════════════════════════════════════
// DAY/NIGHT CYCLE + CITY LIGHTS + CLOUDS
// ═══════════════════════════════════════════
try {
  // Day/Night lighting — sun follows real time
  V.scene.globe.enableLighting=true;
  V.scene.light=new Cesium.SunLight({intensity:2.2});
  // Night side: subtle glow so terrain is barely visible (Google Earth style)
  try{if('minimumBrightness' in V.scene.globe) V.scene.globe.minimumBrightness=0.02}catch(e){}
  window._cityLightsLayer=null;
  window._nightEarthLayer=null;
  // Make sure the clock is running in real time so the sun position matches the real world
  V.clock.shouldAnimate=true;
  V.clock.currentTime=Cesium.JulianDate.now();
  V.clock.multiplier=1; // 1x real time
  V.clock.clockStep=Cesium.ClockStep.SYSTEM_CLOCK_MULTIPLIER; // sync to system clock, allow time acceleration
  // PERF FIX: Removed preRender listener that ran 60fps unnecessarily.
  // Day/night alpha is set once here and updated only in togFilter() when user changes modes.
  V.scene.skyAtmosphere.show=true;
  V.scene.globe.atmosphereLightIntensity=3.0;
  V.scene.globe.atmosphereBrightnessShift=0.15;
  console.log('[BDOC] Day/night cycle + city lights initialized');
} catch(dnErr) {
  console.warn('[BDOC] Day/night cycle init failed:', dnErr);
}
// ═══ TIME CONTROLS FOR DAY/NIGHT ═══
try {
  const ftbEl=document.querySelector('.ftb');
  if(ftbEl){
    const timeDiv=document.createElement('div');
    timeDiv.className='st';
    timeDiv.style.cssText='margin:0 6px;display:flex;align-items:center';
    timeDiv.innerHTML=`<select id="timeSpeed" onchange="setTimeSpeed(this.value)" style="background:rgba(13,17,23,0.9);border:1px solid var(--bdr);color:var(--t2);font-family:var(--m);font-size:8px;padding:3px 6px;border-radius:3px;cursor:pointer;"><option value="0">⏱ REAL-TIME</option><option value="60">1 MIN/SEC</option><option value="600">10 MIN/SEC</option><option value="3600">1 HR/SEC</option><option value="86400">1 DAY/SEC</option></select>`;
    ftbEl.parentNode.insertBefore(timeDiv,ftbEl);
  }
} catch(tcErr){}
let timeMultiplier=0;let timeInterval=null;
function setTimeSpeed(mult){
  timeMultiplier=parseInt(mult);
  window.timeMultiplier=timeMultiplier; // p229 A7: expose for the header SIM label (data.js)
  if(timeInterval)clearInterval(timeInterval);
  if(timeMultiplier>0){
    timeInterval=setInterval(()=>{
      if(V&&V.clock){V.clock.currentTime=Cesium.JulianDate.addSeconds(V.clock.currentTime,timeMultiplier,new Cesium.JulianDate())}
    },1000);
    EventLog.add('info','Time acceleration: '+timeMultiplier+'s/sec');
  } else {
    if(V&&V.clock){V.clock.currentTime=Cesium.JulianDate.now()}
    EventLog.add('info','Time: Real-time mode');
  }
  // p229 A7: an accelerated clock must not masquerade as LIVE in the header.
  try{if(typeof Health==='object'&&Health&&Health.updateLive)Health.updateLive()}catch(_){}
}
// Auto-collapse left panel on non-ultrawide screens for more globe space

// ── Phase 2 Turn 12: kick off bootFeeds now that all Cesium helpers exist ──
// bootFeeds is defined in the inline shell (which executed before this script).
// It calls toggle3DTerrain (var-declared above → on window) so calling it here,
// AFTER all cesium-init.js top-level code has run, is the safe sequencing point.
if(typeof bootFeeds==='function'){bootFeeds()}
else{console.warn('[BDOC] bootFeeds not found — boot sequence skipped')}
// Phase 22 fix: install click/battle handlers now that V exists
// (was if(V){} at module scope in inline script — V undefined at that point)
if(typeof _initBattleClickHandlers==='function'){_initBattleClickHandlers()}
else{console.warn('[BDOC] _initBattleClickHandlers not found — click handlers skipped')}

// ── 2026-05-03 regression fix: cursor lat/lon HUD ──
// initCursorCoords was an IIFE in the inline shell. After Phase 2 Turn 12 moved this
// script to load AFTER the inline shell, V was undefined when the IIFE ran, so the
// MOUSE_MOVE handler was never installed. Call it here, where V is guaranteed up.
if(typeof initCursorCoords==='function'){try{initCursorCoords();}catch(e){console.error('[BDOC] initCursorCoords threw:',e)}}
else{console.warn('[BDOC] initCursorCoords not found — cursor coords disabled');}

// ═══════════════════════════════════════════════════════════════════════
// PHASE 14c — CINEMATIC TOUR + BOLD COUNTRY LABELS + COCOM ROUTE LINES
// Translates the "Shuto4ka After Effects map promo" aesthetic into Cesium.
// ═══════════════════════════════════════════════════════════════════════
window.BDOC = window.BDOC || {};

// ── BIG COUNTRY LABELS — visible from space, fade out as you zoom in ──
BDOC.MajorLabels = (function(){
  const NATIONS = [
    {n:'UNITED STATES',lat:39.5,lon:-98.5},
    {n:'CANADA',lat:56.0,lon:-106.0},
    {n:'MEXICO',lat:23.6,lon:-102.5},
    {n:'BRAZIL',lat:-14.2,lon:-51.9},
    {n:'ARGENTINA',lat:-38.4,lon:-63.6},
    {n:'UNITED KINGDOM',lat:54.0,lon:-2.0},
    {n:'FRANCE',lat:46.6,lon:2.2},
    {n:'GERMANY',lat:51.2,lon:10.5},
    {n:'ITALY',lat:42.5,lon:12.6},
    {n:'SPAIN',lat:40.5,lon:-3.7},
    {n:'POLAND',lat:51.9,lon:19.1},
    {n:'UKRAINE',lat:48.4,lon:31.2},
    {n:'TURKEY',lat:39.0,lon:35.2},
    {n:'EGYPT',lat:26.8,lon:30.8},
    {n:'SAUDI ARABIA',lat:23.9,lon:45.1},
    {n:'IRAN',lat:32.4,lon:53.7},
    {n:'IRAQ',lat:33.2,lon:43.7},
    {n:'ISRAEL',lat:31.0,lon:34.9},
    {n:'NIGERIA',lat:9.1,lon:8.7},
    {n:'SOUTH AFRICA',lat:-30.6,lon:22.9},
    {n:'RUSSIA',lat:61.5,lon:105.3},
    {n:'CHINA',lat:35.9,lon:104.2},
    {n:'INDIA',lat:20.6,lon:78.96},
    {n:'PAKISTAN',lat:30.4,lon:69.3},
    {n:'JAPAN',lat:36.2,lon:138.3},
    {n:'SOUTH KOREA',lat:35.9,lon:127.8},
    {n:'NORTH KOREA',lat:40.3,lon:127.5},
    {n:'INDONESIA',lat:-0.8,lon:113.9},
    {n:'AUSTRALIA',lat:-25.3,lon:133.8},
    {n:'PHILIPPINES',lat:12.9,lon:121.8},
    {n:'VIETNAM',lat:14.1,lon:108.3},
    {n:'THAILAND',lat:15.9,lon:101.0},
  ];
  let entities = [];
  let on = false;
  function build(){
    if(!V||entities.length)return;
    NATIONS.forEach(c=>{
      entities.push(V.entities.add({
        position:Cesium.Cartesian3.fromDegrees(c.lon,c.lat),
        label:{
          text:c.n,
          font:'bold 14px "JetBrains Mono",monospace',
          fillColor:Cesium.Color.fromCssColorString('#00d4ff').withAlpha(0.92),
          outlineColor:Cesium.Color.BLACK.withAlpha(0.95),
          outlineWidth:3,
          style:Cesium.LabelStyle.FILL_AND_OUTLINE,
          horizontalOrigin:Cesium.HorizontalOrigin.CENTER,
          verticalOrigin:Cesium.VerticalOrigin.CENTER,
          // Visible from globe view (1e6 m) out to deep space (3e7 m), fade out when zoomed in
          scaleByDistance:new Cesium.NearFarScalar(2e6,1.2,3e7,0.55),
          distanceDisplayCondition:new Cesium.DistanceDisplayCondition(1.5e6,2.5e7),
          // Phase 15 fix: was Number.POSITIVE_INFINITY which made labels show through the globe on the far side.
          // No disableDepthTestDistance — labels get properly occluded by the globe.
          showBackground:false
        },
        show:true
      }));
    });
    on=true;
    console.log('[BDOC] Major country labels: '+entities.length+' nations');
  }
  function toggle(){
    if(!entities.length){build();return}
    on=!on;
    entities.forEach(e=>e.show=on);
    if(typeof af==='function')af('var(--bl)','Country labels: '+(on?'ON':'OFF'));
  }
  return {build,toggle,get on(){return on}};
})();

// Build country labels AFTER Cesium settles (Phase 15f: was synchronous at load — could overlap
// with terrain/imagery hydration and trigger render-array errors). 2.5s defer gives the boot
// sequence time to finish before adding 32 label entities at once.
setTimeout(()=>{
  try{BDOC.MajorLabels.build()}catch(e){console.warn('[BDOC] MajorLabels build failed:',e)}
},2500);

// ── COCOM ROUTE LINES — glowing arcs between key regions (animated) ──
BDOC.RouteLines = (function(){
  // Stylized routes between key strategic hubs (mirroring the promo's connection lines)
  const ROUTES = [
    {from:[-77.04,38.91],to:[2.35,48.86],lbl:'WASHINGTON ⇄ PARIS'},      // DC-Paris
    {from:[-77.04,38.91],to:[139.69,35.69],lbl:'WASHINGTON ⇄ TOKYO'},     // DC-Tokyo
    {from:[2.35,48.86],to:[37.62,55.75],lbl:'PARIS ⇄ MOSCOW'},            // Paris-Moscow
    {from:[37.62,55.75],to:[116.40,39.90],lbl:'MOSCOW ⇄ BEIJING'},        // Moscow-Beijing
    {from:[116.40,39.90],to:[77.21,28.61],lbl:'BEIJING ⇄ DELHI'},          // Beijing-Delhi
    {from:[51.42,35.69],to:[35.21,31.78],lbl:'TEHRAN ⇄ JERUSALEM'},        // Tehran-Jerusalem
    {from:[-118.24,34.05],to:[151.21,-33.87],lbl:'LA ⇄ SYDNEY'},           // LA-Sydney
    {from:[28.98,41.00],to:[55.27,25.20],lbl:'ISTANBUL ⇄ DUBAI'},          // Istanbul-Dubai
  ];
  let entities = [];
  let on = false;
  function buildArc(p0,p1,steps){
    // Great-circle arc with altitude bump for visibility on globe
    const pts=[];
    const c0=Cesium.Cartographic.fromDegrees(p0[0],p0[1]);
    const c1=Cesium.Cartographic.fromDegrees(p1[0],p1[1]);
    const geodesic=new Cesium.EllipsoidGeodesic(c0,c1);
    const N=steps||64;
    const distance=geodesic.surfaceDistance;
    for(let i=0;i<=N;i++){
      const t=i/N;
      const interp=geodesic.interpolateUsingFraction(t);
      // Parabolic altitude bump (max ~6% of arc length, capped at 800km)
      const alt=Math.min(800000,distance*0.06)*Math.sin(Math.PI*t);
      pts.push(interp.longitude*180/Math.PI,interp.latitude*180/Math.PI,alt);
    }
    return pts;
  }
  function build(){
    if(!V||entities.length)return;
    ROUTES.forEach(r=>{
      const positions=buildArc(r.from,r.to,72);
      entities.push(V.entities.add({
        polyline:{
          positions:Cesium.Cartesian3.fromDegreesArrayHeights(positions),
          width:2.5,
          // Animated dashed glow — looks like signals/data flowing along the arc
          material:new Cesium.PolylineDashMaterialProperty({
            color:Cesium.Color.fromCssColorString('#00d4ff').withAlpha(0.85),
            dashLength:18,
            gapColor:Cesium.Color.fromCssColorString('#00d4ff').withAlpha(0.06)
          })
        },
        show:false  // default OFF — user opts in via button
      }));
      // Add small glow nodes at each endpoint
      [r.from,r.to].forEach(p=>{
        entities.push(V.entities.add({
          position:Cesium.Cartesian3.fromDegrees(p[0],p[1]),
          point:{
            pixelSize:6,
            color:Cesium.Color.fromCssColorString('#00d4ff').withAlpha(0.9),
            outlineColor:Cesium.Color.WHITE.withAlpha(0.6),
            outlineWidth:1.5,
            // Phase 15 fix: was POSITIVE_INFINITY — caused route nodes on far side of globe to show through.
            disableDepthTestDistance:5e6,
            scaleByDistance:new Cesium.NearFarScalar(1e6,1.6,3e7,0.7)
          },
          show:false
        }));
      });
    });
    console.log('[BDOC] Route lines built: '+ROUTES.length+' arcs');
  }
  function toggle(){
    if(!entities.length)build();
    on=!on;
    entities.forEach(e=>e.show=on);
    if(typeof af==='function')af('var(--bl)','Route arcs: '+(on?'ON':'OFF'));
    const btn=document.getElementById('btnRouteArcs');
    if(btn)btn.classList.toggle('bm-active',on);
  }
  return {build,toggle,get on(){return on}};
})();

// ── CINEMATIC TOUR — pre-scripted camera flythrough of strategic regions ──
// Mirrors the Shuto4ka promo cadence: globe overview → COCOMs → globe.
BDOC.CinematicTour = (function(){
  const STOPS = [
    {lbl:'GLOBAL OVERVIEW',         lon:30,   lat:20,    h:20000000, dur:3.0},
    {lbl:'CONUS · NORTHCOM',         lon:-98,  lat:39,    h:5500000,  dur:3.5},
    {lbl:'EUCOM · NATO',             lon:14,   lat:50,    h:4000000,  dur:3.5},
    {lbl:'CENTCOM · MIDDLE EAST',    lon:51,   lat:33,    h:3800000,  dur:3.5},
    {lbl:'RUSSIA',                   lon:90,   lat:60,    h:6000000,  dur:3.5},
    {lbl:'INDOPACOM · CHINA · INDIA',lon:100,  lat:30,    h:5500000,  dur:3.5},
    {lbl:'JAPAN · KOREA',            lon:130,  lat:37,    h:3500000,  dur:3.0},
    {lbl:'GLOBAL OVERVIEW',          lon:30,   lat:20,    h:20000000, dur:3.5},
  ];
  let running = false;
  let abortRequested = false;
  let bannerEl = null;
  function ensureBanner(){
    if(bannerEl)return bannerEl;
    bannerEl=document.createElement('div');
    bannerEl.id='tourBanner';
    bannerEl.innerHTML='<div class="tour-lbl"></div><button class="tour-skip" onclick="BDOC.CinematicTour.stop()">SKIP TOUR ✕</button>';
    document.body.appendChild(bannerEl);
    return bannerEl;
  }
  async function start(){
    if(!V||running)return;
    running=true;abortRequested=false;
    ensureBanner();
    bannerEl.classList.add('show');
    if(typeof af==='function')af('var(--bl)','Cinematic tour started — '+STOPS.length+' stops');
    for(const s of STOPS){
      if(abortRequested)break;
      const lblEl=bannerEl.querySelector('.tour-lbl');
      if(lblEl)lblEl.textContent=s.lbl;
      await new Promise(resolve=>{
        V.camera.flyTo({
          destination:Cesium.Cartesian3.fromDegrees(s.lon,s.lat,s.h),
          orientation:{heading:0,pitch:Cesium.Math.toRadians(-75),roll:0},
          duration:s.dur,
          complete:resolve,
          cancel:resolve,
          easingFunction:Cesium.EasingFunction.CUBIC_IN_OUT
        });
      });
      // Brief pause between stops
      if(!abortRequested)await new Promise(r=>setTimeout(r,800));
    }
    stop();
  }
  function stop(){
    abortRequested=true;
    running=false;
    if(bannerEl)bannerEl.classList.remove('show');
    try{V.camera.cancelFlight&&V.camera.cancelFlight()}catch(_){}
    if(typeof af==='function')af('var(--bl)','Cinematic tour ended');
  }
  return {start,stop,get running(){return running}};
})();
window.startCinematicTour=()=>BDOC.CinematicTour.start();
window.toggleRouteArcs=()=>BDOC.RouteLines.toggle();
window.toggleCountryLabels=()=>BDOC.MajorLabels.toggle();

// ═══ P156f: CURRENT FLOWING ALONG INFRASTRUCTURE LINES ═══
// Travon 2026-10-16: "animations for the infrastructure line like electrical current".
// One shared material per line class, so Cesium still draws thousands of HIFLD segments as
// a single batched ground primitive (per-material batches refresh uniforms every frame).
// The pattern is laid out in screen space like Cesium's dash material, so pulses keep the
// same pixel spacing on a 2 km segment and a 200 km one; `time` is a wall-clock uniform.
// Cost control: the scene runs in requestRenderMode, so a ~24 fps ticker asks for frames ONLY
// while an animated layer is on, the tab is visible and motion is allowed. Off for
// prefers-reduced-motion and GPU tier 1; Settings → "Animate infrastructure lines".
(function(){
  try{
    const TYPE='BdocFlow';
    Cesium.Material._materialCache.addMaterial(TYPE,{
      fabric:{type:TYPE,
        uniforms:{color:new Cesium.Color(1,1,1,0.6),flowColor:new Cesium.Color(1,1,1,1),speed:60.0,spacing:90.0,pulse:0.3,flicker:0.0,time:0.0,on:1.0},
        source:`uniform vec4 color;
uniform vec4 flowColor;
uniform float speed;
uniform float spacing;
uniform float pulse;
uniform float flicker;
uniform float time;
uniform float on;
in float v_polylineAngle;
mat2 rotate(float rad){ float c = cos(rad); float s = sin(rad); return mat2(c, s, -s, c); }
czm_material czm_getMaterial(czm_materialInput materialInput)
{
    czm_material material = czm_getDefaultMaterial(materialInput);
    vec2 pos = rotate(v_polylineAngle) * gl_FragCoord.xy;
    float sp = spacing * czm_pixelRatio;
    float x = fract((pos.x - time * speed * czm_pixelRatio) / sp);
    // bright leading edge at x = pulse, fading tail behind it, dark gap ahead
    float tail = smoothstep(0.0, pulse, x) * (1.0 - step(pulse, x));
    float head = 1.0 - smoothstep(pulse, pulse + 0.035, x);
    float p = clamp(max(tail * tail, head * step(pulse - 0.06, x)), 0.0, 1.0) * on;
    // electrical shimmer: a fast flicker that varies along the line
    p *= 1.0 - flicker * 0.5 * (0.5 + 0.5 * sin(time * 41.0 + pos.x * 0.21));
    vec4 c = mix(color, flowColor, p);
    c = czm_gammaCorrect(c);
    material.emission = c.rgb;
    material.alpha = c.a;
    return material;
}`},
      translucent:function(){return true}
    });
    const STYLES={
      power500:{base:'#DA3633',a:0.55,flow:'#FFF1C9',speed:85,spacing:120,pulse:0.28,flicker:0.45},
      power345:{base:'#E8B339',a:0.55,flow:'#FFFBE6',speed:70,spacing:100,pulse:0.28,flicker:0.45},
      pipeHGL:{base:'#FF8C00',a:0.6,flow:'#FFE0B3',speed:16,spacing:70,pulse:0.55,flicker:0},
      pipePetro:{base:'#c084fc',a:0.6,flow:'#F1E4FF',speed:16,spacing:70,pulse:0.55,flicker:0}
    };
    function FlowProp(s){
      this._dc=new Cesium.Event();
      this._base=Cesium.Color.fromCssColorString(s.base).withAlpha(s.a);
      // Cesium's ground-polyline batch reads `material.color` as a Property for non-constant
      // materials (per-instance colour attribute), so it must be one.
      this.color=new Cesium.ConstantProperty(this._base);
      this._flow=Cesium.Color.fromCssColorString(s.flow);
      this._s=s;
    }
    Object.defineProperties(FlowProp.prototype,{
      isConstant:{get(){return false}},
      definitionChanged:{get(){return this._dc}}
    });
    FlowProp.prototype.getType=function(){return TYPE};
    FlowProp.prototype.getValue=function(time,r){
      r=r||{};const on=window.BDOCFlow.enabled,s=this._s;
      r.color=this._base;r.flowColor=this._flow;r.spacing=s.spacing;r.pulse=s.pulse;r.flicker=s.flicker;
      r.speed=s.speed;r.on=on?1.0:0.0;r.time=on?(performance.now()/1000)%3600:0.0;
      return r;
    };
    FlowProp.prototype.equals=function(o){return this===o};
    const props={};
    const reduced=(()=>{try{return matchMedia('(prefers-reduced-motion: reduce)').matches}catch(_){return false}})();
    let saved=null;try{saved=localStorage.getItem('bdoc_flowfx')}catch(_){}
    let ticker=null;
    const animatedOn=()=>{
      try{return (layers.gridinfra&&gridinfraEnts.length>0)||(layers.pipelines&&pipelineEnts.length>0)}catch(_){return false}
    };
    function tick(){
      if(!window.BDOCFlow.enabled||!animatedOn()){clearInterval(ticker);ticker=null;try{V.scene.requestRender()}catch(_){}return}
      if(!document.hidden){try{V.scene.requestRender()}catch(_){}}
    }
    window.BDOCFlow={
      enabled:saved?saved==='on':!(reduced||window._bdocGPUTier===1),
      material(kind){const s=STYLES[kind];if(!s)return undefined;return props[kind]||(props[kind]=new FlowProp(s))},
      kick(){if(this.enabled&&!ticker&&animatedOn())ticker=setInterval(tick,42)},
      setEnabled(on){
        this.enabled=!!on;try{localStorage.setItem('bdoc_flowfx',on?'on':'off')}catch(_){}
        if(on)this.kick();else{try{V.scene.requestRender()}catch(_){}}
      }
    };
    try{const cb=document.getElementById('setFlowFx');if(cb)cb.checked=window.BDOCFlow.enabled}catch(_){}
  }catch(e){console.warn('[P156f flow fx]',e)}
})();
