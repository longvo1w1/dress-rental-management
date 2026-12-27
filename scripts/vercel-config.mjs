import { writeFileSync } from 'node:fs';
import process from 'node:process';
const origin = process.argv[2];
if (!/^https:\/\/dress-rental-api(?:-[a-z0-9]+)?\.onrender\.com$/.test(origin))
  throw Error('Use the verified Render service origin without trailing slash');
writeFileSync(
  'vercel.json',
  JSON.stringify(
    {
      framework: 'vite',
      buildCommand: 'npm run build',
      outputDirectory: 'dist/web',
      rewrites: [
        { source: '/api/:path*', destination: origin + '/api/:path*' },
        { source: '/(.*)', destination: '/index.html' },
      ],
    },
    null,
    2,
  ) + '\n',
  { flag: 'wx' },
);
