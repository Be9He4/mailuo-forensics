[CmdletBinding()]
param([string]$Toolchain = '1.99.1')
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
if (-not $IsWindows) { throw 'LovelyWinInspect requires Windows.' }
& python (Join-Path $PSScriptRoot 'upstream_patches.py')
if ($LASTEXITCODE -ne 0) { throw 'Pinned source or patch verification failed.' }
$sourceRoot = Join-Path $projectRoot 'third-party\LovelyWinInspect'
$lockPath = Join-Path $sourceRoot 'Cargo.lock'
$lockBefore = (Get-FileHash -LiteralPath $lockPath -Algorithm SHA256).Hash
$savedToolchain = $env:RUSTUP_TOOLCHAIN
try {
    $env:RUSTUP_TOOLCHAIN = $Toolchain
    Push-Location $sourceRoot
    try {
        & rustc --version --verbose
        if ($LASTEXITCODE -ne 0) { throw 'Rust toolchain unavailable.' }
        & cargo --version
        if ($LASTEXITCODE -ne 0) { throw 'Cargo unavailable.' }
        & cargo test --locked
        if ($LASTEXITCODE -ne 0) { throw 'LovelyWinInspect tests failed.' }
        & cargo build --release --locked
        if ($LASTEXITCODE -ne 0) { throw 'LovelyWinInspect Release build failed.' }
    } finally { Pop-Location }
    if ((Get-FileHash -LiteralPath $lockPath -Algorithm SHA256).Hash -ne $lockBefore) { throw 'Cargo.lock changed.' }
    $exe = Join-Path $sourceRoot 'target\release\LovelyWinInspect.exe'
    [ordered]@{
        source = 'LovelyWinInspect'
        commit = '525087c48a96967705936ed2de3c736385e69931'
        toolchain = $Toolchain
        profile = 'release, uncompressed'
        sha256 = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant()
        bytes = (Get-Item -LiteralPath $exe).Length
        cargoLockUnchanged = $true
    } | ConvertTo-Json
} finally { $env:RUSTUP_TOOLCHAIN = $savedToolchain }
