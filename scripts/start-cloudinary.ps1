param([switch]$SaveOnly)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Windows DPAPI required' }
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $path = Join-Path $env:LOCALAPPDATA 'DressRentalManagement'
    [void][IO.Directory]::CreateDirectory($path)
    $cloud = Read-Host 'Cloud name [dyizzirrs]'
    if (!$cloud) { $cloud = 'dyizzirrs' }
    if ($cloud.Trim() -cne 'dyizzirrs') { throw 'Unexpected cloud name' }
    $data = @{ CLOUDINARY_CLOUD_NAME = $cloud.Trim() }
    foreach ($name in 'CLOUDINARY_API_KEY','CLOUDINARY_API_SECRET') {
        $secure = Read-Host $name -AsSecureString
        try {
            if (!$secure.Length) { throw "Missing $name" }
            $data[$name] = ConvertFrom-SecureString $secure
        } finally { $secure.Dispose() }
    }
    $data | ConvertTo-Json | Set-Content -Encoding ASCII -LiteralPath (Join-Path $path 'cloud.dpapi')
    Write-Host 'Saved for this Windows user.'
    if (!$SaveOnly) { & npm.cmd run dev }
} finally { Pop-Location }
