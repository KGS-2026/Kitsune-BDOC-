// ============================================================
// radius-alerts-tick.mjs — p218: every 5 minutes, radius alerts to Telegram, ntfy, email,
// Discord, Slack, webhooks, and (when switched on) Signal and SMS. Logic: _lib/radius-tick.js.
// A scheduled function cannot be called by URL; tests call the lib's run() with fakes.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
import { getStore } from '@netlify/blobs';
import { lookup } from 'node:dns/promises';
import tick from './_lib/radius-tick.js';
import io from './_lib/alert-io.js';

export default async () => {
  let incidents = null;
  try { incidents = getStore('incidents'); } catch (_) {}
  const out = await tick.run({
    store: getStore(io.STORE),
    incidents,
    env: process.env,
    site: process.env.URL || 'https://kgsbdoc.netlify.app',
    now: Date.now(),
    clock: Date.now,
    fetch: globalThis.fetch,
    lookup: (host) => lookup(host, { all: true })
  });
  console.log('[radius-alerts]', JSON.stringify(out));
};

export const config = { schedule: '*/5 * * * *' };
