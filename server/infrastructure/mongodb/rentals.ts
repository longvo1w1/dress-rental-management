import { groups } from '../../../shared/pricing/types.js';
import type { Database } from '../../db.js';
import type { Product, Rental, Movement } from '../../../shared/rentals.js';
import type { Binary, ClientSession } from 'mongodb';
import { today } from '../../../shared/rentals.js';
type Photo = {
  _id: string;
  branchId: string;
  subject: string;
  kind: string;
  bytes?: Binary;
  asset?: import('../../modules/rentals/cloudinary.js').Asset;
};
export function rentalStore(db: Database) {
  const products = db.db.collection<Product>('wardrobe'),
    orders = db.db.collection<Rental>('rentals'),
    ledger = db.db.collection<Movement>('rentalLedger'),
    photos = db.db.collection<Photo>('rentalPhotos');
  return {
    products,
    orders,
    ledger,
    photos,
    busy: async (branchId: string, start: string, due: string, session?: ClientSession, excludeOrder?: string) =>
      (
        await orders
          .find(
            {
              branchId,
              ...(excludeOrder ? { _id: { $ne: excludeOrder } } : {}),
              state: { $in: ['reserved', 'out'] },
              $and: [{ $or: [{ start: { $lte: due } }, { state: 'out' }] }],
              $or: [{ due: { $gte: start } }, { state: 'out', due: { $lt: today() } }],
            },
            { session, projection: { items: 1, results: 1 } },
          )
          .toArray()
      ).flatMap((o) => o.items.filter((k) => !o.results?.[k])),
  };
}
export async function initializeRentals(db: Database) {
 await (await import('../../modules/pricing/policies.js')).initializePolicies(db)
  const { products, orders, ledger, photos } = rentalStore(db);
  for (const [pricingType, category] of Object.entries(groups)) {
    await products.updateMany(
      { pricingType: { $exists: false }, ...(pricingType === 'OTHER' ? {} : { category }) },
      { $set: { pricingType: pricingType as keyof typeof groups } },
    );
  }
  await products.createIndex({ branchId: 1, code: 1 }, { unique: true });
  await products.updateMany({ modelId: { $exists: false } }, [{ $set: { modelId: '$_id' } }]);
  await products.createIndex({ branchId: 1, modelId: 1, size: 1, color: 1 });
  await orders.createIndex({ branchId: 1, items: 1, state: 1, start: 1, due: 1 });
  // Multi-payment records use rentalId and unique request _id. Keep the legacy order/kind constraint intact.
  await ledger.createIndex({ branchId: 1, rentalId: 1, day: 1 });
  await ledger.createIndex(
    { order: 1, kind: 1 },
    { unique: true, partialFilterExpression: { order: { $exists: true } } },
  );
  await db.db.collection('rentalCoupons').createIndex({ branchId: 1, code: 1 }, { unique: true });
  await photos.createIndex(
    { subject: 1, kind: 1 },
    { unique: true, partialFilterExpression: { kind: { $in: ['front', 'back'] } } },
  );
}
