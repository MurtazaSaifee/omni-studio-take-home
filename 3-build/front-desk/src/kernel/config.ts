import { z } from 'zod';

try {
  process.loadEnvFile();
} catch {
  // No .env file: use the real environment.
}

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1),
  MIGRATION_DATABASE_URL: z.string().min(1).optional(),
  NOTIFICATION_MODE: z.enum(['local_stub']).default('local_stub'),
});

const parsed = Env.safeParse(process.env);
if (!parsed.success) {
  // Name the bad keys only. Never echo values: they may be credentials.
  const keys = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
  throw new Error(`invalid config: ${keys}`);
}

// Each worktree has its own database. If only one URL was changed, migrations and test resets
// would hit another worktree's database, so refuse to start instead.
const dbName = (url: string) => new URL(url).pathname.slice(1);
if (parsed.data.MIGRATION_DATABASE_URL && dbName(parsed.data.MIGRATION_DATABASE_URL) !== dbName(parsed.data.DATABASE_URL)) {
  throw new Error('invalid config: DATABASE_URL and MIGRATION_DATABASE_URL must name the same database');
}

export const config = {
  nodeEnv: parsed.data.NODE_ENV,
  port: parsed.data.PORT,
  databaseUrl: parsed.data.DATABASE_URL,
  migrationDatabaseUrl: parsed.data.MIGRATION_DATABASE_URL,
  notificationMode: parsed.data.NOTIFICATION_MODE,
} as const;
