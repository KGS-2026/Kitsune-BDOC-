// Ingest Meshtastic mesh events (positions, messages, telemetry)
// Called by meshtastic_receptor.py via HTTP or stored in real-time db
//
// NOTE: do NOT require('@supabase/supabase-js') at module scope here. The site
// pins NODE_VERSION=18 and supabase-js v2 wants a native WebSocket (Node 20+),
// which throws at import and 500s the function. ./_supabase requires it lazily
// inside a try/catch, so go through adminClient() instead.

// P136: SUPABASE_URL is not set on this Netlify site — gate on the SERVICE KEY
// (the actual secret) and resolve the URL through the shared fallback, or mesh
// ingest silently no-ops forever.
const rl = require('./_lib/ratelimit');  // p228: per-IP limit
const { adminClient } = require('./_supabase');
const { sameSecret } = require('./_lib/secret');
const supabase = adminClient();

exports.handler = async (event) => {
  const _rl = rl.check(event, 'mesh-ingest', 'ingest'); if (_rl) return _rl;
  if (event.httpMethod === 'OPTIONS') {
    return { 
      statusCode: 204, 
      headers: { 
        'Access-Control-Allow-Origin': '*', 
        'Access-Control-Allow-Methods': 'POST',
        'Access-Control-Allow-Headers': 'Content-Type, x-mesh-key'
      } 
    };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  // p204 (item 1b chunk C): this writes with the service role, so it was an open door to the
  // mesh tables. The sender must now present MESH_INGEST_KEY (Netlify env) in `x-mesh-key`.
  // Unset key = ingest disabled.
  const want = process.env.MESH_INGEST_KEY || '';
  const got = (event.headers && (event.headers['x-mesh-key'] || event.headers['X-Mesh-Key'])) || '';
  if (!want) {
    return { statusCode: 503, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'MESH_INGEST_KEY is not set in Netlify' }) };
  }
  if (!sameSecret(got, want)) {
    return { statusCode: 401, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'unauthorized' }) };
  }

  if (!supabase) {
    return { statusCode: 503, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Supabase not configured' }) };
  }

  try {
    const body = JSON.parse(event.body);
    const { source, type, timestamp, data } = body;

    if (source !== 'meshtastic') {
      return { statusCode: 400, body: JSON.stringify({ error: 'Invalid source' }) };
    }

    // Route by event type
    switch (type) {
      case 'position':
        return await ingestPosition(data, timestamp);
      case 'text_message':
        return await ingestMessage(data, timestamp);
      case 'telemetry':
        return await ingestTelemetry(data, timestamp);
      case 'node_info':
        return await ingestNodeInfo(data, timestamp);
      default:
        return { statusCode: 400, body: JSON.stringify({ error: `Unknown event type: ${type}` }) };
    }
  } catch (e) {
    console.error('[mesh-ingest] Error:', e.message);
    return { statusCode: 500, body: JSON.stringify({ error: e.message }) };
  }
};

async function ingestPosition(data, timestamp) {
  try {
    const { sender, latitude, longitude, altitude, rssi } = data;
    
    // Upsert into mesh_nodes table (latest position)
    const { error: posError } = await supabase
      .from('mesh_nodes')
      .upsert(
        {
          node_id: sender,
          latitude,
          longitude,
          altitude: altitude || 0,
          rssi: rssi || 0,
          last_heard: timestamp
        },
        { onConflict: 'node_id' }
      );

    if (posError) throw posError;

    // Insert into mesh_trail for history
    await supabase
      .from('mesh_trail')
      .insert({
        node_id: sender,
        latitude,
        longitude,
        altitude: altitude || 0,
        rssi: rssi || 0,
        recorded_at: timestamp
      });

    return { statusCode: 200, body: JSON.stringify({ ok: true, event: 'position' }) };
  } catch (e) {
    console.error('[mesh-ingest] Position error:', e.message);
    return { statusCode: 500, body: JSON.stringify({ error: e.message }) };
  }
}

async function ingestMessage(data, timestamp) {
  try {
    const { sender, to, text, hop_limit, rssi, snr } = data;

    await supabase
      .from('mesh_messages')
      .insert({
        sender,
        recipient: to,
        text,
        hop_limit: hop_limit || 0,
        rssi: rssi || 0,
        snr: snr || 0,
        received_at: timestamp
      });

    return { statusCode: 200, body: JSON.stringify({ ok: true, event: 'text_message' }) };
  } catch (e) {
    console.error('[mesh-ingest] Message error:', e.message);
    return { statusCode: 500, body: JSON.stringify({ error: e.message }) };
  }
}

async function ingestTelemetry(data, timestamp) {
  try {
    const { sender, battery_level, voltage, channel_utilization, air_util_tx } = data;

    await supabase
      .from('mesh_telemetry')
      .insert({
        node_id: sender,
        battery_level: battery_level || 0,
        voltage: voltage || 0,
        channel_utilization: channel_utilization || 0,
        air_util_tx: air_util_tx || 0,
        recorded_at: timestamp
      });

    return { statusCode: 200, body: JSON.stringify({ ok: true, event: 'telemetry' }) };
  } catch (e) {
    console.error('[mesh-ingest] Telemetry error:', e.message);
    return { statusCode: 500, body: JSON.stringify({ error: e.message }) };
  }
}

async function ingestNodeInfo(data, timestamp) {
  try {
    const { sender, node_id, long_name, short_name, hw_model, latitude, longitude, battery_level } = data;

    // Upsert node metadata
    const { error } = await supabase
      .from('mesh_nodes')
      .upsert(
        {
          node_id: sender,
          long_name,
          short_name,
          hw_model,
          latitude: latitude || null,
          longitude: longitude || null,
          battery_level: battery_level || 0,
          last_heard: timestamp
        },
        { onConflict: 'node_id' }
      );

    if (error) throw error;

    return { statusCode: 200, body: JSON.stringify({ ok: true, event: 'node_info' }) };
  } catch (e) {
    console.error('[mesh-ingest] Node info error:', e.message);
    return { statusCode: 500, body: JSON.stringify({ error: e.message }) };
  }
}
