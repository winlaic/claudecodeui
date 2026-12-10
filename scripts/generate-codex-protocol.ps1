param(
    [string]$CodexCommand = 'codex'
)

$OriginalLocation = Get-Location
$OriginalEnv = [Environment]::GetEnvironmentVariables('Process')
try {
    $ErrorActionPreference = 'Stop'
    $PSNativeCommandUseErrorActionPreference = $true
    $ErrorView = 'NormalView'
    Set-StrictMode -Version Latest
    Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
    Write-Host (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff') -ForegroundColor DarkGray -NoNewline
    Write-Host ' | [INFO]  | codex-protocol | Starting protocol generation' -ForegroundColor Green
    $TemporaryRoot = Join-Path (Get-Location).Path 'tmp/protocol-generation'
    $null = New-Item -ItemType Directory -Force -Path $TemporaryRoot
    $env:CODEX_HOME = Join-Path $TemporaryRoot 'codex-home'
    $env:CODEX_SQLITE_HOME = Join-Path $TemporaryRoot 'sqlite'
    $env:TMPDIR = Join-Path $TemporaryRoot 'temporary'
    $null = New-Item -ItemType Directory -Force -Path $env:CODEX_HOME, $env:CODEX_SQLITE_HOME, $env:TMPDIR
    $Version = & $CodexCommand --version
    if ($Version.Trim() -ne 'codex-cli 0.172.0') { throw "Expected codex-cli 0.172.0, received $Version" }
    & $CodexCommand app-server generate-ts --experimental --out vendor/codex-app-server-protocol
    Write-Host (Get-Date -Format 'yyyy-MM-dd HH:mm:ss.fff') -ForegroundColor DarkGray -NoNewline
    Write-Host ' | [INFO]  | codex-protocol | Generated 0.172.0 experimental bindings' -ForegroundColor Green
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
