// ============================================================
// BDOC PHASE 2 MODULE: auth.js
// Authentication & Tier Gating — BDOC_Auth singleton
// Extracted from index.html lines 982-1180 (Turn 11, 2026-04-22)
// Depends on (resolved lazily at call time):
//   CFG (read for Supabase URL/key), document, window, localStorage
//   showMo (mobile/locked layer modal — kept in shell)
//   layers (toggle state — kept in shell)
// CRITICAL: BDOC_Auth is referenced from inline onclick attributes
//   (index.html lines 332, 637, 639, 641, 643).
//   Inline handlers resolve identifiers via window, NOT the Script lexical env.
//   So we mirror to window explicitly at the bottom of this file.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
// ═══════════════════════════════════════════
// SECTION 1.5: AUTHENTICATION & TIER GATING
// ═══════════════════════════════════════════
const BDOC_Auth={
  client:null,user:null,profile:null,tier:'recon',mode:'login',_cfg:null,_devMode:false, // PRODUCTION: default tier is recon (free)
  // ── DEV KEY SYSTEM (local only) ─────────────
  _DEV_HOSTS:['localhost','127.0.0.1'],
  checkDevKey(){
    if(!this._DEV_HOSTS.includes(location.hostname)){
      localStorage.removeItem('bdoc_dev_key');
      return false;
    }
    const key=new URLSearchParams(location.search).get('dev');
    if(key){localStorage.setItem('bdoc_dev_key',key);history.replaceState({},'',location.pathname);}
    if(localStorage.getItem('bdoc_dev_key')){this.tier='enterprise';this._devMode=true;return true}
    return false;
  },
  devLogout(){localStorage.removeItem('bdoc_dev_key');this._devMode=false;this.tier='recon';this.markLockedLayers();this.updateUI()},
  // ────────────────────────────────────────────
  async init(){
    // Check dev key FIRST — skip everything if dev
    if(this.checkDevKey()){this._initialized=true;this.updateUI();this.markLockedLayers();return}
    try{
      const cfgRes=await fetch('/.netlify/functions/config',{signal:AbortSignal.timeout(5000)});
      if(cfgRes.ok)this._cfg=await cfgRes.json();
    }catch(e){console.warn('[Auth] Config fetch failed:',e.message)}
    if(this._cfg&&this._cfg.prices)this._prices=this._cfg.prices;
    if(this._cfg&&this._cfg.supabase_url&&this._cfg.supabase_anon_key&&window.supabase){
      this.client=window.supabase.createClient(this._cfg.supabase_url,this._cfg.supabase_anon_key);
      // Stripe success return — clear the query, force a profile re-sync so tier reflects the new subscription.
      const params=new URLSearchParams(window.location.search);
      const returningFromStripe=params.get('session_id')||params.get('stripe_success');
      // p225: Stripe only sends people to success_url after the checkout went through.
      // Counted before the query is cleared; Plausible files it under the visit's own
      // source and campaign, so Campaigns shows checkouts by link.
      if(returningFromStripe){try{if(typeof plausible==='function')plausible('Checkout Complete')}catch(_){}}
      if(returningFromStripe){window.history.replaceState({},'',window.location.pathname)}
      // Keep client state in sync with auth changes across tabs / after session refresh.
      try{
        this.client.auth.onAuthStateChange((evt,sess)=>{
          // Password recovery: user arrived via reset-email link → prompt for new password
          if(evt==='PASSWORD_RECOVERY'){
            this.user=sess?.user||null;
            this._showView('reset');
            const bg=document.getElementById('authBg');if(bg)bg.style.display='flex';
            return;
          }
          // p157 — TWO bugs fixed here:
          //
          // 1. DEADLOCK. Awaiting a Supabase call *inside* the onAuthStateChange
          //    callback is the documented supabase-js v2 deadlock: the client holds
          //    an internal lock while the callback runs, and loadProfile() wants the
          //    same lock. It can hang auth outright on TOKEN_REFRESHED. The callback
          //    is now synchronous and the async work is deferred with setTimeout(0),
          //    which runs it after the lock is released.
          //
          // 2. TRIPLE LOAD. INITIAL_SESSION, SIGNED_IN and TOKEN_REFRESHED each fired
          //    loadProfile(), and getSession() below fired it a fourth time — 3
          //    identical profiles?id=eq.… requests on every single page load.
          //    Now: skip when the user id hasn't actually changed.
          const uid=sess?.user?.id||null;
          const prev=this.user?.id||null;
          if(uid===prev&&evt!=='USER_UPDATED'&&this._profileLoaded)return;
          this.user=sess?.user||null;
          setTimeout(async()=>{
            try{
              // p229 C1: withhold profile + tier while the 2FA challenge is unresolved.
              // This callback used to load the profile for an aal1 session no matter
              // what the user clicked — the "cancel → continue as guest" hole.
              if(this.user&&await this._checkMfaRequired()){
                this._mfaHold=true;this._profileLoaded=false;this.profile=null;this.tier='recon';
                this.updateUI();this.markLockedLayers();return;
              }
              this._mfaHold=false;
              if(this.user){await this.loadProfile();this._profileLoaded=true;this._recordSignupAttribution()}
              else{this.profile=null;this.tier='recon';this._profileLoaded=false}
              this.updateUI();this.markLockedLayers();
            }catch(e){console.warn('[Auth] deferred profile load failed:',e.message)}
          },0);
        });
      }catch(e){console.warn('[Auth] onAuthStateChange wire failed:',e.message)}
      // Check existing session. p229 C2: offline, getSession() burns ~25 s trying to
      // refresh an expired token before answering, holding the whole boot hostage and
      // then dropping a paying user to guest. Race it against a 4 s timer; losing the
      // race (or an outright failure) means "cannot reach the auth server", which
      // falls back to the 30-day tier cache — NOT to guest.
      try{
        const raced=await Promise.race([
          this.client.auth.getSession(),
          new Promise(res=>setTimeout(()=>res({data:{session:null},_timeout:true}),4000))
        ]);
        const{data,_timeout}=raced;
        if(_timeout){console.warn('[Auth] session check timed out (offline?) — using cached tier');this._useCachedTier(true);this._initialized=true;this.updateUI();this.markLockedLayers();return;}
        if(data&&data.session){
          this.user=data.session.user;
          // p229 C1: an aal1 session with an enrolled-but-unverified factor must not
          // silently unlock the profile and paid tiers on a cold open — prompt for
          // the code first.
          if(await this._checkMfaRequired()){
            this._mfaHold=true;this._profileLoaded=false;
            this._showView('mfa');
            const bg=document.getElementById('authBg');if(bg)bg.style.display='flex';
            this._initialized=true;this.updateUI();this.markLockedLayers();return;
          }
          this._mfaHold=false;
          // p157: mark the profile as loaded so the INITIAL_SESSION event that
          // fires right after this does NOT repeat the same request. This path
          // and the callback used to BOTH load it (3x profiles?id=eq.… per load).
          await this.loadProfile();
          this._profileLoaded=true;
          this._recordSignupAttribution();
          if(returningFromStripe){this._stripeRecheck()} // p229 C4: webhook may land minutes after the redirect
          this._initialized=true;
          this._resumePendingSub();
          return;
        }
      }catch(e){console.warn('[Auth] Session check failed:',e.message);this._useCachedTier(true);}
    }else{console.warn('[Auth] Supabase not configured — running in guest mode')}
    this._initialized=true;
    this.updateUI();
  },
  // P107: if the user clicked SUBSCRIBE while signed out, finish that checkout
  // right after auth completes (works across the Google-SSO full-page redirect too).
  _resumePendingSub(){
    // p229 C5: keep the "continue your checkout" promise across the email-
    // verification tab. sessionStorage (same tab) wins, then localStorage with a
    // 30-minute freshness stamp — the verify-email link opens a NEW tab, where the
    // old sessionStorage entry did not exist and the checkout died quietly.
    let p=this._pendingSub;
    if(!p){try{p=JSON.parse(sessionStorage.getItem('bdoc_pending_sub')||'null');}catch(_){p=null}}
    if(!p){try{const lp=JSON.parse(localStorage.getItem('bdoc_pending_sub')||'null');if(lp&&lp.ts&&Date.now()-lp.ts<30*60e3)p=lp;}catch(_){p=null}}
    this._pendingSub=null;
    try{sessionStorage.removeItem('bdoc_pending_sub');}catch(_){}
    try{localStorage.removeItem('bdoc_pending_sub');}catch(_){}
    if(p&&p.tierName&&this.user)setTimeout(()=>this.subscribe(p.tierName,p.annual),300);
  },
  // p225: a Google sign-in can't carry user_metadata at sign-up the way the email
  // form does. So a brand-new account (created in the last 24 hours) that has no
  // tags yet gets this browser's tags here, once per account per browser. Older
  // accounts are left alone: a returning user who clicks a tagged link is not a new
  // signup from that link. Runs outside the onAuthStateChange lock (see p157).
  async _recordSignupAttribution(){
    try{
      const u=this.user;
      if(!u||!u.id||!this.client||!this.client.auth||!window.BDOC_Attribution)return;
      const flag='bdoc_attr_sent_'+u.id;
      try{if(localStorage.getItem(flag))return;}catch(_){return} // p229 C10: only the READ guards repeats; the WRITE moved below the updateUser call
      const created=Date.parse(u.created_at||'');
      const age=Date.now()-created;
      if(!(age>=0&&age<864e5))return;
      const provider=(u.app_metadata&&u.app_metadata.provider)||'email';
      if(provider!=='email'&&age<15*60e3){try{if(typeof plausible==='function')plausible('Signup',{props:{method:provider}})}catch(_){}}
      const meta=u.user_metadata||{};
      if(meta.utm_source||meta.first_utm_source||!window.BDOC_Attribution.has())return;
      const{error}=await this.client.auth.updateUser({data:window.BDOC_Attribution.flat()});
      // p229 C10: mark sent only AFTER the save succeeded — a failed write used to
      // leave the flag set and the tags were lost for good.
      if(error){console.warn('[Auth] link tags not saved:',error.message);return;}
      try{localStorage.setItem(flag,'1')}catch(_){}
    }catch(e){console.warn('[Auth] link tag step failed:',e&&e.message)}
  },
  // p229 C4: after a Stripe redirect the webhook can land minutes later. The old
  // single 4 s re-check refreshed the badge only — locks stayed shut until reload.
  // Bounded loop: 5 tries, 4 s apart, stops early the moment the tier changes.
  _stripeRecheck(tries){
    tries=tries==null?5:tries;
    const before=this.tier;
    setTimeout(async()=>{
      try{
        if(!this.user||!this.client)return;
        await this.loadProfile();this.markLockedLayers();
        if(this.tier!==before)console.info('[Auth] tier after checkout:',this.tier);
        else if(tries>0)this._stripeRecheck(tries-1);
      }catch(e){console.warn('[Auth] stripe recheck failed:',e.message)}
    },4000);
  },
  async loadProfile(){
    if(!this.client||!this.user)return;
    try{
      const{data}=await this.client.from('profiles').select('*').eq('id',this.user.id).single();
      if(data){
        this.profile=data;this.tier=data.tier||'recon';
        // p158e (field audit S2): remember the server-confirmed tier for 30 days so a
        // paying user who loses signal mid-op is not silently dropped to recon and
        // locked out of Battle Tracker. Keyed to the user id; read ONLY when the
        // profile fetch fails. Grants nothing server-side — server-gated data is
        // still checked by the server on every call.
        try{localStorage.setItem('bdoc_tier_cache',JSON.stringify({uid:this.user.id,tier:this.tier,exp:Date.now()+30*864e5}))}catch(_){}
      }else{this._useCachedTier()}
    }catch(e){console.warn('[Auth] Profile load failed:',e.message);this._useCachedTier()}
    this.updateUI();
  },
  // p158e (field audit S2): remember the server-confirmed tier for 30 days so a
  // paying user who loses signal mid-op is not silently dropped to recon and
  // locked out of Battle Tracker. Keyed to the user id; read ONLY when the
  // profile fetch fails. Grants nothing server-side — server-gated data is
  // still checked by the server on every call.
  // p229 C2/C7: `noUser` extends the same grace to a COLD OPEN that cannot reach
  // the auth server at all (getSession lost its race or threw). Whoever restores
  // a paid tier here was the last person to sign in on this device; their cached
  // entry is deleted on real sign-out, and the server still gates every paid call.
  _useCachedTier(noUser){
    try{
      const c=JSON.parse(localStorage.getItem('bdoc_tier_cache')||'null');
      if(c&&c.exp>Date.now()&&['operator','analyst','enterprise'].includes(c.tier)&&(noUser||(this.user&&c.uid===this.user.id))){
        this.tier=c.tier;this._tierFromCache=true;
        console.info('[Auth] profile unreachable — using cached tier',c.tier,noUser?'(offline, last signed-in device user)':('(expires '+new Date(c.exp).toISOString().slice(0,10)+')'));
        // p229 C7: with the user still signed in, keep the paying state VISIBLE —
        // badge, PROFILE button, SIGN OUT — instead of a bare LOGIN header.
        if(this.user)this.profile=this.profile||{id:c.uid,email:this.user.email,tier:c.tier,_cached:true};
      }
    }catch(_){}
  },
  // p228: Turnstile token for Supabase Auth CAPTCHA; undefined while turnstile_site_key is unset.
  async _captchaToken(){
    const k=this._cfg&&this._cfg.turnstile_site_key;
    if(!k)return undefined;
    if(!window.BDOCCaptcha)throw new Error('CAPTCHA unavailable. Reload the page.');
    const host=(document.getElementById('authErr')||{}).parentNode||document.body;
    return await window.BDOCCaptcha.token(k,host);
  },
  async doAuth(){
    const email=document.getElementById('authEmail').value.trim();
    const pass=document.getElementById('authPass').value;
    const errEl=document.getElementById('authErr');
    const btn=document.getElementById('authBtn');
    const origLabel=btn?btn.textContent:'';
    errEl.style.display='none';
    if(!email||!pass){errEl.textContent='Email and password required';errEl.style.display='block';return}
    if(!this.client){errEl.textContent='Authentication service unavailable';errEl.style.display='block';return}
    if(btn){btn.disabled=true;btn.textContent=(this.mode==='login'?'SIGNING IN…':'CREATING ACCOUNT…')}
    try{
      let result;
      const captchaToken=await this._captchaToken();
      if(this.mode==='login'){result=await this.client.auth.signInWithPassword({email,password:pass,options:captchaToken?{captchaToken}:undefined})}
      else{
        // Capture phone + marketing consent at signup. Stored as user_metadata;
        // the DB trigger (migration 003) copies it into the profile row.
        const phone=(document.getElementById('authPhone')||{}).value||'';
        const consent=!!(document.getElementById('authConsent')||{}).checked;
        // p225: the utm_* tags of the link that brought this visitor ride along in
        // user_metadata (auth.users.raw_user_meta_data), cleaned by js/bdoc-attribution.js.
        const attr=(window.BDOC_Attribution&&window.BDOC_Attribution.flat())||{};
        result=await this.client.auth.signUp({
          email,password:pass,
          options:{captchaToken,data:Object.assign({},attr,{
            phone:phone.trim(),
            marketing_consent:consent,
            consent_version:consent?this._CONSENT_VERSION:''
          })}
        });
      }
      if(result.error)throw result.error;
      // p229 C6: with email confirmation on, signUp returns a user but NO session —
      // that is NOT a signed-in browser, yet the code adopted it, so the account
      // menu claimed "Signed in as" and SUBSCRIBE skipped the sign-in prompt and
      // died. Login always returns a session; adoption stays unconditional there.
      if(result.data.session&&result.data.user)this.user=result.data.user;
      if(this.mode==='signup'){
        try{if(typeof plausible==='function')plausible('Signup',{props:{method:'email'}})}catch(_){}
        try{if(this.user&&this.user.id)localStorage.setItem('bdoc_attr_sent_'+this.user.id,'1')}catch(_){}
        errEl.textContent='Account created! Check email for verification link.';
        errEl.style.display='block';errEl.style.color='var(--ok)';return;
      }
      // Login: check if this account requires a second factor (authenticator app)
      const needsMfa=await this._checkMfaRequired();
      if(needsMfa){this._mfaHold=true;this._showView('mfa');if(btn){btn.disabled=false;btn.textContent=origLabel||'SIGN IN'}return;}
      await this.loadProfile();
      this.closeModal();
      this._resumePendingSub();
    }catch(e){
      // P136: distinguish a REAL credential error from the auth backend being
      // unreachable. A DNS/network failure surfaces as a bare "Failed to fetch"
      // / "NetworkError", which reads to a user as "my password is wrong" and
      // makes them retry forever. Name the actual condition instead.
      const raw=(e&&e.message)||'';
      const offline=/failed to fetch|networkerror|load failed|err_name_not_resolved|fetch failed|network request failed/i.test(raw);
      const msg=offline
        ? 'Authentication service is unreachable right now — this is on our side, not your credentials. The map and all free layers still work. Please try signing in again shortly.'
        : (raw||'Sign-in failed. Try again.');
      if(offline)console.error('[Auth] backend unreachable:',raw);
      errEl.textContent=msg;errEl.style.display='block';errEl.style.color=offline?'var(--warn, #E8B339)':'var(--crit)';
    }finally{
      if(btn){btn.disabled=false;btn.textContent=origLabel||(this.mode==='login'?'SIGN IN':'CREATE ACCOUNT')}
    }
  },
  // Current disclosure version — bump when the consent text changes so you can
  // prove exactly which agreement each user accepted.
  _CONSENT_VERSION:'2026-06-02-v1',
  toggleMode(){
    this.mode=this.mode==='login'?'signup':'login';
    document.getElementById('authTitle').textContent=this.mode==='login'?'SIGN IN':'CREATE ACCOUNT';
    document.getElementById('authBtn').textContent=this.mode==='login'?'SIGN IN':'CREATE ACCOUNT';
    document.getElementById('authToggle').textContent=this.mode==='login'?'Need an account? Sign up':'Already have an account? Sign in';
    // Show phone + consent only when creating an account
    const extra=document.getElementById('authSignupExtra');
    if(extra)extra.style.display=this.mode==='signup'?'block':'none';
  },
  showModal(){this._showView('main');document.getElementById('authBg').style.display='flex'},
  closeModal(){document.getElementById('authBg').style.display='none'},
  // ── View switcher: main / mfa / reset / enroll ──────────────
  _showView(view){
    const views={main:'authMainView',mfa:'authMfaView',reset:'authResetView',enroll:'authEnrollView'};
    Object.values(views).forEach(id=>{const el=document.getElementById(id);if(el)el.style.display='none';});
    const target=document.getElementById(views[view]||'authMainView');
    if(target)target.style.display='block';
    const titles={main:'SIGN IN',mfa:'TWO-FACTOR AUTH',reset:'RESET PASSWORD',enroll:'ENABLE 2FA'};
    const t=document.getElementById('authTitle');if(t)t.textContent=titles[view]||'SIGN IN';
    const err=document.getElementById('authErr');if(err)err.style.display='none';
  },
  _err(msg,ok){
    const el=document.getElementById('authErr');
    if(!el)return;
    el.textContent=msg;el.style.display='block';
    el.style.color=ok?'var(--ok,#3FB950)':'var(--crit,#DA3633)';
    el.style.borderColor=ok?'var(--ok,#3FB950)':'var(--crit,#DA3633)';
  },
  // ── GOOGLE SSO ──────────────────────────────────────────────
  async signInGoogle(){
    if(!this.client){this._err('Authentication service unavailable');return;}
    try{
      const{error}=await this.client.auth.signInWithOAuth({
        provider:'google',
        options:{redirectTo:window.location.origin+'/'}
      });
      if(error)throw error;
      // Browser redirects to Google — nothing else to do here.
    }catch(e){this._err((e&&e.message)||'Google sign-in failed');}
  },
  // ── PASSWORD RECOVERY ───────────────────────────────────────
  async forgotPassword(){
    const email=(document.getElementById('authEmail')||{}).value;
    const em=(email||'').trim();
    if(!em){this._err('Enter your email above first, then click Forgot password.');return;}
    if(!this.client){this._err('Authentication service unavailable');return;}
    try{
      const captchaToken=await this._captchaToken();
      const{error}=await this.client.auth.resetPasswordForEmail(em,{
        redirectTo:window.location.origin+'/?type=recovery',captchaToken
      });
      if(error)throw error;
      // p228: same words whether or not an account exists (Supabase answers 200 either way).
      this._err('If an account exists for that email, a reset link is on its way.',true);
    }catch(e){this._err((e&&e.message)||'Could not send reset email');}
  },
  async setNewPassword(){
    const np=(document.getElementById('authNewPass')||{}).value||'';
    if(np.length<6){this._err('Password must be at least 6 characters');return;}
    if(!this.client){this._err('Authentication service unavailable');return;}
    try{
      const{error}=await this.client.auth.updateUser({password:np});
      if(error)throw error;
      this._err('Password updated. You are now signed in.',true);
      await this.loadProfile();
      setTimeout(()=>this.closeModal(),1200);
    }catch(e){this._err((e&&e.message)||'Could not update password');}
  },
  // ── MFA / AUTHENTICATOR APP (TOTP) ──────────────────────────
  async _checkMfaRequired(){
    try{
      const{data,error}=await this.client.auth.mfa.getAuthenticatorAssuranceLevel();
      if(error||!data)return true;   // p249: FAIL CLOSED (was false) — an outage/error must not wave an enrolled user through on aal1
      // nextLevel aal2 + currentLevel aal1 ⇒ a verified factor exists and must be satisfied
      return data.nextLevel==='aal2'&&data.nextLevel!==data.currentLevel;
    }catch(e){return true;}   // p249: fail closed — same reasoning
  },
  async verifyMfaLogin(){
    const code=(document.getElementById('authMfaCode')||{}).value||'';
    if(code.length!==6){this._err('Enter the 6-digit code');return;}
    if(!this.client)return;
    try{
      const{data:factors}=await this.client.auth.mfa.listFactors();
      const totp=factors&&factors.totp&&factors.totp[0];
      if(!totp)throw new Error('No authenticator enrolled');
      const{data:ch,error:chErr}=await this.client.auth.mfa.challenge({factorId:totp.id});
      if(chErr)throw chErr;
      const{error}=await this.client.auth.mfa.verify({factorId:totp.id,challengeId:ch.id,code});
      if(error)throw error;
      this._mfaHold=false; // p229 C1: challenge satisfied — normal sign-in completes below
      await this.loadProfile();
      this.closeModal();
      if(typeof af==='function')af('var(--gn)','Two-factor verified — signed in');
      this._resumePendingSub();
    }catch(e){this._err((e&&e.message)||'Invalid code — try again');}
  },
  async enrollMFA(){
    if(!this.client||!this.user){this._err('Sign in first to enable 2FA');return;}
    this._showView('enroll');
    document.getElementById('authBg').style.display='flex';
    try{
      const{data,error}=await this.client.auth.mfa.enroll({factorType:'totp',friendlyName:'BDOC-'+Date.now()});
      if(error)throw error;
      this._mfaEnrollId=data.id;
      const qrBox=document.getElementById('authQrBox');
      const secBox=document.getElementById('authSecretBox');
      const qr=data.totp&&data.totp.qr_code;
      if(qrBox&&qr){
        // Supabase returns either a raw <svg> string or a data: URI depending on version
        if(typeof qr==='string'&&qr.trim().indexOf('<svg')===0){qrBox.innerHTML=qr;}
        else{qrBox.innerHTML='<img src="'+qr+'" alt="2FA QR" style="width:160px;height:160px">';}
      }
      if(secBox&&data.totp&&data.totp.secret){secBox.textContent='Manual entry key: '+data.totp.secret;}
    }catch(e){this._err((e&&e.message)||'Could not start 2FA enrollment');}
  },
  async verifyMfaEnroll(){
    const code=(document.getElementById('authEnrollCode')||{}).value||'';
    if(code.length!==6){this._err('Enter the 6-digit code from your app');return;}
    if(!this.client||!this._mfaEnrollId)return;
    try{
      const{data:ch,error:chErr}=await this.client.auth.mfa.challenge({factorId:this._mfaEnrollId});
      if(chErr)throw chErr;
      const{error}=await this.client.auth.mfa.verify({factorId:this._mfaEnrollId,challengeId:ch.id,code});
      if(error)throw error;
      this._err('Two-factor authentication enabled.',true);
      if(typeof af==='function')af('var(--gn)','2FA enabled — authenticator app required at next login');
      setTimeout(()=>{this._showView('main');this.closeModal();},1400);
    }catch(e){this._err((e&&e.message)||'Invalid code — try again');}
  },
  showAccountMenu(){
    // p229 C8: subscribers now get the same small menu as everyone else. The old
    // straight-to-portal shortcut left paying users with no reachable ENABLE 2FA —
    // nothing else in the app calls enrollMFA.
    if(this.user){
      this.showModal();
      const err=document.getElementById('authErr');
      if(err){
        err.style.display='block';err.style.color='var(--t2)';err.style.borderColor='var(--bdr2)';
        const bill=(this.profile&&this.profile.stripe_customer_id)?'<span onclick="BDOC_Auth.openPortal()" style="cursor:pointer;color:var(--kf);text-decoration:underline">Manage billing</span> · ':'';
        err.innerHTML='Signed in as '+esc(this.profile&&this.profile.email||'')+'. '+bill+'<span onclick="BDOC_Auth.enrollMFA()" style="cursor:pointer;color:var(--kf);text-decoration:underline">Enable 2FA</span> · <span onclick="showMo()" style="cursor:pointer;color:var(--kf);text-decoration:underline">View plans</span>';
      }
      return;
    }
    showMo();
  },
  updateUI(){
    const el=document.getElementById('userBadge');
    // Phase 15e (2026-05-13): always-visible LOGIN button — text reflects auth state but element is never hidden.
    const loginBtn=document.getElementById('loginBtn');
    if(loginBtn){
      if(this.user&&this.profile){
        loginBtn.textContent='PROFILE';
        loginBtn.title='View account · '+(this.profile.email||'');
        loginBtn.classList.add('logged-in');
      }else{
        loginBtn.textContent='LOGIN';
        loginBtn.title='Sign in or create an account';
        loginBtn.classList.remove('logged-in');
      }
    }
    if(!el)return;
    // Dev mode badge — always visible when dev key active
    if(this._devMode){
      el.innerHTML='<span style="color:#3FB950;border:1px solid #3FB950;padding:1px 6px;border-radius:2px;font-size:9px;text-shadow:0 0 8px rgba(0,255,136,0.4);box-shadow:0 0 8px rgba(0,255,136,0.1)">⚡ DEV</span>';
      return;
    }
    if(this.user&&this.profile){
      const name=this.profile.display_name||this.profile.email?.split('@')[0]||'User';
      const tierColors={recon:'#6e7681',operator:'#3FB950',analyst:'#4a9eff',enterprise:'#E8B339'};
      const c=tierColors[this.tier]||'#6e7681';
      el.innerHTML='<span style="color:'+c+';border:1px solid '+c+';padding:1px 6px;border-radius:2px;font-size:9px">'+this.tier.toUpperCase()+'</span> <span style="color:var(--t2)">'+esc(name)+'</span>';
      document.getElementById('authLogout').style.display='inline';
    }else{
      // p159: the SIGN IN pill duplicated the LOGIN button sitting right next to
      // it (two sign-in buttons side by side on live). Badge is empty when logged
      // out; #loginBtn is the single entry point.
      el.innerHTML='';
    }
  },
  // p172: the tier table lives on the object so canAccess() and minTier() read the same
  // lists. The paywall, the locked-layer hover badge, the command palette and the preset
  // message ask minTier() which plan unlocks a layer instead of always saying Operator
  // (Analyst-only layers such as Signals told Recon users to buy a plan that still left
  // them locked).
  TIERS:{
      // p69 conversion fix: 'alerts' (NWS warnings) + 'fire' (wildfire) added to recon —
      // NEAR ME/emergency preset armed 1 of 6 layers for guests (fired blanks for exactly
      // the users it must convert). Public-safety basics are table stakes; floods/hurricanes/
      // outages/radar stay Operator-gated as the upgrade hook.
      recon:['eq','conf','warlive','incidents','cable','news','spaceweather','community','borders','alerts','fire'],
      // 2026-05-05 (Phase 5 audit): added 12 layers that existed in the UI but were
      // silently locked for paying operator-tier users:
      //   cyber, floods, tsunamis, volcanoes, nucranges, hillshade, popdensity,
      //   borders, embassies, wireshark, econintel, darkships
      // p172: 'firedanger' (GWIS 7-day fire danger forecast) added on Travon's call, for
      // county emergency managers. Signals, Cam Wall, AOI Watch, EU warnings and CEMS stay Analyst.
      operator:['eq','conf','cable','news','spaceweather','community','headlines','mesh','milbases','nukes','milairfields','air','gpsjam','fire','firedanger','sat','weather','clouds','temp','hurricanes','alerts','wind','forecastradar','lightning','airquality','vessels','outages','downdetect','forcetrack','territory','landings','chokepoints','celltowers','deflock','internet','radio','webcams','deforest','sentinel','imint','alliances','powerplants','oilgas','sanctions','vegetation','cyber','floods','tsunamis','volcanoes','nucranges','hillshade','popdensity','borders','embassies','wireshark','econintel','darkships','ioc','google3d','fallout','hazardbio','gridinfra','substations','pipelines','metar','dartbuoys','fireperims','warlive','incidents','meshworld','netbuilder','skybridge',
        // p211: free open-data layers — SPC Day 1 severe-storm outlook, Safecast radiation readings, UCDP organized violence
        'spcoutlook','radiation','ucdp',
        // p223: U.S. sensor feeds — NWPS river gauges, HMS smoke, FAA airport status, NDBC buoys
        'rivers','smoke','airports','buoys'],
      analyst:['*'],
      enterprise:['*']
  },
  canAccess(feature){
    const map=this.TIERS;
    const allowed=map[this.tier]||map.recon;
    return allowed[0]==='*'||allowed.includes(feature);
  },
  // Lowest plan that unlocks `feature`: 'recon', 'operator' or 'analyst'.
  minTier(feature){
    for(const t of ['recon','operator','analyst']){const l=this.TIERS[t];if(l[0]==='*'||l.includes(feature))return t}
    return 'analyst';
  },
  async subscribe(tierName,annual){
    // hermes/overnight-2026-06-09: route through stripe-checkout function so the user's
    // Supabase id rides along as Checkout Session metadata. The stripe-webhook then upgrades
    // profiles.tier on checkout.session.completed. Bare Payment Links (below) could not do this.
    try{if(typeof plausible==='function')plausible('Subscribe Click',{props:{tier:tierName,billing:annual?'annual':'monthly',from_tier:this.tier||'recon'}});}catch(_){}
    // p229 C9: one checkout in flight at a time — the pricing buttons invite mashing,
    // and each mash fired a fresh stripe-checkout call (double sessions).
    if(this._checkoutBusy){this._err&&this._err('Starting checkout — one moment.');return;}
    this._checkoutBusy=true;
    // Must be signed in — we need a real userId to tie the subscription to the account.
    if(!this.user||!this.user.id){
      // P107 LAUNCH-BLOCKER FIX: previous code wrote the error into the CLOSED auth
      // modal and called showLg() which doesn't exist — click did visibly nothing.
      // Now: remember what they wanted, open the sign-in modal, show why, and
      // auto-resume checkout the moment they finish signing in.
      // p229 C5: kept in BOTH storages — sessionStorage alone belonged to one tab,
      // and the verification email opens the continue-your-checkout moment in a NEW
      // tab. Timestamp makes the localStorage copy expire after 30 minutes.
      this._pendingSub={tierName,annual:!!annual,ts:Date.now()};
      try{sessionStorage.setItem('bdoc_pending_sub',JSON.stringify(this._pendingSub));}catch(_){}
      try{localStorage.setItem('bdoc_pending_sub',JSON.stringify(this._pendingSub));}catch(_){}
      this.showModal();
      this._err&&this._err('Sign in (or create a free account) to subscribe — your checkout will continue automatically.',true);
      this._checkoutBusy=false;
      return;
    }
    const email=(this.profile&&this.profile.email)||this.user.email||'';
    // p209: annual is live again. P136 found the three *_YEARLY prices were
    // one-time, so p187 forced every annual click to monthly here. That client-side
    // fallback is gone: stripe-checkout now checks the yearly price is a real
    // RECURRING yearly price before it opens Checkout, and answers
    // {error:'annual_unavailable'} if it isn't. Only then do we fall back to monthly,
    // and we say so plainly, so nobody lands on a raw Stripe error page.
    // Military promo (verifyMilitary flow) — stored locally, forwarded so checkout can
    // attach the matching Stripe promotion code server-side. Without this the user is
    // promised 50% off but Stripe never hears about it. Applies to annual too.
    let promoCode=null;try{promoCode=localStorage.getItem('bdoc_promo_applied')||null;}catch(_){}
    try{
      const startCheckout=async(isAnnual)=>{
        const res=await fetch('/.netlify/functions/stripe-checkout',{
          method:'POST',headers:{'Content-Type':'application/json'},
          // p158: userId/email removed. The function now takes identity from the
          // verified JWT that js/bdoc-auth-fetch.js attaches to same-origin
          // function calls — sending them here was the vulnerability (a caller
          // could name someone else's Supabase id).
          // p225: the link tags go along; stripe-checkout keeps only known utm_* keys
          // with clean values and writes them into the session and subscription metadata.
          body:JSON.stringify({tier:tierName,annual:!!isAnnual,promoCode,attribution:(window.BDOC_Attribution&&window.BDOC_Attribution.flat())||{}}),
          signal:AbortSignal.timeout(15000) // p229 C9
        });
        let data=null;try{data=await res.json();}catch(_){}
        return data||{};
      };
      let data=await startCheckout(annual);
      if(annual&&data&&data.error==='annual_unavailable'){
        console.warn('[BDOC] annual billing unavailable (server check) — falling back to monthly');
        this._err&&this._err('Annual billing is unavailable right now — continuing with monthly at the same rate. No annual charge will be made.',true);
        data=await startCheckout(false);
      }
      if(data&&data.url){window.location.href=data.url;return}
      this._err&&this._err('Could not start checkout: '+((data&&(data.message||data.error))||'unknown error'));
    }catch(e){
      console.error('[BDOC] subscribe error:',e);
      this._err&&this._err('Checkout failed: '+e.message);
    }finally{
      this._checkoutBusy=false; // p229 C9
    }
  },
  async openPortal(){
    if(!this.profile||!this.profile.stripe_customer_id){
      if(typeof af==='function')af('var(--yl)','No subscription found on this account');
      return;
    }
    try{
      const res=await fetch('/.netlify/functions/stripe-portal',{
        method:'POST',headers:{'Content-Type':'application/json'},
        // p158: customerId removed — it was an IDOR (any cus_ id opened that
        // customer's billing portal). The function now looks the customer up
        // from the caller's own profile row using the verified JWT.
        body:JSON.stringify({}),
        signal:AbortSignal.timeout(10000)
      });
      const data=await res.json();
      if(data.url){window.location.href=data.url;return}
      throw new Error(data.error||'portal returned no url');
    }catch(e){
      console.error('[Stripe] Portal error:',e.message);
      if(typeof af==='function')af('var(--rd)','Couldn\'t open billing portal — try again in a moment');
      if(typeof EventLog!=='undefined')EventLog.add('warn','Stripe portal failed: '+e.message);
    }
  },
  async logout(){
    if(this.client)await this.client.auth.signOut();
    this.user=null;this.profile=null;this.tier='recon';
    localStorage.removeItem('bdoc_user_tier');localStorage.removeItem('bdoc_tier_cache');
    this.dropGatedCache();
    this.updateUI();this.markLockedLayers();
    const lb=document.getElementById('authLogout');if(lb)lb.style.display='none';
  },
  // p212: the service worker keeps paid-layer answers in their own cache (name ends in
  // '-gated') and reads it only for signed-in requests. Signing out empties it, so the
  // next person on this device cannot get paid data from the offline fallback.
  dropGatedCache(){
    try{if(typeof caches!=='undefined')caches.keys().then(ks=>ks.filter(k=>/-gated$/.test(k)).forEach(k=>caches.delete(k))).catch(()=>{})}catch(_){}
  },
  // p212: the server refused a paid layer with 402 (plan does not include it). The plan
  // here is out of date: a lapsed subscription, or the 30-day offline tier cache. Re-read
  // it from Supabase and re-lock layers. At most once a minute.
  onTierDenied(){
    if(!this.client||!this.user)return;
    const now=Date.now();
    if(this._tierDeniedAt&&now-this._tierDeniedAt<60000)return;
    this._tierDeniedAt=now;
    this._tierFromCache=false;
    Promise.resolve(this.loadProfile()).then(()=>this.markLockedLayers()).catch(()=>{});
  },
  // Tier is always sourced from profiles.tier via Supabase; localStorage tier hack removed
  // so a user clearing browser data doesn't lose their paid tier. Use loadProfile() to refresh.
  loadLocalTier(){/* deprecated — kept as no-op for any legacy callers */},
  // Mark locked layers with lock icon in left panel
  markLockedLayers(){
    document.querySelectorAll('.ly[data-layer]').forEach(el=>{
      const ly=el.dataset.layer;
      if(ly&&!this.canAccess(ly)){
        // p229 C3: un-checking the row is not turning the layer off. The real off
        // logic (entities, the vessel socket, legends, render governor) lives in
        // togLy behind its access gate, which returns early exactly here. Route a
        // genuinely-on layer through togLy once, with the gate bypassed, WHILE the
        // row still reads "on" — the toggle below then really turns it off. Cosmetic
        // lock state is enforced afterwards either way.
        const cl=el.classList;
        const wasOn=(typeof cl.contains==='function'&&cl.contains('on'))&&typeof layers!=='undefined'&&layers&&layers[ly];
        if(wasOn&&typeof togLy==='function'&&!window._bdocForceOff){
          try{window._bdocForceOff=true;togLy(el);}catch(e){console.warn('[Auth] forcing layer off failed:',ly,e&&e.message);}finally{window._bdocForceOff=false;}
        }
        el.classList.add('locked');
        el.dataset.tier=this.minTier(ly); // p172: hover badge + palette name the right plan
        el.classList.remove('on');
        if(typeof layers!=='undefined'&&layers&&ly in layers)layers[ly]=false;
        const sw=el.querySelector('.sw');if(sw)sw.style.pointerEvents='none';
      }else{
        el.classList.remove('locked');
        delete el.dataset.tier;
        const sw=el.querySelector('.sw');if(sw)sw.style.pointerEvents='';
      }
    });
    // p188: the paid tier arrives from Supabase AFTER boot restore ran, so saved paid layers
    // were skipped as locked. Once boot restore has run, any tier change re-offers them.
    try{if(window._bdocRestoreArmed&&window.bdocRestoreLayers){clearTimeout(window._bdocReT);window._bdocReT=setTimeout(()=>window.bdocRestoreLayers(true),300)}}catch(_){}
  }
};

// Inline-handler bridge — see header note
window.BDOC_Auth = BDOC_Auth;
// p212: js/bdoc-auth-fetch.js raises this on the server paywall's 402.
try{if(typeof window.addEventListener==='function')window.addEventListener('bdoc:tier-denied',()=>BDOC_Auth.onTierDenied())}catch(_){}
