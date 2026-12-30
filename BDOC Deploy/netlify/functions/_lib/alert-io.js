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

// Reads a key, once more if the first try fails, and throws if both do. "Could not read" and
// "nothing there" must stay apart: taking the first for the second dropped people from the
// roster, reset the daily budgets and sent texts again.
async function read(st, key) {
  const opts = { type: 'json', consistency: 'strong' };
  try { return await st.get(key, opts); } catch (_) { return st.get(key, opts); }
}

async function rawIndex(st) {
  const idx = await read(st, INDEX);
  return (idx && Array.isArray(idx.ids)) ? idx.ids : [];
}

// The index plus whatever list() finds, as in push-subscribe.mjs (p255): two signups at the same
// moment both rewrite the index, and one of them was lost.
async function readIndex(st) {
  const ids = new Set();
  try { for (const id of await rawIndex(st)) ids.add(id); } catch (_) {}
  try { for (const b of (await st.list({ prefix: 'as_' })).blobs) ids.add(b.key.slice(3)); } catch (_) {}
  return [...ids];
}

async function indexAdd(st, id) {
  let ids;
  try { ids = await rawIndex(st); } catch (_) { return; }  // list() still finds the record
  if (!ids.includes(id)) { ids.push(id); await st.setJSON(INDEX, { ids, updated: new Date().toISOString() }); }
}

async function indexRemove(st, id) {
  let ids;
  try { ids = await rawIndex(st); } catch (_) { return; }
  const next = ids.filter(x => x !== id);
  if (next.length !== ids.length) await st.setJSON(INDEX, { ids: next, updated: new Date().toISOString() });
}

async function getRec(st, id) {
  if (!/^[0-9a-f]{12}$/.test(String(id || ''))) return null;
  try { return await st.get(keyOf(id), { type: 'json', consistency: 'strong' }); } catch (_) { return null; }
}

// Like getRec, but throws when the record cannot be read. null means it is not there.
async function mustRec(st, id) {
  return /^[0-9a-f]{12}$/.test(String(id || '')) ? read(st, keyOf(id)) : null;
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
  // Unknown count: do not send, and do not write 1 over the real count.
  try { n = Number(await st.get(k, { consistency: 'strong' })) || 0; } catch (_) { return false; }
  if (n >= limit) return false;
  try { await st.set(k, String(n + 1)); } catch (_) {}
  return true;
}

// Telegram chat id → subscriptions, so /stop in the chat can find them.
async function chatAdd(st, chatId, id, chId) {
  const k = 'tgchat_' + chatId;
  const list = (await read(st, k)) || [];
  if (!list.some(x => x.id === id && x.ch === chId)) { list.push({ id, ch: chId }); await st.setJSON(k, list.slice(-20)); }
}

async function chatList(st, chatId) {
  return (await read(st, 'tgchat_' + chatId)) || [];
}

module.exports = { STORE, INDEX, keyOf, read, readIndex, indexAdd, indexRemove, getRec, mustRec, putRec, deleteRec, budgetTake, chatAdd, chatList };
