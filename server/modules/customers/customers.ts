import type { Express, Request } from 'express';
import type { ClientSession } from 'mongodb';
import { z } from 'zod';
import type { Database } from "../../db.js";
import type { Core, Authority } from "../../shared/core-contract.js";
import { customerInput, noteInput, normalizePhone } from "../../../shared/business.js";
import { id } from "../../../shared/validation.js";
import { fail } from "../../security.js";
import { businessStore } from "../../shared/database/customers-store.js";
import {
  base,
  activeBranch,
  checkVersion,
  customerFor,
  must,
  nextCode,
  normalizeSearch,
  scoped,
  searchKeys,
  timeline,
} from "../../shared/business-context.js";
import { customerPipeline, pageQuery } from "./queries.js";
import {Temporal} from '@js-temporal/polyfill'
const zoned=(date:Date,timezone:string)=>Temporal.Instant.fromEpochMilliseconds(date.getTime()).toZonedDateTimeISO(timezone)
import type { Customer } from "../../shared/contracts/customers.js";
export async function createCustomer(
  db: Database,
  core: Core,
  req: Request,
  session: ClientSession,
  auth: Authority,
  input: z.infer<typeof customerInput>,
): Promise<Customer> {
  const store = businessStore(db),
    branchId = await activeBranch(
      db,
      auth.user,
      input.branchId ?? core.context(req).activeBranch,
      session,
    );
  if (
    input.birthday &&
    input.birthday > zoned(new Date(), 'Asia/Ho_Chi_Minh').toPlainDate().toString()
  )
    fail(400, 'INVALID_BIRTHDAY', 'Ngày sinh không được trong tương lai.');
  if (
    input.tags.length &&
    (await store.tags.countDocuments({ _id: { $in: input.tags }, active: true }, { session })) !==
      input.tags.length
  )
    fail(400, 'INVALID_TAG', 'Tag không tồn tại hoặc đã khóa.');
  const duplicate = input.phone
    ? await store.customers.findOne(
        { branchId, normalizedPhone: input.phone, status: { $ne: 'MERGED' } },
        { session },
      )
    : null;
  if (duplicate) {
    if (!input.allowDuplicate)
      fail(409, 'CUSTOMER_DUPLICATE', 'Đã có khách sử dụng số điện thoại này.');
    must(auth, 'customers.duplicate_override');
  }
  const settings = await db.settings.findOne({ _id: 'system' }, { session });
  if (!settings) fail(409, 'SEED_REQUIRED', 'Chưa khởi tạo cấu hình.');
  const { allowDuplicate: _allowDuplicate, ...data } = input;
  const customer: Customer = {
    ...base(auth.user._id),
    ...data,
    branchId,
    customerCode: await nextCode(db, 'customer', settings!.customerCodePrefix, session),
    normalizedPhone: input.phone,
    searchKeys: searchKeys(input.fullName),
    lastVisitAt: null,
    mergedIntoCustomerId: null,
  };
  await store.customers.insertOne(customer, { session });
  if (input.note)
    await store.notes.insertOne(
      {
        ...base(auth.user._id),
        customerId: customer._id,
        originalCustomerId: customer._id,
        branchId,
        content: input.note,
        updatedBy: auth.user._id,
      },
      { session },
    );
  await timeline(db, core, req, session, auth, customer, 'CUSTOMER_CREATED', customer._id, {
    duplicateAcknowledged: !!duplicate,
  });
  await core.record(req, session, auth.user, 'CREATE', 'customers', customer._id, null, customer, [
    branchId,
  ]);
  return customer;
}
export function registerCustomers(app: Express, db: Database, core: Core) {
  const store = businessStore(db);
  app.get('/api/customers/duplicates', core.guard('customers.create'), async (req, res) => {
    const q = z
        .object({
          phone: z.string().max(30).optional(),
          name: z.string().max(100).optional(),
          branchId: id.optional(),
        })
        .parse(req.query),
      auth = core.context(req);
    const branchId = await activeBranch(db, auth.user, q.branchId ?? auth.activeBranch);
    const phone = normalizePhone(q.phone);
    const clauses = [
      ...(phone ? [{ normalizedPhone: phone }] : []),
      ...(q.name ? [{ searchKeys: normalizeSearch(q.name) }] : []),
    ];
    res.json(
      clauses.length
        ? await store.customers
            .find(
              { branchId, status: { $ne: 'MERGED' }, $or: clauses },
              { projection: { _id: 1, fullName: 1, phone: 1, customerCode: 1, branchId: 1 } },
            )
            .limit(10)
            .toArray()
        : [],
    );
  });
  app.get('/api/customers', core.guard('customers.view'), async (req, res) => {
    const { page, limit } = pageQuery(req),
      pipeline = customerPipeline(req, core.context(req).user);
    const [result] = await store.customers
      .aggregate<{ items: unknown[]; total: { count: number }[] }>([
        ...pipeline,
        {
          $facet: {
            items: [
              { $skip: (page - 1) * limit },
              { $limit: limit },
              { $project: { searchKeys: 0 } },
            ],
            total: [{ $count: 'count' }],
          },
        },
      ])
      .toArray();
    res.json({ items: result?.items ?? [], total: result?.total[0]?.count ?? 0, page, limit });
  });
  app.post('/api/customers', core.guard('customers.create'), async (req, res) => {
    const input = customerInput.parse(req.body);
    res
      .status(201)
      .json(
        await core.mutate(req, 'customers.create', (session, auth) =>
          createCustomer(db, core, req, session, auth, input),
        ),
      );
  });
  app.get('/api/customers/:id', core.guard('customers.view'), async (req, res) =>
    res.json(await customerFor(db, core.context(req).user, id.parse(req.params.id))),
  );
  app.put('/api/customers/:id', core.guard('customers.update'), async (req, res) => {
    const targetId = id.parse(req.params.id),
      { version, ...raw } = z
        .object({ version: z.number().int().positive() })
        .passthrough()
        .parse(req.body),
      input = customerInput.parse(raw);
    const result = await core.mutate(req, 'customers.update', async (session, auth) => {
      const before = await customerFor(db, auth.user, targetId, session);
      if (before.status === 'MERGED') fail(409, 'CUSTOMER_MERGED', 'Khách hàng đã hợp nhất.');
      checkVersion(before, version);
      const branchId = await activeBranch(
        db,
        auth.user,
        input.branchId ?? before.branchId,
        session,
      );
      if (
        branchId !== before.branchId &&
        (await db.db.collection('rentals').countDocuments({customerId:targetId},{session}))
      )
        fail(409, 'CUSTOMER_REFERENCED', 'Khách đã có giao dịch; không đổi cơ sở gốc.');
      if (
        input.tags.length &&
        (await store.tags.countDocuments(
          { _id: { $in: input.tags }, $or: [{ active: true }, { _id: { $in: before.tags } }] },
          { session },
        )) !== input.tags.length
      )
        fail(400, 'INVALID_TAG', 'Tag không hợp lệ.');
      if (
        input.birthday &&
        input.birthday > zoned(new Date(), 'Asia/Ho_Chi_Minh').toPlainDate().toString()
      )
        fail(400, 'INVALID_BIRTHDAY', 'Ngày sinh không được trong tương lai.');
      if (
        input.phone &&
        (input.phone !== before.phone || branchId !== before.branchId) &&
        (await store.customers.findOne(
          {
            _id: { $ne: targetId },
            branchId,
            normalizedPhone: input.phone,
            status: { $ne: 'MERGED' },
          },
          { session },
        ))
      ) {
        if (!input.allowDuplicate)
          fail(409, 'CUSTOMER_DUPLICATE', 'Đã có khách sử dụng số điện thoại này.');
        must(auth, 'customers.duplicate_override');
      }
      const { allowDuplicate: _allowDuplicate, ...data } = input;
      const after = await store.customers.findOneAndUpdate(
        { _id: targetId, version },
        {
          $set: {
            ...data,
            branchId,
            normalizedPhone: input.phone,
            searchKeys: searchKeys(input.fullName),
            updatedAt: new Date(),
          },
          $inc: { version: 1 },
        },
        { session, returnDocument: 'after' },
      );
      if (input.note && input.note !== before.note)
        await store.notes.insertOne(
          {
            ...base(auth.user._id),
            customerId: targetId,
            originalCustomerId: targetId,
            branchId,
            content: input.note,
            updatedBy: auth.user._id,
          },
          { session },
        );
      if (branchId !== before.branchId) {
        await store.notes.updateMany({ customerId: targetId }, { $set: { branchId } }, { session });
        await store.timeline.updateMany(
          { customerId: targetId },
          { $set: { branchId } },
          { session },
        );
      }
      await timeline(db, core, req, session, auth, after!, 'CUSTOMER_UPDATED', targetId, {
        status: input.status,
      });
      await core.record(
        req,
        session,
        auth.user,
        input.status === 'BLOCKED' ? 'BLOCK' : 'UPDATE',
        'customers',
        targetId,
        before,
        after,
        [...new Set([before.branchId, branchId])],
      );
      return after;
    });
    res.json(result);
  });
  app.get('/api/customers/:id/notes', core.guard('customer_notes.view'), async (req, res) => {
    const customer = await customerFor(db, core.context(req).user, id.parse(req.params.id)),
      { page, limit } = pageQuery(req);
    const filter = { customerId: customer._id, ...scoped(core.context(req).user) };
    res.json({
      items: await store.notes
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      total: await store.notes.countDocuments(filter),
      page,
      limit,
    });
  });
  app.post('/api/customers/:id/notes', core.guard('customer_notes.create'), async (req, res) => {
    const targetId = id.parse(req.params.id),
      input = noteInput.parse(req.body);
    const result = await core.mutate(req, 'customer_notes.create', async (session, auth) => {
      const customer = await customerFor(db, auth.user, targetId, session, true);
      const note = {
        ...base(auth.user._id),
        customerId: targetId,
        originalCustomerId: targetId,
        branchId: customer.branchId,
        content: input.content,
        updatedBy: auth.user._id,
      };
      await store.notes.insertOne(note, { session });
      await timeline(db, core, req, session, auth, customer, 'NOTE_CREATED', note._id);
      await core.record(req, session, auth.user, 'CREATE', 'customer_notes', note._id, null, note, [
        customer.branchId,
      ]);
      return note;
    });
    res.status(201).json(result);
  });
  app.put(
    '/api/customers/:id/notes/:noteId',
    core.guard('customer_notes.update'),
    async (req, res) => {
      const customerId = id.parse(req.params.id),
        noteId = id.parse(req.params.noteId),
        input = noteInput.extend({ version: z.number().int().positive() }).strict().parse(req.body);
      const result = await core.mutate(req, 'customer_notes.update', async (session, auth) => {
        const customer = await customerFor(db, auth.user, customerId, session);
        const before = await store.notes.findOne({ _id: noteId, customerId }, { session });
        if (!before) return fail(404, 'NOT_FOUND', 'Không tìm thấy ghi chú.');
        checkVersion(before, input.version);
        const after = await store.notes.findOneAndUpdate(
          { _id: noteId, version: input.version },
          {
            $set: { content: input.content, updatedBy: auth.user._id, updatedAt: new Date() },
            $inc: { version: 1 },
          },
          { session, returnDocument: 'after' },
        );
        await core.record(
          req,
          session,
          auth.user,
          'UPDATE',
          'customer_notes',
          noteId,
          before,
          after,
          [customer.branchId],
        );
        return after;
      });
      res.json(result);
    },
  );
  app.get('/api/customers/:id/timeline', core.guard('customers.view'), async (req, res) => {
    const customer = await customerFor(db, core.context(req).user, id.parse(req.params.id)),
      { page, limit } = pageQuery(req),
      filter = { customerId: customer._id, ...scoped(core.context(req).user) };
    res.json({
      items: await store.timeline
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      total: await store.timeline.countDocuments(filter),
      page,
      limit,
    });
  });
}
