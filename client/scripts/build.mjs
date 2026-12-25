// Runs `ng build` and injects API_BASE_URL from the environment so the static client can
// talk to an API hosted on another origin (e.g. Cloudflare Pages front-end + Node API elsewhere).
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ngBin = require.resolve('@angular/cli/bin/ng.js');

const apiBase = (process.env.API_BASE_URL ?? '').trim().replace(/\/+$/, '');
const extra = process.argv.slice(2);

console.log(`Building client with API_BASE_URL="${apiBase || '(same origin)'}"`);

// No shell: the quoted JS literal must reach the CLI untouched on every platform
const result = spawnSync(
  process.execPath,
  [ngBin, 'build', '--define', `API_BASE_URL=${JSON.stringify(apiBase)}`, ...extra],
  { stdio: 'inherit' }
);

process.exit(result.status ?? 1);
