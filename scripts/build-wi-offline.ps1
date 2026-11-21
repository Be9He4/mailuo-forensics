$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
$meta = Get-Content (Join-Path $projectRoot 'artifacts/wi-offline-work.json') -Raw | ConvertFrom-Json
$savedToolchain = $env:RUSTUP_TOOLCHAIN
$savedTarget = $env:CARGO_TARGET_DIR
try {
    $env:RUSTUP_TOOLCHAIN = '1.99.1'
    $env:CARGO_TARGET_DIR = Join-Path $meta.root 'target'
    Push-Location $meta.source
    try {
        cargo test --locked --offline *> (Join-Path $meta.root 'test.log')
        if ($LASTEXITCODE -ne 0) { throw 'Offline candidate tests failed' }
        cargo build --release --locked --offline *> (Join-Path $meta.root 'build.log')
        if ($LASTEXITCODE -ne 0) { throw 'Offline candidate Release build failed' }
        $exe = Join-Path $env:CARGO_TARGET_DIR 'release/LovelyWinInspect.exe'
        $lock = (Get-FileHash -LiteralPath 'Cargo.lock').Hash
        $originalLock = (Get-FileHash -LiteralPath (Join-Path $projectRoot 'third-party/LovelyWinInspect/Cargo.lock')).Hash
        if ($lock -ne $originalLock) { throw 'Candidate Cargo.lock differs' }
        $patches = @('wi-event-diagnostics.patch','wi-offline-event-file.patch') | ForEach-Object {
            (Get-FileHash -LiteralPath (Join-Path $projectRoot ('third-party/candidate-patches/' + $_))).Hash.ToLowerInvariant()
        }
        $result = [ordered]@{
            id = 'wi-offline-event-file'; candidateBuilt = $true
            baseCommit = '525087c48a96967705936ed2de3c736385e69931'; toolchain = '1.99.1'
            patchSha256 = $patches[-1]; patchChain = @($patches)
            binarySha256 = (Get-FileHash -LiteralPath $exe).Hash.ToLowerInvariant()
            binaryPath = $exe; cargoLockSha256 = $lock.ToLowerInvariant()
            newCollectionExecuted = $false
        }
        $result | ConvertTo-Json | Set-Content (Join-Path $projectRoot 'artifacts/wi-offline-build.json') -Encoding utf8
    } finally { Pop-Location }
} finally { $env:RUSTUP_TOOLCHAIN = $savedToolchain; $env:CARGO_TARGET_DIR = $savedTarget }
