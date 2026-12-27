import type { Database } from "../../db.js";
import type {
  Customer,
  CustomerTag,
  CustomerNote,
  Timeline,
  CustomerImport,
} from "../contracts/customers.js";
export const businessStore = (db: Database) => ({
  customers: db.db.collection<Customer>('customers'),
  tags: db.db.collection<CustomerTag>('customerTags'),
  notes: db.db.collection<CustomerNote>('customerNotes'),
  timeline: db.db.collection<Timeline>('customerTimeline'),
  imports: db.db.collection<CustomerImport>('customerImports'),
});
