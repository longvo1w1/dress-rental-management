import { scheduleImageCleanup, cloudConfig } from './modules/rentals/cloudinary.js';
import { Database } from "./db.js";
import { configSchema } from "./config.js";
import { createApp } from "./app.js";
import { runInternalTaskCycle } from "./modules/internal-tasks/internal-task-service.js";
import { deliverPayrollNotifications } from "./modules/payroll/payroll-notifications.js";
import { runPayrollAutomation } from "./modules/payroll/payroll-automation.js";
const parsed = configSchema.safeParse(process.env);
if (!parsed.success) {
  console.error(
    'Invalid environment configuration:',
    parsed.error.issues.map((i) => i.path.join('.') || i.message),
  );
  process.exit(1);
}
const config = parsed.data;
if(!config.MONGODB_DB.startsWith('dress_')) throw Error('Dedicated dress database required');
if(!/^[a-f0-9]{64}$/i.test(process.env.RENTAL_IMAGE_KEY??'')) throw Error('RENTAL_IMAGE_KEY required');
try {
  const db = await new Database(config.MONGODB_URI, config.MONGODB_DB).connect();
  cloudConfig();
  scheduleImageCleanup(db);
  const hello = await db.db.admin().command({ hello: 1 });
  if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('MongoDB replica set required');
  const server = createApp(db, config).listen(config.PORT, () =>
    console.log(`Dress Rental API listening on ${config.PORT}`),
  );
  let weeklyRunning = false;
  const weeklyPayroll = async () => {
    if (weeklyRunning) return;
    weeklyRunning = true;
    try {
      const result = await runPayrollAutomation(db);
      for (const error of result.errors) console.error('Weekly payroll period failed', error);
    } catch (error) {
      console.error(
        'Weekly payroll worker failed',
        error instanceof Error ? error.message : 'Unknown error',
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
      console.error('Internal task reminders failed', error);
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
    message: failure?.message ?? 'Check MongoDB connectivity, replica set and database privileges.',
  });
  process.exit(1);
}
