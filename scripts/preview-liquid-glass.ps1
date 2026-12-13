param(
    [ValidateRange(1, 65535)][int]$Port = 8813,
    [ValidateRange(1, 65535)][int]$BackendPort = 3001,
    [string]$BasePath = '',
    [string]$PublicHost = '',
    [switch]$SkipBuild
)

$OriginalLocation = Get-Location
$OriginalEnv = [Environment]::GetEnvironmentVariables('Process')
try {
    $ErrorActionPreference = 'Stop'
    $PSNativeCommandUseErrorActionPreference = $true
    $ErrorView = 'NormalView'
    Set-StrictMode -Version Latest
    Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
    Write-Host '[INFO] Preparing isolated liquid glass frontend preview'
    $PreviewTmp = Join-Path (Get-Location) 'tmp'
    New-Item -ItemType Directory -Path $PreviewTmp -Force | Out-Null
    $env:TMPDIR = $PreviewTmp
    $env:TEMP = $PreviewTmp
    $env:TMP = $PreviewTmp
    if (-not $SkipBuild) {
        Write-Host '[INFO] Building relative client assets for the preview path'
        npm run build:client -- --base=./
    }
    Write-Host "[INFO] Serving this worktree on port $Port; backend remains on $BackendPort"
    $BackendUri = [UriBuilder]::new('http', '127.0.0.1', $BackendPort).Uri.AbsoluteUri.TrimEnd('/')
    $PreviewArgs = @('scripts/preview/client-preview.mjs', '--port', [string]$Port,
        '--backend-url', $BackendUri)
    if ($BasePath) { $PreviewArgs += @('--base-path', $BasePath) }
    if ($PublicHost) { $PreviewArgs += @('--public-host', $PublicHost) }
    node @PreviewArgs
}
finally {
    try {
        $CurrentEnv = [Environment]::GetEnvironmentVariables('Process')
        foreach ($Name in $CurrentEnv.Keys) {
            if (-not $OriginalEnv.Contains($Name)) { [Environment]::SetEnvironmentVariable($Name, [NullString]::Value, 'Process') }
        }
        foreach ($Name in $OriginalEnv.Keys) { [Environment]::SetEnvironmentVariable($Name, $OriginalEnv[$Name], 'Process') }
    }
    finally { Set-Location -LiteralPath $OriginalLocation.Path -ErrorAction Stop }
}
