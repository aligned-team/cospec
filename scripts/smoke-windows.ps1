#Requires -Version 5.1
# smoke-windows.ps1 -Binary <path to a compiled cospec.exe> [-Launcher]
#
# Runs the binary in this checkout with a cache of its own. `version` is cospec's own answer.
# `schemas` starts the OpenSpec code inside the same executable, which writes its schema files to
# that cache, so a build whose second entry or split chunks do not load fails here. A second
# `schemas` run fails a build in which a process parses a module of the executable instead of
# starting it from the stored bytecode.
# -Launcher also copies the npm launcher and the binary into an npm-like folder, and runs the
# launcher under Node (on PATH): the exit code of an unknown command, `version` and `list --json`.
# ci.yml passes it; release.yml does not.
# ASCII only: Windows PowerShell 5.1 reads a script with no BOM in the ANSI code page.
[CmdletBinding()]
param(
  [Parameter(Mandatory)]
  [string]$Binary,
  [switch]$Launcher
)

$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path -LiteralPath $Binary).Path

function Invoke-Cospec([string[]]$Arguments) {
  $lines = & $exe @Arguments
  if ($LASTEXITCODE -ne 0) { throw "cospec $Arguments exited $LASTEXITCODE" }
  $text = $lines -join "`n"
  Write-Host "> cospec $Arguments`n$text"
  return $text
}

$cache = Join-Path ([System.IO.Path]::GetTempPath()) "cospec-smoke-$PID"
$previousCache = $env:XDG_CACHE_HOME
$env:XDG_CACHE_HOME = $cache
Push-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
  $version = Invoke-Cospec @('version')
  if ($version -notmatch 'OpenSpec \d+\.\d+\.\d+ \(embedded\)') {
    throw 'version does not name the embedded OpenSpec'
  }

  $schemas = Invoke-Cospec @('schemas')
  if ($schemas -notmatch 'spec-driven') { throw 'schemas does not list spec-driven' }
  if (-not (Test-Path (Join-Path $cache 'cospec/openspec-*/schemas/spec-driven/schema.yaml'))) {
    throw "schemas wrote no built-in schema file under $cache"
  }

  $list = Invoke-Cospec @('list', '--json')
  # Throws on anything but one JSON document.
  if ($null -eq ($list | ConvertFrom-Json)) { throw 'list --json printed no document' }

  # Bun writes a line per module it loads: a hit when the module starts from the parsed form stored
  # in the executable, a miss when it is parsed. `schemas` is two processes, and each parses one
  # module, Bun's own. So a third miss is a module of the executable, and a mere majority of hits
  # would still pass a build in which Windows rejects the whole OpenSpec bundle.
  $previousLog = $env:BUN_JSC_verboseDiskCache
  $env:BUN_JSC_verboseDiskCache = '1'
  try {
    # Windows PowerShell 5.1 turns redirected stderr into errors, which 'Stop' would throw.
    $ErrorActionPreference = 'Continue'
    $log = (& $exe schemas 2>&1 | ForEach-Object { "$_" }) -join "`n"
  } finally {
    $ErrorActionPreference = 'Stop'
    $env:BUN_JSC_verboseDiskCache = $previousLog
  }
  if ($LASTEXITCODE -ne 0) { throw "cospec schemas exited $LASTEXITCODE with the cache log on" }
  $hits = [regex]::Matches($log, 'Cache hit').Count
  $misses = [regex]::Matches($log, 'Cache miss').Count
  if ($hits -eq 0 -or $misses -gt 2) {
    throw "the stored bytecode is not used: $hits hits, $misses misses"
  }
  Write-Host "stored bytecode: $hits hits, $misses misses"

  if ($Launcher) {
    $packages = Join-Path $cache 'npm/node_modules/@aligned-team'
    $arch = & node -p process.arch
    $main = Join-Path $packages 'cospec'
    $platform = Join-Path $packages "cospec-win32-$arch"
    New-Item -ItemType Directory -Path "$main/bin", "$platform/bin" | Out-Null
    # package.json makes Node read cospec.js as an ES module.
    Copy-Item apps/cli/package.json $main
    Copy-Item apps/cli/bin/cospec.js "$main/bin"
    Copy-Item -LiteralPath $exe "$platform/bin/cospec.exe"
    $entry = "$main/bin/cospec.js"

    # This check stays first: a workflow step ends with the exit code of the last program it ran.
    & $exe no-such-command
    $expected = $LASTEXITCODE
    & node $entry no-such-command
    if ($expected -eq 0 -or $LASTEXITCODE -ne $expected) {
      throw "the npm launcher exited $LASTEXITCODE on an unknown command, cospec.exe $expected"
    }

    $version = (& node $entry version) -join "`n"
    if ($LASTEXITCODE -ne 0 -or $version -notmatch 'npm-global') {
      throw "the npm launcher's version exited $LASTEXITCODE and printed: $version"
    }
    $list = (& node $entry list --json) -join "`n"
    if ($LASTEXITCODE -ne 0 -or $null -eq ($list | ConvertFrom-Json)) {
      throw "the npm launcher's list --json exited $LASTEXITCODE"
    }
    Write-Host "npm launcher: $version"
  }
} finally {
  Pop-Location
  $env:XDG_CACHE_HOME = $previousCache
  if (Test-Path -LiteralPath $cache) { Remove-Item -LiteralPath $cache -Recurse -Force }
}
Write-Host "smoke passed: $exe"
