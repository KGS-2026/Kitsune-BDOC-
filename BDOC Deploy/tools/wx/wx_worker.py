#!/usr/bin/env python3
"""BDOC weather worker: runs on the droplet beside the wire relay (p221, p222).

What it makes, all from NOAA's open buckets on AWS (US federal data, public domain):
  future   HRRR composite reflectivity, every 15 min out to 6 h, as palette PNGs over the
           lower 48 (bucket noaa-hrrr-bdp-pds, wrfsubhf files, only the REFC byte ranges).
  lightning GOES-19 and GOES-18 GLM flashes, last 15 min (noaa-goes19/18 GLM-L2-LCFA,
           new 20 s files every minute).
  sat      GOES-19 / GOES-18 band 13 clean infrared, CONUS every 5 min and the two
           mesoscale boxes every 1 min (ABI-L2-CMIPC / CMIPM).
  wind     GFS 10 m wind, 1 degree global grid, for the particle layer (noaa-gfs-bdp-pds).

Each product goes to /.netlify/functions/wx-ingest with header x-wire-key (the same
WIRE_INGEST_KEY the wire and AIS relay use). The site never touches AWS itself.

Needs: python3 -m pip install -r requirements.txt   (numpy, h5py, eccodes)
Run:   WIRE_INGEST_KEY=... python3 wx_worker.py                 # loop forever
       python3 wx_worker.py --once future --dry-run /tmp/wxout  # one job, files only
(c) 2026 Kitsune Global Solutions LLC
"""
import argparse
import calendar
import json
import logging
import os
import sys
import time
import urllib.error
import urllib.request

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wxlib  # noqa: E402

UA = 'KITSUNE-BDOC-wx/1.0 (kgsbdoc.netlify.app)'
INGEST_URL = os.environ.get('WX_INGEST_URL', 'https://kgsbdoc.netlify.app/.netlify/functions/wx-ingest')
log = logging.getLogger('bdoc-wx')


# ── HTTP ────────────────────────────────────────────────────────────────────
def http_get(url, rng=None, timeout=60):
    req = urllib.request.Request(url, headers={'User-Agent': UA})
    if rng:
        req.add_header('Range', 'bytes=%d-%d' % rng)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def s3_keys(bucket, prefix):
    out, tok = [], None
    for _ in range(20):
        rows, tok = wxlib.parse_s3_listing(http_get(wxlib.s3_list_url(bucket, prefix, tok)).decode('utf-8'))
        out.extend(rows)
        if not tok:
            break
    return out


class Poster:
    """POSTs to wx-ingest, or writes files when dry_dir is set."""

    def __init__(self, url, key, dry_dir=None):
        self.url, self.key, self.dry = url, key, dry_dir
        if dry_dir:
            os.makedirs(dry_dir, exist_ok=True)

    def post(self, kind, meta, png=None):
        body = wxlib.envelope(kind, meta, png)
        if self.dry:
            name = (meta.get('id') or kind).replace('/', '_')
            with open(os.path.join(self.dry, name + '.json'), 'wb') as f:
                f.write(body)
            if png is not None:
                with open(os.path.join(self.dry, name + '.png'), 'wb') as f:
                    f.write(png)
            return {'ok': True, 'dry': True}
        req = urllib.request.Request(self.url, data=body, method='POST', headers={
            'Content-Type': 'application/json', 'x-wire-key': self.key, 'User-Agent': UA})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read() or b'{}')
        except urllib.error.HTTPError as e:
            log.warning('ingest %s -> HTTP %s', kind, e.code)
            return {'ok': False, 'status': e.code}


def png_from_index(idx2d, palette):
    """2-D uint8 array (row 0 = north) -> palette PNG bytes."""
    h, w = idx2d.shape
    return wxlib.png_palette(w, h, (idx2d[r].tobytes() for r in range(h)), palette)


# ── vectorised projections (mirror wxlib's scalar maths; tests compare the two) ──
def lcc_forward_np(k, lat, lon, dx, dy):
    n, F, R = k['n'], k['F'], k['R']
    rho = R * F / np.tan(np.pi / 4 + np.radians(lat) / 2) ** n
    dl = ((lon - k['lov'] + 180.0) % 360.0) - 180.0
    th = n * np.radians(dl)
    x = rho * np.sin(th)
    y = k['rho0'] - rho * np.cos(th)
    return (x - k['x0']) / dx, (y - k['y0']) / dy


def goes_latlon_to_xy_np(lat, lon, lon0, h=35786023.0 + 6378137.0, req=6378137.0, rpol=6356752.31414):
    e2 = 1 - (rpol * rpol) / (req * req)
    la = np.radians(lat)
    dlon = np.radians(lon - lon0)
    phic = np.arctan((rpol * rpol) / (req * req) * np.tan(la))
    rc = rpol / np.sqrt(1 - e2 * np.cos(phic) ** 2)
    sx = h - rc * np.cos(phic) * np.cos(dlon)
    sy = -rc * np.cos(phic) * np.sin(dlon)
    sz = rc * np.sin(phic)
    vis = h * (h - sx) >= sy * sy + (req * req) / (rpol * rpol) * sz * sz
    y = np.arctan(sz / sx)
    x = np.arcsin(-sy / np.sqrt(sx * sx + sy * sy + sz * sz))
    return x, y, vis


def out_grid(w, s, e, n, res):
    nx = int(round((e - w) / res))
    ny = int(round((n - s) / res))
    lons = w + (np.arange(nx) + 0.5) * res
    lats = n - (np.arange(ny) + 0.5) * res      # row 0 is north
    return np.meshgrid(lats, lons, indexing='ij')


# ── HRRR future radar ───────────────────────────────────────────────────────
HRRR_BUCKET = 'noaa-hrrr-bdp-pds'
HRRR_BOUNDS = (-134.1, 21.1, -60.9, 52.7)
HRRR_RES = 0.03
FUTURE_MINUTES = 360


class LccResampler:
    """Nearest-neighbour index from a regular lat/lon grid into the HRRR grid."""

    def __init__(self, grid_keys, bounds=HRRR_BOUNDS, res=HRRR_RES):
        g = grid_keys
        self.k = wxlib.lcc_setup(g['LaD'], g['Latin1'], g['Latin2'], g['LoV'], g['la1'], g['lo1'], g.get('radius', 6371229.0))
        self.ni, self.nj = g['Ni'], g['Nj']
        lat, lon = out_grid(*bounds, res)
        fi, fj = lcc_forward_np(self.k, lat, lon, g['Dx'], g['Dy'])
        ii, jj = np.rint(fi).astype(np.int64), np.rint(fj).astype(np.int64)
        self.mask = (ii >= 0) & (ii < self.ni) & (jj >= 0) & (jj < self.nj)
        self.flat = np.where(self.mask, jj * self.ni + ii, 0)
        self.shape = lat.shape
        self.bounds, self.res = bounds, res
        self.sig = (g['Ni'], g['Nj'], round(g['la1'], 4), round(g['lo1'], 4))

    def index_png(self, values_flat):
        v = values_flat[self.flat]
        idx = np.zeros(self.shape, dtype=np.uint8)
        ok = self.mask & np.isfinite(v) & (v >= wxlib.REFL_BINS[0]) & (v < 200)
        idx[ok] = np.minimum(((v[ok] - wxlib.REFL_BINS[0]) // 5).astype(np.int64) + 1, len(wxlib.REFL_BINS)).astype(np.uint8)
        return png_from_index(idx, wxlib.radar_palette())


def decode_grib(raw):
    """One GRIB2 message -> (values 1-D float array with NaN for missing, grid keys, meta)."""
    import eccodes
    gid = eccodes.codes_new_from_message(raw)
    try:
        gk = lambda k: eccodes.codes_get(gid, k)  # noqa: E731
        vals = np.asarray(eccodes.codes_get_values(gid), dtype=np.float64)
        miss = gk('missingValue')
        vals[vals == miss] = np.nan
        grid = None
        if gk('gridType') == 'lambert':
            grid = {'Ni': gk('Ni'), 'Nj': gk('Nj'), 'la1': gk('latitudeOfFirstGridPointInDegrees'),
                    'lo1': gk('longitudeOfFirstGridPointInDegrees'), 'LoV': gk('LoVInDegrees'),
                    'Latin1': gk('Latin1InDegrees'), 'Latin2': gk('Latin2InDegrees'), 'LaD': gk('LaDInDegrees'),
                    'Dx': gk('DxInMetres'), 'Dy': gk('DyInMetres'),
                    'radius': gk('radius') if gk('shapeOfTheEarth') == 6 else 6371229.0}
            if gk('scanningMode') != 64:
                raise ValueError('unexpected HRRR scanning mode %s' % gk('scanningMode'))
        meta = {'Ni': gk('Ni'), 'Nj': gk('Nj'), 'date': gk('dataDate'), 'time': gk('dataTime'),
                'validDate': gk('validityDate'), 'validTime': gk('validityTime'), 'short': gk('shortName')}
        return vals, grid, meta
    finally:
        eccodes.codes_release(gid)


def hrrr_latest_cycle(now_s):
    """Newest HRRR run whose subhourly files reach FUTURE_MINUTES past now:
    (YYYYMMDD, HH, last file number needed). Runs go out 18 h, files land over ~1 h 45 m."""
    for back in range(0, 7):
        t = time.gmtime(now_s - back * 3600)
        day, hh = time.strftime('%Y%m%d', t), '%02d' % t.tm_hour
        run_epoch = calendar.timegm(time.strptime(day + hh, '%Y%m%d%H'))
        need = int(-(-(now_s + FUTURE_MINUTES * 60 - run_epoch) // 3600))
        if need > 18:
            return None
        keys = s3_keys(HRRR_BUCKET, 'hrrr.%s/conus/hrrr.t%sz.wrfsubhf' % (day, hh))
        names = {r['key'].rsplit('/', 1)[-1] for r in keys}
        if 'hrrr.t%sz.wrfsubhf%02d.grib2.idx' % (hh, need) in names:
            return day, hh, need
    return None


def run_future(poster, state, now_s=None):
    now_s = now_s or time.time()
    cyc = hrrr_latest_cycle(now_s)
    if not cyc:
        log.warning('future: no complete HRRR run in the last 6 h')
        return 0
    day, hh, last_file = cyc
    run_id = day + hh
    if state.get('future_run') == run_id:
        return 0
    base = 'https://%s.s3.amazonaws.com/hrrr.%s/conus/hrrr.t%sz.wrfsubhf' % (HRRR_BUCKET, day, hh)
    run_epoch = calendar.timegm(time.strptime(run_id, '%Y%m%d%H'))
    frames, res = [], state.get('lcc')
    for fh in range(0, last_file + 1):
        idx = wxlib.parse_idx(http_get(base + '%02d.grib2.idx' % fh).decode('utf-8'))
        for rec in wxlib.pick(idx, 'REFC'):
            mins = wxlib.fcst_minutes(rec['fcst'])
            if mins is None:
                continue
            valid = run_epoch + mins * 60
            if valid < now_s - 15 * 60 or valid > now_s + FUTURE_MINUTES * 60:
                continue                         # the past comes from MRMS, not the model
            if rec['end'] is None:
                continue
            raw = http_get(base + '%02d.grib2' % fh, rng=(rec['start'], rec['end']))
            vals, grid, _meta = decode_grib(raw)
            if res is None or res.sig != (grid['Ni'], grid['Nj'], round(grid['la1'], 4), round(grid['lo1'], 4)):
                res = LccResampler(grid)
                state['lcc'] = res
            fid = wxlib.frame_id('future', valid)
            png = res.index_png(vals)
            poster.post('frame', {'layer': 'future', 'id': fid, 'valid': int(valid), 'run': run_id,
                                  'fcstMin': mins, 'bounds': list(res.bounds)}, png)
            frames.append({'id': fid, 'valid': int(valid), 'fcstMin': mins})
    frames.sort(key=lambda f: f['valid'])
    if frames:
        poster.post('manifest', {'layer': 'future', 'id': 'manifest-future', 'run': run_id, 'updated': int(now_s),
                                 'bounds': list(res.bounds), 'frames': frames,
                                 'palette': {'bins': wxlib.REFL_BINS, 'colors': wxlib.REFL_COLORS},
                                 'source': 'NOAA HRRR (composite reflectivity, 3 km)'})
        state['future_run'] = run_id
    log.info('future: run %s, %d frames', run_id, len(frames))
    return len(frames)


# ── GLM lightning ───────────────────────────────────────────────────────────
GLM_SATS = [('noaa-goes19', 'G19'), ('noaa-goes18', 'G18')]


def decode_glm(raw):
    import io
    import h5py
    with h5py.File(io.BytesIO(raw), 'r') as f:
        def scaled(name):
            d = f[name]
            raw_vals = d[:]
            a = raw_vals
            if d.attrs.get('_Unsigned', b'') in (b'true', 'true') and a.dtype == np.int16:
                a = a.view(np.uint16)
            sf = float(d.attrs['scale_factor'][0]) if 'scale_factor' in d.attrs else 1.0
            ao = float(d.attrs['add_offset'][0]) if 'add_offset' in d.attrs else 0.0
            out = a.astype(np.float64) * sf + ao
            fill = d.attrs.get('_FillValue')
            if fill is not None:
                out[raw_vals == fill[0]] = np.nan
            return out
        lat = f['flash_lat'][:].astype(np.float64)
        lon = f['flash_lon'][:].astype(np.float64)
        off = scaled('flash_time_offset_of_first_event')
        en = scaled('flash_energy')
        units = f['flash_time_offset_of_first_event'].attrs['units']
        units = units.decode() if isinstance(units, bytes) else str(units)
    base = calendar.timegm(time.strptime(units.replace('seconds since ', '')[:19], '%Y-%m-%d %H:%M:%S'))
    return lat, lon, off, en, base


def run_lightning(poster, state, now_s=None):
    now_s = now_s or time.time()
    seen = state.setdefault('glm_seen', [])
    seen_set = set(seen)
    new = []
    for bucket, sat in GLM_SATS:
        for back in (1, 0):
            t = time.gmtime(now_s - back * 3600)
            prefix = 'GLM-L2-LCFA/%d/%03d/%02d/' % (t.tm_year, t.tm_yday, t.tm_hour)
            try:
                rows = s3_keys(bucket, prefix)
            except Exception as e:  # one satellite down must not stop the other
                log.warning('glm list %s: %s', bucket, e)
                continue
            for r in rows:
                k = r['key']
                st = wxlib.goes_start_epoch(k)
                if k in seen_set or st is None or now_s - st > 16 * 60:
                    continue
                try:
                    lat, lon, off, en, base = decode_glm(http_get('https://%s.s3.amazonaws.com/%s' % (bucket, k)))
                except Exception as e:
                    log.warning('glm %s: %s', k, e)
                    continue
                new.extend(wxlib.glm_flashes(lat, lon, off, base, en, sat))
                seen.append(k)
                seen_set.add(k)
    del seen[:-400]
    state['glm'] = wxlib.merge_flashes(state.get('glm'), new, int(now_s * 1000))
    base_ms = int(now_s * 1000)
    # compact for the wire: [lat, lon, seconds before `updated`, energy fJ, satellite 19|18]
    compact = [[round(f[0], 3), round(f[1], 3), max(0, (base_ms - f[2]) // 1000), f[3], int(f[4][1:])] for f in state['glm']]
    poster.post('lightning', {'id': 'lightning', 'updated': int(now_s), 'windowMin': 15,
                              'flashes': compact, 'source': 'NOAA GOES-19/18 GLM'})
    log.info('lightning: +%d, %d in window', len(new), len(state['glm']))
    return len(new)


# ── GOES band 13 imagery ────────────────────────────────────────────────────
SAT_JOBS = [
    # layer id, bucket, product prefix, file match, output res (deg), frames kept
    ('goes19-conus', 'noaa-goes19', 'ABI-L2-CMIPC', 'M6C13_G19', 0.04, 12),
    ('goes18-conus', 'noaa-goes18', 'ABI-L2-CMIPC', 'M6C13_G18', 0.04, 12),
    ('goes19-meso1', 'noaa-goes19', 'ABI-L2-CMIPM', 'CMIPM1-M6C13_G19', 0.02, 30),
    ('goes19-meso2', 'noaa-goes19', 'ABI-L2-CMIPM', 'CMIPM2-M6C13_G19', 0.02, 30),
]


def decode_cmi(raw, res):
    import io
    import h5py
    with h5py.File(io.BytesIO(raw), 'r') as f:
        cmi = f['CMI']
        q = cmi[:].view(np.uint16)
        fill = int(cmi.attrs['_FillValue'][0]) & 0xffff
        bt = q.astype(np.float32) * float(cmi.attrs['scale_factor'][0]) + float(cmi.attrs['add_offset'][0])
        bt[q == fill] = np.nan
        xs = f['x'][:] * float(f['x'].attrs['scale_factor'][0]) + float(f['x'].attrs['add_offset'][0])
        ys = f['y'][:] * float(f['y'].attrs['scale_factor'][0]) + float(f['y'].attrs['add_offset'][0])
        p = f['goes_imager_projection'].attrs
        lon0 = float(p['longitude_of_projection_origin'][0])
        h = float(p['perspective_point_height'][0]) + float(p['semi_major_axis'][0])
        req, rpol = float(p['semi_major_axis'][0]), float(p['semi_minor_axis'][0])
        ext = f['geospatial_lat_lon_extent'].attrs
        w, e = float(ext['geospatial_westbound_longitude'][0]), float(ext['geospatial_eastbound_longitude'][0])
        s, n = float(ext['geospatial_southbound_latitude'][0]), float(ext['geospatial_northbound_latitude'][0])
    if e < w:          # crosses the antimeridian (GOES-18 PACUS): keep the part east of it
        w = -180.0
    w, s = np.floor(w / res) * res, np.floor(s / res) * res
    e, n = np.ceil(e / res) * res, np.ceil(n / res) * res
    lat, lon = out_grid(w, s, e, n, res)
    x, y, vis = goes_latlon_to_xy_np(lat, lon, lon0, h, req, rpol)
    col = np.rint((x - xs[0]) / (xs[1] - xs[0])).astype(np.int64)
    row = np.rint((y - ys[0]) / (ys[1] - ys[0])).astype(np.int64)
    ok = vis & (col >= 0) & (col < len(xs)) & (row >= 0) & (row < len(ys))
    v = np.full(lat.shape, np.nan, dtype=np.float32)
    v[ok] = bt[row[ok], col[ok]]
    k = np.clip(np.nan_to_num(v, nan=wxlib.IR_MAX_K), wxlib.IR_MIN_K, wxlib.IR_MAX_K)
    idx = (1 + np.rint((wxlib.IR_MAX_K - k) / (wxlib.IR_MAX_K - wxlib.IR_MIN_K) * (wxlib.IR_PALETTE_N - 2))).astype(np.uint8)
    idx[~np.isfinite(v)] = 0
    return idx, [float(w), float(s), float(e), float(n)]


def run_sat(poster, state, now_s=None, jobs=None):
    now_s = now_s or time.time()
    done = 0
    for layer, bucket, product, match, res, keep in (jobs or SAT_JOBS):
        rows = []
        for back in (1, 0):
            tt = time.gmtime(now_s - back * 3600)
            try:
                rows += [r for r in s3_keys(bucket, '%s/%d/%03d/%02d/' % (product, tt.tm_year, tt.tm_yday, tt.tm_hour))
                         if match in r['key']]
            except Exception as e:
                log.warning('sat list %s: %s', layer, e)
        if not rows:
            continue
        newest = max(rows, key=lambda r: wxlib.goes_start_epoch(r['key']) or 0)
        st = wxlib.goes_start_epoch(newest['key'])
        if state.get('sat_last_' + layer) == newest['key'] or st is None:
            continue
        try:
            idx, bounds = decode_cmi(http_get('https://%s.s3.amazonaws.com/%s' % (bucket, newest['key'])), res)
        except Exception as e:
            log.warning('sat %s: %s', newest['key'], e)
            continue
        fid = wxlib.frame_id(layer, st)
        poster.post('frame', {'layer': layer, 'id': fid, 'valid': int(st), 'bounds': bounds}, png_from_index(idx, wxlib.ir_palette()))
        frames = [f for f in state.get('sat_frames_' + layer, []) if f['id'] != fid] + [{'id': fid, 'valid': int(st), 'bounds': bounds}]
        frames = sorted(frames, key=lambda f: f['valid'])[-keep:]
        state['sat_frames_' + layer] = frames
        state['sat_last_' + layer] = newest['key']
        poster.post('manifest', {'layer': layer, 'id': 'manifest-' + layer, 'updated': int(now_s), 'frames': frames,
                                 'band': 13, 'source': 'NOAA GOES-%s ABI band 13 (10.3 um clean IR)' % layer[4:6]})
        done += 1
    return done


# ── GFS 10 m wind ───────────────────────────────────────────────────────────
GFS_BUCKET = 'noaa-gfs-bdp-pds'


def run_wind(poster, state, now_s=None):
    now_s = now_s or time.time()
    for back in range(0, 4):
        t = time.gmtime(now_s - back * 6 * 3600)   # newest run first; a run lands ~3.5 h after its hour
        day, hh = time.strftime('%Y%m%d', t), '%02d' % (t.tm_hour // 6 * 6)
        run_id = day + hh
        if state.get('wind_run') == run_id:
            return 0
        url = 'https://%s.s3.amazonaws.com/gfs.%s/%s/atmos/gfs.t%sz.pgrb2.0p25.f000' % (GFS_BUCKET, day, hh, hh)
        try:
            idx = wxlib.parse_idx(http_get(url + '.idx').decode('utf-8'))
        except urllib.error.HTTPError:
            continue
        u = wxlib.pick(idx, 'UGRD', '10 m above ground')
        v = wxlib.pick(idx, 'VGRD', '10 m above ground')
        if not u or not v or u[0]['end'] is None or v[0]['end'] is None:
            continue
        uv = []
        for rec in (u[0], v[0]):
            vals, _g, meta = decode_grib(http_get(url, rng=(rec['start'], rec['end'])))
            uv.append(vals.reshape(meta['Nj'], meta['Ni'])[::4, ::4])   # 0.25 -> 1 degree
        ny, nx = uv[0].shape
        poster.post('wind', {'id': 'wind', 'run': run_id, 'updated': int(now_s), 'la1': 90, 'lo1': 0, 'dx': 1, 'dy': 1,
                             'nx': int(nx), 'ny': int(ny),
                             'u': [int(round(float(x) * 10)) for x in uv[0].ravel()],
                             'v': [int(round(float(x) * 10)) for x in uv[1].ravel()],
                             'scale': 0.1, 'source': 'NOAA GFS 10 m wind'})
        state['wind_run'] = run_id
        log.info('wind: run %s', run_id)
        return 1
    return 0


# ── main loop ───────────────────────────────────────────────────────────────
JOBS = {'future': (run_future, 600), 'lightning': (run_lightning, 60), 'sat': (run_sat, 60), 'wind': (run_wind, 1800)}


def main(argv=None):
    ap = argparse.ArgumentParser(description='BDOC weather worker')
    ap.add_argument('--once', choices=sorted(JOBS), help='run one job once and exit')
    ap.add_argument('--dry-run', metavar='DIR', help='write what would be posted to DIR instead')
    ap.add_argument('--only', default=','.join(sorted(JOBS)), help='comma list of jobs for the loop')
    a = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(levelname)s %(message)s')
    key = os.environ.get('WIRE_INGEST_KEY', '')
    if not a.dry_run and not key:
        ap.error('WIRE_INGEST_KEY is not set (or use --dry-run DIR)')
    poster = Poster(INGEST_URL, key, a.dry_run)
    state = {}
    if a.once:
        JOBS[a.once][0](poster, state)
        return 0
    jobs = [j for j in a.only.split(',') if j in JOBS]
    nxt = {j: 0 for j in jobs}
    while True:
        now = time.time()
        for j in jobs:
            if now >= nxt[j]:
                try:
                    JOBS[j][0](poster, state, now)
                except Exception as e:
                    log.exception('%s failed: %s', j, e)
                nxt[j] = now + JOBS[j][1]
        time.sleep(5)


if __name__ == '__main__':
    sys.exit(main())
