import { z } from 'zod';
import type { Document } from 'mongodb';
import type { Request } from 'express';
import type { User } from "../../db.js";
import { id } from "../../../shared/validation.js";
import { normalizePhone, sources } from "../../../shared/business.js";
import { canAccessBranch, fail } from "../../security.js";
import { normalizeSearch, scoped } from "../../shared/business-context.js";
export const pageQuery = (req: Request) =>
  z
    .object({
      page: z.coerce.number().int().min(1).max(100000).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(20),
    })
    .parse(req.query);
export const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function customerPipeline(req: Request, user: User): Document[] {
  const q = z
    .object({
      search: z.string().max(100).optional(),
      status: z.enum(['ACTIVE', 'INACTIVE', 'BLOCKED', 'MERGED']).optional(),
      tag: id.optional(),
      branch: id.optional(),
      source: z.enum(sources).optional(),
      sort: z.enum(['createdAt', 'fullName', 'customerCode', 'lastVisitAt']).default('createdAt'),
      direction: z.enum(['asc', 'desc']).default('desc'),
    })
    .parse(req.query);
  if (q.branch && !canAccessBranch(user, q.branch))
    fail(403, 'BRANCH_DENIED', 'Cơ sở không được phép.');
  const filter: Document = { ...scoped(user), status: q.status ?? { $ne: 'MERGED' } };
  if (q.branch) filter.branchId = q.branch;
  if (q.tag) filter.tags = q.tag;
  if (q.source) filter.source = q.source;
  if (q.search) {
    const text = normalizeSearch(q.search);
    filter.$or = [
      { searchKeys: text },
      { customerCode: { $regex: `^${escapeRegex(q.search.toUpperCase())}` } },
      ...(/^[+\d\s().-]+$/.test(q.search)
        ? [{ normalizedPhone: { $regex: `^${escapeRegex(normalizePhone(q.search) ?? '')}` } }]
        : []),
    ];
  }
  const pipeline: Document[] = [{$match:filter}]
  pipeline.push({ $sort: { [q.sort]: q.direction === 'asc' ? 1 : -1, _id: 1 } });
  return pipeline;
}
