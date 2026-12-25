import type { Request, RequestHandler } from 'express';
import type { ClientSession } from 'mongodb';
import type { User, Role } from "../db.js";
export type Authority = { user: User; roles: Role[]; permissions: string[] };
export type Context = Authority & { sessionId: string; activeBranch: string | null };
export type Core = {
  context: (req: Request) => Context;
  guard: (permission: string) => RequestHandler;
  mutate: <T>(
    req: Request,
    permission: string | null,
    fn: (session: ClientSession, auth: Authority) => Promise<T>,
  ) => Promise<T>;
  record: (
    req: Request,
    session: ClientSession,
    actor: User,
    action: string,
    module: string,
    entityId: string,
    before: unknown,
    after: unknown,
    branchIds?: string[],
  ) => Promise<void>;
};
