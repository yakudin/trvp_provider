import type { DbClient } from "./db.ts";
import { AppError, mapPgError } from "./errors.ts";
import type {
  AppConfig,
  DifficultyLevel,
  MasterWithRequests,
  ServiceRequest,
} from "./types.ts";

interface MasterRow {
  id: string;
  full_name: string;
  created_at: Date;
}

interface DifficultyRow {
  id: number;
  code: string;
  title: string;
  units: number;
  sort_order: number;
}

interface RequestJoinedRow {
  id: string;
  master_id: string;
  address: string;
  difficulty_id: number;
  difficulty_code: string;
  difficulty_title: string;
  difficulty_units: number;
  created_at: Date;
}

function toServiceRequest(row: RequestJoinedRow): ServiceRequest {
  return {
    id: row.id,
    masterId: row.master_id,
    address: row.address,
    difficultyId: Number(row.difficulty_id),
    difficultyCode: row.difficulty_code,
    difficultyTitle: row.difficulty_title,
    difficultyUnits: Number(row.difficulty_units),
    createdAt: row.created_at.toISOString(),
  };
}

function toDifficultyLevel(row: DifficultyRow): DifficultyLevel {
  return {
    id: Number(row.id),
    code: row.code,
    title: row.title,
    units: Number(row.units),
    sortOrder: Number(row.sort_order),
  };
}

export class DispatchRepository {
  private readonly sql: DbClient;

  constructor(sql: DbClient) {
    this.sql = sql;
  }

  async getMaxMasterLoad(): Promise<number> {
    const rows = await this.sql<{ max_master_load: number }[]>`
      SELECT max_master_load
      FROM system_config
      WHERE singleton = TRUE
    `;
    return rows[0] ? Number(rows[0].max_master_load) : 10;
  }

  async getConfig(): Promise<AppConfig> {
    const [maxMasterLoad, levelRows] = await Promise.all([
      this.getMaxMasterLoad(),
      this.sql<DifficultyRow[]>`
        SELECT id, code, title, units, sort_order
        FROM difficulty_levels
        ORDER BY sort_order ASC, id ASC
      `,
    ]);

    return {
      maxMasterLoad,
      difficultyLevels: levelRows.map(toDifficultyLevel),
    };
  }

  async listMastersWithRequests(): Promise<{
    maxMasterLoad: number;
    masters: MasterWithRequests[];
  }> {
    const [maxMasterLoad, masterRows, requestRows] = await Promise.all([
      this.getMaxMasterLoad(),
      this.sql<MasterRow[]>`
        SELECT id, full_name, created_at
        FROM masters
        ORDER BY created_at ASC, id ASC
      `,
      this.sql<RequestJoinedRow[]>`
        SELECT
          r.id,
          r.master_id,
          r.address,
          r.difficulty_id,
          dl.code AS difficulty_code,
          dl.title AS difficulty_title,
          dl.units AS difficulty_units,
          r.created_at
        FROM requests AS r
        JOIN difficulty_levels AS dl ON dl.id = r.difficulty_id
        ORDER BY r.created_at ASC, r.id ASC
      `,
    ]);

    const requestsByMaster = new Map<string, ServiceRequest[]>();
    for (const row of requestRows) {
      const reqItem = toServiceRequest(row);
      const list = requestsByMaster.get(reqItem.masterId);
      if (list) {
        list.push(reqItem);
      } else {
        requestsByMaster.set(reqItem.masterId, [reqItem]);
      }
    }

    const masters: MasterWithRequests[] = masterRows.map((m) => {
      const assigned = requestsByMaster.get(m.id) ?? [];
      const currentLoad = assigned.reduce(
        (sum, item) => sum + item.difficultyUnits,
        0,
      );
      return {
        id: m.id,
        fullName: m.full_name,
        currentLoad,
        maxLoad: maxMasterLoad,
        createdAt: m.created_at.toISOString(),
        requests: assigned,
      };
    });

    return { maxMasterLoad, masters };
  }

  async createMaster(fullName: string): Promise<MasterWithRequests> {
    const maxMasterLoad = await this.getMaxMasterLoad();
    try {
      const rows = await this.sql<MasterRow[]>`
        INSERT INTO masters (full_name)
        VALUES (${fullName})
        RETURNING id, full_name, created_at
      `;
      const row = rows[0];
      return {
        id: row.id,
        fullName: row.full_name,
        currentLoad: 0,
        maxLoad: maxMasterLoad,
        createdAt: row.created_at.toISOString(),
        requests: [],
      };
    } catch (err) {
      throw mapPgError(err) ?? err;
    }
  }

  async updateMaster(
    id: string,
    fullName: string,
  ): Promise<MasterWithRequests> {
    try {
      const rows = await this.sql<MasterRow[]>`
        UPDATE masters
        SET full_name = ${fullName}
        WHERE id = ${id}
        RETURNING id, full_name, created_at
      `;
      const row = rows[0];
      if (!row) {
        throw new AppError(
          404,
          "MASTER_NOT_FOUND",
          "Мастер с указанным ID не найден.",
        );
      }

      const [maxMasterLoad, requestRows] = await Promise.all([
        this.getMaxMasterLoad(),
        this.sql<RequestJoinedRow[]>`
          SELECT
            r.id,
            r.master_id,
            r.address,
            r.difficulty_id,
            dl.code AS difficulty_code,
            dl.title AS difficulty_title,
            dl.units AS difficulty_units,
            r.created_at
          FROM requests AS r
          JOIN difficulty_levels AS dl ON dl.id = r.difficulty_id
          WHERE r.master_id = ${id}
          ORDER BY r.created_at ASC, r.id ASC
        `,
      ]);

      const assigned = requestRows.map(toServiceRequest);
      const currentLoad = assigned.reduce(
        (sum, item) => sum + item.difficultyUnits,
        0,
      );

      return {
        id: row.id,
        fullName: row.full_name,
        currentLoad,
        maxLoad: maxMasterLoad,
        createdAt: row.created_at.toISOString(),
        requests: assigned,
      };
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }
      throw mapPgError(err) ?? err;
    }
  }

  async deleteMaster(id: string): Promise<void> {
    try {
      const rows = await this.sql<{ id: string }[]>`
        DELETE FROM masters
        WHERE id = ${id}
        RETURNING id
      `;
      if (rows.length === 0) {
        throw new AppError(
          404,
          "MASTER_NOT_FOUND",
          "Мастер с указанным ID не найден.",
        );
      }
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }
      throw mapPgError(err, "delete_master") ?? err;
    }
  }

  private async getRequestById(id: string): Promise<ServiceRequest | null> {
    const rows = await this.sql<RequestJoinedRow[]>`
      SELECT
        r.id,
        r.master_id,
        r.address,
        r.difficulty_id,
        dl.code AS difficulty_code,
        dl.title AS difficulty_title,
        dl.units AS difficulty_units,
        r.created_at
      FROM requests AS r
      JOIN difficulty_levels AS dl ON dl.id = r.difficulty_id
      WHERE r.id = ${id}
    `;
    return rows[0] ? toServiceRequest(rows[0]) : null;
  }

  async createRequest(input: {
    masterId: string;
    address: string;
    difficultyId: number;
  }): Promise<ServiceRequest> {
    try {
      const rows = await this.sql<{ id: string }[]>`
        INSERT INTO requests (master_id, address, difficulty_id)
        VALUES (${input.masterId}, ${input.address}, ${input.difficultyId})
        RETURNING id
      `;
      const created = await this.getRequestById(rows[0].id);
      if (!created) {
        throw new Error("Created request disappeared unexpectedly");
      }
      return created;
    } catch (err) {
      throw mapPgError(err) ?? err;
    }
  }

  async updateRequest(
    id: string,
    patch: { address?: string; difficultyId?: number; masterId?: string },
  ): Promise<ServiceRequest> {
    try {
      const existingRows = await this.sql<
        {
          id: string;
          master_id: string;
          address: string;
          difficulty_id: number;
        }[]
      >`
        SELECT id, master_id, address, difficulty_id
        FROM requests
        WHERE id = ${id}
      `;
      const existing = existingRows[0];
      if (!existing) {
        throw new AppError(
          404,
          "REQUEST_NOT_FOUND",
          "Заявка с указанным ID не найдена.",
        );
      }

      const nextAddress = patch.address ?? existing.address;
      const nextDifficultyId =
        patch.difficultyId ?? Number(existing.difficulty_id);
      const nextMasterId = patch.masterId ?? existing.master_id;

      await this.sql`
        UPDATE requests
        SET address = ${nextAddress},
            difficulty_id = ${nextDifficultyId},
            master_id = ${nextMasterId}
        WHERE id = ${id}
      `;

      const updated = await this.getRequestById(id);
      if (!updated) {
        throw new AppError(
          404,
          "REQUEST_NOT_FOUND",
          "Заявка с указанным ID не найдена.",
        );
      }
      return updated;
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }
      throw mapPgError(err) ?? err;
    }
  }

  async transferRequest(
    id: string,
    targetMasterId: string,
  ): Promise<ServiceRequest> {
    return this.updateRequest(id, { masterId: targetMasterId });
  }

  async deleteRequest(id: string): Promise<void> {
    try {
      const rows = await this.sql<{ id: string }[]>`
        DELETE FROM requests
        WHERE id = ${id}
        RETURNING id
      `;
      if (rows.length === 0) {
        throw new AppError(
          404,
          "REQUEST_NOT_FOUND",
          "Заявка с указанным ID не найдена.",
        );
      }
    } catch (err) {
      if (err instanceof AppError) {
        throw err;
      }
      throw mapPgError(err) ?? err;
    }
  }
}
