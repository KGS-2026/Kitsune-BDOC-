// alert-io.js — p218: storage helpers shared by alerts-subscribe.mjs, telegram-webhook.mjs
// and radius-alerts-tick.mjs. Every function takes the store (a Netlify Blobs store, or the
// fake in tests), so nothing here opens a connection on its own.
//
// Same roster rule as push-subscribe.mjs: list() lags about a minute, so the subscriber
// roster is one index blob read with get().
// (c) 2026 Kitsune Global Solutions LLC
'use strict';

const STORE = 'bdoc-alerts';
const INDEX = 'index.json';
const keyOf = (id) => 'as_' + id;

async function readIndex(st) {
  try {
    const idx = await st.get(INDEX, { type: 'json', consistency: 'strong' });
    return (idx && Array.isArray(idx.ids)) ? idx.ids : [];
  } catch (_) { return []; }
}

async function indexAdd(st, id) {
  const ids = await readIndex(st);
  if (!ids.includes(id)) { ids.push(id); await st.setJSON(INDEX, { ids, updated: new Date().toISOString() }); }
}

async function indexRemove(st, id) {
  const ids = await readIndex(st);
  const next = ids.filter(x => x !== id);
  if (next.length !== ids.length) await st.setJSON(INDEX, { ids: next, updated: new Date().toISOString() });
}

async function getRec(st, id) {
  if (!/^[0-9a-f]{12}$/.test(String(id || ''))) return null;
  try { return await st.get(keyOf(id), { type: 'json', consistency: 'strong' }); } catch (_) { return null; }
}

async function putRec(st, rec) { await st.setJSON(keyOf(rec.id), rec); }

async function deleteRec(st, id) {
  try { await st.delete(keyOf(id)); } catch (_) {}
  try { await st.delete('seen_' + id); } catch (_) {}
  await indexRemove(st, id);
}

// A daily counter per route kind, so a free tier never bills. Returns false when spent.
// Not atomic across instances: a race can overshoot by a few, which is why the budgets
// sit below the real free limits.
async function budgetTake(st, kind, limit, now) {
  if (!limit) return true;
  const day = new Date(now).toISOString().slice(0, 10);
  const k = 'budget_' + kind + '_' + day;
  let n = 0;
  try { n = Number(await st.get(k, { consistency: 'strong' })) || 0; } catch (_) {}
  if (n >= limit) return false;
  try { await st.set(k, String(n + 1)); } catch (_) {}
  return true;
}

// Telegram chat id → subscriptions, so /stop in the chat can find them.
async function chatAdd(st, chatId, id, chId) {
  const k = 'tgchat_' + chatId;
  let list = [];
  try { list = (await st.get(k, { type: 'json', consistency: 'strong' })) || []; } catch (_) {}
  if (!list.some(x => x.id === id && x.ch === chId)) { list.push({ id, ch: chId }); await st.setJSON(k, list.slice(-20)); }
}

async function chatList(st, chatId) {
  try { return (await st.get('tgchat_' + chatId, { type: 'json', consistency: 'strong' })) || []; } catch (_) { return []; }
}

module.exports = { STORE, INDEX, keyOf, readIndex, indexAdd, indexRemove, getRec, putRec, deleteRec, budgetTake, chatAdd, chatList };
