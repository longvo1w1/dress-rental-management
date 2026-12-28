import express, { type Express } from 'express';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { Binary } from 'mongodb';
import sharp from 'sharp';
import {
  cloudConfig,
  usage,
  cleanImages,
  pendingImages,
  uploadProduct,
  readProduct,
} from './cloudinary.js';
import { z } from 'zod';
import type { Database } from '../../db.js';
import type { Core } from '../../shared/core-contract.js';
import { storeFor, ensure } from './context.js';
const key = () =>
  Buffer.from(
    z
      .string()
      .regex(/^[a-f0-9]{64}$/i)
      .parse(process.env.RENTAL_IMAGE_KEY),
    'hex',
  );
export function registerImages(app: Express, db: Database, core: Core) {
  const { photos, products, orders, branch, change } = storeFor(db, core);

  const route = '/api/integrations/cloudinary';
  const checks = db.db.collection<{
    _id: string;
    checkedAt: Date;
    online: boolean;
    bytes?: number | null;
    limit?: number | null;
  }>('imageChecks');
  const queue = pendingImages(db);
  const admin = [core.guard('settings.view'), core.guard('settings.update')];
  app.get(route, ...admin, async (req, res) => {
    const branchId = await branch(req),
      cloud = cloudConfig()?.cloud;
    const scope = { branchId, kind: 'product' as const };
    const [total, remote, pending, failed, probe, last] = await Promise.all([
      photos.countDocuments(scope),
      photos.countDocuments({ ...scope, 'asset.cloud': { $exists: true } }),
      queue.countDocuments(),
      queue.countDocuments({ failed: true }),
      queue.countDocuments({ probe: branchId }),
      checks.findOne({ _id: cloud ?? 'local' }),
    ]);
    res.json({
      cloud,
      folder: 'dress-rental/products',
      total,
      remote,
      pending,
      failed,
      probe,
      last,
    });
  });
  app.post(route + '/:action', ...admin, async (req, res) => {
    const branchId = await branch(req),
      cloud = cloudConfig()?.cloud;
    ensure(cloud, 'Chưa cấu hình Cloudinary');
    const action = z.enum(['check', 'upload', 'remove', 'retry']).parse(req.params.action);
    if (action === 'check') {
      const checkedAt = new Date();
      try {
        const info = await usage();
        await checks.replaceOne(
          { _id: cloud },
          { online: true, checkedAt, ...info },
          { upsert: true },
        );
      } catch (e) {
        await checks.replaceOne({ _id: cloud }, { online: false, checkedAt }, { upsert: true });
        throw e;
      }
    } else if (action === 'upload') {
      const id = randomUUID();
      const asset = await uploadProduct(
        db,
        id,
        await sharp({ create: { width: 48, height: 64, channels: 3, background: '#183b36' } })
          .png()
          .toBuffer(),
        'png',
      );
      ensure(asset);
      await queue.updateOne({ _id: id }, { $set: { probe: branchId } });
      await readProduct(asset, 160);
    } else {
      const jobs = await queue
        .find(action === 'remove' ? { probe: branchId, cloud } : { failed: true, cloud })
        .limit(10)
        .toArray();
      for (const { _id } of jobs) {
        await queue.updateOne({ _id }, { $set: { after: new Date() } });
        await cleanImages(db, _id);
        ensure(!(await queue.findOne({ _id })), 'Chưa xóa được ảnh, sẽ tự thử lại');
      }
    }
    res.json({ ok: true });
  });
  app.get('/api/rentals/:id/photos', core.guard('rentals.view'), async (req, res) =>
    res.json(
      await photos
        .find(
          { branchId: await branch(req), subject: req.params.id },
          { projection: { _id: 1, kind: 1 } },
        )
        .toArray(),
    ),
  );
  app.post(
    '/api/rental-images/:id/:kind',
    (req, res, next) => {
      const permission =
        req.params.kind === 'product'
          ? 'catalog'
          : ['in', 'damage'].includes(req.params.kind)
            ? 'inspect'
            : 'handover';
      core.guard('rentals.' + permission)(req, res, next);
    },
    express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '8mb' }),
    async (req, res) => {
      const subject = z.uuid().parse(req.params.id),
        kind = z.enum(['product', 'front', 'back', 'out', 'in', 'damage']).parse(req.params.kind);
      const perm =
        kind === 'product' ? 'catalog' : ['in', 'damage'].includes(kind) ? 'inspect' : 'handover';
      ensure(Buffer.isBuffer(req.body) && req.body.length, 'Chọn ảnh JPG, PNG hoặc WebP.');
      const image = sharp(req.body, { limitInputPixels: 25000000 });
      const metadata = await image.metadata().catch(() => null);
      ensure(
        metadata &&
          req.is('image/' + metadata.format) &&
          ['jpeg', 'png', 'webp'].includes(metadata.format),
        'Định dạng ảnh không hợp lệ.',
      );
      const format =
        kind === 'product' && (metadata.format === 'png' || metadata.format === 'webp')
          ? metadata.format
          : 'jpeg';
      const data = await image
        .rotate()
        .resize(1800, 1800, { fit: 'inside', withoutEnlargement: true })
        .toFormat(format, { quality: 88 })
        .toBuffer()
        .catch(() => null);
      ensure(data, 'Ảnh không hợp lệ');
      const _id = randomUUID();
      const scope = await branch(req);
      if (kind === 'product') {
        ensure(
          await products.findOne({ _id: subject, branchId: scope }),
          'Không tìm thấy sản phẩm',
        );
      }
      const asset = kind === 'product' ? await uploadProduct(db, _id, data, format) : null;
      let bytes: Binary | undefined;
      if (!asset) {
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', key(), iv);
        bytes = new Binary(
          Buffer.concat([
            iv,
            cipher.update(
              format === 'jpeg' ? data : await sharp(data).jpeg({ quality: 88 }).toBuffer(),
            ),
            cipher.final(),
            cipher.getAuthTag(),
          ]),
        );
      }
      res.json(
        await change(req, 'rentals.' + perm, 'UPLOAD', async (session, branchId) => {
          ensure(scope === branchId);
          if (asset)
            ensure(
              (await pendingImages(db).deleteOne({ _id, after: { $gt: new Date() } }, { session }))
                .deletedCount,
            );
          if (kind === 'product')
            ensure(
              (
                await products.updateOne(
                  { _id: subject, branchId },
                  { $push: { images: _id } },
                  { session },
                )
              ).matchedCount,
            );
          else {
            const o = await orders.findOne({ _id: subject, branchId }, { session });
            ensure(o && o.state === (['in', 'damage'].includes(kind) ? 'out' : 'reserved'));
            if (kind === 'front' || kind === 'back') ensure(o.identity);
          }
          await photos.insertOne(
            { _id, branchId, subject, kind, ...(asset ? { asset } : { bytes }) },
            { session },
          );
          return { _id };
        }),
      );
    },
  );
  for (const verb of ['get', 'delete'] as const)
    app[verb]('/api/rental-images/:id', async (req, res) => {
      const _id = z.uuid().parse(req.params.id),
        branchId = await branch(req);
      const p = await photos.findOne({ _id, branchId }, { projection: { kind: 1, subject: 1 } });
      ensure(p, 'Không có ảnh');
      const grant =
        p.kind === 'product'
          ? verb === 'get'
            ? 'view'
            : 'catalog'
          : ['front', 'back'].includes(p.kind)
            ? 'identity'
            : 'evidence';
      const width =
        verb === 'get' && p.kind === 'product' && req.query.w
          ? Number(z.enum(['96', '160', '320', '640']).parse(req.query.w))
          : undefined;
      const row =
        width && core.context(req).permissions.includes('rentals.view')
          ? await photos.findOne({ _id, branchId, kind: 'product' })
          : await change(
              req,
              'rentals.' + grant,
              verb === 'get' ? 'VIEW_IMAGE' : 'DELETE_IMAGE',
              async (session, b) => {
                const img = await photos.findOne({ _id, branchId: b }, { session });
                ensure(img);
                if (verb === 'delete') {
                  if (img.asset && img.kind === 'product')
                    await pendingImages(db).insertOne(
                      { _id, ...img.asset, after: new Date() },
                      { session },
                    );
                  await photos.deleteOne({ _id }, { session });
                  if (p.kind === 'product')
                    await products.updateOne(
                      { _id: p.subject },
                      { $pull: { images: _id } },
                      { session },
                    );
                }
                return img;
              },
            );
      ensure(row);
      if (verb === 'delete') {
        if (row.asset)
          await cleanImages(db, _id).catch(() => console.warn('Image cleanup deferred'));
        return res.json({ _id });
      }
      res.set('Cache-Control', width ? 'private, no-cache' : 'private, no-store');
      if (width) {
        res.set('ETag', '"' + _id + '-' + width + '"');
        if (req.fresh) return res.status(304).end();
      }
      if (row.asset && row.kind === 'product')
        return res.type(row.asset.format ?? 'jpeg').send(await readProduct(row.asset, width));
      ensure(row.bytes, 'Không tìm thấy dữ liệu ảnh');
      const data = Buffer.from(row.bytes.buffer),
        c = createDecipheriv('aes-256-gcm', key(), data.subarray(0, 12));
      c.setAuthTag(data.subarray(-16));
      const clear = Buffer.concat([c.update(data.subarray(12, -16)), c.final()]);
      res
        .type('jpeg')
        .send(
          width
            ? await sharp(clear).resize({ width, withoutEnlargement: true }).jpeg().toBuffer()
            : clear,
        );
    });
}
