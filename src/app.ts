import { readFile, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { AppError } from "./errors.ts";
import type { DispatchRepository } from "./repository.ts";
import type { ApiErrorPayload } from "./types.ts";
import {
  validateMasterCreate,
  validateMasterUpdate,
  validateRequestCreate,
  validateRequestUpdate,
  validateTransfer,
  validateUuid,
} from "./validation.ts";

const MAX_BODY_BYTES = 1024 * 1024;

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
};

function sendJson(
  res: ServerResponse,
  statusCode: number,
  payload: unknown,
): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function sendNoContent(res: ServerResponse): void {
  res.writeHead(204, {
    "Cache-Control": "no-store",
  });
  res.end();
}

function sendError(res: ServerResponse, err: AppError): void {
  const payload: ApiErrorPayload = {
    error: {
      code: err.code,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    },
  };
  sendJson(res, err.statusCode, payload);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new AppError(
        413,
        "PAYLOAD_TOO_LARGE",
        "Размер тела запроса превышает 1 МБ.",
      );
    }
    chunks.push(buf);
  }

  const rawText = Buffer.concat(chunks).toString("utf8").trim();
  if (rawText.length === 0) {
    throw new AppError(400, "EMPTY_BODY", "Ожидалось JSON-тело запроса.");
  }

  try {
    return JSON.parse(rawText) as unknown;
  } catch {
    throw new AppError(
      400,
      "INVALID_JSON",
      "Некорректный JSON в теле запроса.",
    );
  }
}

async function handleApiRoute(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  repo: DispatchRepository,
): Promise<void> {
  const method = req.method ?? "GET";

  if (method === "GET" && pathname === "/api/config") {
    const config = await repo.getConfig();
    sendJson(res, 200, config);
    return;
  }

  if (method === "GET" && pathname === "/api/masters") {
    const data = await repo.listMastersWithRequests();
    sendJson(res, 200, data);
    return;
  }

  if (method === "POST" && pathname === "/api/masters") {
    const body = await readJsonBody(req);
    const { fullName } = validateMasterCreate(body);
    const master = await repo.createMaster(fullName);
    sendJson(res, 201, { master });
    return;
  }

  const masterMatch = /^\/api\/masters\/([^/]+)$/.exec(pathname);
  if (masterMatch) {
    const masterId = validateUuid(
      decodeURIComponent(masterMatch[1]),
      "мастера",
    );
    if (method === "PATCH") {
      const body = await readJsonBody(req);
      const { fullName } = validateMasterUpdate(body, masterId);
      const master = await repo.updateMaster(masterId, fullName);
      sendJson(res, 200, { master });
      return;
    }
    if (method === "DELETE") {
      await repo.deleteMaster(masterId);
      sendNoContent(res);
      return;
    }
  }

  if (method === "POST" && pathname === "/api/requests") {
    const body = await readJsonBody(req);
    const input = validateRequestCreate(body);
    const created = await repo.createRequest(input);
    sendJson(res, 201, { request: created });
    return;
  }

  const transferMatch = /^\/api\/requests\/([^/]+)\/transfer$/.exec(pathname);
  if (transferMatch && method === "POST") {
    const requestId = validateUuid(
      decodeURIComponent(transferMatch[1]),
      "заявки",
    );
    const body = await readJsonBody(req);
    const { targetMasterId } = validateTransfer(body);
    const updated = await repo.transferRequest(requestId, targetMasterId);
    sendJson(res, 200, { request: updated });
    return;
  }

  const requestMatch = /^\/api\/requests\/([^/]+)$/.exec(pathname);
  if (requestMatch) {
    const requestId = validateUuid(
      decodeURIComponent(requestMatch[1]),
      "заявки",
    );
    if (method === "PATCH") {
      const body = await readJsonBody(req);
      const patch = validateRequestUpdate(body, requestId);
      const updated = await repo.updateRequest(requestId, patch);
      sendJson(res, 200, { request: updated });
      return;
    }
    if (method === "DELETE") {
      await repo.deleteRequest(requestId);
      sendNoContent(res);
      return;
    }
  }

  throw new AppError(
    404,
    "NOT_FOUND",
    `Маршрут ${method} ${pathname} не найден.`,
  );
}

async function serveStaticFile(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  publicDir: string,
): Promise<void> {
  const method = req.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Method Not Allowed");
    return;
  }

  const relativePath =
    pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const resolvedPublicDir = resolve(publicDir);
  const resolvedTarget = resolve(resolvedPublicDir, relativePath);

  if (
    resolvedTarget !== resolvedPublicDir &&
    !resolvedTarget.startsWith(resolvedPublicDir + sep)
  ) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  try {
    const info = await stat(resolvedTarget);
    if (!info.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }

    const content = await readFile(resolvedTarget);
    const contentType =
      MIME_TYPES[extname(resolvedTarget)] ?? "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-cache",
    });
    if (method === "HEAD") {
      res.end();
      return;
    }
    res.end(content);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
  }
}

export function createAppHandler(
  repo: DispatchRepository,
  publicDir: string,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    let pathname = "/";
    try {
      const parsedUrl = new URL(req.url ?? "/", "http://localhost");
      pathname = parsedUrl.pathname;
    } catch {
      sendError(
        res,
        new AppError(400, "INVALID_URL", "Некорректный URL запроса."),
      );
      return;
    }

    if (pathname.startsWith("/api/")) {
      try {
        await handleApiRoute(req, res, pathname, repo);
      } catch (err) {
        if (err instanceof AppError) {
          sendError(res, err);
          return;
        }
        console.error("Unexpected API error:", err);
        sendError(
          res,
          new AppError(
            500,
            "INTERNAL_ERROR",
            "Внутренняя ошибка сервера при обработке запроса.",
          ),
        );
      }
      return;
    }

    await serveStaticFile(req, res, pathname, publicDir);
  };
}
