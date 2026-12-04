#!/usr/bin/env node
// bdoc-mcp: read-only BDOC feeds over the Model Context Protocol, stdio transport.
// One JSON message per line on stdin and stdout. Logs go to stderr only.
// (c) 2026 Kitsune Global Solutions LLC
'use strict';

const readline = require('readline');
const { handleLine } = require('./lib/rpc');
const { context } = require('./lib/tools');

const ctx = context();
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

// The client closing the pipe is a normal way to stop.
process.stdout.on('error', e => { if (e.code === 'EPIPE') process.exit(0); throw e; });

rl.on('line', line => {
  if (!line.trim()) return;
  handleLine(line, ctx).then(
    reply => { if (reply) process.stdout.write(JSON.stringify(reply) + '\n'); },
    e => process.stderr.write('bdoc-mcp: ' + (e && e.stack || e) + '\n')
  );
});
// No process.exit on close: calls still in flight finish and answer first.
