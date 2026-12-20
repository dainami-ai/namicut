# Disposable runner only. Test the installed executable without the product checkout or dependencies.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows') { throw 'Requires a hosted Windows test job' }
$setup = @(Get-ChildItem -Path installer -Filter '*-setup.exe')
if ($setup.Count -ne 1) { throw 'Expected exactly one installer' }
$hash = (Get-FileHash $setup[0].FullName -Algorithm SHA256).Hash
if ($hash -ne $env:SETUP_HASH) { throw 'Installer checksum mismatch' }
$target = Join-Path $env:RUNNER_TEMP 'Private NamiCut'
if (Test-Path $target) { throw 'Expected a clean installation directory' }
Write-Host "Installing private build SHA256 $hash"
$process = Start-Process $setup[0].FullName -ArgumentList "/S /D=$target" -Wait -PassThru
if ($process.ExitCode -ne 0) { throw "Setup failed ($($process.ExitCode))" }
$env:NAMI_TEST_INSTALL = Join-Path $target 'NamiCut.exe'
try {
  foreach ($name in @('NamiCut.exe','resources/app.asar','resources/media-tools/ffmpeg.exe',
      'resources/media-tools/ffprobe.exe','resources/export-browser/browser.json',
      'resources/transcription/whisper-cli.exe','resources/transcription/whisper-vad-speech-segments.exe',
      'resources/transcription/ggml-silero-v6.2.0.bin')) {
    if (!(Test-Path (Join-Path $target $name) -PathType Leaf)) { throw "Missing installed resource $name" }
  }
  & (Join-Path $target 'resources/transcription/whisper-cli.exe') --help *> $null
  if ($LASTEXITCODE -ne 0) { throw 'Installed speech executable failed' }
  node scripts/test-round-trip.cjs verify received/windows
  if ($LASTEXITCODE -ne 0) { throw 'Windows return trip failed' }
  node scripts/test-round-trip.cjs edit received/mac returned
  if ($LASTEXITCODE -ne 0) { throw 'Mac project edit failed' }
} finally {
  $uninstaller = Join-Path $target 'Uninstall NamiCut.exe'
  if (Test-Path $uninstaller) {
    $result = Start-Process $uninstaller -ArgumentList '/S' -Wait -PassThru
    if ($result.ExitCode -ne 0 -or (Test-Path $env:NAMI_TEST_INSTALL)) { throw 'Uninstall failed' }
    Write-Host 'Verified removal of installed executable'
  } else { throw 'Missing uninstaller' }
}
