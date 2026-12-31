import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createServer } from 'vite';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
const reference = process.argv.includes('--reference');
const pricingQA = !reference && process.argv.includes('--pricing');
const qa = !reference && (pricingQA || process.argv.includes('--qa'));
if (pricingQA)
  for (const key of ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'])
    delete process.env[key];
if (!reference && !pricingQA) {
  const { loadCloud } = await import('./cloud-local.mjs');
  loadCloud();
}
const root = resolve(reference ? '.local/reference' : '.');
const port = reference ? 5174 : pricingQA ? 5178 : qa ? 5175 : 5173,
  backend = reference ? 4101 : pricingQA ? 4105 : qa ? 4102 : 4100;
const folder = resolve(
  '.local',
  reference ? 'reference-db' : pricingQA ? 'policy-approved-preview-db' : qa ? 'qa-db' : 'shop-db',
);
mkdirSync(folder, { recursive: true });
const secret = resolve('.local', reference ? 'reference.secret' : qa ? 'qa.secret' : 'shop.secret');
if (!existsSync(secret))
  writeFileSync(secret, 'Local!9' + randomBytes(22).toString('hex'), { mode: 0o600 });
const key = resolve(qa ? '.local/qa.key' : '.local/shop.key');
if (!existsSync(key)) writeFileSync(key, randomBytes(32).toString('hex'), { mode: 0o600 });
process.env.RENTAL_IMAGE_KEY = readFileSync(key, 'utf8').trim();
const load = (name: string) => import(pathToFileURL(resolve(root, 'server', name + '.ts')).href);
const { Database } = await load('db'),
  { createApp } = await load('app'),
  { seed } = await load('seed'),
  { configSchema } = await load('config');
const repl = await MongoMemoryReplSet.create({
  binary: { version: '7.0.24' },
  instanceOpts: [
    { dbPath: folder, port: reference ? 27981 : pricingQA ? 27986 : qa ? 27983 : 27982 },
  ],
  replSet: { count: 1, storageEngine: 'wiredTiger', ip: '127.0.0.1' },
});
try {
  const config = configSchema.parse({
    ...(pricingQA ? { LOGIN_LIMIT: 60 } : {}),
    NODE_ENV: 'development',
    MONGODB_URI: repl.getUri(),
    MONGODB_DB: reference
      ? 'reference_test'
      : pricingQA
        ? 'policy_preview'
        : qa
          ? 'dress_qa'
          : 'dress_dev',
    FRONTEND_URL: 'http://127.0.0.1:' + port,
    PORT: backend,
  });
  const db = await new Database(config.MONGODB_URI, config.MONGODB_DB).connect();
  if (!(await db.users.countDocuments())) {
    await seed(db, 'admin', readFileSync(secret, 'utf8').trim(), false);
    await db.users.updateOne({ username: 'admin' }, { $set: { forcePasswordChange: false } });
  }
  if (!reference) {
    const { runPayrollAutomation } =
      await import('../server/modules/payroll/payroll-automation.js');
    const { runInternalTaskCycle } =
      await import('../server/modules/internal-tasks/internal-task-service.js');
    const { deliverPayrollNotifications } =
      await import('../server/modules/payroll/payroll-notifications.js');
    let running = false;
    const cycle = async () => {
      if (running) return;
      running = true;
      try {
        await runPayrollAutomation(db);
        await deliverPayrollNotifications(db);
        await runInternalTaskCycle(db);
      } catch {
        console.error('Workforce cycle failed');
      } finally {
        running = false;
      }
    };
    setInterval(() => void cycle(), 60000).unref();
  }
  if (!reference) {
    const { scheduleImageCleanup, cloudConfig } =
      await import('../server/modules/rentals/cloudinary.js');
    console.log('Product images:', cloudConfig() ? 'Cloudinary' : 'MongoDB');
    scheduleImageCleanup(db);
  }
  const server = createApp(db, config).listen(backend, '127.0.0.1');
  const vite = await createServer({
    root,
    ...(qa ? { cacheDir: pricingQA ? 'node_modules/.vite-policy' : 'node_modules/.vite-qa' } : {}),
    configFile: resolve(root, 'vite.config.ts'),
    server: {
      host: '127.0.0.1',
      port,
      strictPort: true,
      proxy: { '/api': 'http://127.0.0.1:' + backend },
      fs: {
        deny: [
          '.env',
          '.env.*',
          '**/.git/**',
          '**/.local/**',
          '**/.local/*.key',
          '**/.local/*-db/**',
          '**/.pgtest/**',
          '**/.local/rejected/**',
        ],
      },
    },
  });
  await vite.listen();
  console.log('READY ' + config.FRONTEND_URL);
  async function close() {
    server.close();
    await vite.close();
    await db.client.close();
    await repl.stop({ doCleanup: false });
    process.exit();
  }
  process.once('SIGTERM', close);
  process.once('SIGINT', close);
} catch (error) {
  await repl.stop({ doCleanup: false });
  throw error;
}
