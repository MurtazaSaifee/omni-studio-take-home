// Prepares this worktree's database: create it if missing, apply migrations, reload the seed.
// Uses the owner connection. Never drops a database or schema.
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { config } from '../src/kernel/config';
import { reseed } from './seed';

const ownerUrl = config.migrationDatabaseUrl;
if (!ownerUrl) throw new Error('MIGRATION_DATABASE_URL is required for db:prepare');

const url = new URL(ownerUrl);
const dbName = url.pathname.slice(1);
if (!/^[a-z0-9_]+$/.test(dbName)) throw new Error(`unexpected database name ${dbName}`);

url.pathname = '/postgres';
const admin = new PrismaClient({ datasourceUrl: url.toString() });
const exists = await admin.$queryRaw<unknown[]>`SELECT 1 FROM pg_database WHERE datname = ${dbName}`;
if (exists.length === 0) await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
await admin.$disconnect();

execFileSync('npx', ['prisma', 'migrate', 'deploy'], { stdio: 'inherit' });
execFileSync('npx', ['prisma', 'generate'], { stdio: 'inherit' });

const owner = new PrismaClient({ datasourceUrl: ownerUrl });
await reseed(owner, { includeDemo: config.nodeEnv !== 'production' });
await owner.$disconnect();
console.log(`database ${dbName} ready`);
