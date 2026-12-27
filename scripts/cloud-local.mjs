import process from 'node:process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

export function loadCloud() {
  if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) return;
  const names = ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'];
  if (names.some((name) => process.env[name])) return;
  if (!existsSync(join(process.env.LOCALAPPDATA, 'DressRentalManagement', 'cloud.dpapi'))) return;
  const code = `
    $ErrorActionPreference = 'Stop'
    $cfg = Get-Content -Raw -LiteralPath (Join-Path $env:LOCALAPPDATA 'DressRentalManagement/cloud.dpapi') | ConvertFrom-Json
    foreach ($name in 'CLOUDINARY_API_KEY','CLOUDINARY_API_SECRET') {
      $s = ConvertTo-SecureString $cfg.$name
      try { $cfg.$name = [Net.NetworkCredential]::new('', $s).Password.Trim() }
      finally { $s.Dispose() }
    }
    $cfg | ConvertTo-Json -Compress
  `;
  try {
    const cfg = JSON.parse(
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', code], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        encoding: 'utf8',
      }),
    );
    if (cfg.CLOUDINARY_CLOUD_NAME !== 'dyizzirrs' || names.some((name) => !cfg[name]))
      throw Error();
    for (const name of names) process.env[name] = cfg[name];
  } catch {
    throw Error('Cloudinary DPAPI configuration unavailable. Run start-cloudinary.ps1 again.');
  }
}
