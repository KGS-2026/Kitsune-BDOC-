// public-fetch.js — p255: GET a URL a visitor typed, without reaching anything private.
//
// embed-check and proxy-ogimage checked the hostname as text. That misses a public name
// whose DNS points at 169.254.169.254, IPv6 forms of private addresses, and (embed-check)
// a public page that redirects inside. Here the address is checked at the moment the
// socket connects, so what was checked is what is used, and every redirect hop goes
// through the same door.
// (c) 2026 Kitsune Global Solutions LLC
'use strict';

const dns = require('dns');
const net = require('net');
const http = require('http');
const https = require('https');
const { isPrivateIp } = require('./alert-channels');

const refuse = (why) => Object.assign(new Error(why), { code: 'EPRIVATE' });
const UNSAFE_NAME = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain)\.?$/i;

// The URL if it may be asked for, otherwise an EPRIVATE error. IP literals are judged
// here because Node connects to them without a DNS lookup. WHATWG URL parsing has
// already turned 2130706433, 0x7f.1 and 127.1 into 127.0.0.1.
function checkUrl(raw) {
  const u = new URL(raw);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw Object.assign(new Error('bad-proto'), { code: 'EPROTO' });
  if (u.port && u.port !== '80' && u.port !== '443') throw refuse('odd-port');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) ? isPrivateIp(host) : UNSAFE_NAME.test(host)) throw refuse('private-host');
  return u;
}

// dns.lookup that fails when any answer is private, for http.request's `lookup` option.
function guardedLookup(resolve) {
  return (host, opts, cb) => {
    if (typeof opts === 'function') { cb = opts; opts = {}; }
    resolve(host, { ...opts, all: true }, (err, list) => {
      if (err) return cb(err);
      if (!list.length || list.some(a => isPrivateIp(a.address))) return cb(refuse('private-address'));
      return opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
    });
  };
}

function once(u, { headers, signal, maxBytes, stopAt, lookup, request }) {
  return new Promise((resolve, reject) => {
    const go = request || (u.protocol === 'https:' ? https.request : http.request);
    const req = go(u, { method: 'GET', headers, signal, lookup, agent: false }, (res) => {
      const chunks = [];
      let size = 0, ended = false;
      const done = (truncated) => {
        if (ended) return;
        ended = true;
        res.destroy();
        resolve({ status: res.statusCode, headers: res.headers, url: u.toString(), body: Buffer.concat(chunks), truncated });
      };
      res.on('error', (e) => { if (!ended) reject(e); });
      if (!maxBytes || res.statusCode < 200 || res.statusCode > 299) return done(true);
      res.on('data', (c) => {
        chunks.push(c); size += c.length;
        if (size >= maxBytes || (stopAt && stopAt.test(c.toString('latin1')))) done(true);
      });
      res.on('end', () => done(false));
    });
    req.on('error', reject);
    req.end();
  });
}

// { status, headers, url, body, truncated }. maxBytes 0 reads headers only; stopAt ends
// the read early. A redirect past `hops` is an error, as fetch's redirect:'error' was.
async function get(raw, { headers = {}, timeoutMs = 6000, maxBytes = 0, stopAt = null, hops = 0, resolve = dns.lookup, request = null } = {}) {
  const signal = AbortSignal.timeout(timeoutMs);
  const lookup = guardedLookup(resolve);
  let u = checkUrl(raw);
  for (let left = hops; ; left--) {
    const r = await once(u, { headers, signal, maxBytes, stopAt, lookup, request });
    if (![301, 302, 303, 307, 308].includes(r.status) || !r.headers.location) return r;
    if (left <= 0) throw new Error('redirect');
    u = checkUrl(new URL(r.headers.location, u).toString());
  }
}

module.exports = { get, checkUrl, guardedLookup };
