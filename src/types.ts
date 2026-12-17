export interface DifficultyLevel {
  id: number;
  code: string;
  title: string;
  units: number;
  sortOrder: number;
}

export interface ServiceRequest {
  id: string;
  masterId: string;
  address: string;
  difficultyId: number;
  difficultyCode: string;
  difficultyTitle: string;
  difficultyUnits: number;
  createdAt: string;
}

export interface MasterWithRequests {
  id: string;
  fullName: string;
  currentLoad: number;
  maxLoad: number;
  createdAt: string;
  requests: ServiceRequest[];
}

export interface AppConfig {
  maxMasterLoad: number;
  difficultyLevels: DifficultyLevel[];
}

export interface LoadLimitDetails {
  masterId?: string;
  currentLoad: number;
  addedUnits: number;
  projectedLoad: number;
  maxLoad: number;
}

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}
