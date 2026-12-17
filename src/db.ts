import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
const SQL_DIR = join(CURRENT_DIR, "..", "sql");

export type DbClient = postgres.Sql;

export function getDatabaseUrl(): string {
  return (
    process.env["DATABASE_URL"] ?? "postgres://postgres@127.0.0.1:5432/provider"
  );
}

export function createDb(databaseUrl: string = getDatabaseUrl()): DbClient {
  return postgres(databaseUrl, {
    max: 10,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
  });
}

export async function runMigrations(sql: DbClient): Promise<void> {
  const schemaSql = readFileSync(join(SQL_DIR, "001_schema.sql"), "utf8");
  await sql.unsafe(schemaSql);
}

export async function seedDemoData(
  sql: DbClient,
  options: { reset?: boolean } = {},
): Promise<void> {
  if (options.reset) {
    await sql.unsafe("TRUNCATE TABLE requests, masters;");
  }
  const seedSql = readFileSync(join(SQL_DIR, "002_seed_demo.sql"), "utf8");
  await sql.unsafe(seedSql);
}
