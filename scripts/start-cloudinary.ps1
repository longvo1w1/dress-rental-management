$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
$names = @('CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET')
$previous = @{}
foreach ($name in $names) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
try {
    foreach ($name in $names) {
        if ([string]::IsNullOrWhiteSpace($previous[$name])) {
            if ($name -eq 'CLOUDINARY_CLOUD_NAME') {
                $value = Read-Host 'Cloud name'
            } else {
                $secure = Read-Host $name -AsSecureString
                $value = [System.Net.NetworkCredential]::new('', $secure).Password
                $secure.Dispose()
            }
            if ([string]::IsNullOrWhiteSpace($value)) { throw "Missing $name" }
            [Environment]::SetEnvironmentVariable($name, $value.Trim(), 'Process')
            $value = $null
        }
    }
    & npm.cmd run dev
    if ($LASTEXITCODE -ne 0) { throw 'Shop failed to start' }
} finally {
    foreach ($name in $names) {
        [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process')
    }
    $previous.Clear()
    Pop-Location
}
