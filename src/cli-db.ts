import { createDb, runMigrations, seedDemoData } from "./db.ts";

const command = process.argv[2] ?? "migrate";
const reset = process.argv.includes("--reset");

const sql = createDb();

try {
  if (command === "migrate") {
    await runMigrations(sql);
    console.log("Миграция схемы PostgreSQL успешно выполнена.");
  } else if (command === "seed") {
    await runMigrations(sql);
    await seedDemoData(sql, { reset });
    console.log(
      reset
        ? "База очищена и заполнена демонстрационными данными."
        : "Демонстрационные данные применены (если таблица мастеров была пуста).",
    );
  } else {
    console.error("Неизвестная команда. Используйте: migrate | seed [--reset]");
    process.exitCode = 1;
  }
} finally {
  await sql.end({ timeout: 5 });
}
