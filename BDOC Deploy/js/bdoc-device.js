/* ═══════════════════════════════════════════════════════════════════
   BDOC PLATFORM-IDENTITY MODULE (p235)
   Classifies the running device ONCE at load and stamps <html> with
   semantic classes + exposes window.BDOC_DEVICE for JS consumers.

   Classes stamped on <html>:
     plat-phone | plat-tablet | plat-desktop
     dev-ios-ipad | dev-ios-phone | dev-android-tablet | dev-android-phone | dev-mac | dev-windows | dev-other
     tier-high | tier-mid | tier-low          (compute budget → animation budget)
     touch (maxTouchPoints>0) · standalone (installed PWA) · motion-ok
   ═══════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var ua = navigator.userAgent || '';
  var tp = navigator.maxTouchPoints || (('ontouchstart' in window) ? 1 : 0);
  var dpr = window.devicePixelRatio || 1;

  // smallest CSS-px screen dimension (portrait-agnostic size proxy)
  function minDim() {
    var w = (window.screen && screen.width) || window.innerWidth;
    var h = (window.screen && screen.height) || window.innerHeight;
    return Math.min(w, h);
  }
  var md = minDim();

  // ── OS/FORM DETECTION ─────────────────────────────────────────────
  // iPadOS 13+ desktop-class UA quirk: "Macintosh" + multi-touch.
  var iPadModern = /Macintosh/.test(ua) && tp > 1 && !/Chrome\/|Chromium\/|Edg\//.test(ua);
  var iPadClassic = /iPad/.test(ua);
  var isIOSPhone = /iPhone|iPod/.test(ua) && !(iPadModern);
  var isAndroid = /Android/.test(ua);
  var isAndroidTab = isAndroid && !/Mobile/.test(ua);

  // iPad Mini under WebViews occasionally masquerades as iPhone →
  // min-dimension rescue at ≥560 CSS px (Mini portrait = 744pt).
  var iPadViaSize = isIOSPhone && md >= 560;

  var klass, os;
  if (iPadClassic || iPadModern || iPadViaSize || isAndroidTab || (tp > 0 && md >= 600 && /Tablet/i.test(ua))) {
    klass = 'tablet';
    os = iPadClassic || iPadModern || iPadViaSize ? 'ios-ipad' : 'android-tablet';
  } else if (isIOSPhone || (isAndroid && /Mobile/.test(ua)) || (tp > 0 && md < 600)) {
    klass = 'phone';
    os = isIOSPhone ? 'ios-phone' : (isAndroid ? 'android-phone' : 'other-touch');
  } else {
    klass = 'desktop';
    os = /Macintosh/.test(ua) ? 'mac' : (/Windows/.test(ua) ? 'windows' : (/CrOS/.test(ua) ? 'chromebook' : 'other'));
  }

  // ── COMPUTE/ANIMATION TIER ────────────────────────────────────────
  var cores = navigator.hardwareConcurrency || (klass === 'desktop' ? 4 : 2);
  var mem = navigator.deviceMemory; // GB, Chromium-only (undefined on Safari — absence ≠ weak)
  var appleSilicon = /Macintosh|iPhone|iPad/.test(ua) || iPadModern;
  var tier;
  if (mem !== undefined && mem <= 2) tier = 'low';
  else if (cores <= 2 && !appleSilicon) tier = 'low';
  else if (cores >= 6 || (appleSilicon && klass !== 'desktop') || klass === 'desktop') tier = 'high';
  else tier = 'mid';

  // installed-PWA detection: Chromium display-mode + iOS navigator.standalone
  var standalone = false;
  try { standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; }
  catch (e) {}

  var reducedMotion = false;
  try { reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}

  var DEV = {
    klass: klass,
    os: os,
    tier: tier,
    touch: tp > 0,
    standalone: standalone,
    dpr: dpr,
    minDimPx: md,
    cores: cores,
    memoryGB: mem === undefined ? null : mem,
    safeAreaNeeded: (os === 'ios-phone' || os === 'ios-ipad'),
    motionAllowed: !reducedMotion && tier !== 'low',
    reducedMotionPref: reducedMotion,
    ts: Date.now()
  };
  window.BDOC_DEVICE = DEV;

  // ── STAMP <html> ──────────────────────────────────────────────────
  var c = document.documentElement;
  c.className += ' plat-' + klass + ' dev-' + os + ' tier-' + tier;
  if (DEV.touch) c.className += ' touch';
  if (standalone) c.className += ' standalone';
  if (DEV.motionAllowed) c.className += ' motion-ok';
  if (DEV.safeAreaNeeded) c.className += ' safearea';
})();
