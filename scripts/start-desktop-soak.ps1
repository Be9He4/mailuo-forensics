[CmdletBinding(DefaultParameterSetName = 'Launch')]
param(
    [switch] $Pilot,
    [Parameter(Mandatory, ParameterSetName = 'Worker')]
    [string] $RunId
)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
if ($PSCmdlet.ParameterSetName -eq 'Launch') {
    $id = [guid]::NewGuid().ToString('N')
    $dir = Join-Path $root ".work/desktop-soak-launch-$id"
    New-Item -ItemType Directory -Path $dir | Out-Null
    $workerArgs = @('-NoProfile', '-NonInteractive', '-File', ('"' + $PSCommandPath + '"'), '-RunId', $id)
    if ($Pilot) { $workerArgs += '-Pilot' }
    $p = Start-Process (Get-Process -Id $PID).Path -ArgumentList $workerArgs -WorkingDirectory $root `
        -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $dir 'launcher.stderr.log')
    [pscustomobject]@{ directory = $dir; launcherPid = $p.Id; pilot = [bool]$Pilot }
    return
}

if ($RunId -cnotmatch '^[a-f0-9]{32}$') { throw 'Invalid desktop soak run ID' }
$dir = Join-Path $root ".work/desktop-soak-launch-$RunId"
$code = 1
try {
    $nodeArgs = @('--import', 'tsx', 'scripts/verify-desktop-soak.ts')
    if ($Pilot) { $nodeArgs += '--pilot' }
    $node = Get-Command node.exe -CommandType Application | Select-Object -First 1
    $child = Start-Process $node.Source -ArgumentList $nodeArgs -WorkingDirectory $root -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $dir 'stdout.ndjson') `
        -RedirectStandardError (Join-Path $dir 'stderr.log')
    @{ launcherPid = $PID; harnessPid = $child.Id; startTimeUtc = $child.StartTime.ToUniversalTime().ToString('o'); pilot = [bool]$Pilot } |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $dir 'launch.json') -Encoding utf8
    $child.WaitForExit()
    $code = $child.ExitCode
} finally {
    @{ exitCode = $code; endTimeUtc = [datetime]::UtcNow.ToString('o') } |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $dir 'exit.json') -Encoding utf8
}
exit $code
