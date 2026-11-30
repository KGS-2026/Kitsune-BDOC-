#!/usr/bin/env node
// p225: payers by link. Reads completed Stripe Checkout sessions and counts them by
// the utm_campaign and utm_content that js/bdoc-attribution.js attached (p225).
//
// Run it where the key already lives (the droplet or the laptop), never in a chat:
//   read -rsp 'Stripe restricted key: ' STRIPE_KEY && export STRIPE_KEY && echo
//   node tools/attribution/report.js --since 2026-12-01            # latest link
//   node tools/attribution/report.js --since 2026-12-01 --first    # first link
//   unset STRIPE_KEY
// Use a RESTRICTED key with only "Checkout Sessions: Read". STRIPE_SECRET_KEY works too,
// but a read-only key can't change anything if it leaks.
//
// Output: CSV on stdout, one row per campaign and channel:
//   utm_campaign,utm_content,checkouts,amount
// --first groups by the first tagged link (first_utm_*) instead of the latest one.
// Sessions from before p225 have no tags and are counted as (none),(none).
// No names, emails or customer ids are printed. Node 18+ (uses global fetch). No packages.
'use strict';

const API = 'https://api.stripe.com/v1/checkout/sessions';

function parseArgs(argv) {
  const out = { since: null, first: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--since') out.since = argv[++i];
    else if (argv[i] === '--first') out.first = true;
  }
  if (out.since && !/^\d{4}-\d{2}-\d{2}$/.test(out.since)) throw new Error('--since wants YYYY-MM-DD');
  return out;
}

// A session counts as a payer when Checkout finished and Stripe says it is paid
// (or, for a subscription with a free first period, no payment was required).
function isPayer(s) {
  return s && s.status === 'complete' && (s.payment_status === 'paid' || s.payment_status === 'no_payment_required');
}

function group(sessions, { first = false } = {}) {
  const pre = first ? 'first_' : '';
  const rows = new Map();
  for (const s of sessions) {
    if (!isPayer(s)) continue;
    const m = s.metadata || {};
    const campaign = m[pre + 'utm_campaign'] || '(none)';
    const content = m[pre + 'utm_content'] || '(none)';
    const key = campaign + '\u0000' + content;
    const r = rows.get(key) || { campaign, content, checkouts: 0, cents: 0, currency: s.currency || 'usd' };
    r.checkouts += 1;
    r.cents += Number(s.amount_total) || 0;
    rows.set(key, r);
  }
  return [...rows.values()].sort((a, b) => b.checkouts - a.checkouts || a.campaign.localeCompare(b.campaign) || a.content.localeCompare(b.content));
}

function toCsv(rows) {
  const esc = v => (/[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
  const lines = ['utm_campaign,utm_content,checkouts,amount'];
  for (const r of rows) lines.push([r.campaign, r.content, r.checkouts, (r.cents / 100).toFixed(2) + ' ' + r.currency.toUpperCase()].map(esc).join(','));
  return lines.join('\n') + '\n';
}

async function fetchSessions({ key, since, fetchImpl = fetch }) {
  const all = [];
  let after = null;
  for (let page = 0; page < 200; page++) {
    const q = new URLSearchParams({ limit: '100', status: 'complete' });
    if (since) q.set('created[gte]', String(Math.floor(Date.parse(since + 'T00:00:00Z') / 1000)));
    if (after) q.set('starting_after', after);
    const r = await fetchImpl(API + '?' + q.toString(), { headers: { Authorization: 'Bearer ' + key } });
    if (!r.ok) throw new Error('Stripe answered ' + r.status + ' (check the key has Checkout Sessions: Read)');
    const j = await r.json();
    const data = Array.isArray(j.data) ? j.data : [];
    all.push(...data);
    if (!j.has_more || !data.length) break;
    after = data[data.length - 1].id;
  }
  return all;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const key = process.env.STRIPE_KEY || process.env.STRIPE_SECRET_KEY;
  if (!key) { console.error('Set STRIPE_KEY (a restricted key with Checkout Sessions: Read).'); process.exit(2); }
  const sessions = await fetchSessions({ key, since: args.since });
  process.stdout.write(toCsv(group(sessions, { first: args.first })));
}

module.exports = { parseArgs, isPayer, group, toCsv, fetchSessions };

if (require.main === module) {
  main().catch(e => { console.error(e.message); process.exit(1); });
}
