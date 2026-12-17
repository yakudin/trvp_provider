import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createAppHandler } from "./app.ts";
import { createDb, runMigrations, seedDemoData } from "./db.ts";
import { DispatchRepository } from "./repository.ts";

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(CURRENT_DIR, "..", "public");

const port = Number.parseInt(process.env["PORT"] ?? "3000", 10);
const host = process.env["HOST"] ?? "127.0.0.1";

const sql = createDb();

try {
  await runMigrations(sql);
  await seedDemoData(sql);
} catch (err) {
  console.error("Не удалось подключиться к PostgreSQL и применить схему:", err);
  await sql.end({ timeout: 2 });
  process.exit(1);
}

const repo = new DispatchRepository(sql);
const handler = createAppHandler(repo, PUBLIC_DIR);
const server = createServer((req, res) => {
  void handler(req, res);
});

server.listen(port, host, () => {
  console.log(`Сервер ТРВП-001 запущен: http://${host}:${port}`);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`Получен сигнал ${signal}, завершение работы...`);
  await new Promise<void>((resolveClose) => {
    server.close(() => resolveClose());
  });
  await sql.end({ timeout: 5 });
  process.exit(0);
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});
process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
