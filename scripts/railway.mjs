#!/usr/bin/env node
/**
 * One railway.toml for every Railway service built from this repo. Railway applies the
 * repo-root railway.toml to all of them, so this picks the commands by the service being
 * built (RAILWAY_SERVICE_NAME, set by Railway). Anything that isn't the website gets the
 * API's commands, exactly as before this script existed.
 *
 *   node scripts/railway.mjs build | start | predeploy
 */
import { spawnSync } from 'node:child_process';

const service = process.env.RAILWAY_SERVICE_NAME ?? '';
const website = service === '@katondo/web';
const step = process.argv[2];

const commands = website
  ? {
    build: 'npm run build --workspace @katondo/contracts && npm run build:web',
    start: 'npm exec --workspace=@katondo/web -- next start --hostname 0.0.0.0',
    predeploy: '', // the website has no database migrations
  }
  : {
    build: 'npm run build:api',
    start: 'npm run start:api',
    predeploy: 'npm run db:migrate:deploy',
  };

if (!(step in commands)) {
  console.error(`Usage: node scripts/railway.mjs build|start|predeploy (got "${step ?? ''}")`);
  process.exit(2);
}
const command = commands[step];
console.log(`[railway] ${service || '(no service name)'} → ${step}: ${command || 'nothing to do'}`);
if (!command) process.exit(0);
const result = spawnSync(command, { shell: true, stdio: 'inherit' });
process.exit(result.status ?? 1);
