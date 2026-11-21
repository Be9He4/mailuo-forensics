[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$Root)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib/evtx-audit.ps1')
$repoRoot = Split-Path $PSScriptRoot -Parent
$resolvedRoot = (Resolve-Path -LiteralPath $Root).Path
$bundle = Get-Content -LiteralPath (Join-Path $resolvedRoot 'bundle-audit-input.json') -Raw | ConvertFrom-Json
$auditId = [guid]::NewGuid().ToString()
$auditRoot = Join-Path $resolvedRoot ('complete-evtx-audit-' + $auditId)
New-Item -ItemType Directory -Path $auditRoot -ErrorAction Stop | Out-Null
$channels = @('Security','System','Application','Microsoft-Windows-PowerShell/Operational',
    'Windows PowerShell','Microsoft-Windows-TerminalServices-RemoteConnectionManager/Operational',
    'Microsoft-Windows-TerminalServices-LocalSessionManager/Operational',
    'Microsoft-Windows-Windows Defender/Operational','Microsoft-Windows-TaskScheduler/Operational',
    'Microsoft-Windows-WMI-Activity/Operational')
$rows = @()
foreach ($channel in $channels) {
    $name = $channel.Replace('/','_').Replace(' ','_') + '.evtx'
    $path = Join-Path $bundle.sourcePath ('evtx/' + $name)
    if (Test-Path -LiteralPath $path -PathType Leaf) {
        $validation = Test-ExportedEvtx -LiteralPath $path -ExpectedChannel $channel
        if (-not $validation.readable -or -not $validation.completeTraversal) { throw ('Whole-file EVTX validation failed: ' + $channel) }
        $rows += [pscustomobject]@{ channel = $channel; path = $path; exported = $true; validation = $validation }
    } else {
        $warnings = @($bundle.exportWarnings | Where-Object { $_.StartsWith($channel + ':') })
        if ($warnings.Count -eq 0) { throw ('Missing channel has no recorded export warning: ' + $channel) }
        $rows += [pscustomobject]@{ channel = $channel; exported = $false; warnings = $warnings }
    }
}
$good = @($rows | Where-Object exported)
if ($good.Count -eq 0) { throw 'No exported fixture is available for the read-only validation' }
# Negative controls are private, newly created work copies; originals remain unchanged.
$fixture = $good[0]
$wrongChannel = Test-ExportedEvtx -LiteralPath $fixture.path -ExpectedChannel 'SYNTHETIC-WRONG-CHANNEL'
if ($wrongChannel.readable -or $wrongChannel.errorCode -ne 'CHANNEL_MISMATCH') { throw 'Wrong-channel negative control was not rejected' }
$truncatedPath = Join-Path $auditRoot 'truncated-work-copy.evtx'
Copy-Item -LiteralPath $fixture.path -Destination $truncatedPath -ErrorAction Stop
$stream = [IO.File]::Open($truncatedPath, [IO.FileMode]::Open, [IO.FileAccess]::Write, [IO.FileShare]::None)
try { $stream.SetLength(16) } finally { $stream.Dispose() }
$truncated = Test-ExportedEvtx -LiteralPath $truncatedPath -ExpectedChannel $fixture.channel
if ($truncated.readable) { throw 'Truncated work copy was not rejected' }
$postHash = (Get-FileHash -LiteralPath $fixture.path -Algorithm SHA256).Hash.ToLowerInvariant()
if ($postHash -ne $fixture.validation.sha256) { throw 'Original fixture changed' }
$detail = [ordered]@{ auditId=$auditId; rows=$rows; negativeControls=@($wrongChannel,$truncated); newHostCollectionExecuted=$false; originalUnchanged=$true }
$detail | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath (Join-Path $auditRoot 'private-audit.json') -Encoding utf8
$public = [ordered]@{
    passed=$true; date='2026-10-30'; auditId=$auditId
    auditedChannelEntries=$channels.Count; fullyReadChannels=$good.Count; missingChannels=($channels.Count-$good.Count)
    allExportedRecordsXmlParsed=$true; recordCountsMatch=$true; allObservedEventChannelsMatch=$true
    emptyChannelIdentityRule='empty files may be readable; channel identity remains unconfirmed'
    wrongChannelRejected=$true; truncatedWorkCopyRejected=$true; originalsUnchanged=$true
    newHostCollectionExecuted=$false; allTenChannelsAccepted=$false
}
$public | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $repoRoot 'artifacts/evtx-complete-read-0.9.3.json') -Encoding utf8
$public | ConvertTo-Json -Depth 8
