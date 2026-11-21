$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$meta = Get-Content (Join-Path $projectRoot 'artifacts/wi-candidate-work.json') -Raw | ConvertFrom-Json
$savedToolchain = $env:RUSTUP_TOOLCHAIN
$savedTarget = $env:CARGO_TARGET_DIR
try {
    $env:RUSTUP_TOOLCHAIN = '1.99.1'
    $env:CARGO_TARGET_DIR = Join-Path $meta.root 'target'
    Push-Location $meta.source
    try {
        cargo test --locked --offline *> (Join-Path $meta.root 'cargo-test.log')
        if ($LASTEXITCODE -ne 0) { throw 'Candidate tests failed; inspect cargo-test.log' }
        cargo build --release --locked --offline *> (Join-Path $meta.root 'cargo-build.log')
        if ($LASTEXITCODE -ne 0) { throw 'Candidate Release build failed; inspect cargo-build.log' }
        $exe = Join-Path $env:CARGO_TARGET_DIR 'release/LovelyWinInspect.exe'
        & $exe --version
        if ($LASTEXITCODE -ne 0) { throw 'Candidate version probe failed' }
        $lock = (Get-FileHash -LiteralPath 'Cargo.lock').Hash
        $originalLock = (Get-FileHash -LiteralPath (Join-Path $projectRoot 'third-party/LovelyWinInspect/Cargo.lock')).Hash
        if ($lock -ne $originalLock) { throw 'Candidate changed Cargo.lock' }
        [ordered]@{ candidateBuilt = $true; candidateOnly = $true; baseCommit = '525087c48a96967705936ed2de3c736385e69931'; toolchain = '1.99.1'; patchSha256 = (Get-FileHash -LiteralPath (Join-Path $projectRoot 'third-party/candidate-patches/wi-event-diagnostics.patch')).Hash; sha256 = (Get-FileHash -LiteralPath $exe).Hash; path = $exe; cargoLockUnchanged = $true; realCollectionAccepted = $false; newCollectionExecuted = $false } | ConvertTo-Json | Set-Content (Join-Path $projectRoot 'artifacts/wi-candidate-build.json') -Encoding utf8
    } finally { Pop-Location }
} finally { $env:RUSTUP_TOOLCHAIN = $savedToolchain; $env:CARGO_TARGET_DIR = $savedTarget }
