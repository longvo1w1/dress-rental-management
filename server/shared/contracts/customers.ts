import type { z } from 'zod';
import type { Base } from "../../db.js";
import type {
  customerInput,
  tagInput,
} from "../../../shared/business.js";
export type BusinessBase = Base & { createdBy: string };
export type Customer = BusinessBase &
  Omit<z.infer<typeof customerInput>, 'allowDuplicate' | 'branchId' | 'status'> & {
    branchId: string;
    customerCode: string;
    normalizedPhone: string | null;
    searchKeys: string[];
    status: 'ACTIVE' | 'INACTIVE' | 'BLOCKED' | 'MERGED';
    lastVisitAt: Date | null;
    mergedIntoCustomerId: string | null;
  };
export type CustomerTag = BusinessBase & z.infer<typeof tagInput>;
export type CustomerNote = BusinessBase & {
  customerId: string;
  originalCustomerId: string;
  branchId: string;
  content: string;
  updatedBy: string;
};
export type Timeline = BusinessBase & {
  customerId: string;
  originalCustomerId: string;
  branchId: string;
  action: string;
  entityId: string;
  actorName: string;
  details: Record<string, unknown>;
};
export type ImportRow = {
  row: number;
  data: Record<string, unknown>;
  errors: string[];
  warnings: string[];
  duplicates: { _id: string; fullName: string; customerCode: string; phone: string | null }[];
};
export type ImportResult = {
  total: number;
  success: number;
  skipped: number;
  failed: number;
  errors: { row: number; message: string }[];
  customerIds: string[];
};
export type CustomerImport = BusinessBase & {
  branchId: string;
  expiresAt: Date;
  status: 'PREVIEW' | 'COMMITTED';
  fileHash: string;
  rows: ImportRow[];
  result: ImportResult | null;
};
