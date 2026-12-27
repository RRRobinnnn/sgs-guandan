# Run in x64 pwsh (7+) on a disposable Windows runner.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$Exe,
    [string]$Manifest
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or ![Environment]::Is64BitProcess) { throw 'Use Windows x64 pwsh.' }
$path = (Resolve-Path -LiteralPath $Exe).ProviderPath
$source = Get-Item -LiteralPath $path
$sha = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
$folder = [IO.Directory]::CreateTempSubdirectory("SGS native update ").FullName
$signer = [Security.Cryptography.ECDsa]::Create([Security.Cryptography.ECCurve+NamedCurves]::nistP256)
try {
    # Independent ephemeral fixture, never substitute the embedded production key.
    $pub = $signer.ExportParameters($false).Q
    $point = [byte[]](@(4) + $pub.X + $pub.Y)
    $asset = @{sha256=$sha;size=$source.Length}
    $version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot '../package.json') -Encoding UTF8 -Raw | ConvertFrom-Json).version
    $data = @{schema=1;product='sgs-guandan';version=$version;notes='Windows test';windows=$asset;macos=$asset}
    $payload = [Text.Encoding]::UTF8.GetBytes(($data | ConvertTo-Json -Compress -Depth 4))
    $sig = $signer.SignData($payload, [Security.Cryptography.HashAlgorithmName]::SHA256,
                            [Security.Cryptography.DSASignatureFormat]::IeeeP1363FixedFieldConcatenation)
    $envelope = @{payload=[Convert]::ToBase64String($payload);signature=[Convert]::ToBase64String($sig)}
    $sample = Join-Path $folder 'fixture.json'
    $key = Join-Path $folder 'test-public.txt'
    [IO.File]::WriteAllText($sample, ($envelope | ConvertTo-Json -Compress))
    [IO.File]::WriteAllText($key, [Convert]::ToBase64String($point))
    $fixtures = @($path,$sample,$key)
    if ($Manifest) { $fixtures += (Resolve-Path -LiteralPath $Manifest).ProviderPath }
    python -I -B -X utf8 (Join-Path $PSScriptRoot 'test-update.py') @fixtures
    if ($LASTEXITCODE -ne 0) { throw 'Native Windows updater test failed' }
} finally {
    $signer.Dispose()
    foreach ($filename in 'test-public.txt','fixture.json') { [IO.File]::Delete((Join-Path $folder $filename)) }
    if ([IO.Directory]::GetFileSystemEntries($folder).Length -eq 0) { [IO.Directory]::Delete($folder) }
}
