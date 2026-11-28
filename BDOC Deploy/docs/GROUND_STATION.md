# Ground station: own satellite feed into BDOC (p222)

What a BDOC host node needs to receive weather satellites itself and put the pictures on
the map, and what it adds over the free feeds BDOC already pulls.

## Why bother, when NOAA's feeds are free

| Path | Latency checked 2026-11-28 | Needs internet | Cost |
|---|---|---|---|
| NASA GIBS tiles (GOES-East/West, Himawari) | 25 to 45 min | yes | free |
| NOAA AWS buckets via `tools/wx/wx_worker.py` | about 5 to 10 min | yes | droplet you already run |
| EUMETView (Meteosat) | about 20 min, BDOC shows hourly frames only | yes | free, credit EUMETSAT |
| **Own GOES HRIT dish** | **1 to 3 min after the scan** | **no** | **hardware below** |

The dish matters for two reasons: it keeps working when the internet does not, and it is
the only one of these that BDOC controls end to end. It does not beat NOAA's own
resolution: HRIT carries a reduced set of channels at reduced resolution.

## Parts

Prices are what the listings showed when checked. The dish range comes from older build
guides and needs a fresh look before buying.

| Part | Use | Price | Checked |
|---|---|---|---|
| Grid parabolic dish, 1.7 to 1.9 GHz, ~21 to 24 dBi, N connector | GOES HRIT at 1694.1 MHz | $65 to $120 | older guides |
| Nooelec SAWbird+ GOES (LNA + filter) | sits at the dish, powered by bias tee | $76.99 + $5.99 shipping | Newegg, 2026 |
| RTL-SDR Blog V4 kit | receiver (bias tee on) | $49.95 to $54.95 (rtl-sdr.com, out of stock when checked); $84.95 SparkFun | 2026 |
| N male to SMA male adapter, 3 to 10 m low-loss coax | dish to LNA to SDR | about $20 to $45 | estimate |
| Raspberry Pi 5, 8 GB, plus case, PSU, 128 GB card | runs SatDump + the bridge | $130 board; about $170 all-in | Apr 2026 |
| Mount + mast hardware | aim at GOES-19 (75.2°W) or GOES-18 (137.0°W) | $20 to $60 | estimate |
| **GOES station total** | | **about $400 to $500** | |
| V-dipole kit (RTL-SDR Blog) | Meteor-M2-4 LRPT at 137.9 MHz, polar passes | $17.95 | 2026 |
| Second RTL-SDR (or share one, switching by schedule) | LRPT | $47.95 to $54.95 | 2026 |
| **Add Meteor LRPT** | | **about $70** | |

Nooelec also sold a GOES bundle (dish, feed, SAWbird+ GOES, RTL-SDR, 10 m LMR400) at
$179.95 at launch; check the current price before pricing kits off it.

Note: the NOAA-15/18/19 APT satellites were switched off in 2025. Polar reception now
means Meteor-M LRPT (or METOP/Fengyun HRPT with a tracking dish, far more money).

## Software on the node

1. **SatDump**, unmodified, from its own release or the distro package, run as its own
   service writing to one folder (e.g. `/srv/satdump/live_output`). GOES: pipeline
   `goes_hrit`. Meteor: `meteor_m2-x_lrpt`. BDOC's desktop app already launches SatDump
   (`electron/tools.js`) for people decoding at a laptop.
2. **The bridge**, `tools/satdump_bridge/satdump_bridge.py` (Python stdlib only), as
   `bdoc-satdump-bridge.service`. It watches that folder, waits until each picture has sat
   unchanged for 20 s, and publishes it to NATS on `bdoc.sat.<station>.<product>`.
   Pictures under the server's `max_payload` ride inline (base64); bigger ones go as
   metadata, with the file POSTed to `--https-url` if one is set.
3. **Grid-down**, the same pictures still reach the map over mesh radio through
   `tools/skybridge.py` (see `docs/GRID_DOWN_OPERATIONS.md`). Nothing here replaces that.

### Licence line (SatDump is GPL-3.0)

The bridge never imports, links, patches or copies SatDump. SatDump runs as its own
program and the bridge reads the finished PNG/JPEG files and `dataset.json` it leaves on
disk. It does not read `product.cbor`, SatDump's internal format. GNU's GPL FAQ
(MereAggregation): "pipes, sockets and command-line arguments are communication mechanisms
normally used between two separate programs", so programs talking that way are normally
separate programs. Exchanging "complex internal data structures" could tip it the other
way, which is why `product.cbor` is left alone. GPLOutput: a program's output is not
covered by its licence. So BDOC stays closed-source and SatDump stays GPL, shipped (if
ever bundled) as its own unmodified binary with its licence and source offer.

## NATS server side (droplet)

One NATS user per station, publish rights only on its own subjects:

```
authorization {
  users = [
    { user: "atl01", password: "$2a$11$...bcrypt...",
      permissions: { publish: { allow: ["bdoc.sat.atl01.>"] }, subscribe: { deny: [">"] } } }
  ]
}
max_payload: 4MB
tls { cert_file: "/etc/nats/fullchain.pem", key_file: "/etc/nats/privkey.pem" }
```

Raising `max_payload` to 4 MB lets a full GOES HRIT full-disk PNG ride inline. The
station's password goes in `/etc/bdoc-satdump-bridge.env` on the node, never in the repo
or a chat.

## Not built yet

- The droplet-side consumer that takes `bdoc.sat.>` messages and turns georeferenced ones
  into BDOC frames. HRIT full-disk pictures arrive in satellite view, so they need
  SatDump's projection step turned on (or reprojection on the droplet) before they can be
  laid on the globe.
- A station picker in the app to show one customer's own dish instead of NOAA's feed.

## What free feeds cannot give (with or without a dish)

- Under-5-minute GOES full-disk pictures anywhere but from your own dish.
- Meteosat infrared fresher than hourly, risk-free. Hourly Level 1 is Core data in plain
  words. A rendered 10-minute picture very likely counts as a Core "Advanced Image
  Product" too (the policy's definition covers visualisations of single channels), but
  under-1-hour Level 1 data otherwise costs EUR 4,000 to 8,000 a year, so BDOC ships
  hourly until EUMETSAT confirms in writing. One constant (`stepMin` for `meteosat-ir` in
  `netlify/functions/_lib/geosat.js`) switches it to 10 minutes.
- Licensed radar outside the US, Canada and a few European services (Australia's BoM
  sells it; most of Asia and Africa have no open national radar).
- Lightning strike data with stroke-level accuracy (Vaisala NLDN, Earth Networks): GOES
  GLM and Meteosat LI are flash-level, about 8 to 10 km.
- Visible-light pictures at night. Band 13 infrared works day and night, which is why it
  is the default.
