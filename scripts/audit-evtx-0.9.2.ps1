param([Parameter(Mandatory=$true)][string]$root)
$ErrorActionPreference='Stop'
$bundle=Get-Content (Join-Path $root 'bundle-audit-input.json') -Raw|ConvertFrom-Json
$rows=@()
foreach($name in @('Security','System','Application','Microsoft-Windows-PowerShell/Operational','Windows PowerShell','Microsoft-Windows-TerminalServices-RemoteConnectionManager/Operational','Microsoft-Windows-TerminalServices-LocalSessionManager/Operational','Microsoft-Windows-Windows Defender/Operational','Microsoft-Windows-TaskScheduler/Operational','Microsoft-Windows-WMI-Activity/Operational')) {
 $filename=$name.Replace('/','_').Replace(' ','_')+'.evtx'; $path=Join-Path $bundle.sourcePath ('evtx/'+$filename)
 $row=[ordered]@{channel=$name;exported=(Test-Path -LiteralPath $path);readable=$false;records=$null;sha256=$null;error=$null}
 if($row.exported){ try { $info=[System.Diagnostics.Eventing.Reader.EventLogSession]::GlobalSession.GetLogInformation($path,[System.Diagnostics.Eventing.Reader.PathType]::FilePath);$row.records=$info.RecordCount; $query=[System.Diagnostics.Eventing.Reader.EventLogQuery]::new($path,[System.Diagnostics.Eventing.Reader.PathType]::FilePath); $reader=[System.Diagnostics.Eventing.Reader.EventLogReader]::new($query);try {$evt=$reader.ReadEvent();if($evt){$row.eventChannel=$evt.LogName;$evt.Dispose()};$row.readable=$true}finally{$reader.Dispose()};$row.sha256=(Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() }catch{$row.error=$_.Exception.Message} }
 $rows+= [pscustomobject]$row
}
$rows|ConvertTo-Json -Depth 6|Set-Content -LiteralPath (Join-Path $root 'evtx-channels-private.json') -Encoding utf8
