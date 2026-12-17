import { AppError } from "./errors.ts";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rejectImmutableId(
  body: Record<string, unknown>,
  expectedId?: string,
): void {
  if (!("id" in body) || body["id"] === undefined) {
    return;
  }
  if (expectedId !== undefined && body["id"] === expectedId) {
    return;
  }
  throw new AppError(
    400,
    "IMMUTABLE_FIELD",
    "Поле ID задаётся системой автоматически и не может быть изменено.",
  );
}

function parseNonEmptyText(
  raw: unknown,
  fieldLabel: string,
  maxLength: number,
): string {
  if (typeof raw !== "string") {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      `Поле «${fieldLabel}» должно быть строкой.`,
    );
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      `Поле «${fieldLabel}» не может быть пустым.`,
    );
  }
  if (trimmed.length > maxLength) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      `Поле «${fieldLabel}» не должно превышать ${maxLength} символов.`,
    );
  }
  return trimmed;
}

function parseDifficultyId(raw: unknown): number {
  if (
    typeof raw !== "number" ||
    !Number.isInteger(raw) ||
    raw <= 0 ||
    raw > 32767
  ) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Поле «Сложность» должно содержать корректный идентификатор уровня сложности.",
    );
  }
  return raw;
}

export function validateUuid(raw: unknown, entityLabel = "записи"): string {
  if (typeof raw !== "string" || !UUID_REGEX.test(raw)) {
    throw new AppError(
      400,
      "INVALID_ID",
      `Некорректный формат ID ${entityLabel}.`,
    );
  }
  return raw.toLowerCase();
}

export function validateMasterCreate(body: unknown): { fullName: string } {
  if (!isPlainObject(body)) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Тело запроса должно быть JSON-объектом.",
    );
  }
  rejectImmutableId(body);
  return {
    fullName: parseNonEmptyText(body["fullName"], "ФИО мастера", 200),
  };
}

export function validateMasterUpdate(
  body: unknown,
  currentId: string,
): { fullName: string } {
  if (!isPlainObject(body)) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Тело запроса должно быть JSON-объектом.",
    );
  }
  rejectImmutableId(body, currentId);
  return {
    fullName: parseNonEmptyText(body["fullName"], "ФИО мастера", 200),
  };
}

export function validateRequestCreate(body: unknown): {
  masterId: string;
  address: string;
  difficultyId: number;
} {
  if (!isPlainObject(body)) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Тело запроса должно быть JSON-объектом.",
    );
  }
  rejectImmutableId(body);
  return {
    masterId: validateUuid(body["masterId"], "мастера"),
    address: parseNonEmptyText(body["address"], "Адрес", 300),
    difficultyId: parseDifficultyId(body["difficultyId"]),
  };
}

export function validateRequestUpdate(
  body: unknown,
  currentId: string,
): {
  address?: string;
  difficultyId?: number;
  masterId?: string;
} {
  if (!isPlainObject(body)) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Тело запроса должно быть JSON-объектом.",
    );
  }
  rejectImmutableId(body, currentId);

  const result: { address?: string; difficultyId?: number; masterId?: string } =
    {};

  if ("address" in body && body["address"] !== undefined) {
    result.address = parseNonEmptyText(body["address"], "Адрес", 300);
  }
  if ("difficultyId" in body && body["difficultyId"] !== undefined) {
    result.difficultyId = parseDifficultyId(body["difficultyId"]);
  }
  if ("masterId" in body && body["masterId"] !== undefined) {
    result.masterId = validateUuid(body["masterId"], "мастера");
  }

  if (
    result.address === undefined &&
    result.difficultyId === undefined &&
    result.masterId === undefined
  ) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Не передано ни одного поля для обновления заявки.",
    );
  }

  return result;
}

export function validateTransfer(body: unknown): { targetMasterId: string } {
  if (!isPlainObject(body)) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Тело запроса должно быть JSON-объектом.",
    );
  }
  return {
    targetMasterId: validateUuid(body["targetMasterId"], "целевого мастера"),
  };
}
