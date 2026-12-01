import pg from "pg";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.js";

export type Db = pg.Pool;

export function createDb(url: string): Db {
  return new pg.Pool({
    connectionString: url,
    max: config.dbPoolMax,
    ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
  });
}

export async function tx<T>(db: Db, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}

export async function migrate(db: Db): Promise<string[]> {
  const dir = config.migrationsDir;
  await db.query(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
  );
  const done = new Set((await db.query("SELECT version FROM schema_migrations")).rows.map((r) => r.version));
  const applied: string[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(file)) continue;
    const sql = readFileSync(join(dir, file), "utf8").replace(/CREATE TABLE schema_migrations[^;]*;/, "");
    await tx(db, async (c) => {
      await c.query(sql);
      await c.query("INSERT INTO schema_migrations (version) VALUES ($1)", [file]);
    });
    applied.push(file);
  }
  return applied;
}
