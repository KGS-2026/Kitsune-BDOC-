"""Tests for wxlib (stdlib only, run in CI by tests/release-p221.test.js):
    python3 -I -m unittest discover -s tools/wx -p 'test_*.py'
With numpy/h5py/eccodes installed and WX_SAMPLES=/dir holding refc.grib2, glm.nc and
cmipc13.nc (real files from the NOAA buckets), the worker's array code is checked on them too.
"""
import math
import os
import struct
import sys
import unittest
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import wxlib  # noqa: E402

LISTING = b'''<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>noaa-goes19</Name>
<Contents><Key>GLM-L2-LCFA/2026/332/21/OR_GLM-L2-LCFA_G19_s20263322141000_e20263322141200_c20263322141223.nc</Key>
<LastModified>2026-11-28T21:41:23.000Z</LastModified><Size>401562</Size></Contents>
<Contents><LastModified>2026-11-28T21:41:43.000Z</LastModified><Size>399000</Size>
<Key>GLM-L2-LCFA/2026/332/21/OR_GLM-L2-LCFA_G19_s20263322141200_e20263322141400_c20263322141420.nc</Key></Contents>
<IsTruncated>true</IsTruncated><NextContinuationToken>abc/def=</NextContinuationToken></ListBucketResult>'''

IDX = '''1:0:d=2026112820:REFC:entire atmosphere:75 min fcst:
2:340542:d=2026112820:RETOP:cloud top:75 min fcst:
3:428281:d=2026112820:VIS:surface:75 min fcst:
50:57938888:d=2026112820:REFC:entire atmosphere:90 min fcst:
51:58279430:d=2026112820:RETOP:cloud top:90 min fcst:
585:417592585:d=2026112812:UGRD:10 m above ground:anl:
586:418555057:d=2026112812:VGRD:10 m above ground:anl:
'''


def read_png(data):
    """Tiny PNG reader for the palette PNGs we write: -> (w, h, rows, plte, trns)."""
    assert data[:8] == b'\x89PNG\r\n\x1a\n'
    pos, chunks = 8, {}
    idat = b''
    while pos < len(data):
        n = struct.unpack('>I', data[pos:pos + 4])[0]
        kind = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + n]
        crc = struct.unpack('>I', data[pos + 8 + n:pos + 12 + n])[0]
        assert crc == zlib.crc32(kind + body) & 0xffffffff, kind
        if kind == b'IDAT':
            idat += body
        else:
            chunks[kind] = body
        pos += 12 + n
    w, h, depth, ctype = struct.unpack('>IIBB', chunks[b'IHDR'][:10])
    assert depth == 8 and ctype == 3
    raw = zlib.decompress(idat)
    rows = [raw[r * (w + 1) + 1:(r + 1) * (w + 1)] for r in range(h)]
    return w, h, rows, chunks[b'PLTE'], chunks[b'tRNS']


class S3AndIdx(unittest.TestCase):
    def test_listing_any_element_order_and_token(self):
        rows, tok = wxlib.parse_s3_listing(LISTING)
        self.assertEqual(len(rows), 2)
        self.assertTrue(rows[1]['key'].endswith('c20263322141420.nc'))
        self.assertEqual(rows[0]['size'], 401562)
        self.assertEqual(tok, 'abc/def=')

    def test_list_url_quotes_token(self):
        u = wxlib.s3_list_url('noaa-goes19', 'GLM-L2-LCFA/2026/332/21/', 'abc/def=')
        self.assertTrue(u.startswith('https://noaa-goes19.s3.amazonaws.com/?list-type=2&prefix=GLM-L2-LCFA/2026/332/21/'))
        self.assertIn('continuation-token=abc%2Fdef%3D', u)

    def test_idx_ranges_are_inclusive(self):
        rows = wxlib.parse_idx(IDX, total_size=420000000)
        refc = wxlib.pick(rows, 'REFC')
        self.assertEqual([(r['start'], r['end']) for r in refc], [(0, 340541), (57938888, 58279429)])
        self.assertEqual(wxlib.fcst_minutes(refc[1]['fcst']), 90)
        u = wxlib.pick(rows, 'UGRD', '10 m above ground')[0]
        self.assertEqual(u['end'], 418555056)
        self.assertEqual(rows[-1]['end'], 419999999)
        self.assertIsNone(wxlib.parse_idx(IDX)[-1]['end'])

    def test_forecast_labels(self):
        self.assertEqual(wxlib.fcst_minutes('anl'), 0)
        self.assertEqual(wxlib.fcst_minutes('2 hour fcst'), 120)
        self.assertEqual(wxlib.fcst_minutes('105 min fcst'), 105)
        self.assertIsNone(wxlib.fcst_minutes('0-1 hour acc fcst ave'))


class Colours(unittest.TestCase):
    def test_dbz_bins(self):
        self.assertEqual(wxlib.dbz_index(float('nan')), 0)
        self.assertEqual(wxlib.dbz_index(-10), 0)
        self.assertEqual(wxlib.dbz_index(4.9), 0)
        self.assertEqual(wxlib.dbz_index(5), 1)
        self.assertEqual(wxlib.dbz_index(9.99), 1)
        self.assertEqual(wxlib.dbz_index(40), 8)
        self.assertEqual(wxlib.dbz_index(90), 15)
        self.assertEqual(wxlib.dbz_index(9999), 0, 'the GRIB missing value is not a 9999 dBZ storm')
        self.assertEqual(len(wxlib.radar_palette()), 16)

    def test_rain_words(self):
        self.assertEqual(wxlib.rain_word(3), 'none')
        self.assertEqual(wxlib.rain_word(12), 'none')
        self.assertEqual(wxlib.rain_word(22), 'light')
        self.assertEqual(wxlib.rain_word(40), 'moderate')
        self.assertEqual(wxlib.rain_word(50), 'heavy')
        self.assertEqual(wxlib.rain_word(60), 'severe')

    def test_ir_index_cold_is_higher(self):
        self.assertEqual(wxlib.ir_index(float('nan')), 0)
        warm, cold = wxlib.ir_index(300), wxlib.ir_index(200)
        self.assertGreater(cold, warm)
        self.assertEqual(wxlib.ir_index(400), wxlib.ir_index(wxlib.IR_MAX_K))
        pal = wxlib.ir_palette()
        self.assertEqual(len(pal), wxlib.IR_PALETTE_N)
        self.assertEqual(pal[wxlib.ir_index(305)][3], 0, 'warm clear ground is see-through')
        self.assertGreater(pal[wxlib.ir_index(210)][3], 200, 'a -63 C storm top is solid')


class Png(unittest.TestCase):
    def test_roundtrip(self):
        pal = wxlib.radar_palette()
        rows = [bytes([0, 1, 2, 15]), bytes([8, 8, 0, 3])]
        w, h, back, plte, trns = read_png(wxlib.png_palette(4, 2, rows, pal))
        self.assertEqual((w, h), (4, 2))
        self.assertEqual(back, rows)
        self.assertEqual(len(plte), 16 * 3)
        self.assertEqual(trns[0], 0)

    def test_bad_shapes(self):
        with self.assertRaises(ValueError):
            wxlib.png_palette(3, 1, [b'\x00\x00'], [(0, 0, 0, 0)])
        with self.assertRaises(ValueError):
            wxlib.png_palette(1, 2, [b'\x00'], [(0, 0, 0, 0)])


class Projections(unittest.TestCase):
    def test_goes_pug_worked_example(self):
        # GOES-R PUG vol. 3 worked example (GOES-East at -75): x=-0.024052, y=0.095340
        lat, lon = wxlib.goes_xy_to_latlon(-0.024052, 0.095340, -75.0)
        self.assertAlmostEqual(lat, 33.846162, places=5)
        self.assertAlmostEqual(lon, -84.690932, places=5)
        x, y = wxlib.goes_latlon_to_xy(33.846162, -84.690932, -75.0)
        self.assertAlmostEqual(x, -0.024052, places=6)
        self.assertAlmostEqual(y, 0.095340, places=6)

    def test_goes_limb(self):
        self.assertEqual(wxlib.goes_xy_to_latlon(0, 0, -137.0), (0.0, -137.0))
        self.assertIsNone(wxlib.goes_latlon_to_xy(0, 45, -75.0), 'the far side of the Earth')
        self.assertIsNone(wxlib.goes_xy_to_latlon(0.16, 0.0, -75.0), 'past the limb is space')

    def test_lcc_hrrr_corners(self):
        # HRRR CONUS grid as ecCodes reports it (checked on the 2026-11-28 20z run)
        k = wxlib.lcc_setup(38.5, 38.5, 38.5, 262.5, 21.138123, 237.280472)
        i, j = wxlib.lcc_forward(k, 21.138123, 237.280472, 3000, 3000)
        self.assertAlmostEqual(i, 0, places=6)
        self.assertAlmostEqual(j, 0, places=6)
        # last point of the grid, from ecCodes' own latitudes/longitudes arrays
        i, j = wxlib.lcc_forward(k, 47.84219502248866, 299.0828072281622, 3000, 3000)
        self.assertAlmostEqual(i, 1798, delta=0.05)
        self.assertAlmostEqual(j, 1058, delta=0.05)
        i, j = wxlib.lcc_forward(k, 38.5, 262.5 - 360, 3000, 3000)
        self.assertGreater(i, 800)
        self.assertLess(i, 1000, 'the centre meridian sits mid-grid whichever way longitude is written')


class Lightning(unittest.TestCase):
    T = 1795902060.0   # 2026-11-28 21:41:00 UTC

    def test_flashes_from_arrays(self):
        f = wxlib.glm_flashes([33.1, float('nan'), 95.0, -12.16], [-84.2, 1.0, 0.0, -54.7],
                              [1.5, 2.0, 3.0, 4.33], self.T, [3.0e-14, 1e-15, 1e-15, float('nan')], 'G19')
        self.assertEqual(len(f), 2, 'NaN and out-of-range positions dropped')
        self.assertEqual(f[0], [33.1, -84.2, int(self.T * 1000) + 1500, 30, 'G19'])
        self.assertEqual(f[1][3], 0)

    def test_window_and_cross_satellite_dedupe(self):
        now = int(self.T * 1000) + 60000
        a = [[33.10, -84.20, now - 1000, 30, 'G19']]
        b = [[33.11, -84.21, now - 900, 28, 'G18'],      # same flash from GOES-18: dropped
             [33.10, -84.20, now - 30000, 10, 'G19'],    # same place, 29 s later: kept
             [40.00, -100.0, now - 16 * 60000, 5, 'G18']]  # older than the window: dropped
        out = wxlib.merge_flashes(a, b, now)
        self.assertEqual(len(out), 2)
        self.assertEqual(out[0][2], now - 1000, 'newest first')
        later = wxlib.merge_flashes(out, [], now + 15 * 60000)
        self.assertEqual(later, [], 'everything ages out')

    def test_cap(self):
        now = 10 ** 12
        many = [[10 + i * 0.01, 20, now - i, 1, 'G19'] for i in range(50)]
        self.assertEqual(len(wxlib.merge_flashes([], many, now, cap=10)), 10)


class Names(unittest.TestCase):
    def test_goes_start_epoch(self):
        k = 'GLM-L2-LCFA/2026/332/21/OR_GLM-L2-LCFA_G19_s20263322141000_e20263322141200_c20263322141223.nc'
        self.assertEqual(wxlib.goes_start_epoch(k), 1795902060.0)
        k2 = 'ABI-L2-CMIPC/2026/332/21/OR_ABI-L2-CMIPC-M6C13_G19_s20263322136176_e20263322138560_c20263322139034.nc'
        self.assertAlmostEqual(wxlib.goes_start_epoch(k2), 1795901777.6, places=3)
        self.assertIsNone(wxlib.goes_start_epoch('nope.nc'))

    def test_frame_id_and_envelope(self):
        self.assertEqual(wxlib.frame_id('future', 1795902300), 'future-20261128T2145Z')
        raw = wxlib.envelope('frame', {'id': 'x'}, b'\x89PNG')
        self.assertIn(b'"png":"iVBORw=="', raw)
        with self.assertRaises(ValueError):
            wxlib.envelope('frame', {'id': 'x'}, b'\0' * 5_000_000)


@unittest.skipUnless(os.environ.get('WX_SAMPLES'), 'set WX_SAMPLES to a folder of real NOAA files')
class RealFiles(unittest.TestCase):
    """Array code on real files. Needs numpy, h5py and eccodes."""

    @classmethod
    def setUpClass(cls):
        import wx_worker  # noqa: F401
        cls.w = wx_worker
        cls.d = os.environ['WX_SAMPLES']

    def test_hrrr_refc_resample(self):
        import numpy as np
        raw = open(os.path.join(self.d, 'refc.grib2'), 'rb').read()
        vals, grid, meta = self.w.decode_grib(raw)
        self.assertEqual((meta['Ni'], meta['Nj']), (1799, 1059))
        r = self.w.LccResampler(grid)
        # vectorised and scalar projections agree
        fi, fj = self.w.lcc_forward_np(r.k, np.array([30.0, 45.0]), np.array([-95.0, -75.0]), 3000, 3000)
        si, sj = wxlib.lcc_forward(r.k, 45.0, -75.0, 3000, 3000)
        self.assertAlmostEqual(float(fi[1]), si, places=6)
        self.assertAlmostEqual(float(fj[1]), sj, places=6)
        png = r.index_png(vals)
        w, h, rows, _p, _t = read_png(png)
        self.assertEqual((w, h), (2440, 1053))
        painted = sum(1 for row in rows for b in row if b)
        self.assertGreater(painted, 1000)
        # every 997th painted pixel: its palette index is the dBZ bin of the nearest model cell
        checked = 0
        w0, _s0, _e0, n0 = self.w.HRRR_BOUNDS
        res = self.w.HRRR_RES
        for row_i, row in enumerate(rows):
            for col_i, b in enumerate(row):
                if b and (row_i * w + col_i) % 997 == 0:
                    lat = n0 - (row_i + 0.5) * res
                    lon = w0 + (col_i + 0.5) * res
                    gi, gj = wxlib.lcc_forward(r.k, lat, lon, 3000, 3000)
                    v = float(vals[int(round(gj)) * 1799 + int(round(gi))])
                    self.assertEqual(wxlib.dbz_index(v), b, (lat, lon, v))
                    checked += 1
        self.assertGreater(checked, 5)

    def test_glm_decode(self):
        raw = open(os.path.join(self.d, 'glm.nc'), 'rb').read()
        lat, lon, off, en, base = self.w.decode_glm(raw)
        self.assertGreater(len(lat), 0)
        self.assertTrue(all(-5.1 <= o <= 25 for o in off))
        self.assertGreater(base, 1.7e9)
        fl = wxlib.glm_flashes(lat, lon, off, base, en, 'G19')
        self.assertEqual(len(fl), len(lat))

    def test_cmi_decode(self):
        raw = open(os.path.join(self.d, 'cmipc13.nc'), 'rb').read()
        idx, bounds = self.w.decode_cmi(raw, 0.04)
        self.assertLess(bounds[0], -110)
        self.assertGreater(bounds[2], -60)
        self.assertGreater(int((idx > 0).sum()), 500000)
        x, y, vis = self.w.goes_latlon_to_xy_np(33.846162, -84.690932, -75.0)
        self.assertTrue(bool(vis))
        self.assertAlmostEqual(float(x), -0.024052, places=6)
        self.assertTrue(math.isfinite(float(y)))


if __name__ == '__main__':
    unittest.main()
