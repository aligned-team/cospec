# Pester 5 tests for scripts/install/install.ps1.
#
#   Invoke-Pester -Path scripts/install/test/install-ps1.Tests.ps1
#
# The installer ends by calling Install-Cospec, so it is not dot-sourced here:
# its function definitions are lifted out of the parsed AST and defined in the
# test scope, which keeps the shipped script free of test-only switches.

BeforeAll {
  $script:Installer = Join-Path (Join-Path $PSScriptRoot '..') 'install.ps1'
  $ast = [System.Management.Automation.Language.Parser]::ParseFile($script:Installer, [ref]$null, [ref]$null)
  $functions = $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $false)
  foreach ($fn in $functions) {
    . ([ScriptBlock]::Create($fn.Extent.Text))
  }

  # Opens a file. With the defaults nobody can write, rename or delete it; with -Share None
  # nobody can read or start it either.
  function Lock-File {
    param([string]$Path, [string]$Access = 'Read', [string]$Share = 'Read')
    [IO.File]::Open($Path, 'Open', $Access, $Share)
  }
  # Closes $Handle after $Milliseconds, from another thread.
  function Close-Later {
    param($Handle, [int]$Milliseconds)
    $shell = [PowerShell]::Create()
    [void]$shell.AddScript({ param($h, $ms) Start-Sleep -Milliseconds $ms; $h.Dispose() }).AddArgument($Handle).AddArgument($Milliseconds)
    [void]$shell.BeginInvoke()
  }

  function New-FakeRelease {
    param([string]$Root, [string]$Version, [switch]$Tamper)
    $dir = Join-Path $Root (Join-Path 'download' "v$Version")
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $lines = @()
    foreach ($arch in 'x64', 'arm64') {
      $stage = Join-Path $Root "stage-$Version-$arch"
      New-Item -ItemType Directory -Force -Path $stage | Out-Null
      Set-Content -LiteralPath (Join-Path $stage 'cospec.exe') -Value "cospec $Version windows-$arch" -NoNewline
      $zip = Join-Path $dir "cospec-$Version-windows-$arch.zip"
      Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip -Force
      $hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
      $lines += "$hash  cospec-$Version-windows-$arch.zip"
      if ($Tamper) { Add-Content -LiteralPath $zip -Value 'tampered' }
    }
    # Unix archives are listed too, as in a real release.
    $lines += ('0' * 64) + "  cospec-$Version-linux-x64.tar.gz"
    $lines += ('0' * 64) + "  cospec-$Version-linux-x64-musl.tar.gz"
    Set-Content -LiteralPath (Join-Path $dir 'SHA256SUMS') -Value ($lines -join "`n")
  }
}

Describe 'asset selection' {
  BeforeAll {
    $script:Sums = @(
      ('a' * 64) + '  cospec-0.12.0-linux-x64.tar.gz'
      ('b' * 64) + '  cospec-0.12.0-linux-arm64-musl.tar.gz'
      ('c' * 64) + '  cospec-0.12.0-windows-x64.zip'
      ('d' * 64) + ' *cospec-0.12.0-windows-arm64.zip'
      ('e' * 64) + '  install.ps1'
    ) -join "`n"
  }

  It 'selects the windows-x64 archive on x64' {
    $asset = Select-CospecAsset -Sums $script:Sums -Arch x64
    $asset.Name | Should -Be 'cospec-0.12.0-windows-x64.zip'
    $asset.Hash | Should -Be ('c' * 64)
    $asset.Version | Should -Be '0.12.0'
  }

  It 'selects the windows-arm64 archive on arm64 (binary-mode * marker stripped)' {
    $asset = Select-CospecAsset -Sums $script:Sums -Arch arm64
    $asset.Name | Should -Be 'cospec-0.12.0-windows-arm64.zip'
    $asset.Hash | Should -Be ('d' * 64)
  }

  It 'reads a prerelease version out of the asset name' {
    $sums = ('f' * 64) + '  cospec-1.0.0-rc.1-windows-x64.zip'
    (Select-CospecAsset -Sums $sums -Arch x64).Version | Should -Be '1.0.0-rc.1'
  }

  It 'refuses an unsupported architecture' {
    { Select-CospecAsset -Sums $script:Sums -Arch x86 } | Should -Throw '*unsupported Windows architecture*'
  }

  It 'fails when SHA256SUMS lists no archive for the architecture' {
    $sums = ('a' * 64) + '  cospec-0.12.0-windows-x64.zip'
    { Select-CospecAsset -Sums $sums -Arch arm64 } | Should -Throw '*no windows-arm64 archive*'
  }

  It 'maps the host architecture to x64 or arm64' {
    Get-CospecArch | Should -BeIn @('x64', 'arm64')
  }
}

# Get-CospecArch asks two sources, in upstream OpenSpec 1.17.0's order (#2222): the
# mscorlib-qualified RuntimeInformation type (Get-CospecOsArchitecture), then, when that gives
# nothing, the Machine-scoped PROCESSOR_ARCHITECTURE (Get-CospecMachineArchitecture). Windows
# PowerShell 5.1 can bind the bare type to a copy whose OSArchitecture is empty, which a host
# running these tests cannot be made to do, so each source is replaced here instead of read from
# the host. The stand-ins are closures, because Pester runs a mock body outside the test's scope.
Describe 'CPU detection' {
  It 'uses the OS architecture when the runtime reports one: <os> -> <want>' -ForEach @(
    @{ os = 'X64'; want = 'x64' }
    @{ os = 'AMD64'; want = 'x64' }
    @{ os = 'Arm64'; want = 'arm64' }
    @{ os = 'ARM64'; want = 'arm64' }
  ) {
    $osAnswer = $os
    Mock Get-CospecOsArchitecture -MockWith ({ $osAnswer }.GetNewClosure())
    Mock Get-CospecMachineArchitecture -MockWith { 'x86' }
    Get-CospecArch | Should -Be $want
  }

  It 'does not ask the machine when the runtime answered' {
    Mock Get-CospecOsArchitecture -MockWith { 'X64' }
    Mock Get-CospecMachineArchitecture -MockWith { 'ARM64' }
    Get-CospecArch | Should -Be 'x64'
    Should -Invoke Get-CospecMachineArchitecture -Times 0 -Exactly
  }

  # The #2222 symptom: an empty OSArchitecture reached the switch and threw
  # 'unsupported CPU .'. An empty answer is a missing answer, not an architecture.
  It 'falls back to the Machine-scoped PROCESSOR_ARCHITECTURE when the runtime gives <label>: <machine> -> <want>' -ForEach @(
    @{ label = 'null'; os = $null; machine = 'AMD64'; want = 'x64' }
    @{ label = 'an empty string'; os = ''; machine = 'AMD64'; want = 'x64' }
    @{ label = 'null'; os = $null; machine = 'ARM64'; want = 'arm64' }
    @{ label = 'an empty string'; os = ''; machine = 'Arm64'; want = 'arm64' }
    @{ label = 'null'; os = $null; machine = 'X64'; want = 'x64' }
  ) {
    $osAnswer = $os
    $machineAnswer = $machine
    Mock Get-CospecOsArchitecture -MockWith ({ $osAnswer }.GetNewClosure())
    Mock Get-CospecMachineArchitecture -MockWith ({ $machineAnswer }.GetNewClosure())
    Get-CospecArch | Should -Be $want
    Should -Invoke Get-CospecMachineArchitecture -Times 1 -Exactly
  }

  # An emulated x64 shell on Windows on Arm has process-scoped variables that say AMD64; only the
  # machine-wide one always names the OS's CPU. The process variables must not be consulted.
  It 'ignores the process-scoped variables: the Machine scope says ARM64, the process says AMD64' {
    $savedArch = $env:PROCESSOR_ARCHITECTURE
    $savedWow = $env:PROCESSOR_ARCHITEW6432
    try {
      $env:PROCESSOR_ARCHITECTURE = 'AMD64'
      $env:PROCESSOR_ARCHITEW6432 = 'AMD64'
      Mock Get-CospecOsArchitecture -MockWith { $null }
      Mock Get-CospecMachineArchitecture -MockWith { 'ARM64' }
      Get-CospecArch | Should -Be 'arm64'
    } finally {
      $env:PROCESSOR_ARCHITECTURE = $savedArch
      $env:PROCESSOR_ARCHITEW6432 = $savedWow
    }
  }

  It 'refuses a CPU it cannot install for, naming it: <machine>' -ForEach @(
    @{ machine = 'x86' }
    @{ machine = 'IA64' }
  ) {
    $machineAnswer = $machine
    Mock Get-CospecOsArchitecture -MockWith { $null }
    Mock Get-CospecMachineArchitecture -MockWith ({ $machineAnswer }.GetNewClosure())
    { Get-CospecArch } | Should -Throw "*unsupported Windows architecture '$machine'*"
  }

  It 'refuses with a message when neither source answers' {
    Mock Get-CospecOsArchitecture -MockWith { $null }
    Mock Get-CospecMachineArchitecture -MockWith { $null }
    { Get-CospecArch } | Should -Throw '*unsupported Windows architecture*'
  }

  It 'refuses an unsupported runtime answer instead of falling back to a supported machine value' {
    Mock Get-CospecOsArchitecture -MockWith { 'X86' }
    Mock Get-CospecMachineArchitecture -MockWith { 'AMD64' }
    { Get-CospecArch } | Should -Throw "*unsupported Windows architecture 'X86'*"
  }
}

# The two sources themselves, unmocked: each must say what upstream's expression says on this host.
Describe 'CPU sources on the host' {
  It 'Get-CospecOsArchitecture is the mscorlib-qualified RuntimeInformation type, null when it fails' {
    $expected = try { [string][System.Runtime.InteropServices.RuntimeInformation, mscorlib]::OSArchitecture } catch { $null }
    "$(Get-CospecOsArchitecture)" | Should -Be "$expected"
  }

  It 'Get-CospecMachineArchitecture is the Machine-scoped PROCESSOR_ARCHITECTURE' {
    $expected = [Environment]::GetEnvironmentVariable('PROCESSOR_ARCHITECTURE', 'Machine')
    "$(Get-CospecMachineArchitecture)" | Should -Be "$expected"
  }
}

Describe 'Install-Cospec against a local release' {
  BeforeEach {
    $script:Root = Join-Path ([IO.Path]::GetTempPath()) ("cospec-ps1-test-" + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $script:Root | Out-Null
    $script:Release = Join-Path $script:Root 'releases'
    New-FakeRelease -Root $script:Release -Version '0.12.0'
    New-FakeRelease -Root $script:Release -Version '0.12.1' -Tamper
    $script:Dir = Join-Path $script:Root 'bin'
    # The fake cospec.exe is text. 'Get-CospecStartError on a real program' covers the check itself.
    Mock Get-CospecStartError { }
  }
  AfterEach {
    Remove-Item -LiteralPath $script:Root -Recurse -Force -ErrorAction SilentlyContinue
  }

  It 'installs the verified <arch> binary' -ForEach @(@{ arch = 'x64' }, @{ arch = 'arm64' }) {
    Install-Cospec -Version '0.12.0' -InstallDir $script:Dir -ReleaseBase $script:Release -Arch $arch -NoModifyPath $true
    Get-Content -LiteralPath (Join-Path $script:Dir 'cospec.exe') -Raw | Should -Be "cospec 0.12.0 windows-$arch"
    @(Get-ChildItem -LiteralPath $script:Dir -Force).Name | Should -Be @('cospec.exe')
  }

  It 'accepts a v-prefixed COSPEC_VERSION' {
    Install-Cospec -Version 'v0.12.0' -InstallDir $script:Dir -ReleaseBase $script:Release -Arch x64 -NoModifyPath $true
    Get-Content -LiteralPath (Join-Path $script:Dir 'cospec.exe') -Raw | Should -Be 'cospec 0.12.0 windows-x64'
  }

  It 'refuses a tampered archive and writes nothing' {
    { Install-Cospec -Version '0.12.1' -InstallDir $script:Dir -ReleaseBase $script:Release -Arch x64 -NoModifyPath $true } |
      Should -Throw '*checksum mismatch*'
    Test-Path -LiteralPath $script:Dir | Should -BeFalse
  }

  It 'leaves an existing cospec.exe untouched on a checksum mismatch' {
    New-Item -ItemType Directory -Path $script:Dir | Out-Null
    Set-Content -LiteralPath (Join-Path $script:Dir 'cospec.exe') -Value 'previous' -NoNewline
    { Install-Cospec -Version '0.12.1' -InstallDir $script:Dir -ReleaseBase $script:Release -Arch arm64 -NoModifyPath $true } |
      Should -Throw '*checksum mismatch*'
    Get-Content -LiteralPath (Join-Path $script:Dir 'cospec.exe') -Raw | Should -Be 'previous'
    @(Get-ChildItem -LiteralPath $script:Dir -Force).Name | Should -Be @('cospec.exe')
  }

  It 'fails on a release that does not exist' {
    { Install-Cospec -Version '9.9.9' -InstallDir $script:Dir -ReleaseBase $script:Release -Arch x64 -NoModifyPath $true } |
      Should -Throw '*not found*'
  }

  # Push-Location moves the PowerShell location only. .NET keeps resolving against the process.
  It 'installs a relative -InstallDir under the current location and names the absolute path' {
    Push-Location -LiteralPath $script:Root
    try {
      $said = Install-Cospec -Version '0.12.0' -InstallDir 'bin' -ReleaseBase $script:Release -Arch x64 -NoModifyPath $true 6>&1
    } finally { Pop-Location }
    $target = Join-Path $script:Dir 'cospec.exe'
    Get-Content -LiteralPath $target -Raw | Should -Be 'cospec 0.12.0 windows-x64'
    @($said | ForEach-Object { "$_" }) | Should -Contain "cospec-install: installed cospec 0.12.0 to $target"
  }

  It 'refuses a directory at cospec.exe and puts nothing in it' {
    $target = Join-Path $script:Dir 'cospec.exe'
    New-Item -ItemType Directory -Path $target | Out-Null
    { Install-Cospec -Version '0.12.0' -InstallDir $script:Dir -ReleaseBase $script:Release -Arch x64 -NoModifyPath $true } |
      Should -Throw '*cospec.exe is a directory'
    @(Get-ChildItem -LiteralPath $script:Dir -Force).Name | Should -Be @('cospec.exe')
    @(Get-ChildItem -LiteralPath $target -Force).Count | Should -Be 0
  }

  It 'removes the copies it set aside earlier and no other file' {
    New-Item -ItemType Directory -Path $script:Dir | Out-Null
    $earlier = 'cospec.exe.old-' + [Guid]::NewGuid().ToString('N')
    foreach ($name in 'cospec.exe', $earlier, 'cospec.exe.old-0.11.0') {
      Set-Content -LiteralPath (Join-Path $script:Dir $name) -Value $name -NoNewline
    }
    Install-Cospec -Version '0.12.0' -InstallDir $script:Dir -ReleaseBase $script:Release -Arch x64 -NoModifyPath $true
    @(Get-ChildItem -LiteralPath $script:Dir -Force).Name | Sort-Object | Should -Be @('cospec.exe', 'cospec.exe.old-0.11.0')
  }
}

# Why a retry around `Move-Item -Force` would not do: on Windows it reports a held target as
# "already exists" (183), not as a lock, and it deletes the target before the move that can still
# fail. The rows marked -Skip need Windows, where a file another handle holds cannot be renamed.
Describe 'Replacing cospec.exe' {
  BeforeDiscovery {
    $script:NotWindows = [Environment]::OSVersion.Platform -ne 'Win32NT'
  }
  BeforeAll {
    $script:Npm = '*Antivirus software is the likely cause*npm install -g @aligned-team/cospec*'

    # The copy that stages the new file next to cospec.exe, the last step before the replace.
    $script:IsStaging = { $Destination -like '*.cospec.install.*' }

    function Install-Fake {
      Install-Cospec -Version '0.12.0' -InstallDir $script:Dir -ReleaseBase $script:Release -Arch x64 -NoModifyPath $true
    }
    function Get-FailureOf {
      param([scriptblock]$Action)
      try { & $Action } catch { return $_.Exception.Message }
      throw 'expected a failure'
    }
    function Get-Installed { Get-Content -LiteralPath (Join-Path $script:Dir 'cospec.exe') -Raw }
    function Get-DirNames { @(Get-ChildItem -LiteralPath $script:Dir -Force).Name }
    function New-Failure {
      param([string]$Message, [int]$Code)
      New-Object IO.IOException -ArgumentList $Message, (0x80070000 -bor $Code)
    }
  }
  BeforeEach {
    $script:Root = Join-Path ([IO.Path]::GetTempPath()) ("cospec-ps1-test-" + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $script:Root | Out-Null
    $script:Release = Join-Path $script:Root 'releases'
    New-FakeRelease -Root $script:Release -Version '0.12.0'
    $script:Dir = Join-Path $script:Root 'bin'
    $script:Exe = Join-Path $script:Dir 'cospec.exe'
    New-Item -ItemType Directory -Path $script:Dir | Out-Null
    Set-Content -LiteralPath $script:Exe -Value 'previous' -NoNewline
    $script:Held = $null
    $script:Sleeps = 0
    Mock Get-CospecStartError { }
  }
  AfterEach {
    if ($script:Held) { $script:Held.Dispose() }
    Remove-Item -LiteralPath $script:Root -Recurse -Force -ErrorAction SilentlyContinue
  }

  Context 'a file in use' {
    It 'waits for a cospec.exe that is held for about a second' -Skip:$script:NotWindows {
      Mock Copy-Item -ParameterFilter $script:IsStaging {
        [IO.File]::Copy($LiteralPath, $Destination, $true)
        $script:Held = Lock-File $script:Exe
        Close-Later $script:Held 1000
      }
      $watch = [Diagnostics.Stopwatch]::StartNew()
      Install-Fake
      $watch.ElapsedMilliseconds | Should -BeGreaterThan 900
      Get-Installed | Should -Be 'cospec 0.12.0 windows-x64'
      Get-DirNames | Should -Be @('cospec.exe')
    }

    It 'waits for a new file that is held for about a second' -Skip:$script:NotWindows {
      Mock Copy-Item -ParameterFilter $script:IsStaging {
        [IO.File]::Copy($LiteralPath, $Destination, $true)
        $script:Held = Lock-File $Destination
        Close-Later $script:Held 1000
      }
      Install-Fake
      Get-Installed | Should -Be 'cospec 0.12.0 windows-x64'
      Get-DirNames | Should -Be @('cospec.exe')
    }

    It 'waits for a downloaded archive that is held for about a second' -Skip:$script:NotWindows {
      Mock Get-CospecFile {
        Copy-Item -LiteralPath $Source -Destination $Destination
        if ($Source -like '*.zip') {
          $script:Held = Lock-File $Destination -Share 'None'
          Close-Later $script:Held 1000
        }
      }
      Install-Fake
      Get-Installed | Should -Be 'cospec 0.12.0 windows-x64'
      Get-DirNames | Should -Be @('cospec.exe')
    }

    It 'waits for an unpacked cospec.exe that is held for about a second' -Skip:$script:NotWindows {
      $script:Real = Get-Command Expand-Archive
      Mock Expand-Archive {
        & $script:Real -LiteralPath $LiteralPath -DestinationPath $DestinationPath -ErrorAction Stop
        $script:Held = Lock-File (Join-Path $DestinationPath 'cospec.exe') -Share 'None'
        Close-Later $script:Held 1000
      }
      Install-Fake
      Get-Installed | Should -Be 'cospec 0.12.0 windows-x64'
      Get-DirNames | Should -Be @('cospec.exe')
    }

    It 'tries again when <label> finds its file held' -ForEach @(
      @{ label = 'the hash'; setup = {
          $script:Real = Get-Command Get-FileHash
          Mock Get-FileHash {
            if ($script:Refusals -gt 0) { $script:Refusals--; throw (New-Failure 'held' 32) }
            & $script:Real -LiteralPath $LiteralPath -Algorithm SHA256 -ErrorAction Stop
          }
        } }
      @{ label = 'the unpacking'; setup = {
          $script:Real = Get-Command Expand-Archive
          Mock Expand-Archive {
            if ($script:Refusals -gt 0) { $script:Refusals--; throw (New-Failure 'held' 32) }
            & $script:Real -LiteralPath $LiteralPath -DestinationPath $DestinationPath -ErrorAction Stop
          }
        } }
      @{ label = 'the staging copy'; setup = {
          Mock Copy-Item -ParameterFilter $script:IsStaging {
            if ($script:Refusals -gt 0) { $script:Refusals--; throw (New-Failure 'held' 32) }
            [IO.File]::Copy($LiteralPath, $Destination, $true)
          }
        } }
      @{ label = 'the start check (sharing violation)'; setup = {
          Mock Get-CospecStartError {
            if ($script:Refusals -gt 0) { $script:Refusals--; @{ Code = 32; Reason = 'held' } }
          }
        } }
      @{ label = 'the start check (lock violation)'; setup = {
          Mock Get-CospecStartError {
            if ($script:Refusals -gt 0) { $script:Refusals--; @{ Code = 33; Reason = 'held' } }
          }
        } }
    ) {
      . $setup
      $script:Refusals = 2
      Mock Start-Sleep { $script:Sleeps++ }
      Install-Fake
      $script:Sleeps | Should -Be 2
      Get-Installed | Should -Be 'cospec 0.12.0 windows-x64'
      Get-DirNames | Should -Be @('cospec.exe')
    }

    It 'gives up after ten tries on a new file that stays held at the start check' {
      Mock Get-CospecStartError { @{ Code = 32; Reason = 'Sharing violation.' } }
      Mock Start-Sleep { }
      $message = Get-FailureOf { Install-Fake }
      $message | Should -BeLike '*another program is still using*.cospec.install.*Sharing violation.*'
      $message | Should -Not -BeLike '*ntivirus*'
      Should -Invoke Get-CospecStartError -Times 10 -Exactly
      Should -Invoke Start-Sleep -Times 9 -Exactly -ParameterFilter { $Milliseconds -eq 500 }
      Get-Installed | Should -Be 'previous'
      Get-DirNames | Should -Be @('cospec.exe')
    }

    It 'gives up after ten tries on a cospec.exe that stays held, and leaves it as it was' -Skip:$script:NotWindows {
      $script:Held = Lock-File $script:Exe
      Mock Start-Sleep { }
      $message = Get-FailureOf { Install-Fake }
      $message | Should -BeLike '*another program is still using*cospec.exe*'
      $message | Should -Not -BeLike '*ntivirus*'
      Should -Invoke Start-Sleep -Times 9 -Exactly -ParameterFilter { $Milliseconds -eq 500 }
      Get-Installed | Should -Be 'previous'
      Get-DirNames | Should -Be @('cospec.exe')
    }

    It 'puts the previous cospec.exe back when the new file stays held' -Skip:$script:NotWindows {
      Mock Copy-Item -ParameterFilter $script:IsStaging {
        [IO.File]::Copy($LiteralPath, $Destination, $true)
        $script:Held = Lock-File $Destination
      }
      # The tenth pause is in the removal of the new file: let go there.
      Mock Start-Sleep { $script:Sleeps++; if ($script:Sleeps -eq 10) { $script:Held.Dispose() } }
      { Install-Fake } | Should -Throw '*another program is still using*'
      Get-Installed | Should -Be 'previous'
      Get-DirNames | Should -Be @('cospec.exe')
    }

    # Loading the exe as an image is what running it does to the file: Windows renames it but
    # neither overwrites nor deletes it. `cospec install` replaces the exe it runs from.
    It 'replaces a cospec.exe that is running, and the next install removes the old copy' -Skip:$script:NotWindows {
      Add-Type -Namespace CospecTest -Name Native -MemberDefinition @'
[DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern IntPtr LoadLibraryEx(string path, IntPtr file, uint flags);
[DllImport("kernel32.dll")]
public static extern bool FreeLibrary(IntPtr module);
'@
      Copy-Item -LiteralPath (Join-Path $env:SystemRoot 'System32\hostname.exe') -Destination $script:Exe -Force
      $module = [CospecTest.Native]::LoadLibraryEx($script:Exe, [IntPtr]::Zero, 1)
      try {
        $module | Should -Not -Be ([IntPtr]::Zero)
        Mock Start-Sleep { }
        Install-Fake
        Should -Invoke Start-Sleep -Times 0 -Exactly
        Get-Installed | Should -Be 'cospec 0.12.0 windows-x64'
        @(Get-DirNames).Count | Should -Be 2
      } finally { [void][CospecTest.Native]::FreeLibrary($module) }
      Install-Fake
      Get-DirNames | Should -Be @('cospec.exe')
    }

    It 'tries again on a <label>' -ForEach @(
      @{ label = 'sharing violation'; code = 32 }
      @{ label = 'lock violation'; code = 33 }
    ) {
      $errorCode = $code
      $script:Refusals = 3
      Mock Start-Sleep { $script:Sleeps++ }
      Mock Move-Item {
        if ($script:Refusals -gt 0) { $script:Refusals--; throw (New-Failure 'held' $errorCode) }
        [IO.File]::Move($LiteralPath, $Destination)
      }
      Install-Fake
      $script:Sleeps | Should -Be 3
      Get-Installed | Should -Be 'cospec 0.12.0 windows-x64'
      Get-DirNames | Should -Be @('cospec.exe')
    }

    It 'does not try again on <label>, keeps its message and puts the previous cospec.exe back' -ForEach @(
      @{ label = 'a full disk'; failure = { New-Failure 'There is not enough space on the disk.' 112 }; text = 'There is not enough space on the disk.' }
      @{ label = 'access denied to a file nobody holds'; failure = { New-Object UnauthorizedAccessException -ArgumentList 'Access to the path is denied.' }; text = 'Access to the path is denied.' }
    ) {
      $makeFailure = $failure
      Mock Start-Sleep { }
      Mock Move-Item {
        if ($Destination -eq $script:Exe -and $LiteralPath -like '*.cospec.install.*') { throw (& $makeFailure) }
        [IO.File]::Move($LiteralPath, $Destination)
      }
      Get-FailureOf { Install-Fake } | Should -Be $text
      Should -Invoke Start-Sleep -Times 0 -Exactly
      Get-Installed | Should -Be 'previous'
      Get-DirNames | Should -Be @('cospec.exe')
    }
  }

  Context 'a file that vanished' {
    It 'names antivirus software and the npm install when <label>, and keeps the previous cospec.exe' -ForEach @(
      @{ label = 'the archive is gone after the download'; setup = {
          Mock Get-CospecFile { if ($Source -notlike '*.zip') { Copy-Item -LiteralPath $Source -Destination $Destination } }
        } }
      @{ label = 'the archive is gone when it is hashed'; setup = {
          $script:Real = Get-Command Get-FileHash
          Mock Get-FileHash {
            Remove-Item -LiteralPath $LiteralPath -Force
            & $script:Real -LiteralPath $LiteralPath -Algorithm SHA256 -ErrorAction Stop
          }
        } }
      @{ label = 'the archive is gone when it is unpacked'; setup = {
          $script:Real = Get-Command Expand-Archive
          Mock Expand-Archive {
            Remove-Item -LiteralPath $LiteralPath -Force
            & $script:Real -LiteralPath $LiteralPath -DestinationPath $DestinationPath -ErrorAction Stop
          }
        } }
      @{ label = 'cospec.exe is gone when it is copied beside the old one'; setup = {
          Mock Copy-Item -ParameterFilter $script:IsStaging {
            [IO.File]::Delete($LiteralPath)
            [IO.File]::Copy($LiteralPath, $Destination, $true)
          }
        } }
      @{ label = 'cospec.exe is gone after unpacking'; setup = {
          Mock Expand-Archive { New-Item -ItemType Directory -Path $DestinationPath | Out-Null }
        } }
      @{ label = 'the archive and cospec.exe are both gone after unpacking'; setup = {
          Mock Expand-Archive {
            New-Item -ItemType Directory -Path $DestinationPath | Out-Null
            Remove-Item -LiteralPath $LiteralPath -Force
          }
        } }
      @{ label = 'the new file is gone when it is started'; setup = {
          Mock Get-CospecStartError { Remove-Item -LiteralPath $Path -Force; @{ Code = 2; Reason = 'not found' } }
        } }
      @{ label = 'the new file is gone when it is moved'; setup = {
          Mock Get-CospecStartError { Remove-Item -LiteralPath $Path -Force }
        } }
      @{ label = 'the new file is gone right after the move'; setup = {
          Mock Move-Item {
            [IO.File]::Move($LiteralPath, $Destination)
            if ($LiteralPath -like '*.cospec.install.*') { [IO.File]::Delete($Destination) }
          }
        } }
      @{ label = 'Windows says the file holds a virus'; setup = {
          Mock Copy-Item { throw (New-Failure 'The file contains a virus.' 225) } -ParameterFilter { $Destination -like '*.cospec.install.*' }
        } }
    ) {
      . $setup
      Mock Start-Sleep { }
      Get-FailureOf { Install-Fake } | Should -BeLike $script:Npm
      Should -Invoke Start-Sleep -Times 0 -Exactly
      Get-Installed | Should -Be 'previous'
      Get-DirNames | Should -Be @('cospec.exe')
    }
  }

  Context 'a file that does not start' {
    It 'names antivirus software and the npm install, and changes nothing' {
      Mock Get-CospecStartError { @{ Code = 5; Reason = 'Access is denied' } }
      $message = Get-FailureOf { Install-Fake }
      $message | Should -BeLike '*does not start (Access is denied)*'
      $message | Should -BeLike $script:Npm
      Get-Installed | Should -Be 'previous'
      Get-DirNames | Should -Be @('cospec.exe')
    }

    It 'does not blame antivirus software for <label>' -ForEach @(
      @{ label = 'a program for another CPU'; setup = { Mock Get-CospecStartError { @{ Code = 216; Reason = 'machine type mismatch' } } }; text = '*not built for this machine*' }
      @{ label = 'an archive without cospec.exe'; setup = { Mock Test-CospecArchiveHasExe { $false }; Mock Expand-Archive { New-Item -ItemType Directory -Path $DestinationPath | Out-Null } }; text = '*has no cospec.exe at its root*' }
      @{ label = 'a checksum mismatch'; setup = { Mock Get-FileHash { @{ Hash = '00' } } }; text = '*checksum mismatch*' }
      @{ label = 'a failed download'; setup = { Mock Get-CospecFile { throw 'The remote name could not be resolved' } }; text = '*could not be resolved*' }
    ) {
      . $setup
      $message = Get-FailureOf { Install-Fake }
      $message | Should -BeLike $text
      $message | Should -Not -BeLike '*ntivirus*'
      Get-Installed | Should -Be 'previous'
      Get-DirNames | Should -Be @('cospec.exe')
    }
  }
}

Describe 'Get-CospecStartError on a real program' {
  BeforeAll {
    # $IsWindows does not exist on Windows PowerShell 5.1.
    $script:OnWindows = [Environment]::OSVersion.Platform -eq 'Win32NT'
    function New-Program {
      param([int]$ExitCode)
      $path = Join-Path $TestDrive ("exit-$ExitCode" + $(if ($script:OnWindows) { '.cmd' }))
      if ($script:OnWindows) {
        Set-Content -LiteralPath $path -Value "@echo noise 1>&2`r`n@exit /b $ExitCode"
      } else {
        Set-Content -LiteralPath $path -Value "#!/bin/sh`necho noise >&2`nexit $ExitCode"
        chmod +x $path
      }
      $path
    }
  }

  It 'returns nothing for a program that exits 0, even when it writes to stderr' {
    $ErrorActionPreference = 'Stop'
    Get-CospecStartError -Path (New-Program 0) | Should -BeNullOrEmpty
  }

  It 'gives the exit code of a program that fails' {
    (Get-CospecStartError -Path (New-Program 3)).Reason | Should -Be 'exit code 3'
  }

  It 'gives 193 or 216 for a file that is no program' -Skip:([Environment]::OSVersion.Platform -ne 'Win32NT') {
    $path = Join-Path $TestDrive 'text.exe'
    Set-Content -LiteralPath $path -Value 'not a program'
    # Which of the two depends on the Windows version. The installer reads both as a wrong machine.
    (Get-CospecStartError -Path $path).Code | Should -BeIn @(193, 216)
  }

  It 'reports a file that is not there' {
    (Get-CospecStartError -Path (Join-Path $TestDrive 'gone.exe')).Reason | Should -Not -BeNullOrEmpty
  }
}

# A lock on the new file stops it from starting. Nothing mocks the start check here, so curl.exe,
# which Windows ships and which exits 0 for --version, stands in for cospec.exe.
Describe 'Install-CospecExe while another program holds the new file' {
  BeforeEach {
    $script:Dir = Join-Path $TestDrive ([Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $script:Dir | Out-Null
    Set-Content -LiteralPath (Join-Path $script:Dir 'cospec.exe') -Value 'previous' -NoNewline
    $script:Held = $null
  }
  AfterEach {
    if ($script:Held) { $script:Held.Dispose() }
  }

  It 'waits about a second and installs: <label>' -Skip:([Environment]::OSVersion.Platform -ne 'Win32NT') -ForEach @(
    @{ label = 'held with no sharing'; access = 'Read'; share = 'None' }
    @{ label = 'held open for writing'; access = 'ReadWrite'; share = 'Read' }
  ) {
    $program = Join-Path $env:SystemRoot 'System32\curl.exe'
    $script:Access = $access
    $script:Share = $share
    Mock Copy-Item -ParameterFilter { $Destination -like '*.cospec.install.*' } {
      [IO.File]::Copy($LiteralPath, $Destination, $true)
      $script:Held = Lock-File $Destination -Access $script:Access -Share $script:Share
      Close-Later $script:Held 1000
    }
    $watch = [Diagnostics.Stopwatch]::StartNew()
    Install-CospecExe -Exe $program -InstallDir $script:Dir
    $watch.ElapsedMilliseconds | Should -BeGreaterThan 900
    @(Get-ChildItem -LiteralPath $script:Dir -Force).Name | Should -Be @('cospec.exe')
    (Get-Item -LiteralPath (Join-Path $script:Dir 'cospec.exe')).Length | Should -Be (Get-Item -LiteralPath $program).Length
  }
}

Describe 'Test-CospecArchiveHasExe' {
  It 'reads the archive itself' {
    New-FakeRelease -Root $TestDrive -Version '0.12.0'
    Test-CospecArchiveHasExe -Archive (Join-Path $TestDrive 'download/v0.12.0/cospec-0.12.0-windows-x64.zip') | Should -BeTrue
    $other = Join-Path $TestDrive 'other.zip'
    Set-Content -LiteralPath (Join-Path $TestDrive 'readme.txt') -Value 'x'
    Compress-Archive -LiteralPath (Join-Path $TestDrive 'readme.txt') -DestinationPath $other
    Test-CospecArchiveHasExe -Archive $other | Should -BeFalse
  }
}
