// Config endpoint — returns public config for client initialization
// The Supabase anon key is safe to expose (designed for client-side use).
// p210: google_maps_api_key removed. No client code reads it (3D Photo loads Google's tiles through
// Cesium ion, not a Maps key), and handing an unrestricted Maps key to every visitor lets anyone
// bill Google Maps calls to Kitsune's account.
// p226: esri_api_key is BDOC's ArcGIS Location Platform key for the Esri basemaps (js/bdoc-basemap.js).
// Esri keys are made to sit in browser code, so handing it out is expected; what keeps it from being
// used elsewhere is the referrer restriction set on the key in Esri's portal (kgsbdoc.netlify.app) and
// pay-as-you-go staying off. Read ONLY from the Netlify env var ESRI_API_KEY; empty = NASA/USGS maps.
const rl = require('./_lib/ratelimit');  // p228: per-IP limit
exports.handler = async (event) => {
  const _rl = rl.check(event, 'config', 'data'); if (_rl) return _rl;
  return {
    statusCode: 200,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Netlify-Vary': 'query', 'Cache-Control': 'public, max-age=300'
    },
    body: JSON.stringify({
      supabase_url: process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://ulgxbqhbgbyxlzoyxcus.supabase.co',
      // Key read ONLY from env (Netlify var named "supabase"). Never hardcode — secrets scanner blocks the build.
      esri_api_key: (process.env.ESRI_API_KEY || '').trim(),
      // p228: Cloudflare Turnstile site key (public by design). Empty = CAPTCHA off in the client.
      turnstile_site_key: (process.env.TURNSTILE_SITE_KEY || '').trim(),
      supabase_anon_key: process.env.supabase || process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '',
      prices: {
        operator: process.env.STRIPE_PRICE_OPERATOR_MONTHLY || '',
        analyst: process.env.STRIPE_PRICE_ANALYST_MONTHLY || ''
      },
      stripe_prices: {
        operator_monthly: process.env.STRIPE_PRICE_OPERATOR_MONTHLY || '',
        operator_yearly: process.env.STRIPE_PRICE_OPERATOR_YEARLY || '',
        analyst_monthly: process.env.STRIPE_PRICE_ANALYST_MONTHLY || '',
        analyst_yearly: process.env.STRIPE_PRICE_ANALYST_YEARLY || '',
        enterprise_monthly: process.env.STRIPE_PRICE_ENTERPRISE_MONTHLY || '',
        enterprise_yearly: process.env.STRIPE_PRICE_ENTERPRISE_YEARLY || ''
      }
    })
  };
};
