import type { z } from 'zod';
import type { branchInput, roleInput, employeeInput, settingsInput } from "../../../shared/validation";
export type Base = { _id: string; createdAt: string; updatedAt: string; version: number };
export type Role = Base & z.infer<typeof roleInput> & { isSystem: boolean; employeeCount: number };
export type Branch = Base & z.infer<typeof branchInput>;
export type Employee = Base &
  Omit<z.infer<typeof employeeInput>, 'temporaryPassword'> & {
    employeeCode: string;
    lastLoginAt: string | null;
    permissions?: string[];
  };
export type CurrentUser = Employee & {
  id: string;
  roles: Role[];
  permissions: string[];
  branches: Branch[];
  activeBranch: string | null;
  preferences: Pick<
    Settings,
    | 'clubName'
    | 'logo'
    | 'locale'
    | 'timezone'
    | 'currency'
    | 'dateFormat'
    | 'timeFormat'
    | 'defaultOpeningTime'
    | 'defaultClosingTime'
  >;
};
export type Settings = Base & z.infer<typeof settingsInput>;
export type Audit = {
  _id: string;
  actorId: string;
  actorName: string;
  action: string;
  module: string;
  entityId: string;
  branchId: string | null;
  branchIds: string[];
  before: unknown;
  after: unknown;
  ip: string;
  userAgent: string;
  createdAt: string;
};
export type Page<T> = { items: T[]; total: number; page: number; limit: number };
