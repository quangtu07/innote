# Automated real-Windows stress test for src-tauri/nsis/hooks.nsh:
# Compiles a standalone silent NSIS test runner that !includes our real hooks.nsh
# and writes a fresh payload into $INSTDIR\innote.exe under 5 real failure modes:
#   1. Live running innote.exe (with isolated MAY_DATA_DIR) -> killed cleanly & overwritten
#   2. Read-Only innote.exe (+R attribute) -> attribute cleared & overwritten
#   3. Unkillable mapped PE SEC_IMAGE lock (LoadLibraryEx IMAGE_RESOURCE, exact semantics of
#      an elevated/unkillable running binary) -> NTFS Rename to .old + clean overwrite
#   4. Back-to-back update without reboot (both innote.exe and .old mapped as SEC_IMAGE) ->
#      NTFS Rename to .0.8.14.old + clean overwrite
#   5. Transient exclusive AV scan lock (FileShare.None for 2s) -> retry waits & succeeds!
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$makensis = Join-Path $env:LOCALAPPDATA 'tauri\NSIS\makensis.exe'
$hooksPath = Join-Path $root 'src-tauri\nsis\hooks.nsh'
$realExe = Join-Path $root 'src-tauri\target\release\innote.exe'

if (!(Test-Path -LiteralPath $makensis)) { throw "Missing makensis at $makensis" }
if (!(Test-Path -LiteralPath $hooksPath)) { throw "Missing hooks.nsh at $hooksPath" }
if (!(Test-Path -LiteralPath $realExe)) { throw "Missing release innote.exe at $realExe" }

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class WinImageLock {
    public const uint LOAD_LIBRARY_AS_IMAGE_RESOURCE = 0x00000020;
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr LoadLibraryEx(string lpFileName, IntPtr hFile, uint dwFlags);
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool FreeLibrary(IntPtr hModule);
}
"@

$workDir = Join-Path $env:TEMP ('innote-nsis-stress-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $workDir | Out-Null

try {
    $payloadSrc = Join-Path $workDir 'new-innote-payload.bin'
    [IO.File]::WriteAllText($payloadSrc, 'INNOTE_NEW_BINARY_0_8_14')

    $runnerExe = Join-Path $workDir 'hook-runner.exe'
    $nsiPath = Join-Path $workDir 'runner.nsi'
    $nsi = @"
Unicode true
!include LogicLib.nsh
!define MAINBINARYNAME "innote"
!define VERSION "0.8.14"
!include "$hooksPath"
OutFile "$runnerExe"
SilentInstall silent
Section
  SetOutPath `$INSTDIR
  !insertmacro NSIS_HOOK_PREINSTALL
  ClearErrors
  File "/oname=innote.exe" "$payloadSrc"
  `${If} `${Errors}
    SetErrorLevel 42
  `${Else}
    SetErrorLevel 0
  `${EndIf}
SectionEnd
"@
    [IO.File]::WriteAllText($nsiPath, $nsi, (New-Object Text.UTF8Encoding($false)))
    & $makensis /V2 $nsiPath
    if ($LASTEXITCODE -ne 0) { throw "makensis failed compiling hooks.nsh (exit $LASTEXITCODE)" }

    # --- Scenario 1: Live running innote.exe ---
    Write-Host "[1/5] Testing live running innote.exe..."
    $dir1 = Join-Path $workDir 'case1'
    $data1 = Join-Path $workDir 'data1'
    New-Item -ItemType Directory -Force -Path $dir1, $data1 | Out-Null
    Copy-Item -LiteralPath $realExe -Destination (Join-Path $dir1 'innote.exe')
    $prevData = $env:MAY_DATA_DIR
    $env:MAY_DATA_DIR = $data1
    $proc = Start-Process -FilePath (Join-Path $dir1 'innote.exe') -PassThru -WindowStyle Hidden
    $env:MAY_DATA_DIR = $prevData
    Start-Sleep -Milliseconds 1200
    if ($proc.HasExited) { throw "Test innote.exe exited prematurely" }
    $run1 = Start-Process -FilePath $runnerExe -ArgumentList "/S /D=$dir1" -PassThru -Wait
    if ($run1.ExitCode -ne 0) { throw "Scenario 1 failed: exit $($run1.ExitCode)" }
    if (!$proc.HasExited) { Stop-Process -Id $proc.Id -Force; throw "Scenario 1 failed: innote.exe still running" }
    if ([IO.File]::ReadAllText((Join-Path $dir1 'innote.exe')) -ne 'INNOTE_NEW_BINARY_0_8_14') { throw "Scenario 1 wrong payload" }
    Write-Host "  PASS Scenario 1: Live running innote.exe killed cleanly & overwritten!"

    # --- Scenario 2: Read-Only innote.exe (+R attribute) ---
    Write-Host "[2/5] Testing Read-Only innote.exe (+R)..."
    $dir2 = Join-Path $workDir 'case2'
    New-Item -ItemType Directory -Force -Path $dir2 | Out-Null
    $exe2 = Join-Path $dir2 'innote.exe'
    [IO.File]::WriteAllText($exe2, 'OLD_READONLY')
    Set-ItemProperty -LiteralPath $exe2 -Name IsReadOnly -Value $true
    $run2 = Start-Process -FilePath $runnerExe -ArgumentList "/S /D=$dir2" -PassThru -Wait
    if ($run2.ExitCode -ne 0) { throw "Scenario 2 failed: exit $($run2.ExitCode)" }
    if ([IO.File]::ReadAllText($exe2) -ne 'INNOTE_NEW_BINARY_0_8_14') { throw "Scenario 2 wrong payload" }
    Write-Host "  PASS Scenario 2: Read-Only innote.exe cleared & overwritten!"

    # --- Scenario 3: Unkillable mapped PE SEC_IMAGE lock -> NTFS Rename to .old ---
    Write-Host "[3/5] Testing unkillable mapped PE SEC_IMAGE lock -> NTFS Rename to .old..."
    $dir3 = Join-Path $workDir 'case3'
    New-Item -ItemType Directory -Force -Path $dir3 | Out-Null
    $exe3 = Join-Path $dir3 'innote.exe'
    Copy-Item -LiteralPath $realExe -Destination $exe3
    $h3 = [WinImageLock]::LoadLibraryEx($exe3, [IntPtr]::Zero, [WinImageLock]::LOAD_LIBRARY_AS_IMAGE_RESOURCE)
    if ($h3 -eq [IntPtr]::Zero) { throw "Failed to map PE image for Scenario 3" }
    try {
        $run3 = Start-Process -FilePath $runnerExe -ArgumentList "/S /D=$dir3" -PassThru -Wait
        if ($run3.ExitCode -ne 0) { throw "Scenario 3 failed: exit $($run3.ExitCode)" }
        if ([IO.File]::ReadAllText($exe3) -ne 'INNOTE_NEW_BINARY_0_8_14') { throw "Scenario 3 wrong payload" }
        if (!(Test-Path -LiteralPath "$exe3.old")) { throw "Scenario 3 failed: expected locked image moved to innote.exe.old" }
        Write-Host "  PASS Scenario 3: Unkillable mapped PE moved to .old & new binary written with 0 errors!"
    } finally {
        [WinImageLock]::FreeLibrary($h3) | Out-Null
    }

    # --- Scenario 4: Back-to-back mapped update (both innote.exe AND .old locked) ---
    Write-Host "[4/5] Testing back-to-back mapped lock (both innote.exe and .old locked)..."
    $dir4 = Join-Path $workDir 'case4'
    New-Item -ItemType Directory -Force -Path $dir4 | Out-Null
    $exe4 = Join-Path $dir4 'innote.exe'
    $old4 = "$exe4.old"
    Copy-Item -LiteralPath $realExe -Destination $exe4
    Copy-Item -LiteralPath $realExe -Destination $old4
    $h4a = [WinImageLock]::LoadLibraryEx($exe4, [IntPtr]::Zero, [WinImageLock]::LOAD_LIBRARY_AS_IMAGE_RESOURCE)
    $h4b = [WinImageLock]::LoadLibraryEx($old4, [IntPtr]::Zero, [WinImageLock]::LOAD_LIBRARY_AS_IMAGE_RESOURCE)
    if ($h4a -eq [IntPtr]::Zero -or $h4b -eq [IntPtr]::Zero) { throw "Failed to map PE images for Scenario 4" }
    try {
        $run4 = Start-Process -FilePath $runnerExe -ArgumentList "/S /D=$dir4" -PassThru -Wait
        if ($run4.ExitCode -ne 0) { throw "Scenario 4 failed: exit $($run4.ExitCode)" }
        if ([IO.File]::ReadAllText($exe4) -ne 'INNOTE_NEW_BINARY_0_8_14') { throw "Scenario 4 wrong payload" }
        if (!(Test-Path -LiteralPath "$exe4.0.8.14.old")) { throw "Scenario 4 failed: expected fallback rename to .0.8.14.old" }
        Write-Host "  PASS Scenario 4: Back-to-back locked update moved to .0.8.14.old & new binary written!"
    } finally {
        [WinImageLock]::FreeLibrary($h4a) | Out-Null
        [WinImageLock]::FreeLibrary($h4b) | Out-Null
    }

    # --- Scenario 5: Transient exclusive AV scan lock (FileShare.None for 2s) ---
    Write-Host "[5/5] Testing transient exclusive antivirus scan lock (2s)..."
    $dir5 = Join-Path $workDir 'case5'
    New-Item -ItemType Directory -Force -Path $dir5 | Out-Null
    $exe5 = Join-Path $dir5 'innote.exe'
    [IO.File]::WriteAllText($exe5, 'LOCKED_BY_AV_FOR_2S')
    $lock5 = [IO.File]::Open($exe5, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
    $run5 = Start-Process -FilePath $runnerExe -ArgumentList "/S /D=$dir5" -PassThru
    Start-Sleep -Milliseconds 1800
    $lock5.Dispose()
    $run5.WaitForExit(15000) | Out-Null
    if (!$run5.HasExited -or $run5.ExitCode -ne 0) { throw "Scenario 5 failed: exit $($run5.ExitCode)" }
    if ([IO.File]::ReadAllText($exe5) -ne 'INNOTE_NEW_BINARY_0_8_14') { throw "Scenario 5 wrong payload" }
    Write-Host "  PASS Scenario 5: Transient exclusive AV lock waited cleanly & overwrote!"

    Write-Host "`nALL 5 NSIS PREINSTALL LOCK STRESS SCENARIOS PASSED 100%!"
} finally {
    Get-Process -Name 'innote' -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$workDir*" } | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 300
    Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue
}
