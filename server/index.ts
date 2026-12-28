import { scheduleImageCleanup, cloudConfig } from './modules/rentals/cloudinary.js';
import { Database } from './db.js';
import { configSchema } from './config.js';
import { createApp } from './app.js';
import { runInternalTaskCycle } from './modules/internal-tasks/internal-task-service.js';
import { deliverPayrollNotifications } from './modules/payroll/payroll-notifications.js';
import { runPayrollAutomation } from './modules/payroll/payroll-automation.js';
const parsed = configSchema.safeParse(process.env);
if (!parsed.success) {
  console.error(
    'Invalid environment configuration:',
    parsed.error.issues.map((i) => i.path.join('.') || i.message),
  );
  process.exit(1);
}
const config = parsed.data;
if (config.NODE_ENV === 'production') {
  if (
    config.MONGODB_DB !== 'dress_rental_production' ||
    !config.MONGODB_URI.startsWith('mongodb+srv://')
  )
    throw Error('Dedicated Atlas database required');
  const cloud = cloudConfig();
  if (cloud ? cloud.cloud !== 'dyizzirrs' : process.env.PRODUCT_IMAGE_STORE !== 'encrypted-mongo')
    throw Error('Store Cloudinary or explicit encrypted image storage required');
}
if (!config.MONGODB_DB.startsWith('dress_')) throw Error('Dedicated dress database required');
if (!/^[a-f0-9]{64}$/i.test(process.env.RENTAL_IMAGE_KEY ?? ''))
  throw Error('RENTAL_IMAGE_KEY required');
try {
  if (process.env.RENDER_EGRESS_CHECK === '1') {
    const lookups = ['https://api.ipify.org', 'https://checkip.amazonaws.com', 'https://ipv4.icanhazip.com'];
    await Promise.allSettled(lookups.map(async (url) => {
      const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
      const ip = (await res.text()).trim();
      if (res.ok && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) console.log('Render egress:', ip);
    }));
  }
  const db = await new Database(config.MONGODB_URI, config.MONGODB_DB).connect();
  cloudConfig();
  scheduleImageCleanup(db);
  const hello = await db.db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('MongoDB replica set required');
  if (config.NODE_ENV === 'production' && !(await db.users.countDocuments())) {
    const { seed } = await import('./seed.js');
    const { BOOTSTRAP_USER: user, BOOTSTRAP_PASSWORD: password } = process.env;
    if (!user || !password) throw Error('First administrator required');
    await seed(db, user, password, false);
    delete process.env.BOOTSTRAP_PASSWORD;
  }
  const server = createApp(db, config).listen(config.PORT, '0.0.0.0', () =>
    console.log(`Dress Rental API listening on ${config.PORT}`),
  );
  let weeklyRunning = false;
  const weeklyPayroll = async () => {
    if (weeklyRunning) return;
    weeklyRunning = true;
    try {
      const result = await runPayrollAutomation(db);
      if (result.errors.length)
        console.error('Weekly payroll periods failed', result.errors.length);
    } catch (error) {
      console.error(
        'Weekly payroll worker failed',
        error instanceof Error ? error.name : 'Unknown error',
      );
    } finally {
      weeklyRunning = false;
    }
  };
  void weeklyPayroll();
  const weeklyTimer = setInterval(() => void weeklyPayroll(), 60000);
  weeklyTimer.unref();
  let taskCycleRunning = false;
  const taskCycle = async () => {
    if (taskCycleRunning) return;
    taskCycleRunning = true;
    try {
      await deliverPayrollNotifications(db).catch((error) =>
        console.error(
          'Payroll notification retry failed',
          error instanceof Error ? error.name : 'DeliveryError',
        ),
      );
      await runInternalTaskCycle(db);
    } catch (error) {
      console.error(
        'Internal task reminders failed',
        error instanceof Error ? error.name : 'Unknown error',
      );
    } finally {
      taskCycleRunning = false;
    }
  };
  void taskCycle();
  const taskReminder = setInterval(() => void taskCycle(), 60000);
  taskReminder.unref();
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.on(signal, () =>
      server.close(() => {
        clearInterval(weeklyTimer);
        clearInterval(taskReminder);
        void db.client.close().then(() => process.exit(0));
      }),
    );
} catch (error) {
  const failure = error as { name?: string; code?: string | number; message?: string };
  console.error('Startup failed.', {
    name: failure?.name ?? 'UnknownError',
    code: failure?.code ?? null,
    message: 'Check bootstrap, MongoDB connectivity, replica set and database privileges.',
  });
  process.exit(1);
}
