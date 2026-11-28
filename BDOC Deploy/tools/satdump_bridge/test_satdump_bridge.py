"""Tests for the SatDump bridge (stdlib only, run in CI by tests/release-p222.test.js):
    python3 -I -m unittest discover -s tools/satdump_bridge -p 'test_*.py'
A throwaway NATS server on 127.0.0.1 checks the wire protocol; no SatDump needed.
"""
import argparse
import base64
import hashlib
import json
import os
import socket
import struct
import sys
import tempfile
import threading
import time
import unittest
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import satdump_bridge as sb  # noqa: E402


def tiny_png(w=4, h=3):
    def chunk(t, d):
        return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    raw = b''.join(b'\x00' + b'\x80' * w for _ in range(h))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 0, 0, 0, 0)) +
            chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b''))


class FakeNats(threading.Thread):
    """Speaks the server half: INFO, then reads CONNECT / PUB / PING and answers PONG.
    reject_pub=True answers the first PUB with -ERR, like a permissions violation."""

    def __init__(self, max_payload=1048576, reject_pub=False, auth_token=None):
        super().__init__(daemon=True)
        self.srv = socket.socket()
        self.srv.bind(('127.0.0.1', 0))
        self.srv.listen(4)
        self.port = self.srv.getsockname()[1]
        self.max_payload, self.reject_pub, self.auth_token = max_payload, reject_pub, auth_token
        self.connects, self.pubs = [], []

    def run(self):
        while True:
            try:
                c, _ = self.srv.accept()
            except OSError:
                return
            threading.Thread(target=self.serve, args=(c,), daemon=True).start()

    def serve(self, c):
        info = {'server_id': 'test', 'version': '2.10.0', 'proto': 1, 'max_payload': self.max_payload, 'auth_required': bool(self.auth_token)}
        c.sendall(('INFO %s\r\n' % json.dumps(info)).encode())
        buf = b''
        try:
            while True:
                while b'\r\n' not in buf:
                    d = c.recv(65536)
                    if not d:
                        return
                    buf += d
                line, buf = buf.split(b'\r\n', 1)
                if line.startswith(b'CONNECT '):
                    opts = json.loads(line[8:])
                    self.connects.append(opts)
                    if self.auth_token and opts.get('auth_token') != self.auth_token:
                        c.sendall(b"-ERR 'Authorization Violation'\r\n")
                        return
                elif line == b'PING':
                    c.sendall(b'PONG\r\n')
                elif line.startswith(b'PUB '):
                    _, subj, n = line.split(b' ')
                    n = int(n)
                    while len(buf) < n + 2:
                        buf += c.recv(65536)
                    payload, buf = buf[:n], buf[n + 2:]
                    if self.reject_pub:
                        self.reject_pub = False
                        c.sendall(b"-ERR 'Permissions Violation for Publish to %s'\r\n" % subj)
                        continue
                    self.pubs.append((subj.decode(), payload))
        finally:
            c.close()

    def stop(self):
        self.srv.close()


def args_for(root, **kw):
    a = argparse.Namespace(root=root, station='atl01', nats=None, https_url=None, state=os.path.join(root, '.state.json'),
                           settle=5.0, interval=1.0, max_payload=0, dry_run=None, once=False, verbose=False)
    for k, v in kw.items():
        setattr(a, k, v)
    return a


def put(root, rel, data, age=60):
    p = os.path.join(root, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'wb') as f:
        f.write(data)
    t = time.time() - age
    os.utime(p, (t, t))
    return p


class NamingTests(unittest.TestCase):
    def test_subject_is_safe(self):
        self.assertEqual(sb.subject('ATL 01', 'goes19.fd.13'), 'bdoc.sat.atl-01.goes19-fd-13')
        self.assertEqual(sb.subject('', '*>'), 'bdoc.sat.station.image')     # no wildcards, no empty tokens
        self.assertNotIn('.', sb.token('a.b.c'))
        self.assertLessEqual(len(sb.token('x' * 200)), 40)

    def test_classify(self):
        self.assertEqual(sb.classify('2026-11-28_goes_hrit/IMAGES/GOES-19/Full Disk/2026-11-28_21-40-00/abi_ch13.png'), ('goes19', 'goes19-fd-13'))
        self.assertEqual(sb.classify('pass/MSU-MR/msu_mr_rgb_221.png', 'METEOR-M2-4')[0], 'meteor-m2-4')
        self.assertEqual(sb.classify('x/Meso 1/C02.png'), (None, 'sat-m1-2'))   # satellite unknown: said so, not guessed
        self.assertEqual(sb.classify('x/metop-b/avhrr_3.png')[0], 'metop-b')
        # a 'c' inside a word is not a channel
        self.assertEqual(sb.classify('x/abc12.png')[1], 'sat-abc12')

    def test_png_size(self):
        self.assertEqual(sb.png_size(tiny_png(640, 480)[:24]), (640, 480))
        self.assertIsNone(sb.png_size(b'GIF89a' + b'\x00' * 20))


class ScanTests(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp()

    def test_settles_before_sending(self):
        put(self.root, 'a/old.png', tiny_png(), age=60)
        put(self.root, 'a/fresh.png', tiny_png(), age=1)
        put(self.root, 'a/notes.txt', b'x', age=60)
        st = sb.State(None)
        self.assertEqual(sb.scan(self.root, st, 5), [])                  # first look only records sizes
        ready = [r[0] for r in sb.scan(self.root, st, 5)]
        self.assertEqual(ready, [os.path.join('a', 'old.png')])          # fresh one is still settling, txt ignored
        ready = [r[0] for r in sb.scan(self.root, st, 5, now=time.time() + 10)]
        self.assertIn(os.path.join('a', 'fresh.png'), ready)

    def test_growing_file_waits(self):
        p = put(self.root, 'g.png', tiny_png(), age=60)
        st = sb.State(None)
        sb.scan(self.root, st, 5)
        with open(p, 'ab') as f:
            f.write(b'more')
        os.utime(p, (time.time() - 60, time.time() - 60))
        self.assertEqual(sb.scan(self.root, st, 5), [])                  # size changed since last look
        self.assertEqual(len(sb.scan(self.root, st, 5)), 1)

    def test_dataset_satellite_applies_to_its_folder(self):
        put(self.root, 'pass1/dataset.json', json.dumps({'satellite': 'METOP-C', 'timestamp': 1, 'products': ['AVHRR']}).encode())
        put(self.root, 'pass1/AVHRR/avhrr_4.png', tiny_png())
        sats = sb.dataset_satellites(self.root)
        self.assertEqual(sats, {'pass1': 'METOP-C'})
        st = os.stat(os.path.join(self.root, 'pass1/AVHRR/avhrr_4.png'))
        product, env = sb.envelope('atl01', os.path.join('pass1', 'AVHRR', 'avhrr_4.png'), tiny_png(), st, sats, 1 << 20)
        self.assertEqual(env['satellite'], 'metop-c')
        self.assertEqual(product, 'metop-c-avhrr-4')


class EnvelopeTests(unittest.TestCase):
    def test_inline_when_it_fits_metadata_when_not(self):
        root = tempfile.mkdtemp()
        data = tiny_png(10, 10)
        st = os.stat(put(root, 'p.png', data))
        _, env = sb.envelope('s', 'p.png', data, st, {}, 1 << 20)
        self.assertTrue(env['inline'])
        self.assertEqual(base64.b64decode(env['image']), data)
        self.assertEqual(env['sha256'], hashlib.sha256(data).hexdigest())
        self.assertEqual((env['width'], env['height']), (10, 10))
        _, env2 = sb.envelope('s', 'p.png', data, st, {}, 100)
        self.assertFalse(env2['inline'])
        self.assertNotIn('image', env2)


class NatsTests(unittest.TestCase):
    def test_connect_and_publish(self):
        srv = FakeNats(auth_token='t0k')
        srv.start()
        try:
            nc = sb.Nats('nats://127.0.0.1:%d' % srv.port, auth_token='t0k').connect()
            nc.publish('bdoc.sat.atl01.test', b'{"v":1}')
            nc.close()
            self.assertEqual(srv.connects[0]['auth_token'], 't0k')
            self.assertFalse(srv.connects[0]['verbose'])
            self.assertEqual(srv.pubs, [('bdoc.sat.atl01.test', b'{"v":1}')])
        finally:
            srv.stop()

    def test_bad_auth_and_rejected_publish_raise(self):
        srv = FakeNats(auth_token='right', reject_pub=False)
        srv.start()
        try:
            with self.assertRaises(ConnectionError):
                sb.Nats('127.0.0.1:%d' % srv.port, auth_token='wrong').connect()
        finally:
            srv.stop()
        srv = FakeNats(reject_pub=True)
        srv.start()
        try:
            nc = sb.Nats('127.0.0.1:%d' % srv.port).connect()
            with self.assertRaises(ConnectionError):
                nc.publish('bdoc.sat.atl01.x', b'1')
            nc.close()
        finally:
            srv.stop()

    def test_payload_over_server_limit_refused_locally(self):
        srv = FakeNats(max_payload=64)
        srv.start()
        try:
            nc = sb.Nats('127.0.0.1:%d' % srv.port).connect()
            self.assertEqual(nc.max_payload, 64)
            with self.assertRaises(ValueError):
                nc.publish('bdoc.sat.a.b', b'x' * 65)
            nc.close()
        finally:
            srv.stop()

    def test_only_nats_or_tls_urls(self):
        with self.assertRaises(ValueError):
            sb.Nats('http://example.org:4222')


class BridgeTests(unittest.TestCase):
    def test_end_to_end_once_and_no_resend_after_restart(self):
        root = tempfile.mkdtemp()
        put(root, 'live/GOES-19/Full Disk/abi_ch13.png', tiny_png(20, 20))
        srv = FakeNats()
        srv.start()
        try:
            a = args_for(root, nats='127.0.0.1:%d' % srv.port)
            b = sb.Bridge(a, env={})
            self.assertEqual(b.tick(), 0)                                   # settling
            self.assertEqual(b.tick(), 1)
            b.drop()
            self.assertEqual(len(srv.pubs), 1)
            subj, payload = srv.pubs[0]
            self.assertEqual(subj, 'bdoc.sat.atl01.goes19-fd-13')
            env = json.loads(payload)
            self.assertTrue(env['inline'])
            self.assertEqual(env['source'], 'SatDump (separate process)')
            # a new process with the same state file sends nothing again
            b2 = sb.Bridge(args_for(root, nats='127.0.0.1:%d' % srv.port), env={})
            b2.tick()
            self.assertEqual(b2.tick(), 0)
            b2.drop()
            self.assertEqual(len(srv.pubs), 1)
        finally:
            srv.stop()

    def test_failed_publish_is_retried_next_scan(self):
        root = tempfile.mkdtemp()
        put(root, 'x/ch13.png', tiny_png())
        srv = FakeNats(reject_pub=True)
        srv.start()
        try:
            b = sb.Bridge(args_for(root, nats='127.0.0.1:%d' % srv.port), env={})
            b.tick()
            self.assertEqual(b.tick(), 0)                                   # rejected: not marked sent
            self.assertEqual(b.tick(), 1)                                   # reconnects and sends
            b.drop()
            self.assertEqual(len(srv.pubs), 1)
        finally:
            srv.stop()

    def test_dry_run_writes_envelopes(self):
        root, out = tempfile.mkdtemp(), tempfile.mkdtemp()
        put(root, 'a/b/ch02.png', tiny_png())
        b = sb.Bridge(args_for(root, dry_run=out, max_payload=1 << 20), env={})
        b.tick()
        b.tick()
        files = os.listdir(out)
        self.assertEqual(len(files), 1)
        with open(os.path.join(out, files[0])) as f:
            self.assertEqual(json.load(f)['subject'], 'bdoc.sat.atl01.sat-2')

    def test_bridge_has_no_satdump_code(self):
        # the bridge reads SatDump's output files; it must not import or embed SatDump
        with open(sb.__file__) as f:
            src = f.read().lower()
        for banned in ('import satdump', 'from satdump', 'ctypes', 'libsatdump', 'cbor'):
            self.assertNotIn(banned, src.replace('product.cbor', '').replace("satdump's internal format", ''))


if __name__ == '__main__':
    unittest.main()
