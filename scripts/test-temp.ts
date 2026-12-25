import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
// Keep test database journals and browser profiles off the system drive.
const testTempDirectory = resolve('.local/tmp');
mkdirSync(testTempDirectory, { recursive: true });
process.env.TEMP = testTempDirectory;
process.env.TMP = testTempDirectory;
process.env.TMPDIR = testTempDirectory;
