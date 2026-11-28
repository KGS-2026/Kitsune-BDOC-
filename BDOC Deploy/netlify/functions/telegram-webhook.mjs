// ============================================================
// telegram-webhook.mjs — p218: Telegram calls this with every message the BDOC bot gets.
// Only Telegram knows TELEGRAM_WEBHOOK_SECRET (set with setWebhook's secret_token), so a
// request without it is refused before anything is read. Logic: _lib/telegram-bot.js.
// (c) 2026 Kitsune Global Solutions LLC
// ============================================================
import { getStore } from '@netlify/blobs';
import { timingSafeEqual } from 'node:crypto';
import bot from './_lib/telegram-bot.js';
import io from './_lib/alert-io.js';

const same = (a, b) => { const A = Buffer.from(String(a || '')), B = Buffer.from(String(b || '')); return A.length === B.length && A.length > 0 && timingSafeEqual(A, B); };

export default async (req) => {
  if (req.method !== 'POST') return new Response('', { status: 405 });
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret || !same(req.headers.get('x-telegram-bot-api-secret-token'), secret)) return new Response('', { status: 403 });
  let update = null;
  try { update = JSON.parse(await req.text()); } catch (_) { return new Response('', { status: 200 }); }
  let out = null;
  try { out = await bot.handleUpdate(update, { store: getStore(io.STORE), now: Date.now }); }
  catch (e) { console.warn('[telegram-webhook]', e && e.message); }
  // Always 200: a non-2xx makes Telegram retry the same update for hours.
  return out
    ? new Response(JSON.stringify(out), { status: 200, headers: { 'Content-Type': 'application/json' } })
    : new Response('', { status: 200 });
};

export const config = { path: '/.netlify/functions/telegram-webhook' };
