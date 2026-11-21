param([Parameter(Mandatory=$true)][string]$Source,[string]$XPath='*',[int]$Max=50000,[Parameter(Mandatory=$true)][string]$Output)
$ErrorActionPreference='Stop'
$query=[System.Diagnostics.Eventing.Reader.EventLogQuery]::new($Source,[System.Diagnostics.Eventing.Reader.PathType]::FilePath,$XPath)
$query.ReverseDirection=$true
$reader=[System.Diagnostics.Eventing.Reader.EventLogReader]::new($query)
$xml=[Collections.Generic.List[string]]::new()
$normal=$false
try {
    while ($xml.Count -lt $Max) {
        $record=$reader.ReadEvent()
        if ($null -eq $record) { $normal=$true; break }
        try { $xml.Add($record.ToXml()) } finally { $record.Dispose() }
    }
} finally { $reader.Dispose() }
@{xml=@($xml.ToArray());normalEnd=$normal} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $Output -Encoding utf8
