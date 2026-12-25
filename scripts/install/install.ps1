# cospec installer for Windows (x64 and arm64).
#
#   irm https://github.com/aligned-team/cospec/releases/latest/download/install.ps1 | iex
#
# Downloads the standalone cospec.exe for this architecture from a GitHub
# release, verifies it against that release's SHA256SUMS with Get-FileHash, and
# installs it. On a checksum mismatch nothing is written and an existing
# cospec.exe is left untouched. Needs no administrator rights.
#
# Environment:
#   COSPEC_VERSION         install this release (e.g. 0.12.0) instead of the latest
#   COSPEC_INSTALL_DIR     install directory (default: %LOCALAPPDATA%\cospec\bin)
#   COSPEC_RELEASE_BASE    release root (default:
#                          https://github.com/aligned-team/cospec/releases); a local
#                          directory with the same latest\download\ and
#                          download\v<version>\ layout is also accepted
#   COSPEC_NO_MODIFY_PATH  set to 1 to leave the user PATH alone
#
# Works on Windows PowerShell 5.1 and PowerShell 7+.

$ErrorActionPreference = 'Stop'

# OSArchitecture reports the OS, not this process: an x64 PowerShell running
# under emulation on Windows on Arm still gets the native arm64 binary. The
# type is qualified with its assembly because on Windows PowerShell 5.1 the
# bare name can bind to a copy whose OSArchitecture is empty (OpenSpec #2222).
function Get-CospecOsArchitecture {
  try { [System.Runtime.InteropServices.RuntimeInformation, mscorlib]::OSArchitecture } catch { $null }
}

# The machine-wide variable names the OS's CPU even for an emulated x64 shell;
# the process-scoped ones would say AMD64 there.
function Get-CospecMachineArchitecture {
  [Environment]::GetEnvironmentVariable('PROCESSOR_ARCHITECTURE', 'Machine')
}

function Get-CospecArch {
  # Stringify before testing: the enum's X86 member is 0, which is falsy.
  $os = "$(Get-CospecOsArchitecture)"
  if (-not $os) { $os = "$(Get-CospecMachineArchitecture)" }
  switch -Regex ($os) {
    '^(X64|AMD64)$' { return 'x64' }
    '^(Arm64|ARM64)$' { return 'arm64' }
    default { throw "cospec: unsupported Windows architecture '$os' (x64 and arm64 are supported)" }
  }
}

function Get-CospecAssetSuffix {
  param([Parameter(Mandatory)][string]$Arch)
  if ($Arch -notin @('x64', 'arm64')) {
    throw "cospec: unsupported Windows architecture '$Arch' (x64 and arm64 are supported)"
  }
  return "-windows-$Arch.zip"
}

# Finds this platform's archive in SHA256SUMS text. Returns @{ Name; Hash; Version }.
function Select-CospecAsset {
  param(
    [Parameter(Mandatory)][string]$Sums,
    [Parameter(Mandatory)][string]$Arch
  )
  $suffix = Get-CospecAssetSuffix -Arch $Arch
  foreach ($line in ($Sums -split "`r?`n")) {
    $parts = $line.Trim() -split '\s+', 2
    if ($parts.Count -ne 2) { continue }
    $name = $parts[1].TrimStart('*')
    if ($name.StartsWith('cospec-') -and $name.EndsWith($suffix)) {
      $version = $name.Substring(7, $name.Length - 7 - $suffix.Length)
      return @{ Name = $name; Hash = $parts[0].ToLowerInvariant(); Version = $version }
    }
  }
  throw "cospec: no windows-$Arch archive is listed in SHA256SUMS"
}

function Get-CospecFile {
  param(
    [Parameter(Mandatory)][string]$Source,
    [Parameter(Mandatory)][string]$Destination
  )
  if ($Source -match '^https?://') {
    # Windows PowerShell 5.1 defaults to TLS 1.0, which GitHub refuses.
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -Uri $Source -OutFile $Destination -UseBasicParsing
  } else {
    if (-not (Test-Path -LiteralPath $Source -PathType Leaf)) { throw "cospec: not found: $Source" }
    Copy-Item -LiteralPath $Source -Destination $Destination
  }
}

# Returned as text so every message about a missing or blocked cospec.exe ends the same way.
function Get-CospecAntivirusAdvice {
  'Antivirus software is the likely cause. Allow cospec in it and run the installer again, or install with npm: npm install -g @aligned-team/cospec'
}

# The Win32 error code behind a caught error, or 0 when it carries none.
function Get-CospecErrorCode {
  param([Parameter(Mandatory)]$Failure)
  $cause = $Failure.Exception.GetBaseException()
  if ($cause -is [System.ComponentModel.Win32Exception]) { return $cause.NativeErrorCode }
  if (($cause.HResult -band 0xFFFF0000) -eq 0x80070000) { return $cause.HResult -band 0xFFFF }
  return 0
}

# True when $Code means another program holds $Path: a sharing violation (32), a lock violation
# (33), or access denied (5) on a file that a second open finds in use. Access denied by the
# file's permissions is not a lock.
function Test-CospecLocked {
  param([Parameter(Mandatory)][int]$Code, [Parameter(Mandatory)][string]$Path)
  if ($Code -ne 5) { return ($Code -in @(32, 33)) }
  try { [IO.File]::Open($Path, 'Open', 'ReadWrite', 'None').Dispose() } catch {
    return ((Get-CospecErrorCode -Failure $_) -in @(32, 33))
  }
  return $false
}

# Called after try number $Attempt found $Path held. Pauses before the next one, or gives up
# after the tenth.
function Wait-CospecLock {
  param(
    [Parameter(Mandatory)][string]$Path,
    [Parameter(Mandatory)][int]$Attempt,
    [Parameter(Mandatory)][string]$Reason
  )
  if ($Attempt -ge 10) {
    throw "cospec: another program is still using $Path ($Reason) Close it and run the installer again."
  }
  if ($Attempt -eq 1) { Write-Host "cospec-install: $Path is in use; trying again for a few seconds" }
  Start-Sleep -Milliseconds 500
}

# Runs $Action, which reads or renames $Path, again while another program holds the file. A
# vanished $Path is put down to antivirus software. Every other failure is thrown at once,
# unchanged.
function Invoke-CospecFileAction {
  param([Parameter(Mandatory)][string]$Path, [Parameter(Mandatory)][scriptblock]$Action)
  for ($attempt = 1; ; $attempt++) {
    try { & $Action; return } catch {
      if (-not (Test-Path -LiteralPath $Path)) {
        throw "cospec: $Path was removed during the install. $(Get-CospecAntivirusAdvice)"
      }
      if (-not (Test-CospecLocked -Code (Get-CospecErrorCode -Failure $_) -Path $Path)) { throw }
      Wait-CospecLock -Path $Path -Attempt $attempt -Reason $_.Exception.Message
    }
  }
}

# Runs `<Path> --version`. Returns nothing when it works, else @{ Code; Reason }. Under Windows
# PowerShell 5.1 a redirected stderr line is an error, which 'Stop' would throw.
function Get-CospecStartError {
  param([Parameter(Mandatory)][string]$Path)
  $ErrorActionPreference = 'Continue'
  try { & $Path --version 2>$null | Out-Null } catch {
    return @{ Code = (Get-CospecErrorCode -Failure $_); Reason = $_.Exception.GetBaseException().Message }
  }
  if ($LASTEXITCODE -ne 0) { return @{ Code = 0; Reason = "exit code $LASTEXITCODE" } }
}

function Test-CospecArchiveHasExe {
  param([Parameter(Mandatory)][string]$Archive)
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [IO.Compression.ZipFile]::OpenRead($Archive)
  try { return ($null -ne $zip.GetEntry('cospec.exe')) } finally { $zip.Dispose() }
}

# Puts $Exe at <InstallDir>\cospec.exe. Until the new file is there and has started once, the
# previous cospec.exe is kept, and any failure puts it back.
function Install-CospecExe {
  param([Parameter(Mandatory)][string]$Exe, [Parameter(Mandatory)][string]$InstallDir)
  $target = Join-Path $InstallDir 'cospec.exe'
  if (Test-Path -LiteralPath $target -PathType Container) { throw "cospec: $target is a directory" }
  # Stage next to the target so the replace is a same-volume rename.
  $staged = Join-Path $InstallDir ".cospec.install.$PID.exe"
  $old = "$target.old-" + [Guid]::NewGuid().ToString('N')
  try {
    Invoke-CospecFileAction -Path $Exe -Action { Copy-Item -LiteralPath $Exe -Destination $staged -Force -ErrorAction Stop }
    # A scanner may hold the file just written, which also stops it from starting.
    for ($attempt = 1; ; $attempt++) {
      $failure = Get-CospecStartError -Path $staged
      if (-not $failure -or -not (Test-Path -LiteralPath $staged) -or
        -not (Test-CospecLocked -Code $failure.Code -Path $staged)) { break }
      Wait-CospecLock -Path $staged -Attempt $attempt -Reason $failure.Reason
    }
    if ($failure) {
      if (-not (Test-Path -LiteralPath $staged)) {
        throw "cospec: the new cospec.exe was removed before it could start; nothing installed. $(Get-CospecAntivirusAdvice)"
      }
      # 193 and 216: not a program for this Windows or this CPU.
      if ($failure.Code -in @(193, 216)) {
        throw "cospec: the new cospec.exe is not built for this machine ($($failure.Reason)); nothing installed"
      }
      throw "cospec: the new cospec.exe does not start ($($failure.Reason)); nothing installed. $(Get-CospecAntivirusAdvice)"
    }
    # Windows refuses to overwrite or delete a running exe but renames it, and `cospec install`
    # runs this from the exe it replaces. `Move-Item -Force` would delete the target first, then
    # lose it if the move fails.
    if (Test-Path -LiteralPath $target) {
      Invoke-CospecFileAction -Path $target -Action { Move-Item -LiteralPath $target -Destination $old -ErrorAction Stop }
    }
    Invoke-CospecFileAction -Path $staged -Action { Move-Item -LiteralPath $staged -Destination $target -ErrorAction Stop }
    if (-not (Test-Path -LiteralPath $target)) {
      throw "cospec: $target was removed right after the install. $(Get-CospecAntivirusAdvice)"
    }
    # Copies set aside by this install and earlier ones. One that still runs stays until the next.
    # Only the names made above: any other file beside cospec.exe is the user's.
    Get-ChildItem -LiteralPath $InstallDir -Filter 'cospec.exe.old-*' -File -Force -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -match '^cospec\.exe\.old-[0-9a-f]{32}$' } |
      Remove-Item -Force -ErrorAction SilentlyContinue
  } finally {
    # Also runs on Ctrl+C.
    if ((Test-Path -LiteralPath $old) -and -not (Test-Path -LiteralPath $target)) {
      try {
        Invoke-CospecFileAction -Path $old -Action { Move-Item -LiteralPath $old -Destination $target -ErrorAction Stop }
      } catch { Write-Warning "cospec: could not put the previous cospec.exe back; it is at $old. $($_.Exception.Message)" }
    }
    if (Test-Path -LiteralPath $staged) {
      try {
        Invoke-CospecFileAction -Path $staged -Action { Remove-Item -LiteralPath $staged -Force -ErrorAction Stop }
      } catch { Write-Warning "cospec: could not remove $staged. $($_.Exception.Message)" }
    }
  }
}

function Install-Cospec {
  param(
    [string]$Version = $env:COSPEC_VERSION,
    [string]$InstallDir = $env:COSPEC_INSTALL_DIR,
    [string]$ReleaseBase = $env:COSPEC_RELEASE_BASE,
    [string]$Arch,
    [bool]$NoModifyPath = ($env:COSPEC_NO_MODIFY_PATH -eq '1')
  )
  if (-not $ReleaseBase) { $ReleaseBase = 'https://github.com/aligned-team/cospec/releases' }
  if (-not $InstallDir) { $InstallDir = Join-Path $env:LOCALAPPDATA 'cospec\bin' }
  if (-not $Arch) { $Arch = Get-CospecArch }
  # Absolute, because .NET resolves a relative path against the process, not the PowerShell location.
  $InstallDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($InstallDir)
  $ReleaseBase = $ReleaseBase.TrimEnd('/', '\')
  if ($Version -eq 'latest') { $Version = '' }
  if ($Version) { $Version = $Version.TrimStart('v') }

  $sep = if ($ReleaseBase -match '^https?://') { '/' } else { [IO.Path]::DirectorySeparatorChar }
  $releaseUrl = if ($Version) {
    @($ReleaseBase, 'download', "v$Version") -join $sep
  } else {
    @($ReleaseBase, 'latest', 'download') -join $sep
  }

  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("cospec-install-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    $sumsPath = Join-Path $tmp 'SHA256SUMS'
    Get-CospecFile -Source ($releaseUrl + $sep + 'SHA256SUMS') -Destination $sumsPath
    $asset = Select-CospecAsset -Sums (Get-Content -LiteralPath $sumsPath -Raw) -Arch $Arch
    if ($Version -and $asset.Version -ne $Version) {
      throw "cospec: SHA256SUMS for v$Version lists $($asset.Name), not version $Version"
    }
    Write-Host "cospec-install: selected asset $($asset.Name)"

    $archive = Join-Path $tmp $asset.Name
    Get-CospecFile -Source ($releaseUrl + $sep + $asset.Name) -Destination $archive
    # Windows PowerShell 5.1 runs Get-FileHash and Expand-Archive as script functions, and its
    # Get-FileHash reports a held file without the error code. So each step opens the archive
    # itself first.
    $hash = Invoke-CospecFileAction -Path $archive -Action {
      [IO.File]::OpenRead($archive).Dispose()
      Get-FileHash -LiteralPath $archive -Algorithm SHA256 -ErrorAction Stop
    }
    $actual = $hash.Hash.ToLowerInvariant()
    if ($actual -ne $asset.Hash) {
      throw "cospec: checksum mismatch for $($asset.Name) (expected $($asset.Hash), got $actual); nothing installed"
    }
    Write-Host "cospec-install: checksum OK ($actual)"

    $extract = Join-Path $tmp 'extract'
    # -Force: a second try may find what the first one unpacked.
    Invoke-CospecFileAction -Path $archive -Action {
      [IO.File]::OpenRead($archive).Dispose()
      Expand-Archive -LiteralPath $archive -DestinationPath $extract -Force -ErrorAction Stop
    }
    $exe = Join-Path $extract 'cospec.exe'
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) {
      if (Invoke-CospecFileAction -Path $archive -Action { Test-CospecArchiveHasExe -Archive $archive }) {
        throw "cospec: cospec.exe was removed after it was unpacked; nothing installed. $(Get-CospecAntivirusAdvice)"
      }
      throw "cospec: $($asset.Name) has no cospec.exe at its root"
    }

    New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
    Install-CospecExe -Exe $exe -InstallDir $InstallDir
    Write-Host "cospec-install: installed cospec $($asset.Version) to $(Join-Path $InstallDir 'cospec.exe')"

    if (-not $NoModifyPath) {
      $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
      $entries = @($userPath -split ';' | Where-Object { $_ })
      if ($entries -notcontains $InstallDir) {
        [Environment]::SetEnvironmentVariable('Path', (@($entries + $InstallDir) -join ';'), 'User')
        $env:Path = "$env:Path;$InstallDir"
        Write-Host "cospec-install: added $InstallDir to your user PATH (open a new terminal to pick it up)"
      }
    }
  } catch {
    # 225 and 226: Windows itself says antivirus blocked or removed the file.
    if ((Get-CospecErrorCode -Failure $_) -in @(225, 226)) {
      throw "cospec: $($_.Exception.Message) $(Get-CospecAntivirusAdvice)"
    }
    throw
  } finally {
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}

Install-Cospec
