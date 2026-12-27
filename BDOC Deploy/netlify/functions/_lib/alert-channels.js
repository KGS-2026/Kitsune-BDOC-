// alert-channels.js — p218: where a radius alert goes when it is not a browser push.
//
// Web push (p142/p165) only reaches a phone that installed BDOC and said yes to
// notifications, and on iPhone only from the home-screen app. Most people who want
// "tell me when something happens near home" never do that. This file sends the
// same alert to places people already read: Telegram, the ntfy app, email, a Discord
// or Slack channel, a SOC's own webhook, and, when the owner turns them on and pays
// for them, Signal and SMS.
//
// Everything here is pure: it validates a destination, formats a message for it, and
// builds the HTTP request that would deliver it. Nothing here calls fetch or reads
// the clock unless passed in, so tests/release-p218.test.js pins every request byte.
// The scheduled sender (radius-alerts-tick.mjs) does the network part.
//
// Cash cost per route, checked 2026-11-28 (see COSTS below for the figures the UI shows):
//   telegram  $0. Free Bot API, about 30 messages a second across all chats.
//   ntfy      $0 self-hosted on the droplet. ntfy.sh's free tier rate-limits by sending
//             IP, and every send here comes from Netlify's few IPs, so do not rely on it.
//   email     $0 up to Resend's free 100 a day (3,000 a month). DAILY_BUDGET stops
//             sending at 90 so the free tier never bills.
//   discord   $0. A channel webhook the subscriber pastes.
//   slack     $0. An incoming webhook the subscriber pastes.
//   webhook   $0. A SOC's own HTTPS endpoint, signed with HMAC-SHA256.
//   signal    $0 software (signal-cli-rest-api on the droplet), but it needs its own phone
//             number registered with Signal, and Signal has no official bot API, so it can
//             rate-limit or ask for a captcha. Off unless SIGNAL_API_URL is set.
//   sms       Twilio: $0.0083 per segment + carrier fee ($0.0035 AT&T, $0.0045 T-Mobile,
//             about $0.004 Verizon), a number, and US A2P 10DLC registration ($4.50 brand,
//             $15 campaign vetting, $1.50 to $10 a month). Off unless ALERT_SMS_ENABLED=1.
// Email-to-text gateways are not a route: AT&T shut its gateway on 2025-06-17.
// (c) 2026 Kitsune Global Solutions LLC
'use strict';

const crypto = require('crypto');

const KINDS = ['telegram', 'ntfy', 'email', 'discord', 'slack', 'webhook', 'signal', 'sms'];

const COSTS = {
  telegram: { cash: '$0', note: 'Free Telegram bot. Open the link, tap Start.' },
  ntfy: { cash: '$0', note: 'Free ntfy app on iPhone or Android. Subscribe to the topic shown.' },
  email: { cash: '$0', note: 'Up to 90 alert emails a day across all subscribers on the free mail plan.' },
  discord: { cash: '$0', note: 'Paste a channel webhook URL (Server settings, Integrations, Webhooks).' },
  slack: { cash: '$0', note: 'Paste an incoming webhook URL from your Slack workspace.' },
  webhook: { cash: '$0', note: 'Your HTTPS endpoint. Every POST is signed with HMAC-SHA256.' },
  signal: { cash: '$0 plus a phone number', note: 'Sent from the BDOC Signal number.' },
  sms: { cash: 'about $0.012 a text', note: 'Standard text message. Reply STOP to end.' }
};

// Sends that stop for the day before a free tier would bill. Counted per UTC day.
const DAILY_BUDGET = { email: 90, sms: 500 };
// Texts cost money, so one subscriber's bad night cannot run up the bill.
const SMS_PER_CHANNEL_DAY = 10;
const MAX_FAILS = 5;

const PRIORITY = { critical: 5, high: 4, info: 3 };
const DISCORD_COLOR = { critical: 0xe5484d, high: 0xf5a524, info: 0x2d72d2 };

function str(v, n) {
  return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim().slice(0, n);
}

// ── Destination checks ────────────────────────────────────────────────────

const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const BAD_HOST = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain|test|invalid|example)$/i;

// A subscriber-supplied URL that the server will POST to. HTTPS on 443, a real public
// hostname, no IP literals, no credentials. DNS that points a public name at a private
// address is checked again at send time (radius-alerts-tick.mjs resolves first).
function safePublicUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch (_) { return null; }
  if (u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (u.port && u.port !== '443') return null;
  const h = u.hostname.toLowerCase();
  if (!h || h.indexOf('.') < 0) return null;
  if (IPV4.test(h) || h.startsWith('[') || h.indexOf(':') >= 0) return null;
  if (BAD_HOST.test(h)) return null;
  if (!/^[a-z0-9.-]+$/.test(h)) return null;
  u.hash = '';
  return u.toString().length <= 500 ? u.toString() : null;
}

// Private, loopback, link-local, CGNAT and metadata ranges, for the send-time DNS check.
function isPrivateIp(ip) {
  const s = String(ip || '').toLowerCase();
  if (IPV4.test(s)) {
    const [a, b] = s.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19)) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (s.startsWith('::ffff:') && IPV4.test(s.slice(7))) return isPrivateIp(s.slice(7));
  // p255: public IPv6 is 2000::/3 and nothing else. That leaves out loopback, link-local,
  // unique local, multicast, the 64:ff9b:: gateway and IPv4 written as ::ffff:7f00:1.
  // 2002:: (6to4) carries an IPv4 address inside it, so it is refused as well.
  return !/^[23][0-9a-f]{3}:/.test(s) || s.startsWith('2002:');
}

const EMAIL = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}$/;
const E164 = /^\+[1-9]\d{7,14}$/;
const DISCORD = /^https:\/\/(?:discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)\/api\/webhooks\/\d{5,25}\/[A-Za-z0-9_-]{20,100}$/;
const SLACK = /^https:\/\/hooks\.slack\.com\/services\/[A-Z0-9]{5,20}\/[A-Z0-9]{5,20}\/[A-Za-z0-9]{10,40}$/;
const TOPIC = /^[A-Za-z0-9_-]{16,64}$/;

function phone(raw) {
  const p = String(raw || '').replace(/[\s().-]/g, '');
  if (/^\d{10}$/.test(p)) return '+1' + p;          // US number typed without +1
  if (/^1\d{10}$/.test(p)) return '+' + p;
  return E164.test(p) ? p : null;
}

function randomTopic(rand = crypto.randomBytes) {
  return 'bdoc-' + rand(15).toString('base64url');
}

// What a person typed becomes a destination, or an error they can act on.
// The server adds id, status, codes and secrets in alert-subs.js.
function cleanDestination(kind, raw, opts) {
  const o = opts || {};
  const r = raw || {};
  switch (kind) {
    case 'telegram':
      return { kind };                             // chat id arrives when they tap Start
    case 'ntfy': {
      const topic = r.topic ? String(r.topic).trim() : randomTopic(o.rand);
      if (!TOPIC.test(topic)) return { error: 'An ntfy topic is 16 to 64 letters, digits, - or _. Leave it blank and BDOC picks one nobody can guess.' };
      let server = o.ntfyUrl || 'https://ntfy.sh';
      if (r.server) {
        const s = safePublicUrl(r.server);
        if (!s) return { error: 'That ntfy server is not a public https address.' };
        server = s.replace(/\/+$/, '');
      }
      return { kind, server: server.replace(/\/+$/, ''), topic };
    }
    case 'email': {
      const to = String(r.to || r.email || '').trim().toLowerCase();
      if (!EMAIL.test(to) || to.length > 120) return { error: 'That email address does not look right.' };
      return { kind, to };
    }
    case 'discord': {
      const url = String(r.url || '').trim().split('?')[0];
      if (!DISCORD.test(url)) return { error: 'Paste the whole Discord webhook URL. It starts with https://discord.com/api/webhooks/.' };
      return { kind, url };
    }
    case 'slack': {
      const url = String(r.url || '').trim();
      if (!SLACK.test(url)) return { error: 'Paste the whole Slack incoming webhook URL. It starts with https://hooks.slack.com/services/.' };
      return { kind, url };
    }
    case 'webhook': {
      const url = safePublicUrl(r.url);
      if (!url) return { error: 'A webhook must be a public https address on port 443, with a hostname, not an IP address.' };
      return { kind, url };
    }
    case 'signal':
    case 'sms': {
      const number = phone(r.number || r.phone);
      if (!number) return { error: 'Type the phone number with its country code, like +1 555 010 0199.' };
      if (kind === 'sms' && !number.startsWith('+1')) return { error: 'Text alerts are US and Canada numbers only for now.' };
      return { kind, number };
    }
    default:
      return { error: 'Unknown alert route.' };
  }
}

// What the person sees in their list. Never the full secret part of a URL or number.
function maskOf(ch) {
  switch (ch.kind) {
    case 'telegram': return ch.chatId ? 'Telegram chat' : 'Telegram (waiting for Start)';
    case 'ntfy': return 'ntfy ' + ch.topic;
    case 'email': { const [u, d] = String(ch.to).split('@'); return u.slice(0, 2) + '…@' + d; }
    case 'discord': return 'Discord webhook …' + String(ch.url).slice(-4);
    case 'slack': return 'Slack webhook …' + String(ch.url).slice(-4);
    case 'webhook': { try { return new URL(ch.url).hostname; } catch (_) { return 'webhook'; } }
    case 'signal':
    case 'sms': return (ch.kind === 'sms' ? 'Text ' : 'Signal ') + '…' + String(ch.number).slice(-4);
    default: return ch.kind;
  }
}

// Which routes this deploy can actually send on, from env names only.
function enabledKinds(env) {
  const e = env || {};
  const on = [];
  if (e.TELEGRAM_BOT_TOKEN && e.TELEGRAM_BOT_NAME && e.TELEGRAM_WEBHOOK_SECRET) on.push('telegram');
  on.push('ntfy', 'discord', 'slack', 'webhook');
  if (e.RESEND_API_KEY && e.ALERT_EMAIL_FROM) on.push('email');
  if (e.SIGNAL_API_URL && e.SIGNAL_NUMBER && safePublicUrl(e.SIGNAL_API_URL)) on.push('signal');
  if (e.ALERT_SMS_ENABLED === '1' && e.TWILIO_ACCOUNT_SID && e.TWILIO_AUTH_TOKEN && e.TWILIO_MESSAGING_SERVICE_SID) on.push('sms');
  return on;
}

// ── Message text ──────────────────────────────────────────────────────────

function absUrl(url, site) {
  const base = String(site || 'https://kgsbdoc.netlify.app').replace(/\/+$/, '');
  const u = String(url || '/');
  return /^https:\/\//.test(u) ? u : base + (u.charAt(0) === '/' ? u : '/' + u);
}

const htmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slackEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Discord turns @everyone and role mentions into pings even inside embeds' text.
const discordSafe = (s) => String(s).replace(/@(everyone|here)/gi, '@​$1').replace(/<@[!&]?\d+>/g, '[mention]');

// GSM-7 basic set only, so a text stays one 160-character segment, not 70.
function gsm(s) {
  return String(s)
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
    .replace(/·/g, '-').replace(/…/g, '...')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 \n.,:;!?'"()+\-/#%&*=<>@$_]/g, '');
}

function smsText(msg, site) {
  const head = 'BDOC: ' + gsm(msg.title);
  const link = ' ' + absUrl(msg.url, site);
  const room = 160 - head.length - link.length - 2;
  const body = room > 20 ? ' ' + gsm(msg.body).slice(0, room).trim() : '';
  return (head + (body ? '.' + body : '') + link).slice(0, 320);
}

function plainText(msg, site) {
  return str(msg.title, 120) + '\n' + str(msg.body, 400) + '\n' + absUrl(msg.url, site);
}

// ── Requests ──────────────────────────────────────────────────────────────

const jsonReq = (url, obj, headers) => ({
  url, method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {}), body: JSON.stringify(obj)
});

// Signature a SOC can check: HMAC-SHA256 over "<timestamp>.<body>" with the secret
// shown to them once at setup. Same shape as Stripe's, so their code already exists.
function signWebhook(secret, ts, body) {
  return 'sha256=' + crypto.createHmac('sha256', String(secret)).update(String(ts) + '.' + body).digest('hex');
}

// msg: { title, body, url, severity, tag, ts, data? }. Returns {url, method, headers, body}
// or {skip: reason} when this deploy cannot send on that route.
function buildRequest(ch, msg, env, site) {
  const e = env || {};
  const sev = PRIORITY[msg.severity] ? msg.severity : 'info';
  const title = str(msg.title, 120);
  const body = str(msg.body, 400);
  const link = absUrl(msg.url, site);
  switch (ch.kind) {
    case 'telegram': {
      if (!e.TELEGRAM_BOT_TOKEN) return { skip: 'TELEGRAM_BOT_TOKEN not set' };
      if (!ch.chatId) return { skip: 'no chat yet' };
      const text = (sev === 'critical' ? '‼️ ' : '') + '<b>' + htmlEsc(title) + '</b>\n' + htmlEsc(body) +
        '\n<a href="' + htmlEsc(link) + '">Open in BDOC</a>';
      return jsonReq('https://api.telegram.org/bot' + e.TELEGRAM_BOT_TOKEN + '/sendMessage', {
        chat_id: ch.chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true },
        disable_notification: sev === 'info'
      });
    }
    case 'ntfy': {
      const headers = {};
      const own = e.NTFY_URL && String(e.NTFY_URL).replace(/\/+$/, '') === ch.server;
      if (own && e.NTFY_TOKEN) headers.Authorization = 'Bearer ' + e.NTFY_TOKEN;
      // JSON publish to the server root: no header encoding problems with non-ASCII titles.
      return jsonReq(ch.server + '/', {
        topic: ch.topic, title, message: body, priority: PRIORITY[sev],
        tags: [sev === 'critical' ? 'rotating_light' : sev === 'high' ? 'warning' : 'information_source'],
        click: link
      }, headers);
    }
    case 'email': {
      if (!e.RESEND_API_KEY || !e.ALERT_EMAIL_FROM) return { skip: 'RESEND_API_KEY or ALERT_EMAIL_FROM not set' };
      const off = msg.offUrl || '';
      const text = plainText(msg, site) + (off ? '\n\nStop these alerts: ' + off : '');
      const headers = off ? { 'List-Unsubscribe': '<' + off + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : undefined;
      return jsonReq('https://api.resend.com/emails', Object.assign({
        from: e.ALERT_EMAIL_FROM, to: [ch.to], subject: (sev === 'critical' ? '[CRITICAL] ' : '') + title, text
      }, headers ? { headers } : {}), { Authorization: 'Bearer ' + e.RESEND_API_KEY });
    }
    case 'discord':
      return jsonReq(ch.url, {
        username: 'BDOC',
        allowed_mentions: { parse: [] },
        embeds: [{ title: discordSafe(title).slice(0, 256), description: discordSafe(body).slice(0, 2000), url: link, color: DISCORD_COLOR[sev] }]
      });
    case 'slack':
      return jsonReq(ch.url, { text: '*' + slackEsc(title) + '*\n' + slackEsc(body) + '\n<' + link + '|Open in BDOC>', unfurl_links: false });
    case 'webhook': {
      if (!ch.secret) return { skip: 'no signing secret' };
      const ts = Math.floor((msg.ts || 0) / 1000);
      const payload = JSON.stringify({
        type: msg.type || 'bdoc.alert', version: 1, id: msg.id || msg.tag, ts: new Date(msg.ts || 0).toISOString(),
        severity: sev, title, body, url: link, data: msg.data || null
      });
      return { url: ch.url, method: 'POST', body: payload, headers: {
        'Content-Type': 'application/json', 'User-Agent': 'BDOC-Alerts/1 (+https://kgsbdoc.netlify.app)',
        'X-BDOC-Timestamp': String(ts), 'X-BDOC-Signature': signWebhook(ch.secret, ts, payload)
      } };
    }
    case 'signal': {
      if (!e.SIGNAL_API_URL || !e.SIGNAL_NUMBER) return { skip: 'SIGNAL_API_URL or SIGNAL_NUMBER not set' };
      const base = safePublicUrl(e.SIGNAL_API_URL);
      if (!base) return { skip: 'SIGNAL_API_URL is not a public https address' };
      return jsonReq(base.replace(/\/+$/, '') + '/v2/send', { message: plainText(msg, site), number: e.SIGNAL_NUMBER, recipients: [ch.number] },
        e.SIGNAL_API_TOKEN ? { Authorization: 'Bearer ' + e.SIGNAL_API_TOKEN } : undefined);
    }
    case 'sms': {
      if (e.ALERT_SMS_ENABLED !== '1' || !e.TWILIO_ACCOUNT_SID || !e.TWILIO_AUTH_TOKEN || !e.TWILIO_MESSAGING_SERVICE_SID) return { skip: 'SMS is off' };
      const form = new URLSearchParams({ To: ch.number, MessagingServiceSid: e.TWILIO_MESSAGING_SERVICE_SID, Body: msg.smsBody || smsText(msg, site) });
      return {
        url: 'https://api.twilio.com/2010-04-01/Accounts/' + encodeURIComponent(e.TWILIO_ACCOUNT_SID) + '/Messages.json',
        method: 'POST', body: form.toString(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: 'Basic ' + Buffer.from(e.TWILIO_ACCOUNT_SID + ':' + e.TWILIO_AUTH_TOKEN).toString('base64') }
      };
    }
    default:
      return { skip: 'unknown route' };
  }
}

// The answer decides what happens to the route: 'ok', 'retry' (count a failure, try the
// next alert), or 'gone' (the destination told us it no longer exists or refuses us).
function classify(kind, status, text) {
  const s = Number(status) || 0;
  const t = String(text || '');
  if (s >= 200 && s < 300) return 'ok';
  if (s === 429 || s === 408 || s >= 500 || !s) return 'retry';
  if (kind === 'telegram') {
    // 403: they blocked the bot. 400 "chat not found": the chat is gone.
    if (s === 403 || (s === 400 && /chat not found|user is deactivated|bot was kicked/i.test(t))) return 'gone';
    return 'retry';
  }
  if (kind === 'discord' || kind === 'slack') {
    if (s === 404 || s === 410 || (s === 403 && /invalid_token|channel_is_archived|no_service/i.test(t))) return 'gone';
    return 'retry';
  }
  if (kind === 'webhook') return s === 410 ? 'gone' : 'retry';
  if (kind === 'sms') return /21610|21614|21211/.test(t) ? 'gone' : 'retry';   // opted out, not mobile, invalid
  if (kind === 'email') return s === 422 && /invalid.*(to|email)/i.test(t) ? 'gone' : 'retry';
  return 'retry';
}

// Per-route outcome on the channel record. Returns the next state; does not mutate.
function afterSend(ch, outcome, now, detail) {
  const next = Object.assign({}, ch);
  if (outcome === 'ok') { next.fails = 0; next.lastOk = now; delete next.lastErr; return next; }
  next.lastErr = str(detail, 120) || outcome;
  next.fails = (ch.fails || 0) + 1;
  if (outcome === 'gone' || next.fails >= MAX_FAILS) next.status = 'off';
  return next;
}

// One send, with the network passed in. Webhooks get a DNS check first, so a public
// hostname that resolves to a private address is refused at send time, not only at setup.
// Returns { outcome: 'ok'|'retry'|'gone'|'skip', status, detail }.
async function deliver(c, msg, io) {
  const req = buildRequest(c, msg, io.env, io.site);
  if (req.skip) return { outcome: 'skip', detail: req.skip };
  if (c.kind === 'webhook' || c.kind === 'ntfy') {
    const host = new URL(req.url).hostname;
    if (io.lookup) {
      let addrs = [];
      try { addrs = await io.lookup(host); } catch (e) { return { outcome: 'retry', detail: 'dns ' + str(e && e.code || e && e.message, 40) }; }
      if (!addrs.length || addrs.some(a => isPrivateIp(a.address || a))) return { outcome: 'gone', detail: 'resolves to a private address' };
    }
  }
  try {
    const r = await io.fetch(req.url, { method: req.method, headers: req.headers, body: req.body, redirect: 'manual', signal: AbortSignal.timeout(io.timeoutMs || 6000) });
    let text = '';
    try { text = await r.text(); } catch (_) {}
    // A redirect from a webhook is not delivery, and following it could land anywhere.
    const status = (r.status >= 300 && r.status < 400) ? 0 : r.status;
    return { outcome: classify(c.kind, status, text), status: r.status, detail: status >= 200 && status < 300 ? '' : (r.status + ' ' + str(text, 80)).trim() };
  } catch (e) {
    return { outcome: 'retry', detail: str(e && (e.name === 'TimeoutError' ? 'timeout' : e.message), 80) };
  }
}

function ymd(now) { return new Date(now).toISOString().slice(0, 10).replace(/-/g, ''); }

module.exports = {
  KINDS, COSTS, DAILY_BUDGET, SMS_PER_CHANNEL_DAY, MAX_FAILS,
  safePublicUrl, isPrivateIp, phone, randomTopic, cleanDestination, maskOf, enabledKinds,
  absUrl, gsm, smsText, plainText, signWebhook, buildRequest, classify, afterSend, deliver, ymd
};
