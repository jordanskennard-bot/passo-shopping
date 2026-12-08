import fs from "node:fs";
import path from "node:path";

export type Row = Record<string, unknown>;

export interface Db {
  query<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
}

let current: Db | null = null;
let pending: Promise<Db> | null = null;

/** Tests and the local demo inject their own database. */
export function setDb(db: Db | null) {
  current = db;
  pending = null;
}

export async function getDb(): Promise<Db> {
  if (current) return current;
  if (pending) return pending;
  pending = createDb();
  current = await pending;
  return current;
}

async function createDb(): Promise<Db> {
  const url = databaseUrl();
  if (url) {
    const { Pool } = await import("pg");
    const pool = new Pool({
      connectionString: url,
      max: 5,
      ssl: url.includes("localhost") ? undefined : { rejectUnauthorized: false },
    });
    await applyPendingMigrations(pool);
    return {
      async query<T = Row>(sql: string, params: unknown[] = []) {
        const res = await pool.query(sql, params as unknown[]);
        return res.rows as T[];
      },
    };
  }
  if (process.env.PGLITE === "1" && process.env.NODE_ENV !== "production") {
    const db = await createPgliteDb();
    await migrate(db);
    const { seedDemo } = await import("./demo");
    await seedDemo(db);
    return db;
  }
  throw new Error("DATABASE_URL is not set");
}

/** In-memory Postgres for tests and the local demo only. */
export async function createPgliteDb(): Promise<Db> {
  const mod = await import(/* webpackIgnore: true */ "@electric-sql/pglite");
  const pg = new mod.PGlite();
  return {
    async query<T = Row>(sql: string, params: unknown[] = []) {
      if (params.length === 0 && sql.includes(";")) {
        await pg.exec(sql);
        return [] as T[];
      }
      const res = await pg.query(sql, params as unknown[]);
      return res.rows as T[];
    },
  };
}

/**
 * Applies migrations the live database has not had yet, once per server
 * process, under an advisory lock so two cold starts cannot race. Every
 * migration is written to be safe to run twice, so a database set up before
 * schema_migrations existed simply has them re-run. A failure is logged and
 * the site carries on with the schema it has.
 */
async function applyPendingMigrations(pool: import("pg").Pool) {
  const dir = path.join(process.cwd(), "db", "migrations");
  let files: string[];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  } catch {
    return; // migrations not bundled: nothing to do
  }
  const client = await pool.connect();
  try {
    await client.query(
      "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
    );
    const done = new Set((await client.query("select name from schema_migrations")).rows.map((r) => r.name));
    const pending = files.filter((f) => !done.has(f));
    if (pending.length === 0) return;
    await client.query("select pg_advisory_lock(727274)");
    try {
      const again = new Set((await client.query("select name from schema_migrations")).rows.map((r) => r.name));
      for (const file of pending) {
        if (again.has(file)) continue;
        await client.query("begin");
        try {
          await client.query(fs.readFileSync(path.join(dir, file), "utf8"));
          await client.query("insert into schema_migrations (name) values ($1) on conflict do nothing", [file]);
          await client.query("commit");
        } catch (err) {
          await client.query("rollback");
          console.error(`[db] migration ${file} failed: ${(err as Error).message}`);
          return;
        }
      }
    } finally {
      await client.query("select pg_advisory_unlock(727274)");
    }
  } catch (err) {
    console.error(`[db] could not check migrations: ${(err as Error).message}`);
  } finally {
    client.release();
  }
}

export async function migrate(db: Db) {
  const dir = path.join(process.cwd(), "db", "migrations");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    await db.query(fs.readFileSync(path.join(dir, file), "utf8"));
  }
}

/**
 * DATABASE_URL if set, otherwise the variable the Supabase Vercel integration
 * creates. sslmode is removed from the URL because pg lets it override the ssl
 * option, and Supabase's certificate chain needs rejectUnauthorized: false.
 */
export function databaseUrl(): string | null {
  const raw = process.env.DATABASE_URL || process.env.POSTGRES_URL || null;
  if (!raw) return null;
  try {
    const u = new URL(raw);
    u.searchParams.delete("sslmode");
    u.searchParams.delete("supa");
    return u.toString();
  } catch {
    return raw;
  }
}
