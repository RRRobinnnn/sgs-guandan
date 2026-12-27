# Works with Windows PowerShell 5.1 and pwsh. The executable is built separately.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$Exe,
    [ValidatePattern('^[a-fA-F0-9]{64}$')][string]$Sha256
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$path = (Resolve-Path -LiteralPath $Exe).ProviderPath
$hash = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
if ($Sha256 -and $hash -ne $Sha256) { throw "SHA-256 mismatch" }
if ($env:PROCESSOR_ARCHITECTURE -ne 'AMD64' -or -not [Environment]::Is64BitProcess) {
    throw "Run with x64 PowerShell on Windows x64"
}
$pe = [IO.BinaryReader]::new([IO.File]::OpenRead($path))
try {
    if ($pe.ReadUInt16() -ne 0x5A4D) { throw "Missing DOS header" }
    $pe.BaseStream.Position = 60
    $offset = $pe.ReadUInt32()
    $pe.BaseStream.Position = $offset
    if ($pe.ReadUInt32() -ne 0x4550 -or $pe.ReadUInt16() -ne 0x8664) { throw "Expected an x64 PE" }
    $pe.BaseStream.Position = $offset + 24
    if ($pe.ReadUInt16() -ne 0x20B) { throw "Expected a 64-bit executable" }
    $pe.BaseStream.Position = $offset + 24 + 68
    if ($pe.ReadUInt16() -ne 2) { throw "Expected a Windows GUI application" }
} finally {
    $pe.Dispose()
}

$challenge = [Guid]::NewGuid().ToString("N")
$folder = Join-Path ([IO.Path]::GetTempPath()) ("sgs-ci " + [char]0x79EF + [char]0x5206 + " " + $challenge)
[void][IO.Directory]::CreateDirectory($folder)
$child = [Diagnostics.Process]::new()
try {
    # Do not let an installed Python, a user profile or runner credentials affect the smoke test.
    $start = [Diagnostics.ProcessStartInfo]::new($path, '--self-test')
    $start.WorkingDirectory = $folder
    $start.UseShellExecute = $false
    $start.EnvironmentVariables.Clear()
    $start.EnvironmentVariables['SystemRoot'] = $env:SystemRoot
    $start.EnvironmentVariables['WINDIR'] = $env:SystemRoot
    $start.EnvironmentVariables['PATH'] = Join-Path $env:SystemRoot 'System32'
    foreach ($var in 'TEMP','TMP','LOCALAPPDATA','APPDATA') {
        $start.EnvironmentVariables[$var] = $folder
    }
    $start.EnvironmentVariables['SGS_SMOKE_CHALLENGE'] = $challenge
    $child.StartInfo = $start
    if (-not $child.Start()) { throw "Could not start the release executable" }
    if (-not $child.WaitForExit(90000)) {
        if (-not $child.HasExited) { $child.Kill() }
        throw "Timed out waiting for the SGS native smoke test"
    }
    if ($child.ExitCode -ne 0) { throw "Native self-test failed with exit code $($child.ExitCode)" }
    $reportFile = Join-Path $folder 'sgs-smoke.json'
    $report = Get-Content -LiteralPath $reportFile -Encoding UTF8 -Raw | ConvertFrom-Json
    $version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '../package.json') -Encoding UTF8 -Raw | ConvertFrom-Json).version
    if ($report.challenge -cne $challenge -or $report.version -cne $version -or
        $report.python -cne '3.14.11' -or $report.static -lt 72 -or $report.webp -ne 33 -or
        $report.games -ne 4 -or ($report.points -join ',') -ne '22,18') {
        throw "Unexpected Windows self-test report"
    }
    [IO.File]::Delete($reportFile)
    if ([IO.Directory]::GetFileSystemEntries($folder).Length -ne 0) {
        throw "Temporary runtime files remained after exit"
    }
    Write-Output "Windows x64 v$($report.version) passed. Embedded Python $($report.python), $($report.static) assets, 33 WebP, 2 tables, phone permissions, 4 hands, 22/18 points, XLSX, restart and cleanup."
    Write-Output "SHA256 $hash"
} finally {
    $child.Dispose()
    if ([IO.Directory]::GetFileSystemEntries($folder).Length -eq 0) {
        [IO.Directory]::Delete($folder)
    }
}
