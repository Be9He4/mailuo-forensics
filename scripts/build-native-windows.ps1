[CmdletBinding()]
param(
    [string]$OpenSSLDir = $env:OPENSSL_DIR,
    [string]$OpenSSLLib = $env:OPENSSL_LIB,
    [string]$JustPath = '',
    [string]$Toolchain = '1.99.1'
)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
if (-not $IsWindows) { throw 'This entry requires PowerShell 7 on Windows.' }
& python (Join-Path $PSScriptRoot 'upstream_patches.py')
if ($LASTEXITCODE -ne 0) { throw 'Pinned upstream or local patch verification failed.' }
if (-not $JustPath) {
    $localJust = Join-Path $projectRoot '.tools\bin\just.exe'
    $JustPath = if (Test-Path -LiteralPath $localJust) { $localJust } else { (Get-Command just -ErrorAction Stop).Source }
}
if (-not $OpenSSLDir) {
    $localBuilds = Join-Path $projectRoot '.tools\openssl-builder\target\debug\build'
    $candidates = @(Get-ChildItem -LiteralPath $localBuilds -Directory -Filter 'openssl-sys-*' -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName 'out\openssl-build\install' } | Where-Object { Test-Path -LiteralPath (Join-Path $_ 'lib\libcrypto.lib') })
    if ($candidates.Count -eq 1) { $OpenSSLDir = $candidates[0] }
    else { throw 'Specify -OpenSSLDir and optionally -OpenSSLLib for an MSVC x64 static OpenSSL build.' }
}
if (-not $OpenSSLLib) { $OpenSSLLib = Join-Path $OpenSSLDir 'lib' }
if (-not (Test-Path -LiteralPath (Join-Path $OpenSSLDir 'include\openssl\ssl.h'))) { throw 'Missing OpenSSL headers.' }
if (-not (Test-Path -LiteralPath (Join-Path $OpenSSLLib 'libcrypto.lib'))) { throw 'Missing MSVC static libcrypto.lib.' }
$saved = @{}
foreach ($key in @('RUSTUP_TOOLCHAIN', 'OPENSSL_DIR', 'OPENSSL_LIB', 'DOKAN_DLL_OUTPUT_PATH')) { $saved[$key] = [Environment]::GetEnvironmentVariable($key, 'Process') }
try {
    $env:RUSTUP_TOOLCHAIN = $Toolchain
    $env:OPENSSL_DIR = $OpenSSLDir
    $env:OPENSSL_LIB = $OpenSSLLib
    $targetRoot = Join-Path $projectRoot 'third-party\LovelyCarve\src-tauri\target\debug'
    New-Item -ItemType Directory -Path $targetRoot -Force | Out-Null
    $env:DOKAN_DLL_OUTPUT_PATH = $targetRoot
    Push-Location (Join-Path $projectRoot 'third-party\LovelyCarve')
    try {
        & $JustPath run-cli system get
        if ($LASTEXITCODE -ne 0) { throw "Native recipe failed: $LASTEXITCODE" }
        # The dependency build script copies the exact DLL used by this build.
        & (Join-Path $targetRoot 'lovelycarve-cli.exe') system get
        if ($LASTEXITCODE -ne 0) { throw "Standalone CLI dependency probe failed: $LASTEXITCODE" }
    } finally { Pop-Location }
} finally {
    foreach ($key in $saved.Keys) { [Environment]::SetEnvironmentVariable($key, $saved[$key], 'Process') }
}
