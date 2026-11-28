#!/usr/bin/env python3
"""BDOC SatDump bridge (p222) -- a ground station's finished pictures onto BDOC's NATS bus.

Runs on the host node beside an UNMODIFIED SatDump. It never imports, links or copies
SatDump code: SatDump runs as its own process and writes its usual output folder; this
script only reads the finished files it leaves there (PNG/JPEG pictures and the
dataset.json index) and publishes them. GPL FAQ (MereAggregation): "pipes, sockets and
command-line arguments are communication mechanisms normally used between two separate
programs"; reading another program's output files is further apart still, and GPLOutput
says a program's output is not covered by its licence. product.cbor (SatDump's internal
format) is deliberately left alone.

Grid-down, the same pictures still go out over the mesh through tools/skybridge.py; this
is the internet path for nodes that have one.

WHAT GOES ON THE WIRE
  subject   bdoc.sat.<station>.<product>      e.g. bdoc.sat.atl01.goes19-fd-13
  payload   JSON {v:1, station, product, satellite, name, rel, bytes, sha256, captured,
                  width, height, mime, inline, image?}
            The picture rides along base64 when it fits under the server's max_payload
            (from its INFO line, default 1 MB); bigger ones go as metadata only and, if
            --https-url is set, the file itself is POSTed there (header x-wire-key).
  auth      NATS user/password or token from the environment (BDOC_NATS_USER,
            BDOC_NATS_PASS, BDOC_NATS_TOKEN). Give each station its own NATS user that may
            only publish bdoc.sat.<station>.> (docs/GROUND_STATION.md has the server side).

USAGE
  python3 -I satdump_bridge.py --root /srv/satdump/live_output --station atl01 \\
      --nats tls://nats.example.net:4222
  python3 -I satdump_bridge.py --root ./out --station test --dry-run ./envelopes   # no network
  python3 -I satdump_bridge.py --root ./out --station test --once                  # one scan

Python 3.8+ standard library only.
"""

import argparse
import base64
import hashlib
import json
import logging
import os
import re
import socket
import ssl
import struct
import sys
import time
import urllib.parse
import urllib.request

log = logging.getLogger('satdump-bridge')

PICTURE_EXT = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg'}
SUBJECT_TOKEN = re.compile(r'[^a-z0-9-]+')
DEFAULT_MAX_PAYLOAD = 1048576
ENVELOPE_OVERHEAD = 2048          # room for the JSON around the base64 picture
MAX_FILE = 64 * 1024 * 1024       # nothing a weather pass makes is bigger; skip anything that is


def token(s, fallback='x', limit=40):
    """Anything -> one safe NATS subject token: lower case, a-z 0-9 and '-', no dots."""
    t = SUBJECT_TOKEN.sub('-', str(s or '').lower()).strip('-')[:limit].strip('-')
    return t or fallback


def subject(station, product):
    return 'bdoc.sat.%s.%s' % (token(station, 'station'), token(product, 'image'))


def png_size(head):
    """(width, height) from the first 24 bytes of a PNG, else None."""
    if len(head) >= 24 and head[:8] == b'\x89PNG\r\n\x1a\n' and head[12:16] == b'IHDR':
        return struct.unpack('>II', head[16:24])
    return None


SAT_HINTS = [
    (re.compile(r'goes[ _-]?19|\bg19\b', re.I), 'goes19'),
    (re.compile(r'goes[ _-]?18|\bg18\b', re.I), 'goes18'),
    (re.compile(r'goes[ _-]?16|\bg16\b', re.I), 'goes16'),
    (re.compile(r'meteor[ _-]?m[ _-]?2[ _-]?4|m2-4', re.I), 'meteor-m2-4'),
    (re.compile(r'meteor[ _-]?m[ _-]?2[ _-]?3|m2-3', re.I), 'meteor-m2-3'),
    (re.compile(r'meteor', re.I), 'meteor'),
    (re.compile(r'metop[ _-]?([bc])', re.I), None),
    (re.compile(r'fengyun|\bfy-?3', re.I), 'fengyun3'),
    (re.compile(r'elektro', re.I), 'elektro-l'),
    (re.compile(r'gk-?2a', re.I), 'gk2a'),
]
SECTOR_HINTS = [(re.compile(r'full[ _-]?disk|\bfd\b', re.I), 'fd'), (re.compile(r'meso(scale)?[ _-]?1|\bm1\b', re.I), 'm1'),
                (re.compile(r'meso(scale)?[ _-]?2|\bm2\b', re.I), 'm2'), (re.compile(r'conus|\bcon\b', re.I), 'conus')]
CHANNEL = re.compile(r'(?<![a-z])(?:ch(?:annel)?|band|c)[ _-]?(\d{1,2})(?!\d)', re.I)


def classify(rel, dataset_sat=None):
    """Path of a picture inside the SatDump output -> (satellite, product slug).
    Works from folder and file names only, so it keeps working when SatDump renames things."""
    text = rel.replace(os.sep, '/')
    sat = None
    if dataset_sat:
        sat = token(dataset_sat)
    else:
        for rx, name in SAT_HINTS:
            m = rx.search(text)
            if m:
                sat = name or ('metop-' + m.group(1).lower())
                break
    sector = next((v for rx, v in SECTOR_HINTS if rx.search(text)), None)
    m = CHANNEL.search(os.path.basename(text))
    ch = (m.group(1).lstrip('0') or '0') if m else None
    stem = token(os.path.splitext(os.path.basename(text))[0], 'image', 24)
    parts = [sat or 'sat']
    if sector:
        parts.append(sector)
    parts.append(ch if ch else stem)
    return sat, token('-'.join(parts), 'image', 60)


class State:
    """Which files were already sent, keyed by relative path -> [size, mtime, sha256]."""

    def __init__(self, path):
        self.path = path
        self.sent = {}
        self.seen = {}            # rel -> (size, mtime) at the previous scan, for settling
        if path and os.path.exists(path):
            try:
                with open(path) as f:
                    self.sent = json.load(f).get('sent', {})
            except (OSError, ValueError):
                log.warning('state file unreadable, starting fresh')

    def done(self, rel, st):
        e = self.sent.get(rel)
        return bool(e) and e[0] == st.st_size and abs(e[1] - st.st_mtime) < 0.001

    def mark(self, rel, st, digest):
        self.sent[rel] = [st.st_size, st.st_mtime, digest]
        if len(self.sent) > 20000:                        # forget the oldest
            for k in sorted(self.sent, key=lambda k: self.sent[k][1])[:5000]:
                del self.sent[k]

    def save(self):
        if not self.path:
            return
        tmp = self.path + '.tmp'
        with open(tmp, 'w') as f:
            json.dump({'sent': self.sent}, f)
        os.replace(tmp, self.path)


def dataset_satellites(root):
    """dataset.json files under root -> {folder: satellite name}. Paths in a dataset are
    relative to the file, so every picture under its folder belongs to that pass."""
    out = {}
    for dirpath, _dirs, files in os.walk(root):
        if 'dataset.json' in files:
            try:
                with open(os.path.join(dirpath, 'dataset.json')) as f:
                    d = json.load(f)
                name = d.get('satellite') if isinstance(d, dict) else None
                if isinstance(name, str) and name.strip():
                    out[os.path.relpath(dirpath, root)] = name.strip()[:40]
            except (OSError, ValueError):
                pass
    return out


def scan(root, state, settle_s, now=None):
    """-> list of (rel, abs, stat) pictures that are finished: unchanged since the last scan
    and not touched for settle_s seconds. SatDump writes a picture in one go, but a pass
    still in progress keeps adding files, so a file only counts once it has sat still."""
    now = now or time.time()
    ready, seen = [], {}
    for dirpath, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if not d.startswith('.')]
        for fn in files:
            ext = os.path.splitext(fn)[1].lower()
            if ext not in PICTURE_EXT or fn.startswith('.'):
                continue
            ap = os.path.join(dirpath, fn)
            try:
                st = os.stat(ap)
            except OSError:
                continue
            rel = os.path.relpath(ap, root)
            seen[rel] = (st.st_size, st.st_mtime)
            if st.st_size == 0 or st.st_size > MAX_FILE or state.done(rel, st):
                continue
            if now - st.st_mtime < settle_s or state.seen.get(rel) != (st.st_size, st.st_mtime):
                continue
            ready.append((rel, ap, st))
    state.seen = seen
    ready.sort(key=lambda r: r[2].st_mtime)
    return ready


def envelope(station, rel, data, st, sats_by_dir, max_payload):
    folder_sat = None
    for d, name in sats_by_dir.items():
        if d == '.' or rel.startswith(d + os.sep):
            folder_sat = name
    sat, product = classify(rel, folder_sat)
    ext = os.path.splitext(rel)[1].lower()
    wh = png_size(data[:24]) if ext == '.png' else None
    env = {
        'v': 1, 'station': token(station, 'station'), 'product': product, 'satellite': sat,
        'name': os.path.basename(rel)[:120], 'rel': rel.replace(os.sep, '/')[:300],
        'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest(),
        'captured': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(st.st_mtime)),
        'width': wh[0] if wh else None, 'height': wh[1] if wh else None,
        'mime': PICTURE_EXT[ext], 'source': 'SatDump (separate process)', 'inline': False,
    }
    if (len(data) * 4 + 2) // 3 + ENVELOPE_OVERHEAD <= max_payload:
        env['inline'] = True
        env['image'] = base64.b64encode(data).decode('ascii')
    return product, env


class Nats:
    """Just enough of the NATS client protocol to publish: INFO, CONNECT, PUB, PING/PONG.
    https://docs.nats.io/reference/reference-protocols/nats-protocol"""

    def __init__(self, url, user=None, password=None, auth_token=None, timeout=10, name='bdoc-satdump-bridge'):
        u = urllib.parse.urlparse(url if '://' in url else 'nats://' + url)
        if u.scheme not in ('nats', 'tls'):
            raise ValueError('NATS url must be nats:// or tls://')
        self.host, self.port, self.tls = u.hostname, u.port or 4222, u.scheme == 'tls'
        self.user, self.password, self.token = user, password, auth_token
        self.timeout, self.name = timeout, name
        self.sock, self.buf, self.info = None, b'', {}

    @property
    def max_payload(self):
        v = self.info.get('max_payload')
        return v if isinstance(v, int) and v > 0 else DEFAULT_MAX_PAYLOAD

    def _line(self):
        while b'\r\n' not in self.buf:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError('NATS closed the connection')
            self.buf += chunk
            if len(self.buf) > 1 << 20:
                raise ConnectionError('NATS line too long')
        line, self.buf = self.buf.split(b'\r\n', 1)
        return line.decode('utf-8', 'replace')

    def connect(self):
        raw = socket.create_connection((self.host, self.port), timeout=self.timeout)
        self.sock, self.buf = raw, b''
        line = self._line()
        if not line.startswith('INFO '):
            raise ConnectionError('not a NATS server')
        self.info = json.loads(line[5:])
        if self.tls or self.info.get('tls_required'):
            ctx = ssl.create_default_context()
            self.sock = ctx.wrap_socket(raw, server_hostname=self.host)
        opts = {'verbose': False, 'pedantic': False, 'name': self.name, 'lang': 'python-stdlib',
                'version': '1', 'protocol': 1, 'tls_required': bool(self.tls or self.info.get('tls_required'))}
        if self.token:
            opts['auth_token'] = self.token
        elif self.user:
            opts['user'], opts['pass'] = self.user, self.password or ''
        self.sock.sendall(('CONNECT %s\r\nPING\r\n' % json.dumps(opts, separators=(',', ':'))).encode())
        self._await_pong()
        return self

    def _await_pong(self):
        while True:
            line = self._line()
            if line == 'PONG':
                return
            if line == 'PING':
                self.sock.sendall(b'PONG\r\n')
            elif line.startswith('-ERR'):
                raise ConnectionError('NATS: ' + line[4:].strip(" '"))
            # +OK and INFO updates are fine to skip

    def publish(self, subj, payload):
        if len(payload) > self.max_payload:
            raise ValueError('payload over the server max_payload')
        self.sock.sendall(b'PUB ' + subj.encode() + b' ' + str(len(payload)).encode() + b'\r\n' + payload + b'\r\nPING\r\n')
        self._await_pong()        # the server read it, or told us why not

    def close(self):
        if self.sock:
            try:
                self.sock.close()
            finally:
                self.sock = None


def post_file(url, key, env, data, timeout=60):
    """HTTPS fallback for pictures too big for one NATS message."""
    meta = dict(env)
    meta.pop('image', None)
    req = urllib.request.Request(url, data=data, method='POST', headers={
        'Content-Type': env['mime'], 'x-wire-key': key or '', 'x-bdoc-meta': json.dumps(meta, separators=(',', ':')),
        'User-Agent': 'bdoc-satdump-bridge/1'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status


class Bridge:
    def __init__(self, args, env=os.environ):
        self.args = args
        self.state = State(args.state)
        self.nats = None
        self.env = env

    def _nats(self):
        if self.args.dry_run or not self.args.nats:
            return None
        if self.nats is None:
            self.nats = Nats(self.args.nats, self.env.get('BDOC_NATS_USER'), self.env.get('BDOC_NATS_PASS'),
                             self.env.get('BDOC_NATS_TOKEN')).connect()
            log.info('connected to NATS %s:%s (max_payload %d)', self.nats.host, self.nats.port, self.nats.max_payload)
        return self.nats

    def send(self, rel, ap, st, sats):
        with open(ap, 'rb') as f:
            data = f.read(MAX_FILE + 1)
        nc = self._nats()
        max_payload = nc.max_payload if nc else (self.args.max_payload or DEFAULT_MAX_PAYLOAD)
        product, env = envelope(self.args.station, rel, data, st, sats, max_payload)
        subj = subject(self.args.station, product)
        if self.args.dry_run:
            os.makedirs(self.args.dry_run, exist_ok=True)
            out = os.path.join(self.args.dry_run, '%s-%s.json' % (subj, env['sha256'][:12]))
            with open(out, 'w') as f:
                json.dump({'subject': subj, 'envelope': env}, f)
        else:
            if nc:
                try:
                    nc.publish(subj, json.dumps(env, separators=(',', ':')).encode())
                except (OSError, ConnectionError):
                    self.drop()
                    raise
            if not env['inline'] and self.args.https_url:
                post_file(self.args.https_url, self.env.get('BDOC_WIRE_KEY'), env, data)
        self.state.mark(rel, st, env['sha256'])
        log.info('%s %s (%d KB%s)', subj, env['name'], len(data) // 1024, '' if env['inline'] else ', metadata only')
        return subj, env

    def drop(self):
        if self.nats:
            self.nats.close()
        self.nats = None

    def tick(self, now=None):
        sats = dataset_satellites(self.args.root)
        sent = 0
        for rel, ap, st in scan(self.args.root, self.state, self.args.settle, now):
            try:
                self.send(rel, ap, st, sats)
                sent += 1
            except (OSError, ConnectionError, ValueError) as e:
                log.warning('%s not sent yet: %s', rel, e)
                break                 # keep order; try again next scan
        if sent:
            self.state.save()
        return sent


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    p.add_argument('--root', required=True, help="SatDump's output folder (e.g. live_output)")
    p.add_argument('--station', required=True, help='short station id, used in the NATS subject')
    p.add_argument('--nats', help='nats://host:4222 or tls://host:4222')
    p.add_argument('--https-url', help='where pictures too big for NATS are POSTed (optional)')
    p.add_argument('--state', default=os.path.join(os.environ.get('STATE_DIRECTORY', '.'), 'satdump-bridge-state.json'))
    p.add_argument('--settle', type=float, default=20.0, help='seconds a picture must sit unchanged')
    p.add_argument('--interval', type=float, default=10.0, help='seconds between scans')
    p.add_argument('--max-payload', type=int, default=0, help='dry run only: pretend max_payload')
    p.add_argument('--dry-run', metavar='DIR', help='write envelopes to DIR instead of sending')
    p.add_argument('--once', action='store_true', help='two scans (so files can settle) and exit')
    p.add_argument('-v', '--verbose', action='store_true')
    a = p.parse_args(argv)
    logging.basicConfig(level=logging.DEBUG if a.verbose else logging.INFO, format='%(asctime)s %(levelname)s %(message)s')
    if not os.path.isdir(a.root):
        p.error('--root is not a folder')
    if not a.nats and not a.dry_run:
        p.error('give --nats or --dry-run')
    b = Bridge(a)
    if a.once:
        b.tick()
        b.tick(time.time() + a.settle)
        return 0
    backoff = a.interval
    while True:
        try:
            b.tick()
            backoff = a.interval
        except Exception as e:            # a bad pass must not stop the station
            log.warning('scan failed: %s', e)
            b.drop()
            backoff = min(300, backoff * 2)
        time.sleep(backoff)


if __name__ == '__main__':
    sys.exit(main())
