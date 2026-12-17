import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { dirname, join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createAppHandler } from "../src/app.ts";
import { createDb, runMigrations } from "../src/db.ts";
import type { DbClient } from "../src/db.ts";
import { DispatchRepository } from "../src/repository.ts";
import type {
  ApiErrorPayload,
  AppConfig,
  MasterWithRequests,
  ServiceRequest,
} from "../src/types.ts";

const CURRENT_DIR = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(CURRENT_DIR, "..", "public");
const TEST_DATABASE_URL =
  process.env["TEST_DATABASE_URL"] ??
  "postgres://postgres@127.0.0.1:5432/provider_test";
const UUIDV7_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let sql: DbClient;
let server: Server;
let baseUrl = "";

async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; rawBody?: string } = {},
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {};
  let body: string | undefined;

  if (options.rawBody !== undefined) {
    headers["Content-Type"] = "application/json";
    body = options.rawBody;
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body,
  });

  if (response.status === 204) {
    return { status: response.status, data: undefined as T };
  }

  const data = (await response.json()) as T;
  return { status: response.status, data };
}

describe("ТРВП-001 REST API & PostgreSQL 18.7 invariants", () => {
  before(async () => {
    sql = createDb(TEST_DATABASE_URL);
    await runMigrations(sql);
    const repo = new DispatchRepository(sql);
    const handler = createAppHandler(repo, PUBLIC_DIR);
    server = createServer((req, res) => {
      void handler(req, res);
    });
    await new Promise<void>((resolveListen) => {
      server.listen(0, "127.0.0.1", () => resolveListen());
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  beforeEach(async () => {
    await sql.unsafe("TRUNCATE TABLE requests, masters;");
  });

  after(async () => {
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose());
    });
    await sql.end({ timeout: 5 });
  });

  it("возвращает конфигурацию с лимитом сложности 10 и 4 уровнями сложности (1, 2, 3, 5)", async () => {
    const res = await api<AppConfig>("/api/config");
    assert.equal(res.status, 200);
    assert.equal(res.data.maxMasterLoad, 10);
    assert.deepEqual(
      res.data.difficultyLevels.map((d) => d.units),
      [1, 2, 3, 5],
    );
  });

  it("реализует полный CRUD для мастеров, генерирует UUIDv7 и запрещает изменение ID", async () => {
    const created = await api<{ master: MasterWithRequests }>("/api/masters", {
      method: "POST",
      body: { fullName: "Иванов Иван Иванович" },
    });
    assert.equal(created.status, 201);
    const masterId = created.data.master.id;
    assert.match(masterId, UUIDV7_REGEX);
    assert.equal(created.data.master.fullName, "Иванов Иван Иванович");
    assert.equal(created.data.master.currentLoad, 0);

    const spoofCreate = await api<ApiErrorPayload>("/api/masters", {
      method: "POST",
      body: { id: "01950000-0000-7000-8000-000000000001", fullName: "Тест" },
    });
    assert.equal(spoofCreate.status, 400);
    assert.equal(spoofCreate.data.error.code, "IMMUTABLE_FIELD");

    const spoofPatch = await api<ApiErrorPayload>(`/api/masters/${masterId}`, {
      method: "PATCH",
      body: {
        id: "01950000-0000-7000-8000-000000000002",
        fullName: "Иванов И. И.",
      },
    });
    assert.equal(spoofPatch.status, 400);
    assert.equal(spoofPatch.data.error.code, "IMMUTABLE_FIELD");

    const updated = await api<{ master: MasterWithRequests }>(
      `/api/masters/${masterId}`,
      {
        method: "PATCH",
        body: { fullName: "Иванов Пётр Иванович" },
      },
    );
    assert.equal(updated.status, 200);
    assert.equal(updated.data.master.id, masterId);
    assert.equal(updated.data.master.fullName, "Иванов Пётр Иванович");

    const list = await api<{ masters: MasterWithRequests[] }>("/api/masters");
    assert.equal(list.status, 200);
    assert.equal(list.data.masters.length, 1);
    assert.equal(list.data.masters[0].fullName, "Иванов Пётр Иванович");

    const deleted = await api<void>(`/api/masters/${masterId}`, {
      method: "DELETE",
    });
    assert.equal(deleted.status, 204);

    const listAfter = await api<{ masters: MasterWithRequests[] }>(
      "/api/masters",
    );
    assert.equal(listAfter.data.masters.length, 0);
  });

  it("запрещает удаление мастера, если у него есть активные заявки (409 MASTER_HAS_REQUESTS)", async () => {
    const m = await api<{ master: MasterWithRequests }>("/api/masters", {
      method: "POST",
      body: { fullName: "Петров Сергей" },
    });
    const masterId = m.data.master.id;

    const reqCreated = await api<{ request: ServiceRequest }>("/api/requests", {
      method: "POST",
      body: { masterId, address: "ул. Ленина, д. 1", difficultyId: 2 },
    });
    assert.equal(reqCreated.status, 201);
    assert.match(reqCreated.data.request.id, UUIDV7_REGEX);

    const delBlocked = await api<ApiErrorPayload>(`/api/masters/${masterId}`, {
      method: "DELETE",
    });
    assert.equal(delBlocked.status, 409);
    assert.equal(delBlocked.data.error.code, "MASTER_HAS_REQUESTS");

    const list = await api<{ masters: MasterWithRequests[] }>("/api/masters");
    assert.equal(list.data.masters.length, 1);
    assert.equal(list.data.masters[0].requests.length, 1);
  });

  it("контролирует лимит сложности N = 10 при добавлении и возвращает расчёт при превышении", async () => {
    const m = await api<{ master: MasterWithRequests }>("/api/masters", {
      method: "POST",
      body: { fullName: "Смирнов Олег" },
    });
    const masterId = m.data.master.id;

    // 5 + 3 + 2 = 10 (лимит сложности)
    assert.equal(
      (
        await api("/api/requests", {
          method: "POST",
          body: { masterId, address: "Адрес 1", difficultyId: 4 },
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await api("/api/requests", {
          method: "POST",
          body: { masterId, address: "Адрес 2", difficultyId: 3 },
        })
      ).status,
      201,
    );
    assert.equal(
      (
        await api("/api/requests", {
          method: "POST",
          body: { masterId, address: "Адрес 3", difficultyId: 2 },
        })
      ).status,
      201,
    );

    // + 1 -> 11 > 10
    const overflow = await api<ApiErrorPayload>("/api/requests", {
      method: "POST",
      body: { masterId, address: "Адрес лишний", difficultyId: 1 },
    });
    assert.equal(overflow.status, 409);
    assert.equal(overflow.data.error.code, "LOAD_LIMIT_EXCEEDED");
    assert.deepEqual(overflow.data.error.details, {
      masterId,
      currentLoad: 10,
      addedUnits: 1,
      projectedLoad: 11,
      maxLoad: 10,
    });
  });

  it("корректно пересчитывает нагрузку при редактировании заявки (исключает старый вес заявки)", async () => {
    const m = await api<{ master: MasterWithRequests }>("/api/masters", {
      method: "POST",
      body: { fullName: "Волков Артём" },
    });
    const masterId = m.data.master.id;

    // 5 + 1 = 6, плюс редактируемая заявка со сложностью 2 -> итого 8
    await api("/api/requests", {
      method: "POST",
      body: { masterId, address: "Базовая 1", difficultyId: 4 },
    });
    await api("/api/requests", {
      method: "POST",
      body: { masterId, address: "Базовая 2", difficultyId: 1 },
    });
    const target = await api<{ request: ServiceRequest }>("/api/requests", {
      method: "POST",
      body: { masterId, address: "Редактируемая", difficultyId: 2 },
    });
    const reqId = target.data.request.id;

    // 6 + 3 = 9 <= 10 (успешно, не должно складывать 8 + 3 = 11!)
    const okPatch = await api<{ request: ServiceRequest }>(
      `/api/requests/${reqId}`,
      {
        method: "PATCH",
        body: { address: "Редактируемая (обновлена)", difficultyId: 3 },
      },
    );
    assert.equal(okPatch.status, 200);
    assert.equal(okPatch.data.request.address, "Редактируемая (обновлена)");
    assert.equal(okPatch.data.request.difficultyUnits, 3);

    // Попытка сменить ID заявки запрещена
    const idPatch = await api<ApiErrorPayload>(`/api/requests/${reqId}`, {
      method: "PATCH",
      body: { id: "01950000-0000-7000-8000-000000000099", address: "X" },
    });
    assert.equal(idPatch.status, 400);
    assert.equal(idPatch.data.error.code, "IMMUTABLE_FIELD");

    // 6 + 5 = 11 > 10 (ошибка 409)
    const failPatch = await api<ApiErrorPayload>(`/api/requests/${reqId}`, {
      method: "PATCH",
      body: { difficultyId: 4 },
    });
    assert.equal(failPatch.status, 409);
    assert.equal(failPatch.data.error.code, "LOAD_LIMIT_EXCEEDED");
  });

  it("переводит заявку между мастерами и запрещает перевод при переполнении целевого мастера", async () => {
    const m1 = (
      await api<{ master: MasterWithRequests }>("/api/masters", {
        method: "POST",
        body: { fullName: "Мастер Источник" },
      })
    ).data.master;
    const m2 = (
      await api<{ master: MasterWithRequests }>("/api/masters", {
        method: "POST",
        body: { fullName: "Мастер Получатель" },
      })
    ).data.master;
    const m3 = (
      await api<{ master: MasterWithRequests }>("/api/masters", {
        method: "POST",
        body: { fullName: "Мастер Свободный" },
      })
    ).data.master;

    const movable = (
      await api<{ request: ServiceRequest }>("/api/requests", {
        method: "POST",
        body: { masterId: m1.id, address: "ул. Тверская, 10", difficultyId: 4 }, // сложность 5
      })
    ).data.request;

    // У m2 уже сложность 6 -> 6 + 5 = 11 > 10
    await api("/api/requests", {
      method: "POST",
      body: { masterId: m2.id, address: "Занято 5", difficultyId: 4 },
    });
    await api("/api/requests", {
      method: "POST",
      body: { masterId: m2.id, address: "Занято 1", difficultyId: 1 },
    });

    const blockedTransfer = await api<ApiErrorPayload>(
      `/api/requests/${movable.id}/transfer`,
      {
        method: "POST",
        body: { targetMasterId: m2.id },
      },
    );
    assert.equal(blockedTransfer.status, 409);
    assert.equal(blockedTransfer.data.error.code, "LOAD_LIMIT_EXCEEDED");

    // Перевод к m3 (0 + 5 <= 10) успешен
    const okTransfer = await api<{ request: ServiceRequest }>(
      `/api/requests/${movable.id}/transfer`,
      {
        method: "POST",
        body: { targetMasterId: m3.id },
      },
    );
    assert.equal(okTransfer.status, 200);
    assert.equal(okTransfer.data.request.masterId, m3.id);

    // Удаление заявки освобождает нагрузку
    const delReq = await api<void>(`/api/requests/${movable.id}`, {
      method: "DELETE",
    });
    assert.equal(delReq.status, 204);

    const list = await api<{ masters: MasterWithRequests[] }>("/api/masters");
    const foundM1 = list.data.masters.find((item) => item.id === m1.id);
    const foundM3 = list.data.masters.find((item) => item.id === m3.id);
    assert.equal(foundM1?.currentLoad, 0);
    assert.equal(foundM3?.currentLoad, 0);
  });

  it("предотвращает гонку при параллельном назначении заявок (FOR UPDATE lock)", async () => {
    const m = (
      await api<{ master: MasterWithRequests }>("/api/masters", {
        method: "POST",
        body: { fullName: "Гонка Мастер" },
      })
    ).data.master;

    // Заполняем до сложности 7 (5 + 2)
    await api("/api/requests", {
      method: "POST",
      body: { masterId: m.id, address: "База 5", difficultyId: 4 },
    });
    await api("/api/requests", {
      method: "POST",
      body: { masterId: m.id, address: "База 2", difficultyId: 2 },
    });

    // Одновременно отправляем две заявки со сложностью 3 (7 + 3 = 10, но 7 + 3 + 3 = 13)
    const [r1, r2] = await Promise.all([
      api<ApiErrorPayload | { request: ServiceRequest }>("/api/requests", {
        method: "POST",
        body: { masterId: m.id, address: "Параллельная А", difficultyId: 3 },
      }),
      api<ApiErrorPayload | { request: ServiceRequest }>("/api/requests", {
        method: "POST",
        body: { masterId: m.id, address: "Параллельная Б", difficultyId: 3 },
      }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);

    const failed =
      r1.status === 409
        ? (r1.data as ApiErrorPayload)
        : (r2.data as ApiErrorPayload);
    assert.equal(failed.error.code, "LOAD_LIMIT_EXCEEDED");

    const list = await api<{ masters: MasterWithRequests[] }>("/api/masters");
    assert.equal(list.data.masters[0].currentLoad, 10);
    assert.equal(list.data.masters[0].requests.length, 3);
  });

  it("валидирует пустые строки, некорректные UUID, отсутствующие записи и битый JSON", async () => {
    const blankMaster = await api<ApiErrorPayload>("/api/masters", {
      method: "POST",
      body: { fullName: "   " },
    });
    assert.equal(blankMaster.status, 400);

    const badUuid = await api<ApiErrorPayload>("/api/masters/not-a-uuid", {
      method: "PATCH",
      body: { fullName: "Имя" },
    });
    assert.equal(badUuid.status, 400);
    assert.equal(badUuid.data.error.code, "INVALID_ID");

    const missingMaster = await api<ApiErrorPayload>(
      "/api/masters/01950000-0000-7000-8000-000000000000",
      {
        method: "DELETE",
      },
    );
    assert.equal(missingMaster.status, 404);

    const badJson = await api<ApiErrorPayload>("/api/masters", {
      method: "POST",
      rawBody: "{broken json",
    });
    assert.equal(badJson.status, 400);
    assert.equal(badJson.data.error.code, "INVALID_JSON");

    const m = (
      await api<{ master: MasterWithRequests }>("/api/masters", {
        method: "POST",
        body: { fullName: "Валидация Мастер" },
      })
    ).data.master;

    const blankAddress = await api<ApiErrorPayload>("/api/requests", {
      method: "POST",
      body: { masterId: m.id, address: "   ", difficultyId: 1 },
    });
    assert.equal(blankAddress.status, 400);
  });
});
