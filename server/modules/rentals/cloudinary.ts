import { createHash } from 'node:crypto';
import type { Database } from '../../db.js';
import { ApiError } from '../../security.js';

export type Asset = { cloud: string; publicId: string; format?: 'jpeg' | 'png' | 'webp' };
type Pending = Asset & { _id: string; after: Date; failed?: boolean; probe?: string };
export const pendingImages = (db: Database) =>
  db.db.collection<Pending>('pendingProductImageDeletes');
const unavailable = () =>
  new ApiError(502, 'IMAGE_SERVICE', 'Cloudinary chưa sẵn sàng. Kiểm tra cấu hình hoặc thử lại.');
export function cloudConfig() {
  const cloud = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const key = process.env.CLOUDINARY_API_KEY?.trim();
  const secret = process.env.CLOUDINARY_API_SECRET?.trim();
  if (!cloud && !key && !secret) return null;
  if (!cloud || !/^[a-z0-9_-]+$/i.test(cloud) || !key || !secret) throw unavailable();
  return { cloud, key, secret };
}
function credentials(asset: Asset) {
  const config = cloudConfig();
  if (
    !config ||
    config.cloud !== asset.cloud ||
    !/^dress-rental\/products\/[a-f0-9-]{36}$/.test(asset.publicId)
  )
    throw unavailable();
  return config;
}
async function send(asset: Asset, data?: Buffer) {
  const { cloud, key, secret } = credentials(asset);
  const fields: Record<string, string> = {
    type: 'authenticated',
    public_id: asset.publicId,
    timestamp: String(Math.floor(Date.now() / 1000)),
    ...(data
      ? { overwrite: 'false', asset_folder: 'dress-rental/products' }
      : { invalidate: 'true' }),
  };
  const canonical = Object.keys(fields)
    .sort()
    .map((k) => k + '=' + fields[k])
    .join('&');
  const body = new FormData();
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  body.set('api_key', key);
  body.set(
    'signature',
    createHash('sha256')
      .update(canonical + secret)
      .digest('hex'),
  );
  if (data)
    body.set(
      'file',
      new Blob([new Uint8Array(data)], { type: 'image/' + asset.format }),
      'product.' + asset.format,
    );
  const endpoint =
    'https://api.cloudinary.com/v1_1/' + cloud + '/image/' + (data ? 'upload' : 'destroy');
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw unavailable();
    const result = await res.json();
    if (data) {
      if (result.public_id !== asset.publicId || result.type !== 'authenticated' || result.existing)
        throw unavailable();
    } else if (!['ok', 'not found'].includes(result.result)) throw unavailable();
  } catch {
    throw unavailable();
  }
}
export async function uploadProduct(
  db: Database,
  id: string,
  data: Buffer,
  format: Asset['format'] = 'jpeg',
) {
  const config = cloudConfig();
  if (!config) return null;
  const asset = { cloud: config.cloud, publicId: 'dress-rental/products/' + id, format };
  // Cancel this cleanup in the same transaction that attaches the image.
  await pendingImages(db).insertOne({ _id: id, ...asset, after: new Date(Date.now() + 3600000) });
  await send(asset, data);
  return asset;
}
export async function readProduct(asset: Asset, width?: number) {
  const { cloud, secret } = credentials(asset);
  const path =
    (width ? 'c_limit,w_' + width + '/' : '') +
    asset.publicId +
    '.' +
    (asset.format && asset.format !== 'jpeg' ? asset.format : 'jpg');
  const signature = createHash('sha256')
    .update(path + secret)
    .digest('base64url')
    .slice(0, 8);
  const url =
    'https://res.cloudinary.com/' + cloud + '/image/authenticated/s--' + signature + '--/' + path;
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (
      !response.ok ||
      !response.headers.get('content-type')?.startsWith('image/' + (asset.format ?? 'jpeg'))
    )
      throw unavailable();
    return Buffer.from(await response.arrayBuffer());
  } catch {
    throw unavailable();
  }
}
export function scheduleImageCleanup(db: Database) {
  let running = false;
  const run = async () => {
    if (running || !process.env.CLOUDINARY_CLOUD_NAME) return;
    running = true;
    try {
      await cleanImages(db);
    } catch {
      console.warn('Image cleanup deferred');
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(run, 60000);
  timer.unref();
  return timer;
}
export async function cleanImages(db: Database, id?: string) {
  const queue = pendingImages(db);
  const rows = await queue
    .find({ ...(id ? { _id: id } : {}), after: { $lte: new Date() } })
    .limit(10)
    .toArray();
  for (const row of rows) {
    try {
      await send(row);
      await queue.deleteOne({ _id: row._id });
    } catch {
      await queue.updateOne(
        { _id: row._id },
        { $set: { failed: true, after: new Date(Date.now() + 300000) } },
      );
      console.warn('Cloudinary cleanup pending');
    }
  }
}

export async function usage() {
  const config = cloudConfig();
  if (!config) throw unavailable();
  try {
    const { cloud, key, secret } = config;
    const r = await fetch('https://api.cloudinary.com/v1_1/' + cloud + '/usage', {
      headers: { Authorization: 'Basic ' + Buffer.from(key + ':' + secret).toString('base64') },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw unavailable();
    const { storage } = await r.json();
    return {
      bytes: typeof storage?.usage === 'number' ? storage.usage : null,
      limit: typeof storage?.limit === 'number' ? storage.limit : null,
    };
  } catch {
    throw unavailable();
  }
}
