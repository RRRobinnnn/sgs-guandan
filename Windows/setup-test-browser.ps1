# Pin the browser driver for both manually dispatched Windows tests.
if ($env:RUNNER_ENVIRONMENT -ne "github-hosted" -or !$IsWindows) { throw "Use a GitHub-hosted Windows runner." }
$ErrorActionPreference = "Stop"
$dir = Join-Path $env:RUNNER_TEMP 'league-check'
New-Item -Type Directory -Path $dir | Out-Null
$bundle = Join-Path $dir 'core.tgz'
Invoke-WebRequest 'https://registry.npmjs.org/playwright-core/-/playwright-core-1.62.1.tgz' -OutFile $bundle
$digest = [Convert]::ToBase64String([Security.Cryptography.SHA512]::HashData([IO.File]::ReadAllBytes($bundle)))
if ($digest -cne "wPYSwEBJY9GHraISXqyqtx0na0LpO3XEX7jNDhntbex7tzUS7kLnZsOlFruFJB4Hi/rhDMjXGqHewDZ68nYZVw==") { throw "Package digest mismatch" }
tar -xzf $bundle -C $dir
if ($LASTEXITCODE) { throw "Cannot unpack Playwright" }
"SGS_PLAYWRIGHT=$dir\package" >> $env:GITHUB_ENV
