#!/usr/bin/env node
// Foundry invokes the pinned npm solc using the standard JSON compiler protocol.
const fs = require('node:fs');
const solc = require('solc');
if (process.argv.includes('--version')) {
  console.log(solc.version());
} else if (process.argv.includes('--standard-json')) {
  process.stdout.write(solc.compile(fs.readFileSync(0, 'utf8')));
} else {
  throw Error('Expected --standard-json or --version');
}
