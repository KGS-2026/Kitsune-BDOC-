"""wxlib: the parts of the BDOC weather worker that need nothing but the standard library.

p221. Everything here is pure Python so it can be tested in CI without numpy, h5py or
ecCodes: S3 listings, GRIB2 .idx byte ranges, the radar colour table, a palette PNG
writer, GOES fixed-grid navigation, Lambert conformal maths for the HRRR grid, the
GLM flash window and the ingest envelope. wx_worker.py does the array work and calls in.

All upstream data is US federal (NOAA), public domain under 17 USC 105.
(c) 2026 Kitsune Global Solutions LLC
"""
import json
import math
import re
import struct
import zlib
import xml.etree.ElementTree as ET

# ── S3 listings ─────────────────────────────────────────────────────────────
S3_NS = '{http://s3.amazonaws.com/doc/2006-03-01/}'


def parse_s3_listing(xml_text):
    """ListObjectsV2 XML -> [{'key', 'size', 'modified'}] in listing order, plus the
    continuation token (or None)."""
    root = ET.fromstring(xml_text)
    out = []
    for c in root.iter(S3_NS + 'Contents'):
        k = c.find(S3_NS + 'Key')
        s = c.find(S3_NS + 'Size')
        m = c.find(S3_NS + 'LastModified')
        if k is None:
            continue
        out.append({'key': k.text, 'size': int(s.text) if s is not None else 0,
                    'modified': m.text if m is not None else ''})
    tok = root.find(S3_NS + 'NextContinuationToken')
    return out, (tok.text if tok is not None else None)


def s3_list_url(bucket, prefix, token=None):
    from urllib.parse import quote
    u = 'https://%s.s3.amazonaws.com/?list-type=2&prefix=%s' % (bucket, quote(prefix, safe='/'))
    if token:
        u += '&continuation-token=' + quote(token, safe='')
    return u


# ── GRIB2 .idx ──────────────────────────────────────────────────────────────
_FCST_RE = re.compile(r'(\d+)\s*(min|hour)\s*fcst')


def fcst_minutes(label):
    """'75 min fcst' -> 75, '2 hour fcst' -> 120, 'anl' -> 0, anything else -> None."""
    if label.strip() == 'anl':
        return 0
    m = _FCST_RE.search(label)
    if not m:
        return None
    n = int(m.group(1))
    return n * 60 if m.group(2) == 'hour' else n


def parse_idx(text, total_size=None):
    """NOAA wgrib2 inventory -> [{'n','start','end','date','var','level','fcst'}].
    end is inclusive (HTTP Range); the last record runs to total_size-1 when given,
    else end is None. Handles the 'n:start' and 'n.sub:start' forms."""
    rows = []
    for line in text.splitlines():
        parts = line.split(':')
        if len(parts) < 7:
            continue
        try:
            start = int(parts[1])
        except ValueError:
            continue
        rows.append({'n': parts[0], 'start': start, 'date': parts[2].replace('d=', ''),
                     'var': parts[3], 'level': parts[4], 'fcst': parts[5]})
    for i, r in enumerate(rows):
        nxt = rows[i + 1]['start'] if i + 1 < len(rows) else None
        if nxt is not None:
            r['end'] = nxt - 1
        else:
            r['end'] = (total_size - 1) if total_size else None
    return rows


def pick(rows, var, level=None):
    """Records whose variable (and level, if given) match, in file order."""
    return [r for r in rows if r['var'] == var and (level is None or r['level'] == level)]


# ── radar colours (composite reflectivity, dBZ) ─────────────────────────────
# Palette index 0 is transparent. Index i (1..15) means dBZ in [REFL_BINS[i-1], REFL_BINS[i-1]+5).
# The same table goes to the browser in the manifest, so the page can turn a pixel back
# into dBZ for the next-two-hours rain strip.
REFL_BINS = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75]
REFL_COLORS = [
    (0x9c, 0xe7, 0xff, 110),  # 5   mist
    (0x4f, 0xc3, 0xf7, 150),  # 10  very light
    (0x1e, 0x88, 0xe5, 180),  # 15  light
    (0x2e, 0xc4, 0x5a, 200),  # 20  light rain
    (0x13, 0x9b, 0x3e, 210),  # 25
    (0x0b, 0x6e, 0x2a, 220),  # 30  moderate
    (0xf2, 0xe0, 0x1c, 225),  # 35
    (0xf2, 0xa9, 0x13, 230),  # 40  heavy
    (0xf0, 0x6b, 0x0c, 235),  # 45
    (0xe0, 0x22, 0x1b, 240),  # 50  very heavy
    (0xb0, 0x10, 0x18, 245),  # 55
    (0xd9, 0x2c, 0xc8, 250),  # 60  hail likely
    (0x99, 0x22, 0xd8, 255),  # 65
    (0xff, 0xff, 0xff, 255),  # 70
    (0xb8, 0xb8, 0xb8, 255),  # 75+
]
RAIN_WORDS = [(0, 'none'), (20, 'light'), (35, 'moderate'), (45, 'heavy'), (55, 'severe')]


def dbz_index(v):
    """dBZ -> palette index (0 transparent). NaN, missing and < 5 dBZ are 0."""
    if v is None or v != v or v < REFL_BINS[0] or v > 200:
        return 0
    i = int((v - REFL_BINS[0]) // 5) + 1
    return min(i, len(REFL_BINS))


def rain_word(dbz):
    w = 'none'
    for th, name in RAIN_WORDS:
        if dbz >= th and dbz >= 5:
            w = name
    return w if dbz >= 5 else 'none'


# ── PNG writer (palette, colour type 3 with tRNS) ───────────────────────────
def _chunk(kind, data):
    c = struct.pack('>I', len(data)) + kind + data
    return c + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)


def png_palette(width, height, rows, palette):
    """rows: iterable of `height` bytes-like objects, each `width` palette indices.
    palette: [(r,g,b,a), ...] where entry 0 is the first colour. Returns PNG bytes."""
    if not palette or len(palette) > 256:
        raise ValueError('palette must have 1..256 entries')
    raw = bytearray()
    n = 0
    for row in rows:
        row = bytes(row)
        if len(row) != width:
            raise ValueError('row %d is %d wide, expected %d' % (n, len(row), width))
        raw.append(0)          # filter: none
        raw.extend(row)
        n += 1
    if n != height:
        raise ValueError('got %d rows, expected %d' % (n, height))
    ihdr = struct.pack('>IIBBBBB', width, height, 8, 3, 0, 0, 0)
    plte = b''.join(struct.pack('BBB', r, g, b) for r, g, b, _a in palette)
    trns = bytes(a for _r, _g, _b, a in palette)
    return (b'\x89PNG\r\n\x1a\n' + _chunk(b'IHDR', ihdr) + _chunk(b'PLTE', plte) +
            _chunk(b'tRNS', trns) + _chunk(b'IDAT', zlib.compress(bytes(raw), 9)) + _chunk(b'IEND', b''))


def radar_palette():
    return [(0, 0, 0, 0)] + list(REFL_COLORS)


# Infrared (GOES band 13, brightness temperature K). Warm ground dark grey, cloud tops
# whiter as they get colder, then colour for the deep convective tops (< -40 C).
IR_PALETTE_N = 64
IR_MIN_K, IR_MAX_K = 183.0, 313.0


def ir_palette():
    pal = [(0, 0, 0, 0)]
    for i in range(1, IR_PALETTE_N):
        k = IR_MAX_K - (IR_MAX_K - IR_MIN_K) * (i - 1) / (IR_PALETTE_N - 2)  # warm -> cold
        c = k - 273.15
        if c > -30:
            g = int(40 + (215 * (25 - c) / 55)) if c < 25 else 40
            g = max(40, min(255, g))
            a = 0 if c > 18 else int(min(230, 60 + (18 - c) * 4))
            pal.append((g, g, g, a))
        elif c > -45:
            t = (-30 - c) / 15
            pal.append((int(80 + 60 * t), int(170 + 50 * t), 255, 235))
        elif c > -60:
            t = (-45 - c) / 15
            pal.append((int(40 + 200 * t), int(200 - 20 * t), int(80 - 60 * t), 240))
        elif c > -75:
            t = (-60 - c) / 15
            pal.append((255, int(150 - 130 * t), int(20 + 10 * t), 245))
        else:
            pal.append((255, 120, 230, 250))
    return pal


def ir_index(k):
    if k is None or k != k or k <= 0:
        return 0
    k = max(IR_MIN_K, min(IR_MAX_K, k))
    return 1 + int(round((IR_MAX_K - k) / (IR_MAX_K - IR_MIN_K) * (IR_PALETTE_N - 2)))


# ── GOES-R ABI fixed grid (PUG vol. 3, section 5.1.2.8) ─────────────────────
def goes_xy_to_latlon(x, y, lon0_deg, h=35786023.0 + 6378137.0, req=6378137.0, rpol=6356752.31414):
    """Scan angles x, y (radians) -> (lat, lon) degrees, or None off the disk.
    h is the distance from the Earth's centre (perspective height + equatorial radius)."""
    sx, cx = math.sin(x), math.cos(x)
    sy, cy = math.sin(y), math.cos(y)
    a = sx * sx + cx * cx * (cy * cy + (req * req) / (rpol * rpol) * sy * sy)
    b = -2.0 * h * cx * cy
    c = h * h - req * req
    disc = b * b - 4 * a * c
    if disc < 0:
        return None
    rs = (-b - math.sqrt(disc)) / (2 * a)
    s_x = rs * cx * cy
    s_y = -rs * sx
    s_z = rs * cx * sy
    lat = math.degrees(math.atan((req * req) / (rpol * rpol) * s_z / math.sqrt((h - s_x) ** 2 + s_y * s_y)))
    lon = lon0_deg - math.degrees(math.atan(s_y / (h - s_x)))
    return lat, lon


def goes_latlon_to_xy(lat_deg, lon_deg, lon0_deg, h=35786023.0 + 6378137.0, req=6378137.0, rpol=6356752.31414):
    """(lat, lon) degrees -> scan angles (x, y) radians, or None when the point cannot be
    seen from the satellite."""
    e2 = 1 - (rpol * rpol) / (req * req)
    lat = math.radians(lat_deg)
    dlon = math.radians(lon_deg - lon0_deg)
    phic = math.atan((rpol * rpol) / (req * req) * math.tan(lat))
    rc = rpol / math.sqrt(1 - e2 * math.cos(phic) ** 2)
    s_x = h - rc * math.cos(phic) * math.cos(dlon)
    s_y = -rc * math.cos(phic) * math.sin(dlon)
    s_z = rc * math.sin(phic)
    # visibility: the point must face the satellite
    if h * (h - s_x) < s_y * s_y + (req * req) / (rpol * rpol) * s_z * s_z:
        return None
    y = math.atan(s_z / s_x)
    x = math.asin(-s_y / math.sqrt(s_x * s_x + s_y * s_y + s_z * s_z))
    return x, y


# ── Lambert conformal conic (HRRR: tangent at 38.5 N, LoV 262.5 E, sphere 6371229 m) ──
def lcc_setup(lat1_deg, latin1_deg, latin2_deg, lov_deg, la1_deg, lo1_deg, radius=6371229.0):
    """Return the constants for lcc_forward(). la1/lo1 is the first grid point."""
    p1, p2 = math.radians(latin1_deg), math.radians(latin2_deg)
    if abs(p1 - p2) < 1e-10:
        n = math.sin(p1)
    else:
        n = math.log(math.cos(p1) / math.cos(p2)) / math.log(math.tan(math.pi / 4 + p2 / 2) / math.tan(math.pi / 4 + p1 / 2))
    F = math.cos(p1) * math.tan(math.pi / 4 + p1 / 2) ** n / n
    rho0 = radius * F / math.tan(math.pi / 4 + math.radians(lat1_deg) / 2) ** n
    k = {'n': n, 'F': F, 'rho0': rho0, 'lov': lov_deg, 'R': radius}
    x0, y0 = _lcc_xy(k, la1_deg, lo1_deg)
    k['x0'], k['y0'] = x0, y0
    return k


def _lcc_xy(k, lat_deg, lon_deg):
    n, F, R = k['n'], k['F'], k['R']
    rho = R * F / math.tan(math.pi / 4 + math.radians(lat_deg) / 2) ** n
    dl = ((lon_deg - k['lov'] + 180) % 360) - 180
    th = n * math.radians(dl)
    return rho * math.sin(th), k['rho0'] - rho * math.cos(th)


def lcc_forward(k, lat_deg, lon_deg, dx, dy):
    """(lat, lon) -> fractional grid (i, j) from the first grid point."""
    x, y = _lcc_xy(k, lat_deg, lon_deg)
    return (x - k['x0']) / dx, (y - k['y0']) / dy


# ── GLM lightning window ────────────────────────────────────────────────────
def glm_flashes(lats, lons, offsets_s, start_epoch_s, energies_j, sat):
    """Arrays from one GLM-L2-LCFA file -> [[lat, lon, t_ms, energy_fJ, sat]].
    Drops non-finite positions. Energy in femtojoules, rounded."""
    out = []
    for la, lo, off, en in zip(lats, lons, offsets_s, energies_j):
        try:
            la, lo, off = float(la), float(lo), float(off)
        except (TypeError, ValueError):
            continue
        if not (la == la and lo == lo and -90 <= la <= 90 and -180 <= lo <= 180):
            continue
        t = int(round((start_epoch_s + off) * 1000))
        fj = int(round(float(en) * 1e15)) if en == en and en is not None else 0
        out.append([round(la, 4), round(lo, 4), t, fj, sat])
    return out


def merge_flashes(old, new, now_ms, window_ms=15 * 60 * 1000, cap=25000):
    """Rolling window of flashes, newest first. The two satellites see the same flash
    over the middle of the US: a flash from the other satellite within 0.1 deg and
    400 ms of one already kept is dropped."""
    keep = [f for f in (old or []) if now_ms - f[2] <= window_ms and f[2] <= now_ms + 60000]
    grid = {}
    for f in keep:
        grid.setdefault((round(f[0], 1), round(f[1], 1)), []).append(f)
    for f in new:
        if now_ms - f[2] > window_ms or f[2] > now_ms + 60000:
            continue
        cell = (round(f[0], 1), round(f[1], 1))
        dup = False
        for g in grid.get(cell, ()):
            if abs(g[2] - f[2]) <= 400 and (g[4] != f[4] or (abs(g[0] - f[0]) < 1e-4 and abs(g[1] - f[1]) < 1e-4)):
                dup = True
                break
        if not dup:
            keep.append(f)
            grid.setdefault(cell, []).append(f)
    keep.sort(key=lambda f: -f[2])
    return keep[:cap]


# ── times and names ─────────────────────────────────────────────────────────
_GOES_T = re.compile(r'_s(\d{4})(\d{3})(\d{2})(\d{2})(\d{2})(\d)_')


def goes_start_epoch(key):
    """OR_..._sYYYYDDDHHMMSSt_... -> epoch seconds (float), or None."""
    import calendar
    m = _GOES_T.search(key)
    if not m:
        return None
    y, doy, hh, mm, ss, tenth = (int(g) for g in m.groups())
    base = calendar.timegm((y, 1, 1, hh, mm, ss, 0, 0, 0)) + (doy - 1) * 86400
    return base + tenth / 10.0


def frame_id(kind, valid_epoch_s):
    import time
    return '%s-%s' % (kind, time.strftime('%Y%m%dT%H%MZ', time.gmtime(int(valid_epoch_s))))


# ── ingest envelope ─────────────────────────────────────────────────────────
MAX_INGEST_BYTES = 5_500_000   # Netlify sync functions take 6 MB


def envelope(kind, meta, png_bytes=None):
    """The body wx-ingest.js accepts. PNG travels base64 in the JSON."""
    import base64
    body = {'v': 1, 'kind': kind, 'meta': meta}
    if png_bytes is not None:
        body['png'] = base64.b64encode(png_bytes).decode('ascii')
    raw = json.dumps(body, separators=(',', ':')).encode('utf-8')
    if len(raw) > MAX_INGEST_BYTES:
        raise ValueError('ingest body %d bytes is over %d' % (len(raw), MAX_INGEST_BYTES))
    return raw
