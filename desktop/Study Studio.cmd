@echo off
setlocal
cd /d "%~dp0"
title Study Studio
set "STUDIO_DESKTOP_MODE=--open"
if /i "%~1"=="--serve" set "STUDIO_DESKTOP_MODE=--serve"
if /i "%~1"=="--check" set "STUDIO_DESKTOP_MODE=--check"
powershell.exe -NoLogo -NoProfile -NonInteractive -Command ^
  "$ErrorActionPreference='Stop'; try {" ^
  "  $app=$null; $runtime=$null; $candidates=@();" ^
  "  if (Get-Command Get-AppxPackage -ErrorAction SilentlyContinue) {" ^
  "    $app=(Get-AppxPackage -Name OpenAI.Codex -ErrorAction SilentlyContinue | Sort-Object Version -Descending | Select-Object -First 1).InstallLocation;" ^
  "    $runtime=(Get-AppxPackage -Name OpenAI.CodexPrimaryRuntime.* -ErrorAction SilentlyContinue | Sort-Object Version -Descending | Select-Object -First 1).InstallLocation" ^
  "  };" ^
  "  if ($app) { $env:PATH=(Join-Path $app 'app\resources')+';'+$env:PATH };" ^
  "  if ($runtime) { $candidates+=Join-Path $runtime 'dependencies\python\python.exe' };" ^
  "  $candidates+=Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe';" ^
  "  $candidates+=@(Get-Command python.exe -All -ErrorAction SilentlyContinue | Where-Object { $_.Source -notlike '*\Microsoft\WindowsApps\python.exe' } | ForEach-Object { $_.Source });" ^
  "  $py=$null; foreach ($candidate in $candidates) {" ^
  "    if (Test-Path -LiteralPath $candidate -PathType Leaf) {" ^
  "      & $candidate -I -B -c 'import sys; sys.exit(sys.version_info < (3,12))';" ^
  "      if ($LASTEXITCODE -eq 0) { $py=$candidate; break }" ^
  "    }" ^
  "  };" ^
  "  if (!$py) { throw 'Missing runtime' };" ^
  "  if ($env:STUDIO_DESKTOP_MODE -eq '--check') { & $py -I -B -X utf8 server.py --check; exit $LASTEXITCODE };" ^
  "  $process=Start-Process -FilePath $py -WindowStyle Hidden -WorkingDirectory (Get-Location).Path -ArgumentList '-I','-B','-X','utf8','server.py',$env:STUDIO_DESKTOP_MODE -PassThru;" ^
  "  if ($process.WaitForExit(1800)) { exit $process.ExitCode }" ^
  "} catch { exit 1 }"
if errorlevel 1 (
  echo Study Studio could not open. Check Chrome, Python 3.12 or newer and the application folder.
  if /i "%STUDIO_DESKTOP_MODE%"=="--open" pause
  exit /b 1
)
exit /b 0
