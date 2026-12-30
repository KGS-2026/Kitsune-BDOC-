// p218: radius alerts that reach a person with BDOC closed and without web push.
//   1. Routes (netlify/functions/_lib/alert-channels.js): Telegram, ntfy, email (Resend),
//      Discord, Slack, signed webhook, and Signal / SMS only when switched on. Exact
//      request bytes, failure handling, and the SSRF guard on subscriber URLs.
//   2. Subscriptions (alert-subs.js, alerts-api.js): no account, a manage token kept only
//      as a hash, plan limits from the caller's own token, and no route receives anything
//      until its owner proves it is theirs (6-digit code, or Start in Telegram).
//   3. Telegram bot (telegram-bot.js): /start <link>, /stop, /status.
//   4. Sender (radius-tick.js): p165's quake / NWS / fire decisions reused, plus emergency
//      squawks and news-coded violence, BQL zone filters (p217), dedupe, retries, budgets.
//   5. Page: js/bdoc-alerts.js setup screen, TEXT ME on search results, Settings button.
// node --test tests/release-p218.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const HTML = read('index.html');
const SW = read('service-worker.js');
const CH = require('../netlify/functions/_lib/alert-channels.js');
const SUBS = require('../netlify/functions/_lib/alert-subs.js');
const API = require('../netlify/functions/_lib/alerts-api.js');
const IO = require('../netlify/functions/_lib/alert-io.js');
const BOT = require('../netlify/functions/_lib/telegram-bot.js');
const RX = require('../netlify/functions/_lib/radius-events.js');
const TICK = require('../netlify/functions/_lib/radius-tick.js');
const UI = require('../js/bdoc-alerts.js');

const NOW = Date.parse('2026-11-30T15:00:00Z');
const SITE = 'https://kgsbdoc.netlify.app';
const DISCORD = 'https://discord.com/api/webhooks/' + '123456789012/' + 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';  // split so the secret scan does not read a fixture as a key
const HOME = { id: 'z1', name: 'Home', lat: 34.05, lon: -118.24, radKm: 50 };
const FULL_ENV = {
  TELEGRAM_BOT_TOKEN: '123:abc', TELEGRAM_BOT_NAME: 'BDOCAlertsBot', TELEGRAM_WEBHOOK_SECRET: 's3cret',
  RESEND_API_KEY: 're_x', ALERT_EMAIL_FROM: 'BDOC Alerts <alerts@example.org>',
  NTFY_URL: 'https://ntfy.example.org', NTFY_TOKEN: 'tk_ntfy'
};

// Deterministic randomness: every call returns different bytes.
function rng() { let n = 1; return (len) => { const b = Buffer.alloc(len); for (let i = 0; i < len; i++) b[i] = (n * 131 + i * 17 + (n >> 3)) & 255; n++; return b; }; }

function fakeStore(init) {
  const m = new Map(Object.entries(init || {}).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return {
    m,
    async get(k, o) { if (!m.has(k)) return null; const v = m.get(k); return o && o.type === 'json' ? JSON.parse(v) : v; },
    async setJSON(k, v) { m.set(k, JSON.stringify(v)); },
    async set(k, v) { m.set(k, String(v)); },
    async delete(k) { m.delete(k); },
    json(k) { return m.has(k) ? JSON.parse(m.get(k)) : null; }
  };
}

// Records every outbound request and answers by URL.
function fakeNet(answer) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init: init || {} });
    const a = (answer && await answer(url, init, calls.length)) || { status: 200, body: '{}' };
    const text = typeof a.body === 'string' ? a.body : JSON.stringify(a.body);
    return { ok: a.status >= 200 && a.status < 300, status: a.status, text: async () => text, json: async () => JSON.parse(text) };
  };
  return { fetch, calls };
}
const publicDns = async () => [{ address: '93.184.216.34', family: 4 }];

function deps(over) {
  let t = NOW;
  return Object.assign({
    store: fakeStore(), env: FULL_ENV, site: SITE, now: () => t, rand: rng(), lookup: publicDns,
    fetch: fakeNet().fetch, verifyUser: null, rateLimited: () => false, _tick: (ms) => { t += ms; }
  }, over || {});
}
const post = (body, headers) => ({ method: 'POST', query: {}, headers: headers || {}, body: JSON.stringify(body), ip: '198.51.100.7' });
const parse = (r) => JSON.parse(r.body);
const codeFrom = (call) => /(\d{6})/.exec(call.init.body)[1];

// ---------- 1. routes ----------
test('subscriber URLs: public https on 443 with a hostname, nothing else', () => {
  const ok = ['https://soc.example.org/bdoc', 'https://hooks.acme.io:443/x?y=1'];
  const bad = ['http://soc.example.org/x', 'https://10.0.0.5/x', 'https://[::1]/x', 'https://localhost/x', 'https://box.internal/x',
    'https://user:pw@soc.example.org/x', 'https://soc.example.org:8443/x', 'ftp://soc.example.org', 'https://intranet/x', 'javascript:alert(1)'];
  for (const u of ok) assert.ok(CH.safePublicUrl(u), u);
  for (const u of bad) assert.equal(CH.safePublicUrl(u), null, u);
  for (const ip of ['10.1.2.3', '127.0.0.1', '169.254.169.254', '172.20.0.1', '192.168.1.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '0.0.0.0'])
    assert.ok(CH.isPrivateIp(ip), ip);
  for (const ip of ['93.184.216.34', '8.8.8.8', '2606:4700::1111']) assert.ok(!CH.isPrivateIp(ip), ip);
});

test('destinations: each route checks what was typed and says what to fix', () => {
  assert.deepEqual(CH.cleanDestination('email', { to: ' Ops@Example.ORG ' }), { kind: 'email', to: 'ops@example.org' });
  assert.match(CH.cleanDestination('email', { to: 'nope' }).error, /email address/);
  assert.equal(CH.cleanDestination('discord', { url: DISCORD + '?wait=true' }).url, DISCORD);
  assert.match(CH.cleanDestination('discord', { url: 'https://evil.example/api/webhooks/1/2' }).error, /discord\.com/);
  assert.match(CH.cleanDestination('slack', { url: 'https://hooks.slack.com/x' }).error, /hooks\.slack\.com/);
  assert.match(CH.cleanDestination('webhook', { url: 'https://192.168.0.10/hook' }).error, /public https/);
  assert.equal(CH.cleanDestination('sms', { number: '(555) 010-0199' }).number, '+15550100199');
  assert.match(CH.cleanDestination('sms', { number: '+447700900123' }).error, /US and Canada/);
  assert.equal(CH.cleanDestination('signal', { number: '+447700900123' }).number, '+447700900123');
  const n = CH.cleanDestination('ntfy', {}, { rand: rng() });
  assert.match(n.topic, /^bdoc-[A-Za-z0-9_-]{20}$/, 'BDOC picks an unguessable topic');
  assert.equal(n.server, 'https://ntfy.sh');
  assert.match(CH.cleanDestination('ntfy', { topic: 'short' }).error, /16 to 64/);
  assert.match(CH.cleanDestination('pager', {}).error, /Unknown/);
});

test('what this deploy can send on comes from env names, and paid routes stay off by default', () => {
  assert.deepEqual(CH.enabledKinds({}), ['ntfy', 'discord', 'slack', 'webhook']);
  assert.deepEqual(CH.enabledKinds(FULL_ENV), ['telegram', 'ntfy', 'discord', 'slack', 'webhook', 'email']);
  const twilio = { TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', TWILIO_MESSAGING_SERVICE_SID: 'MG1' };
  assert.ok(!CH.enabledKinds(twilio).includes('sms'), 'SMS needs ALERT_SMS_ENABLED=1 as well');
  assert.ok(CH.enabledKinds(Object.assign({ ALERT_SMS_ENABLED: '1' }, twilio)).includes('sms'));
  assert.ok(!CH.enabledKinds({ SIGNAL_API_URL: 'http://10.0.0.2:8080', SIGNAL_NUMBER: '+1555' }).includes('signal'), 'Signal relay must be public https');
  assert.ok(CH.enabledKinds({ SIGNAL_API_URL: 'https://signal.example.org', SIGNAL_NUMBER: '+15550100100' }).includes('signal'));
});

const MSG = { title: 'Home: M5.8 earthquake <b>', body: '12 km from your zone center · near "Ojai" & co @everyone', url: '/#v=1&c=-118.240,34.050,180000', severity: 'critical', tag: 'wz:eq:ci1', ts: NOW, id: 'eq:ci1' };

test('requests: Telegram escapes HTML, ntfy sends JSON, email carries a one-click stop', () => {
  const tg = CH.buildRequest({ kind: 'telegram', chatId: '42' }, MSG, FULL_ENV, SITE);
  assert.equal(tg.url, 'https://api.telegram.org/bot123:abc/sendMessage');
  const tb = JSON.parse(tg.body);
  assert.equal(tb.chat_id, '42');
  assert.equal(tb.parse_mode, 'HTML');
  assert.match(tb.text, /<b>Home: M5\.8 earthquake &lt;b&gt;<\/b>/);
  assert.match(tb.text, /&quot;Ojai&quot; &amp; co/);
  assert.match(tb.text, /<a href="https:\/\/kgsbdoc\.netlify\.app\/#v=1&amp;c=-118\.240,34\.050,180000">Open in BDOC<\/a>/);
  assert.equal(CH.buildRequest({ kind: 'telegram' }, MSG, FULL_ENV, SITE).skip, 'no chat yet');
  assert.ok(CH.buildRequest({ kind: 'telegram', chatId: '1' }, MSG, {}, SITE).skip);

  const own = CH.buildRequest({ kind: 'ntfy', server: 'https://ntfy.example.org', topic: 'bdoc-abcdefghijklmnop' }, MSG, FULL_ENV, SITE);
  assert.equal(own.url, 'https://ntfy.example.org/');
  assert.equal(own.headers.Authorization, 'Bearer tk_ntfy');
  const nb = JSON.parse(own.body);
  assert.deepEqual([nb.topic, nb.priority, nb.click], ['bdoc-abcdefghijklmnop', 5, SITE + '/#v=1&c=-118.240,34.050,180000']);
  const other = CH.buildRequest({ kind: 'ntfy', server: 'https://ntfy.sh', topic: 'bdoc-abcdefghijklmnop' }, MSG, FULL_ENV, SITE);
  assert.equal(other.headers.Authorization, undefined, 'our ntfy token never goes to someone else\'s server');

  const em = CH.buildRequest({ kind: 'email', to: 'ops@example.org' }, Object.assign({ offUrl: SITE + '/.netlify/functions/alerts-subscribe?off=a.b.c' }, MSG), FULL_ENV, SITE);
  assert.equal(em.url, 'https://api.resend.com/emails');
  assert.equal(em.headers.Authorization, 'Bearer re_x');
  const eb = JSON.parse(em.body);
  assert.deepEqual(eb.to, ['ops@example.org']);
  assert.match(eb.subject, /^\[CRITICAL\] Home: M5\.8/);
  assert.match(eb.text, /Stop these alerts: https:\/\/kgsbdoc/);
  assert.equal(eb.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
});

test('requests: Discord cannot ping @everyone, Slack escapes, webhooks are signed so a SOC can check', () => {
  const d = JSON.parse(CH.buildRequest({ kind: 'discord', url: DISCORD }, MSG, {}, SITE).body);
  assert.deepEqual(d.allowed_mentions, { parse: [] });
  assert.ok(!/@everyone/.test(d.embeds[0].description), 'mention defused');
  assert.equal(d.embeds[0].color, 0xe5484d);

  const s = JSON.parse(CH.buildRequest({ kind: 'slack', url: 'https://hooks.slack.com/services/' + 'T000/B000/abcdefghij' }, MSG, {}, SITE).body);
  assert.match(s.text, /^\*Home: M5\.8 earthquake &lt;b&gt;\*/);

  const w = CH.buildRequest({ kind: 'webhook', url: 'https://soc.example.org/bdoc', secret: 'whsec_test' }, Object.assign({ data: { object: { id: 'eq:ci1' } } }, MSG), {}, SITE);
  const ts = w.headers['X-BDOC-Timestamp'];
  assert.equal(ts, String(Math.floor(NOW / 1000)));
  const expect = 'sha256=' + crypto.createHmac('sha256', 'whsec_test').update(ts + '.' + w.body).digest('hex');
  assert.equal(w.headers['X-BDOC-Signature'], expect);
  const wb = JSON.parse(w.body);
  assert.deepEqual([wb.type, wb.version, wb.severity, wb.data.object.id], ['bdoc.alert', 1, 'critical', 'eq:ci1']);
  assert.ok(CH.buildRequest({ kind: 'webhook', url: 'https://soc.example.org/bdoc' }, MSG, {}, SITE).skip, 'never unsigned');
});

test('requests: Signal goes through the relay, SMS stays one GSM-7 segment and off until enabled', () => {
  assert.ok(CH.buildRequest({ kind: 'signal', number: '+15550100199' }, MSG, {}, SITE).skip);
  const sg = CH.buildRequest({ kind: 'signal', number: '+15550100199' }, MSG, { SIGNAL_API_URL: 'https://signal.example.org/', SIGNAL_NUMBER: '+15550100100', SIGNAL_API_TOKEN: 'k' }, SITE);
  assert.equal(sg.url, 'https://signal.example.org/v2/send');
  assert.deepEqual(JSON.parse(sg.body).recipients, ['+15550100199']);
  const env = { ALERT_SMS_ENABLED: '1', TWILIO_ACCOUNT_SID: 'AC123', TWILIO_AUTH_TOKEN: 'tok', TWILIO_MESSAGING_SERVICE_SID: 'MG9' };
  assert.equal(CH.buildRequest({ kind: 'sms', number: '+15550100199' }, MSG, Object.assign({}, env, { ALERT_SMS_ENABLED: '' }), SITE).skip, 'SMS is off');
  const sms = CH.buildRequest({ kind: 'sms', number: '+15550100199' }, MSG, env, SITE);
  assert.equal(sms.url, 'https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json');
  assert.equal(sms.headers.Authorization, 'Basic ' + Buffer.from('AC123:tok').toString('base64'));
  const body = new URLSearchParams(sms.body).get('Body');
  assert.ok(body.length <= 160, body.length + ' chars');
  assert.ok(/^[A-Za-z0-9 \n.,:;!?'"()+\-/#%&*=<>@$_]+$/.test(body), 'GSM-7 only: ' + body);
  assert.match(body, /^BDOC: Home: M5\.8 earthquake/);
});

test('failures: gone turns a route off at once, five retries in a row turn it off too', () => {
  assert.equal(CH.classify('telegram', 403, 'Forbidden: bot was blocked by the user'), 'gone');
  assert.equal(CH.classify('telegram', 400, 'Bad Request: chat not found'), 'gone');
  assert.equal(CH.classify('telegram', 429, ''), 'retry');
  assert.equal(CH.classify('discord', 404, ''), 'gone');
  assert.equal(CH.classify('webhook', 500, ''), 'retry');
  assert.equal(CH.classify('webhook', 410, ''), 'gone');
  assert.equal(CH.classify('sms', 400, '{"code":21610}'), 'gone');
  assert.equal(CH.classify('ntfy', 200, ''), 'ok');
  let c = { kind: 'webhook', status: 'active', fails: 0 };
  for (let i = 0; i < 4; i++) c = CH.afterSend(c, 'retry', NOW, '500');
  assert.equal(c.status, 'active');
  c = CH.afterSend(c, 'retry', NOW, '500');
  assert.equal(c.status, 'off');
  assert.equal(CH.afterSend({ kind: 'discord', status: 'active', fails: 0 }, 'gone', NOW, '404').status, 'off');
  const back = CH.afterSend({ kind: 'x', status: 'active', fails: 3, lastErr: 'e' }, 'ok', NOW);
  assert.deepEqual([back.fails, back.lastOk, back.lastErr], [0, NOW, undefined]);
});

test('delivery: a webhook whose name resolves to a private address is refused at send time; redirects are not delivery', async () => {
  const c = { kind: 'webhook', url: 'https://rebind.example.org/x', secret: 'whsec_1' };
  const net = fakeNet();
  const r = await CH.deliver(c, MSG, { env: {}, site: SITE, fetch: net.fetch, lookup: async () => [{ address: '10.0.0.9' }] });
  assert.equal(r.outcome, 'gone');
  assert.equal(net.calls.length, 0, 'nothing was sent');
  const red = await CH.deliver(c, MSG, { env: {}, site: SITE, fetch: fakeNet(() => ({ status: 302, body: '' })).fetch, lookup: publicDns });
  assert.equal(red.outcome, 'retry');
  const ok = await CH.deliver(c, MSG, { env: {}, site: SITE, fetch: fakeNet(() => ({ status: 204, body: '' })).fetch, lookup: publicDns });
  assert.equal(ok.outcome, 'ok');
  const net2 = fakeNet();
  await CH.deliver(c, MSG, { env: {}, site: SITE, fetch: net2.fetch, lookup: publicDns });
  assert.equal(net2.calls[0].init.redirect, 'manual');
});

// ---------- 2. subscriptions ----------
test('plans: Recon gets one area and one free route; email is Operator, webhooks and texts Analyst', () => {
  const ctx = (tier) => ({ tier, env: Object.assign({ ALERT_SMS_ENABLED: '1', TWILIO_ACCOUNT_SID: 'A', TWILIO_AUTH_TOKEN: 'B', TWILIO_MESSAGING_SERVICE_SID: 'C' }, FULL_ENV), rand: rng(), now: NOW });
  const zones = [HOME, { id: 'z2', name: 'Work', lat: 34.1, lon: -118.3, radKm: 20 }];
  const r = SUBS.create({ zones, channel: { kind: 'discord', url: DISCORD } }, ctx('recon'));
  assert.equal(r.rec.zones.length, 1, 'Recon keeps one area');
  assert.match(SUBS.create({ zones, channel: { kind: 'email', to: 'a@b.org' } }, ctx('recon')).error, /Operator/);
  assert.match(SUBS.create({ zones, channel: { kind: 'webhook', url: 'https://soc.example.org/x' } }, ctx('operator')).error, /Analyst/);
  assert.ok(SUBS.create({ zones, channel: { kind: 'email', to: 'a@b.org' } }, ctx('operator')).rec);
  assert.ok(SUBS.create({ zones, channel: { kind: 'sms', number: '5550100199' } }, ctx('analyst')).rec);
  assert.match(SUBS.create({ zones: [Object.assign({ filter: 'mag>=5' }, HOME)], channel: { kind: 'discord', url: DISCORD } }, ctx('recon')).error, /Operator/);
  assert.match(SUBS.create({ zones: [], channel: { kind: 'discord', url: DISCORD } }, ctx('recon')).error, /Pick an area/);
  assert.match(SUBS.create({ zones, channel: { kind: 'email', to: 'a@b.org' } }, Object.assign(ctx('operator'), { env: {} })).error, /not switched on/);
});

test('a lapsed paid stamp falls back to Recon limits by itself', () => {
  const rec = { tier: 'analyst', tierAt: NOW, zones: [HOME, Object.assign({}, HOME, { id: 'z2', filter: 'mag>=5' })], prefs: SUBS.cleanPrefs({}),
    channels: [{ id: 'aaaaaa', kind: 'webhook', status: 'active' }, { id: 'bbbbbb', kind: 'discord', status: 'active' }, { id: 'cccccc', kind: 'ntfy', status: 'pending' }] };
  assert.equal(SUBS.effective(rec, NOW + 30 * 864e5).tier, 'analyst');
  const e = SUBS.effective(rec, NOW + 36 * 864e5);
  assert.equal(e.tier, 'recon');
  assert.equal(e.zones.length, 1);
  assert.deepEqual(e.channels.map(c => c.id), ['bbbbbb'], 'webhook is not a Recon route; pending is never sent to');
  assert.equal(SUBS.effective(rec, NOW).zones[1].filter, 'mag>=5');
});

test('codes: wrong codes count, five lock the route, five codes an hour at most, a right code turns it on', () => {
  const rand = rng();
  let c = { id: 'abc123', kind: 'email', to: 'a@b.org', status: 'pending', codes: [] };
  const i1 = SUBS.issueCode(c, NOW, rand);
  assert.match(i1.code, /^\d{6}$/);
  assert.ok(!JSON.stringify(i1.channel).includes(i1.code), 'only the hash is kept');
  let rec = { id: 'aaaaaaaaaaaa', channels: [i1.channel] };
  const wrong = i1.code === '000000' ? '111111' : '000000';
  for (let k = 0; k < 5; k++) { const r = SUBS.verifyCode(rec, 'abc123', wrong, NOW); assert.match(r.error, /not right/); rec = r.rec; }
  assert.match(SUBS.verifyCode(rec, 'abc123', i1.code, NOW).error, /Too many wrong/);
  c = rec.channels[0];
  for (let k = 0; k < 4; k++) c = SUBS.issueCode(c, NOW + k, rand).channel;
  assert.match(SUBS.issueCode(c, NOW + 10, rand).error, /Too many codes/);
  assert.ok(SUBS.issueCode(c, NOW + 3600e3 + 10, rand).code, 'an hour later it works again');
  const fresh = SUBS.issueCode({ id: 'abc123', kind: 'email', status: 'pending', codes: [] }, NOW, rand);
  const ok = SUBS.verifyCode({ id: 'aaaaaaaaaaaa', channels: [fresh.channel] }, 'abc123', fresh.code, NOW + 60e3);
  assert.equal(ok.channel.status, 'active');
  assert.equal(ok.channel.codeHash, undefined);
  assert.match(SUBS.verifyCode({ id: 'aaaaaaaaaaaa', channels: [fresh.channel] }, 'abc123', fresh.code, NOW + 16 * 60e3).error, /expired/);
});

test('what the page sees has no hashes, secrets, stop tokens or full destinations', () => {
  const r = SUBS.create({ zones: [HOME], channel: { kind: 'webhook', url: 'https://soc.example.org/secret-path-123' } }, { tier: 'analyst', env: FULL_ENV, rand: rng(), now: NOW });
  const v = JSON.stringify(SUBS.publicView(r.rec, NOW));
  for (const bad of ['manageHash', 'codeHash', 'offToken', 'whsec_', 'secret-path-123', r.rec.channels[0].offToken]) assert.ok(!v.includes(bad), bad);
  assert.match(v, /soc\.example\.org/);
  const e = SUBS.create({ zones: [HOME], channel: { kind: 'email', to: 'travon.ops@example.org' } }, { tier: 'operator', env: FULL_ENV, rand: rng(), now: NOW });
  assert.ok(!JSON.stringify(SUBS.publicView(e.rec, NOW)).includes('travon.ops'));
});

test('api: create sends a code to the route, keeps only the manage hash, and the code turns it on', async () => {
  const net = fakeNet();
  const d = deps({ fetch: net.fetch });
  const r = await API.handle(post({ action: 'create', zones: [HOME], prefs: { level: 'all' }, channel: { kind: 'discord', url: DISCORD } }), d);
  assert.equal(r.status, 200, r.body);
  const j = parse(r);
  assert.match(j.id, /^[0-9a-f]{12}$/);
  assert.ok(j.manage.length >= 30);
  assert.equal(net.calls.length, 1);
  assert.equal(net.calls[0].url, DISCORD);
  const code = codeFrom(net.calls[0]);
  const stored = d.store.json('as_' + j.id);
  assert.ok(!JSON.stringify(stored).includes(j.manage), 'manage token not stored');
  assert.equal(stored.manageHash, SUBS.sha(j.manage));
  assert.deepEqual(d.store.json('index.json').ids, [j.id]);
  assert.equal(stored.channels[0].status, 'pending');

  assert.equal((await API.handle(post({ action: 'get', id: j.id, manage: 'wrong' }), d)).status, 404);
  const bad = await API.handle(post({ action: 'verify', id: j.id, manage: j.manage, channel: j.channel, code: code === '000000' ? '111111' : '000000' }), d);
  assert.equal(bad.status, 400);
  const good = await API.handle(post({ action: 'verify', id: j.id, manage: j.manage, channel: j.channel, code }), d);
  assert.equal(good.status, 200, good.body);
  assert.equal(parse(good).view.channels[0].status, 'active');
  assert.equal(net.calls.length, 2, 'a confirmation went out');
  assert.match(JSON.parse(net.calls[1].init.body).embeds[0].description, /To stop: https:\/\/kgsbdoc\.netlify\.app\/\.netlify\/functions\/alerts-subscribe\?off=/);
});

test('api: an unreachable route is not saved; Telegram returns a one-time link and sends nothing', async () => {
  const d = deps({ fetch: fakeNet(() => ({ status: 404, body: 'Unknown Webhook' })).fetch });
  const r = await API.handle(post({ action: 'create', zones: [HOME], channel: { kind: 'discord', url: DISCORD } }), d);
  assert.equal(r.status, 502);
  assert.equal(d.store.m.size, 0);
  const net = fakeNet();
  const d2 = deps({ fetch: net.fetch });
  const t = parse(await API.handle(post({ action: 'create', zones: [HOME], channel: { kind: 'telegram' } }), d2));
  assert.match(t.link, /^https:\/\/t\.me\/BDOCAlertsBot\?start=[0-9a-f]{12}_[0-9a-f]{6}_[A-Za-z0-9_-]{16,40}$/);
  assert.equal(net.calls.length, 0);
});

test('api: the stop link shows a button on GET and changes nothing; POST turns that route off', async () => {
  const net = fakeNet();
  const d = deps({ fetch: net.fetch });
  const j = parse(await API.handle(post({ action: 'create', zones: [HOME], channel: { kind: 'discord', url: DISCORD } }), d));
  const off = new URL(j.stopUrl).searchParams.get('off');
  const g = await API.handle({ method: 'GET', query: { off }, headers: {} }, d);
  assert.match(g.headers['Content-Type'], /text\/html/);
  assert.match(g.body, /<form method="post">/);
  assert.equal(d.store.json('as_' + j.id).channels[0].status, 'pending', 'a mail scanner prefetching the link stops nothing');
  const p = await API.handle({ method: 'POST', query: { off }, headers: {} }, d);
  assert.match(p.body, /Alerts are off/);
  assert.equal(d.store.json('as_' + j.id).channels[0].status, 'off');
  const forged = await API.handle({ method: 'POST', query: { off: off.slice(0, -4) + 'AAAA' }, headers: {} }, d);
  assert.match(forged.body, /not valid/);
});

test('api: the plan comes from the caller\'s own token; tests are three an hour; the email budget stops at 90 a day', async () => {
  const net = fakeNet();
  const d = deps({ fetch: net.fetch, verifyUser: async (tok) => tok === 'tok_operator_1234567890' ? { tier: 'operator' } : null });
  const noTok = await API.handle(post({ action: 'create', zones: [HOME], channel: { kind: 'email', to: 'a@b.org' } }), d);
  assert.match(parse(noTok).error, /Operator/);
  const r = await API.handle(post({ action: 'create', zones: [HOME], channel: { kind: 'email', to: 'a@b.org' } }, { authorization: 'Bearer tok_operator_1234567890' }), d);
  assert.equal(r.status, 200, r.body);
  const j = parse(r);
  const code = codeFrom(net.calls[0]);
  await API.handle(post({ action: 'verify', id: j.id, manage: j.manage, channel: j.channel, code }), d);
  for (let k = 0; k < 3; k++) assert.equal((await API.handle(post({ action: 'test', id: j.id, manage: j.manage, channel: j.channel }), d)).status, 200);
  assert.equal((await API.handle(post({ action: 'test', id: j.id, manage: j.manage, channel: j.channel }), d)).status, 429);

  const st = fakeStore({ ['budget_email_' + new Date(NOW).toISOString().slice(0, 10)]: '90' });
  const d2 = deps({ store: st, fetch: fakeNet().fetch, verifyUser: async () => ({ tier: 'operator' }) });
  const blocked = await API.handle(post({ action: 'create', zones: [HOME], channel: { kind: 'email', to: 'a@b.org' } }, { authorization: 'Bearer tok_operator_1234567890' }), d2);
  assert.equal(blocked.status, 502);
  assert.match(parse(blocked).error, /daily email budget/);
});

test('api: config lists routes, costs and plan limits; unknown actions and bad JSON are refused', async () => {
  const d = deps();
  const c = parse(await API.handle({ method: 'GET', query: { config: '1' }, headers: {} }, d));
  assert.deepEqual(c.enabled, CH.enabledKinds(FULL_ENV));
  assert.equal(c.costs.telegram.cash, '$0');
  assert.equal(c.limits.recon.zones, 1);
  assert.equal(c.telegramBot, 'BDOCAlertsBot');
  assert.equal((await API.handle({ method: 'POST', query: {}, headers: {}, body: '{nope' }, d)).status, 400);
  assert.equal((await API.handle(post({ action: 'create', zones: [HOME], channel: { kind: 'discord', url: DISCORD } }), deps({ rateLimited: () => true }))).status, 429);
});

// ---------- 3. Telegram ----------
test('telegram: /start links the chat once, /status lists it, /stop turns it off', async () => {
  const d = deps();
  const j = parse(await API.handle(post({ action: 'create', zones: [HOME], channel: { kind: 'telegram' } }), d));
  const payload = j.link.split('start=')[1];
  const up = (text, chatId) => ({ update_id: 1, message: { chat: { id: chatId || 777, type: 'private' }, text } });
  const a = await BOT.handleUpdate(up('/start ' + payload), { store: d.store, now: d.now });
  assert.equal(a.method, 'sendMessage');
  assert.match(a.text, /on for Home \(50 km\)/);
  const rec = d.store.json('as_' + j.id);
  assert.deepEqual([rec.channels[0].status, rec.channels[0].chatId, rec.channels[0].linkHash], ['active', '777', undefined]);
  const again = await BOT.handleUpdate(up('/start ' + payload, 888), { store: d.store, now: d.now });
  assert.match(again.text, /expired or was already used/, 'a used link cannot move alerts to another chat');
  assert.match((await BOT.handleUpdate(up('/status'), { store: d.store, now: d.now })).text, /Watching: Home/);
  assert.match((await BOT.handleUpdate(up('/stop@BDOCAlertsBot'), { store: d.store, now: d.now })).text, /Stopped/);
  assert.equal(d.store.json('as_' + j.id).channels[0].status, 'off');
  assert.equal(await BOT.handleUpdate({ message: { chat: { id: -5, type: 'group' }, text: 'hello all' } }, { store: d.store, now: d.now }), null, 'quiet in groups');
  const src = read('netlify/functions/telegram-webhook.mjs');
  assert.ok(src.indexOf('x-telegram-bot-api-secret-token') < src.indexOf('req.text()'), 'secret checked before the body is read');
});

// ---------- 4. events and sender ----------
test('events: emergency squawks inside the zone, never on the ground; news violence labelled unconfirmed', () => {
  const lists = {
    '7700': { ac: [{ hex: 'a1b2c3', flight: 'UAL123 ', squawk: '7700', lat: 34.1, lon: -118.3, alt_baro: 8500, t: 'B738', r: 'N123' },
      { hex: 'a1b2c4', squawk: '7700', lat: 34.1, lon: -118.3, alt_baro: 'ground' },
      { hex: 'a1b2c5', squawk: '7700', lat: 40.7, lon: -74, alt_baro: 9000 }] },
    '7600': { ac: [{ hex: 'a1b2c6', squawk: '7600', lat: 34.0, lon: -118.2, alt_baro: 3000 }] }
  };
  const serious = RX.squawkEvents([HOME], SUBS.cleanPrefs({}), lists, NOW);
  assert.equal(serious.length, 1);
  assert.match(serious[0].title, /^Home: UAL123 squawking 7700 \(emergency\)$/);
  assert.match(serious[0].body, /adsb\.lol \(ODbL\)/);
  assert.equal(serious[0].obj.props.squawk, '7700');
  assert.equal(RX.squawkEvents([HOME], SUBS.cleanPrefs({ level: 'all' }), lists, NOW).length, 2, '7600 only at "all"');
  assert.equal(RX.squawkEvents([HOME], SUBS.cleanPrefs({ air: false }), lists, NOW).length, 0);

  const rows = [{ code: '190', lat: 34.06, lon: -118.25, prec: 'city', place: 'Los Angeles', a: 4 },
    { code: '183', lat: 34.06, lon: -118.25, prec: 'city', place: 'Los Angeles', a: 1 },
    { code: '190', lat: 34.0, lon: -118.2, prec: 'region', place: 'California', a: 6 },
    { code: '040', lat: 34.06, lon: -118.25, prec: 'city', a: 40 }];
  const prefs = SUBS.cleanPrefs({ conflict: true });
  const inc = RX.incidentEvents([HOME], prefs, rows, '20261130', NOW);
  assert.equal(inc.length, 1);
  assert.match(inc[0].title, /news reports of fighting near Los Angeles/);
  assert.match(inc[0].body, /not confirmed/);
  assert.equal(RX.incidentEvents([HOME], SUBS.cleanPrefs({}), rows, '20261130', NOW).length, 0, 'violence is opt-in');
});

test('zone filters use the p217 query language on the server', () => {
  assert.equal(RX.cleanFilter('mag>=5'), 'mag>=5');
  assert.match(RX.cleanFilter('(type:air').error, /missing \)/);
  assert.match(RX.cleanFilter('near:"Paris"~10km').error, /zone already sets the area/);
  assert.match(RX.cleanFilter('x'.repeat(201)).error, /under 200/);
  const zones = [Object.assign({ filter: 'mag>=5' }, HOME)];
  const evs = [
    { key: 'eq:a', zoneId: 'z1', title: 'Home: M4.6 earthquake', url: '/#v=1&c=-118.250,34.060,180000', severity: 'high' },
    { key: 'eq:b', zoneId: 'z1', title: 'Home: M5.4 earthquake', url: '/#v=1&c=-118.250,34.060,180000', severity: 'high' }
  ];
  assert.deepEqual(RX.applyFilters(evs, zones, NOW).map(e => e.key), ['eq:b']);
  assert.equal(RX.applyFilters(evs, [HOME], NOW).length, 2, 'no filter, no filtering');
});

async function seeded(over) {
  const d = deps(over);
  const net = fakeNet();
  d.fetch = net.fetch;
  const j = parse(await API.handle(post({ action: 'create', zones: [HOME], prefs: { level: 'serious', conflict: true }, channel: { kind: 'discord', url: DISCORD } }), d));
  await API.handle(post({ action: 'verify', id: j.id, manage: j.manage, channel: j.channel, code: codeFrom(net.calls[0]) }), d);
  return { d, j };
}

function feeds(over) {
  const o = Object.assign({ quakes: [], sqk: {}, discord: () => ({ status: 204, body: '' }) }, over || {});
  return fakeNet((url, init) => {
    if (url.includes('earthquake.usgs.gov')) return { status: 200, body: { features: o.quakes } };
    if (url.includes('api.weather.gov')) return { status: 200, body: { features: [] } };
    if (url.includes('proxy-firms')) return { status: 200, body: 'latitude,longitude,frp\n' };
    if (url.includes('api.adsb.lol/v2/sqk/')) return { status: 200, body: o.sqk[url.slice(-4)] || { ac: [] } };
    if (url.startsWith('https://discord.com/')) return o.discord(url, init);
    return { status: 599, body: 'unexpected ' + url };
  });
}
const quake = (id, mag, lat, lon, ageMin) => ({ id, geometry: { coordinates: [lon, lat, 10] }, properties: { mag, time: NOW - ageMin * 60000, place: 'near ' + id } });

test('sender: a quake in the zone reaches the confirmed route once, not every five minutes', async () => {
  const { d } = await seeded();
  const net = feeds({ quakes: [quake('ci123', 4.6, 34.06, -118.25, 20)] });
  const run = (now) => TICK.run({ store: d.store, incidents: null, env: FULL_ENV, site: SITE, now, fetch: net.fetch, lookup: publicDns });
  const a = await run(NOW);
  assert.equal(a.sent, 1, JSON.stringify(a));
  const sent = net.calls.filter(c => c.url.startsWith('https://discord.com/'));
  assert.match(JSON.parse(sent[0].init.body).embeds[0].title, /^Home: M4\.6 earthquake$/);
  const b = await run(NOW + 300e3);
  assert.equal(b.sent, 0);
});

test('sender: squawks and news violence go out; a failed send is retried next time; a deleted webhook turns the route off', async () => {
  const { d, j } = await seeded();
  const store = fakeStore({ 'day-20261130': [{ code: '190', lat: 34.06, lon: -118.25, prec: 'city', place: 'Los Angeles', a: 5 }] });
  let fail = true;
  const net = feeds({ sqk: { '7700': { ac: [{ hex: 'a1b2c3', flight: 'UAL123', squawk: '7700', lat: 34.1, lon: -118.3, alt_baro: 8500 }] } },
    discord: () => fail ? { status: 500, body: 'oops' } : { status: 204, body: '' } });
  const run = (now) => TICK.run({ store: d.store, incidents: store, env: FULL_ENV, site: SITE, now, fetch: net.fetch, lookup: publicDns });
  const a = await run(NOW);
  assert.equal(a.sent, 0);
  assert.equal(a.failed, 2);
  fail = false;
  const b = await run(NOW + 300e3);
  assert.equal(b.sent, 2, 'retried: ' + JSON.stringify(b));
  const titles = net.calls.filter(c => c.url.startsWith('https://discord.com/') && c.init.body.includes('squawking')).length;
  assert.ok(titles >= 1);
  const gone = feeds({ quakes: [quake('ci9', 5.0, 34.06, -118.25, 5)], discord: () => ({ status: 404, body: '{"message":"Unknown Webhook"}' }) });
  const c = await TICK.run({ store: d.store, incidents: null, env: FULL_ENV, site: SITE, now: NOW + 600e3, fetch: gone.fetch, lookup: publicDns });
  assert.equal(c.turnedOff, 1);
  assert.equal(d.store.json('as_' + j.id).channels[0].status, 'off');
});

test('sender: texts stop at ten per route per day; never-confirmed subscriptions are removed after two days', async () => {
  const st = fakeStore();
  const rec = { v: 1, id: 'aaaaaaaaaaaa', created: NOW, updated: NOW, tier: 'analyst', tierAt: NOW, manageHash: 'x', zones: [HOME], prefs: SUBS.cleanPrefs({}),
    channels: [{ id: 'abcdef', kind: 'sms', number: '+15550100199', status: 'active', offToken: 'o'.repeat(24), smsDay: { d: new Date(NOW).toISOString().slice(0, 10), n: 10 } }] };
  const stale = { v: 1, id: 'bbbbbbbbbbbb', created: NOW - 50 * 3600e3, updated: NOW - 50 * 3600e3, tier: 'recon', tierAt: 0, zones: [HOME], prefs: SUBS.cleanPrefs({}),
    channels: [{ id: 'fedcba', kind: 'ntfy', status: 'pending', created: NOW - 50 * 3600e3 }] };
  await st.setJSON('as_' + rec.id, rec); await st.setJSON('as_' + stale.id, stale);
  await st.setJSON('index.json', { ids: [rec.id, stale.id] });
  const env = { ALERT_SMS_ENABLED: '1', TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 't', TWILIO_MESSAGING_SERVICE_SID: 'MG1' };
  const net = feeds({ quakes: [quake('ci5', 5.1, 34.06, -118.25, 5)] });
  const out = await TICK.run({ store: st, incidents: null, env, site: SITE, now: NOW, fetch: net.fetch, lookup: publicDns });
  assert.equal(out.sent, 0);
  assert.equal(out.skipped, 1);
  assert.ok(!net.calls.some(c => c.url.includes('twilio')), 'no text sent past the cap');
  assert.equal(out.removed, 1);
  assert.deepEqual(st.json('index.json').ids, [rec.id]);
});

test('sender: a code typed while a tick runs is not overwritten by the tick', async () => {
  const { d, j } = await seeded();
  // Second route added and pending; the tick reads the record, then the person verifies it.
  const net0 = fakeNet();
  d.fetch = net0.fetch;
  const add = parse(await API.handle(post({ action: 'add', id: j.id, manage: j.manage, channel: { kind: 'ntfy' } }, { authorization: 'Bearer ' + 't'.repeat(40) }), deps({ store: d.store, fetch: net0.fetch, verifyUser: async () => ({ tier: 'analyst' }) })));
  assert.ok(add.channel, JSON.stringify(add));
  const code = /(\d{6})/.exec(JSON.parse(net0.calls[0].init.body).title)[1];
  const net = feeds({ quakes: [quake('ci7', 5.0, 34.06, -118.25, 5)], discord: async () => {
    await API.handle(post({ action: 'verify', id: j.id, manage: j.manage, channel: add.channel, code }), deps({ store: d.store, fetch: fakeNet().fetch }));
    return { status: 204, body: '' };
  } });
  await TICK.run({ store: d.store, incidents: null, env: FULL_ENV, site: SITE, now: NOW, fetch: async (u, i) => { const r = await net.fetch(u, i); return r; }, lookup: publicDns });
  const rec = d.store.json('as_' + j.id);
  assert.equal(rec.channels.find(c => c.id === add.channel).status, 'active');
  assert.equal(rec.channels.find(c => c.id === j.channel).lastOk, NOW);
});

test('p255: a failed read never costs someone their alerts', async () => {
  const { d, j } = await seeded();
  const st = d.store, get = st.get;
  const down = (re) => { st.get = async (k, o) => { if (re.test(k)) throw new Error('blobs down'); return get.call(st, k, o); }; };
  const run = (now) => TICK.run({ store: st, incidents: null, env: FULL_ENV, site: SITE, now, fetch: net.fetch, lookup: publicDns });
  const net = feeds({ quakes: [quake('ci5', 5.1, 34.06, -118.25, 5)] });

  down(/^as_/);                                     // the record: used to drop the person from the roster
  assert.equal((await run(NOW)).sent, 0);
  assert.deepEqual(st.json('index.json').ids, [j.id]);
  const page = await API.handle(post({ action: 'get', id: j.id, manage: j.manage }), d);
  assert.equal(page.status, 503, '404 "not found" makes the page forget the subscription');

  st.get = get;
  assert.equal((await run(NOW)).sent, 1);
  down(/^seen_/);                                   // what was sent: used to send it all again
  assert.deepEqual([(await run(NOW + 300e3)).sent, net.calls.filter(c => c.url.startsWith('https://discord.com/')).length], [0, 1]);

  down(/^budget_/);                                 // the daily count: used to restart at 1
  const IO = require('../netlify/functions/_lib/alert-io.js');
  await st.set('budget_sms_' + new Date(NOW).toISOString().slice(0, 10), '40');
  assert.equal(await IO.budgetTake(st, 'sms', 50, NOW), false);
  st.get = get;
  assert.equal(await st.get('budget_sms_' + new Date(NOW).toISOString().slice(0, 10)), '40');
});

test('p255: Telegram /stop says so when it could not look, instead of "nothing was on"', async () => {
  const BOT = require('../netlify/functions/_lib/telegram-bot.js');
  const st = fakeStore();
  st.get = async () => { throw new Error('blobs down'); };
  const r = await BOT.handleUpdate({ message: { chat: { id: 5, type: 'private' }, text: '/stop' } }, { store: st, now: () => NOW });
  assert.match(r.text, /could not finish/);
});

test('p255: a run that ran out of time is continued by the next one; two signups at once both stay', async () => {
  const IO = require('../netlify/functions/_lib/alert-io.js');
  const st = fakeStore({ 'index.json': { ids: ['aaaaaaaaaaaa'] } });
  st.list = async () => ({ blobs: [{ key: 'as_aaaaaaaaaaaa' }, { key: 'as_bbbbbbbbbbbb' }] });
  assert.deepEqual(await IO.readIndex(st), ['aaaaaaaaaaaa', 'bbbbbbbbbbbb']);
  const { d, j } = await seeded();
  let n = 0;
  const net = feeds({});
  const base = { store: d.store, incidents: null, env: FULL_ENV, site: SITE, now: NOW, fetch: net.fetch, lookup: publicDns };
  const out = await TICK.run({ ...base, clock: () => ++n > 1 ? 23000 : 0 });
  assert.equal(out.outOfTime, true);
  assert.equal(d.store.json('next_radius'), j.id);
  await TICK.run(base);
  assert.equal(d.store.json('next_radius'), null);
});

// ---------- 5. page ----------
test('page: setup body, prefill from a search, and the saved subscription', () => {
  const b = UI.createBody({ name: 'Norfolk', lat: '36.85', lon: '-76.29', radKm: '80', level: 'all', filter: 'mag>=5', kind: 'email', to: 'a@b.org', quake: true, weather: false, fire: true, air: true, conflict: false });
  assert.deepEqual(b.zones, [{ id: 'z1', name: 'Norfolk', lat: 36.85, lon: -76.29, radKm: 80, filter: 'mag>=5' }]);
  assert.deepEqual(b.channel, { kind: 'email', to: 'a@b.org' });
  assert.deepEqual(b.prefs, { level: 'all', quake: true, weather: false, fire: true, air: true, conflict: false });
  const p = UI.fromQuery('type:quake mag>=5 near:"Norfolk"~50mi last:24h', { norfolk: { lat: 36.85, lon: -76.29 } });
  assert.deepEqual([p.name, p.lat, p.lon, p.radKm, p.filter, p.only], ['Norfolk', 36.85, -76.29, 80, 'mag>=5', ['quake']]);
  const q = UI.fromQuery('type:air tag:mil near:36.9,-76.2~30km');
  assert.deepEqual([q.lat, q.lon, q.radKm, q.filter, q.only], [36.9, -76.2, 30, undefined, ['air']], 'tag:mil is not something a radius alert can answer');
  const mem = { v: {}, getItem(k) { return this.v[k] || null; }, setItem(k, v) { this.v[k] = v; }, removeItem(k) { delete this.v[k]; } };
  assert.equal(UI.saved(mem), null);
  UI.save(mem, { id: 'aaaaaaaaaaaa', manage: 'm'.repeat(32) });
  assert.equal(UI.saved(mem).id, 'aaaaaaaaaaaa');
  UI.forget(mem);
  assert.equal(UI.saved(mem), null);
});

test('page wiring: script after the analyst, precached, TEXT ME and Settings entry, SW v206, pill and changelog p218', () => {
  const a = HTML.indexOf('<script defer src="js/bdoc-analyst.js?v=p218"></script>');
  const b = HTML.indexOf('<script defer src="js/bdoc-alerts.js?v=p218"></script>');
  assert.ok(a > 0 && b > a);
  assert.ok(SW.includes("'/js/bdoc-alerts.js?v=p218',"));
  assert.ok(SW.includes("'/js/bdoc-analyst.js?v=p218',"));
  assert.match(SW, /^(?:\/\/ \(prev\) )?const SW_VERSION = 'bdoc-v206';  \/\/ p218:[^\n]*\n\/\/ \(prev\) const SW_VERSION = 'bdoc-v205';  \/\/ p217:/m);
  assert.equal((SW.match(/^const SW_VERSION = /gm) || []).length, 1);
  assert.match(HTML, />BUILD p2(?:1[89]|[2-9]\d|[3-9]\d)<\/span>/);  // p224: or later
  const start = HTML.indexOf("{ver:'p218 (2026-11-30) — ");
  assert.ok(start > 0, 'changelog entry');
  assert.ok(!HTML.slice(start, HTML.indexOf(']}', start)).includes('\\'));
  assert.ok(start < HTML.indexOf("{ver:'p216 "));
  assert.ok(HTML.includes('onclick="window.BDOCAlerts&&BDOCAlerts.open()"'), 'Settings > Alerts button');
  assert.match(HTML, /_version: 'p2(?:1[2-9]|[2-9]\d)',/, 'no js/modules change');  // p228: or later
  const AN = read('js/bdoc-analyst.js');
  assert.match(AN, /BDOCAnalyst\.ui\.textMe\(\)/);
  assert.match(AN, /root\.BDOCAlerts && root\.BDOCAlerts\.chatHook\(q\)/);
  const sub = read('netlify/functions/alerts-subscribe.mjs');
  assert.match(sub, /path: '\/\.netlify\/functions\/alerts-subscribe'/);
  assert.match(read('netlify/functions/radius-alerts-tick.mjs'), /schedule: '\*\/5 \* \* \* \*'/);
  assert.match(read('netlify/functions/_lib/guard.js'), /module\.exports = \{ wrap, verifyUser, rateLimited,/);
});

test('nothing in the client or the shells holds a key, token or account id', () => {
  const files = ['js/bdoc-alerts.js', 'netlify/functions/alerts-subscribe.mjs', 'netlify/functions/radius-alerts-tick.mjs', 'netlify/functions/telegram-webhook.mjs',
    'netlify/functions/_lib/alert-channels.js', 'netlify/functions/_lib/alert-subs.js', 'netlify/functions/_lib/alerts-api.js', 'netlify/functions/_lib/radius-tick.js'];
  for (const f of files) {
    const s = read(f);
    assert.ok(!/re_[A-Za-z0-9]{20,}|AC[0-9a-f]{32}|\d{8,10}:[A-Za-z0-9_-]{35}|xox[bp]-|sk_live_/.test(s), f + ' has something key-shaped');
  }
});
