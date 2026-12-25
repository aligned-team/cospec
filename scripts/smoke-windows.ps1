#Requires -Version 5.1
# smoke-windows.ps1 -Binary <path to a compiled cospec.exe>
#
# Runs the binary in this checkout with a cache of its own. `version` is cospec's own answer.
# `schemas` starts the OpenSpec code inside the same executable, which writes its schema files to
# that cache, so a build whose second entry or split chunks do not load fails here.
# ASCII only: Windows PowerShell 5.1 reads a script with no BOM in the ANSI code page.
[CmdletBinding()]
param(
  [Parameter(Mandatory)]
  [string]$Binary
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
} finally {
  Pop-Location
  $env:XDG_CACHE_HOME = $previousCache
  if (Test-Path -LiteralPath $cache) { Remove-Item -LiteralPath $cache -Recurse -Force }
}
Write-Host "smoke passed: $exe"
