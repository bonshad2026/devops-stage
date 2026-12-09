// Generates the final Postgres schema (after all app migrations) for a tenant and the control
// plane, using a throwaway Postgres 16 container. Output: schema.tenant.pg.sql / schema.control.pg.sql
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire('E:/Projects/bonshad/site-builder/package.json');
const pg = require('pg');
const SRC = 'E:/Projects/bonshad/site-builder/apps/api/src/database';
const OUT = 'E:/Projects/_Jinx/devops-stage/cafe-work';
const HOST = '127.0.0.1';
const PORT = 5544;
const CONTAINER = 'sb-sqlite-schema';

const admin = new pg.Client({ host: HOST, port: PORT, user: 'postgres', password: 'schema_dev', database: 'postgres' });
await admin.connect();

async function build(dbName, dir) {
  await admin.query(`DROP DATABASE IF EXISTS "${dbName}"`);
  await admin.query(`CREATE DATABASE "${dbName}"`);
  const db = new pg.Client({ host: HOST, port: PORT, user: 'postgres', password: 'schema_dev', database: dbName });
  await db.connect();
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const sql = readFileSync(join(dir, file), 'utf8');
    try {
      await db.query(sql);
    } catch (error) {
      throw new Error(`${dbName}: migration ${file} failed: ${error.message}`);
    }
  }
  await db.end();
  const dump = execFileSync('docker', ['exec', CONTAINER, 'pg_dump', '-U', 'postgres', '--schema-only', '--no-owner', '--no-privileges', '--no-comments', dbName], { maxBuffer: 64 * 1024 * 1024 }).toString();
  return dump;
}

const tenant = await build('sb_schema_tenant', join(SRC, 'tenant', 'migrations'));
writeFileSync(join(OUT, 'schema.tenant.pg.sql'), tenant);
const control = await build('sb_schema_control', join(SRC, 'control-plane', 'migrations'));
writeFileSync(join(OUT, 'schema.control.pg.sql'), control);
await admin.end();
console.log('tenant schema bytes', tenant.length, 'control schema bytes', control.length);
