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
}
