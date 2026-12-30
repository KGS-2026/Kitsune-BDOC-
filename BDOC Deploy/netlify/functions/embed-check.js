// ============================================================
// embed-check — can this URL be shown inside an <iframe> on BDOC?
// ============================================================
// WHY THIS EXISTS (P154, Travon bug #18 "live video feed is broke")
// Every curated webcam page (webcamtaxi.com, tw.live) answers with
// `X-Frame-Options: SAMEORIGIN`, so the in-app LIVE FEED panel showed Chrome's
// "refused to connect" page 100% of the time. The panel's fallback never fired
// because Chrome still raises `load` on a blocked frame — the browser gives
// page JavaScript no way to tell. The only reliable signal is the response
// header, which only a server can read. This function reads it.
//
// GET ?url=<http(s) url>  →  { embeddable: bool, reason: string }
// Headers only: the connection is dropped as soon as headers arrive.
// Cached 6 h at the edge — providers don't flip framing policy often.
const rl = require('./_lib/ratelimit');  // p228: per-IP limit
const { get, checkUrl } = require('./_lib/public-fetch');  // p255

const OK_CACHE = 'public, max-age=3600, s-maxage=21600';

function json(code, obj, cache) {
  return {
    statusCode: code,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': cache || 'public, max-age=300',
      'Netlify-Vary': 'query',
      'Access-Control-Allow-Origin': '*'
    },
    body: JSON.stringify(obj)
  };
}

exports.handler = async (event) => {
  const _rl = rl.check(event, 'embed-check', 'data'); if (_rl) return _rl;
  const target = (event.queryStringParameters || {}).url || '';
  // Public hosts only, on every redirect hop, judged by the address actually connected to.
  try { checkUrl(target); } catch (e) {
    return json(400, { embeddable: false, reason: e.code === 'EPRIVATE' ? 'private-host' : e.code === 'EPROTO' ? 'bad-proto' : 'bad-url' });
  }

  try {
    const res = await get(target, {
      hops: 5,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BDOC/1.0; +https://kgsbdoc.netlify.app)', Accept: 'text/html,*/*' }
    });
    if (res.status < 200 || res.status > 299) return json(200, { embeddable: false, reason: 'http-' + res.status });
    const xfo = (res.headers['x-frame-options'] || '').toLowerCase();
    if (xfo.includes('deny') || xfo.includes('sameorigin')) {
      return json(200, { embeddable: false, reason: 'x-frame-options: ' + xfo }, OK_CACHE);
    }
    const csp = (res.headers['content-security-policy'] || '').toLowerCase();
    const fa = /frame-ancestors([^;]*)/.exec(csp);
    if (fa) {
      const v = fa[1].trim();
      const allowsUs = v.includes('*') || v.includes('kgsbdoc.netlify.app') || v.includes('https:');
      if (!allowsUs) return json(200, { embeddable: false, reason: 'csp frame-ancestors ' + v.slice(0, 80) }, OK_CACHE);
    }
    return json(200, { embeddable: true, reason: 'ok' }, OK_CACHE);
  } catch (e) {
    if (e.code === 'EPRIVATE') return json(400, { embeddable: false, reason: 'private-host' });
    return json(200, { embeddable: false, reason: 'fetch-failed: ' + String(e.message || e).slice(0, 80) });
  }
};
