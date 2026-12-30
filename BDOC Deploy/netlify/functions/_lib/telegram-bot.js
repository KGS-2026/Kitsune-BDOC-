// telegram-bot.js — p218: what the BDOC Telegram bot says back. Pure.
//
// Telegram calls telegram-webhook.mjs with each message the bot receives. The only
// commands are /start <link> (finish linking a chat to a radius-alert route), /stop
// (turn off every route in this chat) and /status. Replies go back in the webhook's own
// HTTP answer ({ method: 'sendMessage', ... }), so a reply costs no extra request.
// (c) 2026 Kitsune Global Solutions LLC
'use strict';

const subs = require('./alert-subs.js');
const io = require('./alert-io.js');

const HELP = 'This bot sends BDOC radius alerts. To link this chat, open BDOC, Settings, Alerts, "Text me alerts", and pick Telegram.';

function reply(chatId, text) {
  return { method: 'sendMessage', chat_id: chatId, text, link_preview_options: { is_disabled: true } };
}

// Strips "/start@BDOCAlertsBot payload" down to command and argument.
function command(text) {
  const m = /^\/([a-z]+)(?:@[A-Za-z0-9_]+)?(?:\s+(\S+))?/.exec(String(text || '').trim());
  return m ? { cmd: m[1], arg: m[2] || '' } : null;
}

// update: Telegram's Update object. deps: { store, now }. Returns the webhook answer body or null.
// Storage failing must not read as "nothing was on": someone who sent /stop would believe it.
async function handleUpdate(update, deps) {
  try { return await answer(update, deps); }
  catch (e) {
    console.error('[telegram]', e && e.message);
    const msg = update.message || update.channel_post;
    return reply(msg.chat.id, 'BDOC could not finish that just now. Send it again in a minute.');
  }
}

async function answer(update, deps) {
  const msg = update && (update.message || update.channel_post);
  if (!msg || !msg.chat || msg.chat.id == null) return null;
  const chatId = msg.chat.id;
  const c = command(msg.text);
  if (!c) return msg.chat.type === 'private' ? reply(chatId, HELP) : null;
  const st = deps.store;
  const now = deps.now();

  if (c.cmd === 'start') {
    if (!c.arg) return reply(chatId, HELP);
    const p = subs.parseTelegramPayload(c.arg);
    const rec = p && await io.mustRec(st, p.id);
    if (!rec) return reply(chatId, 'That link is not valid any more. Set up Telegram alerts again in BDOC.');
    const r = subs.linkTelegram(rec, p.chId, p.token, chatId, now);
    if (r.error) return reply(chatId, 'That link has expired or was already used. Set up Telegram alerts again in BDOC.');
    // The chat's list first: it is what /stop reads. If it fails, the link is still unused.
    await io.chatAdd(st, String(chatId), rec.id, p.chId);
    await io.putRec(st, r.rec);
    const names = r.rec.zones.map(z => z.name + ' (' + z.radKm + ' km)').join(', ');
    return reply(chatId, 'BDOC radius alerts are on for ' + names + '. Send /stop here to end them.');
  }

  if (c.cmd === 'stop') {
    let n = 0;
    for (const x of await io.chatList(st, String(chatId))) {
      const rec = await io.mustRec(st, x.id);
      const ch = rec && rec.channels.find(k => k.id === x.ch && String(k.chatId) === String(chatId));
      if (!ch || ch.status === 'off') continue;
      await io.putRec(st, subs.replaceChannel(rec, Object.assign({}, ch, { status: 'off', stopped: now }), now));
      n++;
    }
    return reply(chatId, n ? 'Stopped. BDOC sends nothing more to this chat.' : 'Nothing was on for this chat.');
  }

  if (c.cmd === 'status') {
    const lines = [];
    for (const x of await io.chatList(st, String(chatId))) {
      const rec = await io.mustRec(st, x.id);
      const ch = rec && rec.channels.find(k => k.id === x.ch && String(k.chatId) === String(chatId));
      if (ch && ch.status === 'active') lines.push(rec.zones.map(z => z.name + ' (' + z.radKm + ' km)').join(', '));
    }
    return reply(chatId, lines.length ? 'Watching: ' + lines.join('; ') : 'No alerts are on for this chat.');
  }

  return msg.chat.type === 'private' ? reply(chatId, HELP) : null;
}

module.exports = { HELP, command, handleUpdate };
