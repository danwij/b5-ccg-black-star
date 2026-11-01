param([Parameter(Mandatory=$true)][string]$ConfigPath,[Parameter(Mandatory=$true)][string]$OutputDirectory)
$ErrorActionPreference = 'Stop'
$workspace = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
Set-Location -LiteralPath $workspace
$configFile = (Resolve-Path -LiteralPath $ConfigPath).Path
$outputFolder = (Resolve-Path -LiteralPath $OutputDirectory).Path
# Freeze once; reuse the exact snapshot on subsequent launches.
$node = (Get-Command node.exe).Source
$snapshotFolder = $outputFolder + '-source'
& $node (Join-Path $workspace 'tools/import/src/freeze-computer-run.mjs') $snapshotFolder
if ($LASTEXITCODE -ne 0) { throw 'Could not prepare a verified frozen run.' }
$workspace = $snapshotFolder
Set-Location -LiteralPath $workspace
$config = Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json
$stopTime = [DateTimeOffset]::Parse($config.stopAt)
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class B5Wake { [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags); }'
$wakeResult = [B5Wake]::SetThreadExecutionState([uint32]2147483649)
$child = $null
try {
    $node = (Get-Command node.exe).Source
    $entry = Join-Path $workspace 'tools/import/src/tune-computer-weights.ts'
    $nodeArgs = @('--max-old-space-size=1536','--import','tsx',('"' + $entry + '"'),('"' + $configFile + '"'),('"' + $outputFolder + '"'))
    $child = Start-Process -FilePath $node -ArgumentList $nodeArgs -WorkingDirectory $workspace -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $outputFolder 'stdout.log') -RedirectStandardError (Join-Path $outputFolder 'stderr.log')
    $processHandle = $child.Handle
    $child.PriorityClass = 'BelowNormal'
    @{ snapshot=$snapshotFolder; launcherPid=$PID; processId=$child.Id; stopAt=$stopTime.ToString('o'); startedAt=[DateTimeOffset]::Now.ToString('o'); sleepInhibition=($wakeResult -ne 0) } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $outputFolder 'launch.json')
    while (-not $child.WaitForExit(1000)) {
        $bytes = (Get-ChildItem -LiteralPath $outputFolder -File -Recurse | Measure-Object -Property Length -Sum).Sum
        if ([DateTimeOffset]::Now -ge $stopTime.AddSeconds(10) -or $bytes -gt ($config.maxOutputMB * 1MB)) {
            & taskkill.exe /PID $child.Id /T /F | Out-Null
            break
        }
    }
    @{ endedAt=[DateTimeOffset]::Now.ToString('o'); exitCode=$child.ExitCode } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $outputFolder 'launcher-status.json')
} finally {
    [void][B5Wake]::SetThreadExecutionState([uint32]2147483648)
}
