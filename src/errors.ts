import type { LoadLimitDetails } from "./types.ts";

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

interface PgErrorLike {
  code?: string;
  constraint_name?: string;
  detail?: string;
  message?: string;
}

function parseLoadLimitDetail(
  rawDetail: string | undefined,
): LoadLimitDetails | undefined {
  if (!rawDetail) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(rawDetail) as Partial<LoadLimitDetails>;
    if (
      typeof parsed.currentLoad === "number" &&
      typeof parsed.addedUnits === "number" &&
      typeof parsed.projectedLoad === "number" &&
      typeof parsed.maxLoad === "number"
    ) {
      return {
        masterId:
          typeof parsed.masterId === "string" ? parsed.masterId : undefined,
        currentLoad: parsed.currentLoad,
        addedUnits: parsed.addedUnits,
        projectedLoad: parsed.projectedLoad,
        maxLoad: parsed.maxLoad,
      };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function mapPgError(
  err: unknown,
  context?: "delete_master",
): AppError | null {
  if (typeof err !== "object" || err === null) {
    return null;
  }

  const pgErr = err as PgErrorLike;
  if (!pgErr.code) {
    return null;
  }

  if (
    pgErr.code === "23514" &&
    pgErr.constraint_name === "chk_master_max_load"
  ) {
    const details = parseLoadLimitDetail(pgErr.detail);
    const message = details
      ? `Невозможно назначить заявку мастеру: текущая сложность ${details.currentLoad} + сложность заявки ${details.addedUnits} = ${details.projectedLoad} при лимите ${details.maxLoad}.`
      : "Невозможно назначить заявку данному мастеру: превышен допустимый лимит сложности.";

    return new AppError(
      409,
      "LOAD_LIMIT_EXCEEDED",
      message,
      details ? { ...details } : undefined,
    );
  }

  if (pgErr.code === "23001" || pgErr.code === "23503") {
    if (pgErr.constraint_name === "requests_master_id_fkey") {
      if (
        pgErr.code === "23001" ||
        context === "delete_master" ||
        pgErr.detail?.includes('is referenced from table "requests"') ||
        pgErr.detail?.includes('still referenced from table "requests"')
      ) {
        return new AppError(
          409,
          "MASTER_HAS_REQUESTS",
          "Невозможно удалить мастера: у него остались назначенные заявки. Сначала переведите их другому мастеру или удалите.",
        );
      }
      return new AppError(
        404,
        "MASTER_NOT_FOUND",
        "Указанный мастер не найден.",
      );
    }
    if (pgErr.constraint_name === "requests_difficulty_id_fkey") {
      return new AppError(
        400,
        "INVALID_DIFFICULTY_LEVEL",
        "Указан несуществующий уровень сложности заявки.",
      );
    }
  }

  if (pgErr.code === "22P02") {
    return new AppError(
      400,
      "INVALID_INPUT",
      "Некорректный формат идентификатора или числового параметра.",
    );
  }

  if (pgErr.code === "23505") {
    return new AppError(
      409,
      "CONFLICT",
      "Запись с такими уникальными параметрами уже существует.",
    );
  }

  return null;
}
