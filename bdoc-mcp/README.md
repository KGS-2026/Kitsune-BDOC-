# bdoc-mcp

A read-only [Model Context Protocol](https://modelcontextprotocol.io) server for public
Kitsune BDOC feeds. It runs on your machine over stdio. Node 18 or newer, no packages to install.

## Tools

| Tool | What it returns |
| --- | --- |
| `county_sitrep` | Plain-text situation report for the U.S. county at `lat`, `lon` |
| `feed_health` | Which BDOC data sources are down, stale or fine |
| `gps_interference` | Places where aircraft reported degraded GPS in the last 24 hours |
| `recent_incidents` | Violent-incident clusters machine-coded from news (unverified, with links) |

It only sends `GET` requests to four endpoints that need no account or key
(`county-brief`, `feed-health`, `gps-interference`, `incidents-recent`).
Signed-in and paid layers are not reachable from here. BDOC limits requests per IP address.

## Connect it

Claude Code, from a clone of this repository:

```
claude mcp add bdoc -- node /absolute/path/to/bdoc-mcp/server.js
```

Clients configured with JSON:

```json
{
  "mcpServers": {
    "bdoc": { "command": "node", "args": ["/absolute/path/to/bdoc-mcp/server.js"] }
  }
}
```

`BDOC_BASE_URL` points it at another deployment, such as a preview build.

## Test

```
npm test
```

## Before publishing to a registry

`package.json` is marked `private` and `UNLICENSED` so nothing is published by accident.
Publishing needs a decision on the license, the package name and terms of use for the data.
