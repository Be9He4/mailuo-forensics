#Requires -Version 7.3
[CmdletBinding()]
param(
  [ValidateSet('portable-win-x64', 'full-win-x64', 'collector-win-x64')]
  [string[]]$Profile = @('portable-win-x64', 'collector-win-x64'),
  [string]$Out = 'artifacts/windows',
  [string]$ISCC,
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if (-not $IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') {
  throw 'Use a Windows x64 build host. On Linux run assemble-windows-release.py directly.'
}
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
  $dirty = git status --porcelain --ignore-submodules=dirty --untracked-files=all
  if ($dirty) { throw "Dirty release source tree: $dirty" }
  python scripts/upstream_patches.py
  pnpm check
  pnpm test:acceptance
  pnpm test:release-assembly
  python scripts/verify-release-readiness.py
  foreach ($tier in $Profile) {
    $argsForTier = @('scripts/assemble-windows-release.py', '--profile', $tier, '--out', (Join-Path $Out $tier))
    if ($ISCC -and $tier -ne 'collector-win-x64') { $argsForTier += @('--iscc', $ISCC) }
    if ($DryRun) { $argsForTier += '--dry-run' }
    python @argsForTier
  }
} finally { Pop-Location }
