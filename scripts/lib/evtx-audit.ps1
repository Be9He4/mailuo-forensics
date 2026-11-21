# Read-only validation of a completed, exported EVTX file. Does not access live channels.
function Test-ExportedEvtx {
    [CmdletBinding()]
    param([Parameter(Mandatory=$true)][string]$LiteralPath,
          [Parameter(Mandatory=$true)][string]$ExpectedChannel)
    $result = [ordered]@{
        readable = $false; completeTraversal = $false; channelIdentity = 'unconfirmed'
        expectedChannel = $ExpectedChannel; declaredRecords = $null; readRecords = '0'
        sha256 = $null; bytes = $null; errorCode = $null; error = $null
    }
    $reader = $null
    try {
        $before = Get-Item -LiteralPath $LiteralPath -ErrorAction Stop
        if ($before.PSIsContainer) { throw 'Expected a regular exported EVTX file' }
        $result.bytes = $before.Length.ToString([Globalization.CultureInfo]::InvariantCulture)
        $result.sha256 = (Get-FileHash -LiteralPath $LiteralPath -Algorithm SHA256 -ErrorAction Stop).Hash.ToLowerInvariant()
        $info = [System.Diagnostics.Eventing.Reader.EventLogSession]::GlobalSession.GetLogInformation(
            $before.FullName, [System.Diagnostics.Eventing.Reader.PathType]::FilePath)
        if ($null -ne $info.RecordCount) {
            $result.declaredRecords = $info.RecordCount.ToString([Globalization.CultureInfo]::InvariantCulture)
        }
        $query = [System.Diagnostics.Eventing.Reader.EventLogQuery]::new(
            $before.FullName, [System.Diagnostics.Eventing.Reader.PathType]::FilePath)
        $reader = [System.Diagnostics.Eventing.Reader.EventLogReader]::new($query)
        [long]$count = 0
        while ($null -ne ($event = $reader.ReadEvent())) {
            try {
                # Force payload access for every record, not only the first event's metadata.
                $xml = $event.ToXml()
                if ([string]::IsNullOrWhiteSpace($xml)) { throw 'Event XML is empty' }
                [xml]$document = $xml
                if ($document.DocumentElement.LocalName -ne 'Event') { throw 'Event XML root is invalid' }
                if ($event.LogName -cne $ExpectedChannel) {
                    $result.errorCode = 'CHANNEL_MISMATCH'
                    throw 'An event belongs to a different channel'
                }
                $count++
                $result.readRecords = $count.ToString([Globalization.CultureInfo]::InvariantCulture)
            } finally { $event.Dispose() }
        }
        $result.completeTraversal = $true
        if ($null -ne $result.declaredRecords -and $result.declaredRecords -ne $result.readRecords) {
            $result.errorCode = 'RECORD_COUNT_MISMATCH'
            throw 'EVTX record count does not match complete traversal'
        }
        $after = Get-Item -LiteralPath $LiteralPath -ErrorAction Stop
        $afterHash = (Get-FileHash -LiteralPath $LiteralPath -Algorithm SHA256 -ErrorAction Stop).Hash.ToLowerInvariant()
        if ($before.Length -ne $after.Length -or $result.sha256 -ne $afterHash) {
            $result.errorCode = 'SOURCE_CHANGED'
            throw 'Exported EVTX changed while it was being audited'
        }
        $result.channelIdentity = if ($count -gt 0) { 'confirmed-for-all-records' } else { 'empty-unconfirmed' }
        $result.readable = $true
    } catch {
        if ($null -eq $result.errorCode) { $result.errorCode = 'EVTX_READ_FAILED' }
        $result.error = $_.Exception.Message
    } finally {
        if ($null -ne $reader) { $reader.Dispose() }
    }
    [pscustomobject]$result
}
