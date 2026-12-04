// ============================================================
// BDOC PHASE 2 MODULE: data.js
// Request cache + Health monitor + safeFetch wrapper
// Extracted from index.html lines 1174-1295 (Turn 5, 2026-04-22)
// Depends on (defined in main inline script):
//   CFG.version                     — used in dashboard footer + heartbeat payload
//   DOM IDs: liveDot, health-inner, health-dash
//   CSS classes: .hd-feed, .hd-nm, .hd-st, .hd-row
//   /.netlify/functions/proxy-supabase — heartbeat endpoint
// Exposed globally as: Cache, Health, safeFetch (const/function decls auto-share
//   the global lexical environment across classic <script>s) + explicit window.* mirrors.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
// ═══ SECTION 2: REQUEST CACHE ═══
const Cache={
  _c:new Map(),_p:new Map(),
  maxEntries:200, // LRU cap — evict oldest when exceeded to stop unbounded growth on long sessions
  ttl:{earthquake:120000,aircraft:20000,fires:600000,cables:86400000,satellites:300000,default:60000},
  stats:{hits:0,misses:0,errors:0,evictions:0},
  backoff:{},
  _touch(key){const v=this._c.get(key);if(v){this._c.delete(key);this._c.set(key,v)}}, // move to end = most-recently-used
  _evictIfFull(){while(this._c.size>=this.maxEntries){const oldest=this._c.keys().next().value;if(oldest===undefined)break;this._c.delete(oldest);this.stats.evictions++}},
  async get(key,url,opts={}){
    const ft=opts.feedType||'default';
    const bo=this.backoff[ft];
    if(bo&&Date.now()<bo.until){this.stats.hits++;const c=this._c.get(key);if(c){this._touch(key);return{data:c.data,fromCache:true,backoff:true}}/* p229: with no cached copy, a 429 still waits out Retry-After instead of re-firing on every poll; other backoff reasons fall through like before */
      if(bo.reason==='429_rate_limit'){const err=new Error('HTTP 429 (rate-limited, backing off)');err.status=429;err.retryAfter=bo.until-Date.now();throw err}}
    const max=this.ttl[ft]||this.ttl.default;
    const cached=this._c.get(key);
    if(cached&&(Date.now()-cached.ts)<max){this.stats.hits++;this._touch(key);return{data:cached.data,fromCache:true}}
    if(this._p.has(key))return this._p.get(key);
    const p=this._fetch(key,url,opts,cached);
    this._p.set(key,p);
    try{return await p}finally{this._p.delete(key)}
  },
  async _fetch(key,url,opts,stale){
    this.stats.misses++;
    const ft=opts.feedType||'default';
    let tm=null;
    try{
      const ctrl=new AbortController();
      tm=setTimeout(()=>ctrl.abort(),opts.timeout||12000); // p229 B3: timer now covers the BODY read too, not just the headers
      const r=await fetch(url,{signal:ctrl.signal,...(opts.fetchOpts||{})});
      // Phase 7C (2026-05-05): respect 429 Retry-After header so we don't hammer rate-limited APIs
      if(r.status===429){
        const ra=parseInt(r.headers.get('Retry-After'))||60;
        const wait=Math.min(Math.max(ra*1000,30000),900000); // clamp 30s - 15min
        const bo=this.backoff[ft]={delay:wait,until:Date.now()+wait,reason:'429_rate_limit'};
        const err=new Error(`HTTP 429 (rate-limited, retry in ${Math.round(wait/1000)}s)`);
        err.status=429;err.retryAfter=wait;
        if(stale&&opts.staleOk!==false)return{data:stale.data,fromCache:true,stale:true,rateLimited:true};
        throw err;
      }
      // P156d: the SW's offline answer is now 503 + X-BDOC-Offline. Keep treating it as a
      // transient network error (retry path below), not as a real 5xx from the server.
      if(!r.ok&&r.headers.get('X-BDOC-Offline'))throw new Error('SW offline sentinel (upstream fetch failed)');
      if(!r.ok){const err=new Error(`HTTP ${r.status}`);err.status=r.status;throw err;}
      const data=opts.text?await r.text():await r.json();
      // p98d: the service worker's offline fallback returns {"error":"OFFLINE...","offline":true}
      // with HTTP 200 when ITS network fetch dies — without this check we cache the sentinel
      // as good data for the full TTL and the layer silently renders nothing. Treat it as a
      // transient network error so the retry path below fires and nothing poisons the cache.
      const isOffline=typeof data==='string'?(data.length<300&&data.indexOf('"offline":true')!==-1):(data&&data.offline===true&&data.error);
      if(isOffline)throw new Error('SW offline sentinel (upstream fetch failed)');
      // p229 B1: a 200 served by the service worker out of its cache is NOT a live
      // answer. The layer still renders (better than a hole), but Health must count
      // it as evidence the upstream failed — hence no cache-write, no backoff-clear,
      // and a stale result so safeFetch records it via Health.err.
      if(r.headers.get('X-BDOC-From-Cache')==='1')return{data,fromCache:true,stale:true};
      this._evictIfFull();
      this._c.set(key,{data,ts:Date.now()});
      delete this.backoff[ft];
      clearTimeout(tm);
      return{data,fromCache:false};
    }catch(e){
      if(tm)clearTimeout(tm);
      this.stats.errors++;
      // p98: one automatic retry on transient NETWORK errors (Failed to fetch /
      // aborted) — connection-pool saturation when many layers arm at once kills
      // individual fetches that would succeed 2s later. HTTP errors (4xx/5xx) are
      // NOT retried here; they're real answers from the server.
      // p229 B4: the retry recursion replaces this timer inside the nested call.
      if(!e.status&&!opts._retried){
        await new Promise(res=>setTimeout(res,2500));
        return this._fetch(key,url,{...opts,_retried:true},stale);
      }
      // Don't override 429 backoff (already set with Retry-After)
      if(e.status!==429){
        const bo=this.backoff[ft]||{delay:15000};
        bo.delay=Math.min(bo.delay*2,300000);
        bo.until=Date.now()+bo.delay;
        bo.reason=e.status?'http_'+e.status:'network';
        this.backoff[ft]=bo;
      }
      if(stale&&opts.staleOk!==false)return{data:stale.data,fromCache:true,stale:true};
      throw e;
    }
  }
};
// ═══ SECTION 3: HEALTH MONITOR + HEARTBEAT ═══
const Health={
  feeds:{},bootTime:Date.now(),dashVis:false,
  reg(name){this.feeds[name]={name,status:'unknown',lastOk:null,lastErr:null,errCount:0,totalFetches:0,dataCount:0,responseMs:null}},
  start(name){const f=this.feeds[name];if(f){f.totalFetches++;f._t0=performance.now()}},
  // p229 B2: lastTry marks when a feed was LAST POLLED (either way). gridCheck judges
  // only recently-polled feeds, so a layer switched off hours ago (still 'healthy')
  // can never veto the FEEDS CUT call, and one failure on the only boot feed can't
  // raise the strip by itself (errCount>=2 per feed below).
  ok(name,count=0){const f=this.feeds[name];if(!f)return;f.status='healthy';f.lastOk=Date.now();f.lastTry=Date.now();f.errCount=0;f.dataCount=count;f.responseMs=Math.round(performance.now()-(f._t0||0));this.updateLive()},
  err(name,e){const f=this.feeds[name];if(!f)return;f.errCount++;f.lastErr=e?.message||String(e);f.status=f.errCount>=3?'down':'degraded';f.lastTry=Date.now();f.responseMs=Math.round(performance.now()-(f._t0||0));console.warn(`[Health] ${name} err#${f.errCount}:`,f.lastErr);this.updateLive()},
  // P119 FIX: a registered-but-never-fetched feed is IDLE (lazy layer nobody toggled),
  // NOT down. Old code counted 'unknown' against us and printed "0/21 feeds healthy"
  // on a public ticker while USGS/GDACS/NWS were all returning 200.
  counts(){
    const ff=Object.values(this.feeds);
    return {
      total:ff.length,
      ok:ff.filter(f=>f.status==='healthy').length,
      idle:ff.filter(f=>f.status==='unknown').length,
      degraded:ff.filter(f=>f.status==='degraded').length,
      down:ff.filter(f=>f.status==='down').length,
      active:ff.filter(f=>f.status!=='unknown').length
    };
  },
  sysHealth(){
    const c=this.counts();if(!c.total)return'unknown';
    // Judge health ONLY against feeds that have actually been exercised.
    if(!c.active)return'standby';
    if(c.down>c.active/2)return'critical';
    if(c.down>0||c.degraded>c.active/2)return'degraded';
    if(c.degraded>0)return'nominal';
    return'optimal';
  },
  // Honest one-line status string for the ticker / HUD.
  statusLine(){
    const c=this.counts();
    if(c.down===0&&c.degraded===0)return c.ok?`ALL SYSTEMS NOMINAL · ${c.ok} OK`+(c.idle?` · ${c.idle} IDLE`:''):'STANDBY — feeds arming';
    return `OK ${c.ok}/${c.active}`+(c.degraded?` · DEGRADED ${c.degraded}`:'')+(c.down?` · DOWN ${c.down}`:'')+(c.idle?` · IDLE ${c.idle}`:'');
  },
  // p207 — device clock check against the CDN's Date header (1 s resolution, so
  // only offsets over 2 min count). Sets window.BDOC_CLOCK_OFF_MS (device minus
  // server) that BDOC_now() subtracts. Posts to the ticker only when the state
  // changes, so a recheck every 5 min doesn't spam it.
  checkClock(){
    const now=Date.now();if(this._clkBusy||now-(this._clkLast||0)<15000)return;
    this._clkBusy=true;this._clkLast=now;
    const t0=Date.now(),p0=performance.now();
    fetch('/manifest.json',{method:'HEAD',cache:'no-store',signal:AbortSignal.timeout(8000)}).then(r=>{
      const hdr=r.headers.get('date');if(!hdr)return;
      const srv=new Date(hdr).getTime();if(isNaN(srv))return;
      const rtt=performance.now()-p0;if(rtt>10000)return;
      const skew=Math.round((t0+rtt/2)-srv)/1000;
      this.clockSkewS=skew;this.clockCheckedAt=Date.now();
      const off=Math.abs(skew)>120,m=Math.round(Math.abs(skew)/60);
      const was=this._clkOffMin||0;
      window.BDOC_CLOCK_OFF_MS=off?skew*1000:0;
      if(off&&(!was||Math.abs(m-was)>=5)){
        const msg=`DEVICE CLOCK ${skew>0?'AHEAD':'BEHIND'} BY ~${m} MIN — header clock corrected to server time; feed ages and "AS OF" times are off by that much until Windows/macOS resyncs its clock`;
        console.warn('[Health] '+msg);
        if(typeof af==='function')af('var(--yl)',msg);
        if(typeof EventLog!=='undefined'&&EventLog.add)EventLog.add('warn',msg);
      }else if(!off&&was){
        const msg='DEVICE CLOCK FIXED — times on this device are accurate again';
        console.info('[Health] '+msg);
        if(typeof af==='function')af('var(--gn)','✓ '+msg);
        if(typeof EventLog!=='undefined'&&EventLog.add)EventLog.add('ok',msg);
      }
      this._clkOffMin=off?m:0;
      this.updateLive();
    }).catch(()=>{}).finally(()=>{this._clkBusy=false});
  },
  _clockWatch(){
    setTimeout(()=>this.checkClock(),8000);
    setInterval(()=>this.checkClock(),300000);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)this.checkClock()});
    window.addEventListener('online',()=>this.checkClock());
    // Wall-clock jump: Date.now() moved a lot more or less than the monotonic
    // clock (NTP correction, manual change, wake from sleep). Recheck at once.
    let w=Date.now(),p=performance.now();
    setInterval(()=>{const w2=Date.now(),p2=performance.now();if(Math.abs((w2-w)-(p2-p))>30000){this._clkLast=0;this.checkClock()}w=w2;p=p2},5000);
  },
  updateLive(){
    const h=this.sysHealth();const dot=document.getElementById('liveDot');
    try{this.gridCheck()}catch(_){}
    if(!dot)return;
    const lt=document.getElementById('liveTxt'),cOff=!!window.BDOC_CLOCK_OFF_MS;
    // p229 A7: a time-accelerated globe is SIMULATED, not LIVE — the Cesium clock
    // detached from wall time and clock-following layers are extrapolating.
    const sim=typeof window.timeMultiplier==='number'&&window.timeMultiplier>0;
    if(lt){lt.textContent=cOff?'LIVE · CLOCK OFF':(sim?'SIM · x'+window.timeMultiplier:'LIVE');lt.parentNode.title=cOff?`This device's clock is off by ~${this._clkOffMin} min. Feeds are live, but ages and times computed on this device are wrong until the system clock resyncs.`:(sim?'Time acceleration is on — the globe clock is ahead of wall time. Positions for clock-following layers are extrapolated.':'')}
    if(h==='critical'){dot.style.background='var(--rd)';dot.style.boxShadow='0 0 6px var(--rd)'}
    else if(cOff||sim||h==='degraded'||h==='nominal'){dot.style.background='var(--yl)';dot.style.boxShadow='0 0 6px var(--yl)'}
    else{dot.style.background='var(--gn)';dot.style.boxShadow='0 0 6px var(--gn)'}
  },
  // p159h GRID STATE. navigator.onLine only flips when the NIC drops — a dead ISP, a
  // powered-but-cut router, or a captive portal all look "online" to the browser while
  // every feed fails. Travon's spec: the only visible difference between grid-up and
  // grid-down is the app telling you feeds were cut and it went to offline mode. So we
  // judge the grid by the feeds themselves: every exercised feed failing (and nothing
  // succeeded in the last 90 s) = FEEDS CUT. First success afterwards = back online.
  grid:'online',_gridEl:null,
  gridCheck(force){
    // p229 B2: judge only feeds polled in the last 3 minutes, and require EVERY one
    // of them to have failed at least twice. The old every() over all statuses meant
    // one stale 'healthy' feed blocked the strip forever, while a single failing
    // request on the only feed tried so far raised it at once.
    const ff=Object.values(this.feeds).filter(f=>f.status!=='unknown'&&f.lastTry&&Date.now()-f.lastTry<180000);
    const lastOk=Math.max(0,...ff.map(f=>f.lastOk||0));
    const recentOk=lastOk&&(Date.now()-lastOk)<90000;
    const allBad=ff.length>0&&ff.every(f=>(f.status==='down'||f.status==='degraded')&&f.errCount>=2);
    const off=(typeof navigator!=='undefined'&&navigator.onLine===false)||(allBad&&!recentOk);
    const next=off?'offline':'online';
    if(next===this.grid&&!force)return;
    this.grid=next;this.renderGrid(lastOk);
    if(typeof EventLog!=='undefined')EventLog.add(off?'warn':'ok',off?'FEEDS CUT — offline mode, last good data '+this.tAgo(lastOk)+' ago':'Feeds restored — live mode');
    if(typeof af==='function')af(off?'var(--yl)':'var(--gn)',off?'⚠ ALL FEEDS CUT — OFFLINE MODE · cached data active':'✓ FEEDS RESTORED — live');
  },
  renderGrid(lastOk){
    let el=this._gridEl||document.getElementById('bdocGridStrip');
    if(!el){el=document.createElement('div');el.id='bdocGridStrip';el.setAttribute('role','status');el.style.cssText='position:fixed;left:50%;top:0;transform:translateX(-50%);z-index:9000;font:700 10px/1 var(--m,monospace);letter-spacing:2px;padding:6px 14px;border-radius:0 0 6px 6px;background:#1a1300;color:var(--yl,#E8B349);border:1px solid var(--yl,#E8B349);border-top:0;display:none;pointer-events:none;text-transform:uppercase';document.body.appendChild(el)}
    this._gridEl=el;
    if(this.grid==='offline'){el.textContent='OFFLINE MODE — FEEDS CUT · LAST LIVE '+(lastOk?this.tAgo(lastOk)+' AGO':'NEVER');el.style.display='block';if(!this._gridT)this._gridT=setInterval(()=>{if(this.grid==='offline')this.renderGrid(Math.max(0,...Object.values(this.feeds).map(f=>f.lastOk||0)));},15000)}
    else{el.style.display='none';if(this._gridT){clearInterval(this._gridT);this._gridT=null}}
  },
  tAgo(ts){if(!ts)return'never';const s=Math.floor((Date.now()-ts)/1000);if(s<60)return s+'s';if(s<3600)return Math.floor(s/60)+'m';return Math.floor(s/3600)+'h'},
  renderDash(){
    const el=document.getElementById('health-inner');if(!el)return;const h=this.sysHealth();
    const hc={optimal:'color:var(--gn)',nominal:'color:var(--yl)',degraded:'color:var(--yl)',critical:'color:var(--rd)'};
    let html=`<div style="font-size:10px;font-weight:700;letter-spacing:2px;margin-bottom:8px;display:flex;gap:6px;align-items:center"><span style="font-family:var(--m);color:var(--kf);font-weight:800">BDOC</span>SYSTEM HEALTH<span style="margin-left:auto;font-size:8px;color:#555">Ctrl+Shift+H</span></div>`;
    html+=`<div style="text-align:center;padding:8px;margin-bottom:8px;border-radius:4px;font-size:10px;font-weight:700;letter-spacing:1px;${hc[h]||''}">${h.toUpperCase()} — ${Object.values(this.feeds).filter(f=>f.status==='healthy').length}/${Object.keys(this.feeds).length} FEEDS</div>`;
    for(const[k,f]of Object.entries(this.feeds)){
      html+=`<div class="hd-feed ${f.status}"><div class="hd-nm">${f.name}<span class="hd-st ${f.status}">${f.status.toUpperCase()}</span></div>`;
      html+=`<div class="hd-row"><span>Last OK:</span><span>${this.tAgo(f.lastOk)}</span></div>`;
      html+=`<div class="hd-row"><span>Response:</span><span>${f.responseMs?f.responseMs+'ms':'—'}</span></div>`;
      html+=`<div class="hd-row"><span>Data:</span><span>${f.dataCount}</span></div>`;
      if(f.errCount>0)html+=`<div class="hd-row" style="color:var(--rd)"><span>Errors:</span><span>${f.errCount}</span></div>`;
      html+=`</div>`;
    }
    html+=`<div style="text-align:center;margin-top:8px;font-size:7px;color:#333">BDOC v${CFG.version} · Up: ${this.tAgo(this.bootTime)} · Cache: ${Cache.stats.hits}H/${Cache.stats.misses}M</div>`;
    el.innerHTML=html;
  },
  togDash(){this.dashVis=!this.dashVis;document.getElementById('health-dash').classList.toggle('show',this.dashVis);if(this.dashVis){this.renderDash();if(!this._dashTimer)this._dashTimer=setInterval(()=>{if(this.dashVis)this.renderDash();else{clearInterval(this._dashTimer);this._dashTimer=null}},3000)}},
  async heartbeat(){
    // p229 B6: a hidden tab has nothing worth telling the server about, and the POST
    // used to run with no timeout at all.
    if(typeof document!=='undefined'&&document.hidden)return;
    try{
      const payload={feeds:Object.fromEntries(Object.entries(this.feeds).map(([k,v])=>[k,{status:v.status,lastOk:v.lastOk,errCount:v.errCount,dataCount:v.dataCount}])),system:this.sysHealth(),timestamp:new Date().toISOString(),version:CFG.version};
      await fetch('/.netlify/functions/proxy-supabase?table=heartbeats',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(8000)});
    }catch(e){console.debug('[Heartbeat] Error:',e.message)}
  },
  init(){
    this.reg('usgs');this.reg('nasa_firms');this.reg('adsb_lol');this.reg('osm_cables');this.reg('conflicts');this.reg('celestrak');this.reg('nifc_perimeters');this.reg('power_outages');this.reg('svc_status');this.reg('radio_sigint');this.reg('cell_towers');this.reg('deflock');this.reg('weather');this.reg('maritime');this.reg('air_quality');this.reg('gdelt');this.reg('space_weather');
    document.addEventListener('keydown',e=>{if(e.ctrlKey&&e.shiftKey&&e.key==='H')this.togDash()});
    // PERF FIX: Health dashboard timer now only runs when dashboard is open (see togDash)
    setInterval(()=>this.heartbeat(),300000);
    // p159b + p207 — CLOCK SKEW check (HANDOFF S13). Every time we print assumes
    // the device clock is right. p159b checked once at boot, so a laptop that woke
    // with a frozen clock kept a stale warning, a green LIVE and a wrong header
    // clock. p207: re-check every 5 min, on tab focus, on reconnect and whenever
    // the wall clock jumps; the header clock shows corrected UTC (BDOC_now) and
    // turns amber, and LIVE goes amber with "CLOCK OFF" until the device is fixed.
    this._clockWatch();
    // p159b — "WHAT CHANGED" boot brief (HANDOFF open item #3). After the feeds
    // have had 25 s to arm, compare live counts with the snapshot saved on the
    // previous visit and post one message in the copilot log. Replaces the
    // generic hello an analyst otherwise has to scroll past. Snapshot refreshes
    // every 5 min so the next visit's delta is against the last thing seen.
    const LABEL={usgs:'earthquakes',nasa_firms:'fire detections',adsb_lol:'military aircraft',conflicts:'conflict events',celestrak:'satellites',power_outages:'power outages',svc_status:'service incidents',weather:'weather alerts',maritime:'vessels',gdelt:'news events',space_weather:'space-weather alerts'};
    const snap=()=>{try{const o={};for(const[k,f]of Object.entries(this.feeds))if(f.status==='healthy')o[k]=f.dataCount;localStorage.setItem('bdoc_feed_snap',JSON.stringify({t:Date.now(),c:o}));}catch(_){}};
    setTimeout(()=>{try{
      let prev=null;try{prev=JSON.parse(localStorage.getItem('bdoc_feed_snap')||'null');}catch(_){}
      const live=Object.entries(this.feeds).filter(([k,f])=>f.status==='healthy'&&LABEL[k]);
      if(typeof msg==='function'&&live.length){
        const away=prev?this.tAgo(prev.t):null;
        const rows=live.map(([k,f])=>{
          const was=prev&&prev.c?prev.c[k]:undefined;
          const d=(was==null)?'':(f.dataCount-was===0?' <span style="color:#8B919A">(no change)</span>':` <span style="color:${f.dataCount>was?'#E8B349':'#8B919A'}">(${f.dataCount>was?'+':''}${f.dataCount-was})</span>`);
          return `\u2022 <b>${f.dataCount.toLocaleString()}</b> ${LABEL[k]}${d}`;
        }).join('<br>');
        const c=this.counts();
        const head=away?`<b>WHAT CHANGED</b> \u2014 since your last session ${away} ago`:`<b>CURRENT PICTURE</b> \u2014 first session on this device`;
        msg('in',`${head}<br><br>${rows}<br><br><span style="font-size:9px;color:#8B919A">${c.ok} feeds live \u00B7 ${c.idle} idle \u00B7 ${c.down} down \u00B7 ask <b>sitrep &lt;theater&gt;</b> for a live brief</span>`);
      }
      snap();setInterval(snap,300000);
    }catch(_){}},25000);
    console.log('[Health] Monitor online — Ctrl+Shift+H for dashboard');
  }
};
// ═══ SECTION 4: SAFE FETCH (wraps Cache + Health) ═══
async function safeFetch(feedName,cacheKey,url,opts={}){
  Health.start(feedName);
  try{
    const result=await Cache.get(cacheKey,url,opts);
    let count=0;
    const d=result.data;
    if(Array.isArray(d))count=d.length;
    else if(d?.features)count=d.features.length;
    else if(d?.states)count=d.states.length;
    else if(d?.ac)count=d.ac.length;
    else if(typeof d==='string')count=Math.max(0,d.split('\n').filter(Boolean).length-1); // p229 B7: blank lines (trailing newline) are not records
    // p229 B1: a cache answer (TTL hit, backoff hit, SW stale 200) is not fresh
    // evidence that the upstream is healthy. Only a real network fetch marks OK;
    // a stale/rate-limited one marks ERR. Fresh-cache and back-off hits are no
    // new evidence either way — leaving the last status standing is honest.
    if(!result.fromCache)Health.ok(feedName,count);
    else if(result.stale||result.rateLimited)Health.err(feedName,new Error(result.rateLimited?'rate-limited, serving cache':'upstream failed, serving cache'));
    // Phase 7C (2026-05-05): surface rate-limit + stale-data conditions to UI
    if(result.rateLimited&&typeof af==='function'){af('var(--yl)',`${feedName}: rate-limited, using cached data`)}
    else if(result.stale&&typeof af==='function'){af('var(--t3)',`${feedName}: API failed, showing stale cache`)}
    return result;
  }catch(e){
    Health.err(feedName,e);
    // Phase 7C: clearer surfaced error so user knows what's wrong, not silent failure
    // p229 B5: fire the red toast on the FIRST failure only — every poll re-hit was
    // just noise, and the amber SAFE-FETCH/state notices below already repeat.
    if(typeof af==='function'&&(!Health.feeds[feedName]||Health.feeds[feedName].errCount===1)){
      const hint=e.status===429?'rate-limited (try again in a few minutes)':e.status?`HTTP ${e.status}`:'network/CORS error';
      af('var(--rd)',`${feedName} unavailable — ${hint}`);
    }
    return{data:null,fromCache:false,error:e};
  }
}
// Explicit window mirrors — defensive for any caller that does window.Cache / window.Health
window.Cache=Cache;
window.Health=Health;
// p207 — server-corrected wall clock. Use for anything shown to the user as "now".
window.BDOC_CLOCK_OFF_MS=window.BDOC_CLOCK_OFF_MS||0;
window.BDOC_now=()=>Date.now()-(window.BDOC_CLOCK_OFF_MS||0);
window.safeFetch=safeFetch;
