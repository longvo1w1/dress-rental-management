import type { Express } from 'express';
import type { Database } from '../../db.js';
import type { Core } from '../../shared/core-contract.js';
import { registerOrders } from '../../modules/rentals/orders.js';
import { registerImages } from '../../modules/rentals/photos.js';
import { registerLedger } from '../../modules/finance/rental-ledger.js';
import { catalog } from '../../modules/rentals/catalog.js';
export function registerRental(app: Express, db: Database, core: Core) {
  catalog(app, db, core);
  registerOrders(app, db, core);
  registerImages(app, db, core);
  registerLedger(app, db, core);
}
