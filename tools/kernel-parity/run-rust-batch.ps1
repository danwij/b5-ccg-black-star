param(
    [Parameter(Mandatory)][string]$Lane,
    [Parameter(Mandatory)][string]$PreviousRun,
    [Parameter(Mandatory)][string]$Output,
    [Parameter(Mandatory)][string]$Bases,
    [string]$Selector,
    [Parameter(Mandatory)][ValidateRange(1, 10)][int]$Batch,
    [string]$FullBaseline,
    [string]$RetryBaseline,
    [string]$RetryBaselineSha256
)

$ErrorActionPreference = 'Stop'
$filters = @($Selector -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
$runFull = $filters.Count -eq 0
if ($runFull -and !$FullBaseline) {
    throw 'Supply the last verified full report in -FullBaseline.'
}
if (!$runFull -and $FullBaseline) {
    throw 'Use -Selector for a focused diagnostic or -FullBaseline for full verification.'
}
if ([bool]$RetryBaseline -ne [bool]$RetryBaselineSha256 -or ($runFull -and $RetryBaseline)) {
    throw 'Supply both the archived focused retry run and its reviewed baseline report SHA-256.'
}
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$lanePath = (Resolve-Path -LiteralPath $Lane).Path
$previous = (Resolve-Path -LiteralPath $PreviousRun).Path
$fallback = (Resolve-Path -LiteralPath $Bases).Path
$fullReport = if ($FullBaseline) { (Resolve-Path -LiteralPath $FullBaseline).Path }
$frontier = Join-Path $PSScriptRoot 'rust-case-frontier.mjs'
$lockPath = Join-Path $root '.b5-experiments/rust-port-lanes/heavy-run.lock'
$processorCount = [Environment]::ProcessorCount

function Invoke-CaseRun($binary, $directory, $threads, $expectedReport) {
    $env:B5_CASES_OUT = $directory
    $env:B5_CASES_THREADS = $threads
    & $binary --nocapture 2>&1 | Tee-Object -FilePath (Join-Path $directory 'cargo-cases.log') | Out-Host
    $status = $LASTEXITCODE
    Set-Content -LiteralPath (Join-Path $directory 'cargo-cases-exit.txt') -Value $status
    if (!(Test-Path -LiteralPath $expectedReport)) {
        throw "Rust case run wrote no report in $directory."
    }
    return $status
}

function Compare-CaseRun($directory, $report, $previousReport) {
    node $frontier $report $previousReport | Set-Content -LiteralPath (Join-Path $directory 'frontier.json')
    $status = $LASTEXITCODE
    Set-Content -LiteralPath (Join-Path $directory 'frontier-exit.txt') -Value $status
    if ($status -ne 0) { throw "Case comparison failed. See $directory/frontier.json." }
}

$lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None')
try {
    $oldRevision = (Get-Content -LiteralPath (Join-Path $previous 'source-revision.txt') -Raw).Trim()
    $revision = git -C $lanePath rev-parse HEAD
    if ($LASTEXITCODE -ne 0) { throw 'Could not resolve the candidate revision.' }
    $laneStatus = git -C $lanePath status --porcelain
    if ($LASTEXITCODE -ne 0 -or $laneStatus) {
        throw 'Use a clean candidate commit in the fixed lane worktree.'
    }
    git -C $lanePath merge-base --is-ancestor $oldRevision $revision
    if ($LASTEXITCODE -ne 0) { throw 'The candidate must descend from the previous tested revision.' }
    git -C $lanePath diff --quiet "$oldRevision..$revision" -- packages/rules-fixtures/cases
    if ($LASTEXITCODE -ne 0) { throw 'The existing fixture inventory must stay fixed for this comparison.' }

    $out = (New-Item -ItemType Directory -Path $Output).FullName
    $candidate = (New-Item -ItemType Directory -Path (Join-Path $out 'candidate')).FullName
    $profile = if ($runFull) { 'probe' } else { 'test' }
    $metadata = @{
        batch = $Batch; base = $oldRevision; candidate = $revision; profile = $profile; bases = $fallback
        buildJobs = $processorCount; caseWorkers = $processorCount
    }
    if ($runFull) {
        $metadata.fullBaseline = $fullReport
    } else {
        $metadata.selector = $Selector
        if ($RetryBaseline) {
            $metadata.retryBaseline = (Resolve-Path -LiteralPath $RetryBaseline).Path
            $metadata.retryBaselineSha256 = $RetryBaselineSha256
        }
    }
    $metadata | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $out 'batch.json')
    $patch = git -C $lanePath diff --binary "$oldRevision..$revision"
    if ($LASTEXITCODE -ne 0) { throw 'Could not capture the candidate patch.' }
    Set-Content -LiteralPath (Join-Path $out 'candidate.patch') -Value $patch
    Set-Content -LiteralPath (Join-Path $candidate 'source-revision.txt') -Value $revision

    $env:B5_CASES_BASES_DIR = $fallback
    Remove-Item Env:B5_CASES_ONLY, Env:B5_CASES_RESUME, Env:B5_CASES_MATRIX_ONLY, Env:B5_CASES_MATRIX_TARGETS -ErrorAction SilentlyContinue
    $env:CARGO_BUILD_JOBS = $processorCount
    $env:CARGO_PROFILE_TEST_DEBUG = '0'
    $env:CARGO_TARGET_DIR = Join-Path $lanePath 'crates/b5-kernel/target'

    if (!$runFull) {
        $oldBinary, $oldHash = Get-Content -LiteralPath (Join-Path $previous 'binary.txt')
        if ((Get-FileHash -LiteralPath $oldBinary).Hash -ne $oldHash) {
            throw 'The previous case executable no longer matches its saved hash.'
        }
        $baseline = (New-Item -ItemType Directory -Path (Join-Path $out 'baseline')).FullName
        if ((Split-Path -Parent $oldBinary) -ne $previous) {
            $backup = Join-Path $baseline (Split-Path -Leaf $oldBinary)
            Copy-Item -LiteralPath $oldBinary -Destination $backup
            $oldBinary = $backup
        }
        $oldBinary, $oldHash | Set-Content -LiteralPath (Join-Path $baseline 'binary.txt')
        Set-Content -LiteralPath (Join-Path $baseline 'source-revision.txt') -Value $oldRevision

        $env:B5_CASES_ONLY = $filters -join ','
        $baselineReport = Join-Path $baseline 'rust-cases-only.json'
        if ($RetryBaseline) {
            $archivedRun = $metadata.retryBaseline
            $archivedInfo = Get-Content -LiteralPath (Join-Path $archivedRun 'batch.json') -Raw | ConvertFrom-Json
            $archivedBaseline = Join-Path $archivedRun 'baseline'
            $archivedReport = Join-Path $archivedBaseline 'rust-cases-only.json'
            $archivedRevision = (Get-Content -LiteralPath (Join-Path $archivedBaseline 'source-revision.txt') -Raw).Trim()
            $archivedBinary, $archivedHash = Get-Content -LiteralPath (Join-Path $archivedBaseline 'binary.txt')
            if ($archivedInfo.batch -ne $Batch -or $archivedInfo.base -ne $oldRevision -or
                $archivedInfo.selector -cne $Selector -or $archivedInfo.profile -ne 'test' -or
                ($archivedInfo.bases -and $archivedInfo.bases -ne $fallback) -or
                $archivedRevision -ne $oldRevision -or $archivedHash -ne $oldHash -or
                (Get-FileHash -LiteralPath $archivedBinary).Hash -ne $oldHash -or
                (Get-FileHash -LiteralPath $archivedReport).Hash -ne $RetryBaselineSha256) {
                throw 'The archived retry baseline does not match the reviewed report, executable, and selector union.'
            }
            $archivedStatus = (Get-Content -LiteralPath (Join-Path $archivedBaseline 'cargo-cases-exit.txt') -Raw).Trim()
            $archivedTests = (Get-Content -LiteralPath $archivedReport -Raw | ConvertFrom-Json).tests
            $knownFailures = @($archivedTests | Where-Object outcome -EQ 'fail').Count
            if (($archivedStatus -ne '0' -or $knownFailures) -and
                ($archivedStatus -ne '101' -or !$knownFailures)) {
                throw 'The archived baseline did not finish with a complete case report.'
            }
            foreach ($artifact in 'rust-cases-only.json', 'cargo-cases.log', 'cargo-cases-exit.txt') {
                Copy-Item -LiteralPath (Join-Path $archivedBaseline $artifact) -Destination $baseline
            }
        } elseif ((Invoke-CaseRun $oldBinary $baseline $processorCount $baselineReport) -ne 0) {
            throw "The previous binary failed the focused baseline. See $baseline/cargo-cases.log."
        }

        $tests = (Get-Content -LiteralPath $baselineReport -Raw | ConvertFrom-Json).tests
        $files = @($tests.file | Sort-Object -Unique)
        foreach ($filter in $filters) {
            if (!($files | Where-Object { $_.Contains($filter) })) {
                throw "Focused selector '$filter' matched no report rows."
            }
        }
    }

    $buildLog = Join-Path $candidate 'cargo-build.log'
    $manifest = Join-Path $lanePath 'crates/b5-kernel/Cargo.toml'
    cargo test --locked --offline --manifest-path $manifest --profile $profile --test cases --no-run --message-format json-render-diagnostics 2>&1 |
        Tee-Object -FilePath $buildLog | Where-Object { !$_.ToString().StartsWith('{') }
    $status = $LASTEXITCODE
    Set-Content -LiteralPath (Join-Path $candidate 'cargo-build-exit.txt') -Value $status
    if ($status -ne 0) { throw "Shared Rust build failed. See $buildLog." }
    $binary = (Get-Content -LiteralPath $buildLog | Where-Object { $_.StartsWith('{') } |
        ForEach-Object { ConvertFrom-Json -InputObject $_ -Depth 100 } |
        Where-Object { $_.reason -eq 'compiler-artifact' -and $_.target.name -eq 'cases' -and $_.executable } |
        Select-Object -Last 1).executable
    if (!$binary) { throw 'Cargo did not report the shared case executable.' }
    $archivedBinary = Join-Path $candidate (Split-Path -Leaf $binary)
    Copy-Item -LiteralPath $binary -Destination $archivedBinary
    $binary = $archivedBinary
    $binary, (Get-FileHash -LiteralPath $binary).Hash | Set-Content -LiteralPath (Join-Path $candidate 'binary.txt')

    if ($runFull) {
        $full = (New-Item -ItemType Directory -Path (Join-Path $out 'full')).FullName
        $report = Join-Path $full 'rust-cases.json'
        $fullStatus = Invoke-CaseRun $binary $full $processorCount $report
        Compare-CaseRun $full $report $fullReport
        if ($fullStatus -ne 0) { throw 'The full Rust runner failed.' }
    } else {
        $focusedReport = Join-Path $candidate 'rust-cases-only.json'
        $focusedStatus = Invoke-CaseRun $binary $candidate $processorCount $focusedReport
        Compare-CaseRun $candidate $focusedReport $baselineReport
        if ($focusedStatus -ne 0) { throw 'The focused Rust runner failed.' }
    }
} finally {
    $lock.Dispose()
}
