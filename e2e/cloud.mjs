import { loadCloud } from '../scripts/cloud-local.mjs';
import assert from 'node:assert/strict';

// Only the Node runner reads Admin API credentials. Never pass them to Chrome.
export async function verifyCloud() {
  loadCloud();
  const {
    CLOUDINARY_CLOUD_NAME: cloud,
    CLOUDINARY_API_KEY: key,
    CLOUDINARY_API_SECRET: secret,
  } = process.env;
  if (cloud !== 'dyizzirrs' || !key || !secret)
    throw Error('Missing shop Cloudinary configuration');
  const auth = 'Basic ' + Buffer.from(key + ':' + secret).toString('base64');
  const get = async (path) => {
    const r = await fetch('https://api.cloudinary.com/v1_1/' + cloud + '/' + path, {
      headers: { Authorization: auth },
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok && r.status !== 404) throw Error('Admin API HTTP ' + r.status);
    return r.status === 404 ? null : r.json();
  };
  assert.equal((await get('ping'))?.status, 'ok');
  return async (ids, removed = false) => {
    const formats = [];
    for (const id of ids) {
      const publicId = 'dress-rental/products/' + id;
      const info = await get('resources/image/authenticated/' + encodeURIComponent(publicId));
      if (removed) {
        assert.equal(info === null, true);
        continue;
      }
      assert.equal(info?.public_id, publicId);
      assert.equal(info.type, 'authenticated');
      assert.equal(info.asset_folder, 'dress-rental/products');
      formats.push(info.format);
    }
    if (!removed) assert.deepEqual(formats.sort(), ['jpg', 'png', 'webp']);
    console.log(
      removed ? 'Verified remote cleanup' : 'Verified Media Library and authenticated formats',
      ids.length,
    );
  };
}
