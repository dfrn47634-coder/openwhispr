param([ValidateSet('baseline','install','upgrade','remove','voice')][string]$Mode)
$ErrorActionPreference='Stop'
if ($env:QA_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows' -or $env:RUNNER_ARCH -ne 'X64') { throw 'Expected an isolated GitHub Windows x64 runner' }
$target = Join-Path $env:RUNNER_TEMP 'candidate\OpenWhispr'
$exe = Join-Path $target 'OpenWhispr.exe'

function Invoke-Setup($file, $options) {
    $process = Start-Process -FilePath $file -ArgumentList $options -PassThru
    if (-not $process.WaitForExit(180000) -or $process.ExitCode -ne 0) { throw "Setup failed during $Mode" }
}
function Get-Fixture($url, $file) {
    curl.exe --retry 3 -fLsS --max-time 300 -o $file $url
    if ($LASTEXITCODE) { throw "Download failed for $file" }
}

if($Mode -eq 'remove') {
    $uninstaller = Get-ChildItem -Path $target -Filter 'Uninstall*.exe' | Select-Object -First 1
    if(!$uninstaller) { throw 'Uninstaller missing' }
    Invoke-Setup $uninstaller.FullName '/S'
    for ($i=0;$i -lt 90 -and (Test-Path $exe);$i++) { Start-Sleep 1 }
    if(Test-Path $exe) { throw 'Executable remained after uninstall' }
    Write-Host 'PASS uninstall'
    return
}
if($Mode -eq 'voice') {
    $base = $env:OPENWHISPR_CACHE_ROOT
    $parakeet = (Get-Content model-registry/registry/parakeet.json -Raw | ConvertFrom-Json).'orukeet-v0.1.0'
    $model = (Get-Content model-registry/registry/local-gguf.json -Raw | ConvertFrom-Json).models | Where-Object id -eq 'qwen3.5-0.8b-q4_k_m'
    $stt = Join-Path $base 'parakeet-models/orukeet-v0.1.0'
    $brain = Join-Path $base "models/$($model.fileName)"
    New-Item -Type Directory -Force -Path $stt,"$base/models" | Out-Null
    Get-Fixture $parakeet.downloadUrl "$base/stt.tar.bz2"
    tar.exe -xf "$base/stt.tar.bz2" --strip-components 1 -C $stt
    if ($LASTEXITCODE -or !(Test-Path "$stt/encoder.int8.onnx")) { throw 'Speech model extraction failed' }
    Get-Fixture "https://huggingface.co/$($model.hfRepo)/resolve/main/$($model.fileName)" $brain
    if ((Get-Item $brain).Length -ne $model.sizeBytes) { throw 'Brain model incomplete' }
    node scripts/download-voice-models.js
    if ($LASTEXITCODE) { throw 'Voice model download failed' }
    return
}
if($Mode -eq 'baseline'){
    $installer = Join-Path $env:RUNNER_TEMP 'baseline.exe'
    Get-Fixture 'https://github.com/OpenWhispr/openwhispr/releases/download/v1.12.7/OpenWhispr-Setup-1.12.7.exe' $installer
    if ((Get-FileHash $installer).Hash -ne '33abda0b3cb4e6bb7a997cfe273d0120bb94e50d95fa19e9dbe8505dc5f0f6ab') { throw 'Unexpected baseline installer' }
}else{
    $installer = (Get-ChildItem dist -Filter '*Setup*.exe'|Select-Object -First 1).FullName
}
if ($Mode -eq 'install' -and (Test-Path $exe)) { throw 'Expected a clean install directory' }
if ($Mode -eq 'upgrade' -and !(Test-Path $exe)) { throw 'Baseline not installed' }
Invoke-Setup $installer "/S /currentuser /D=$target"
if (!(Test-Path $exe)) { throw 'Installation failed' }
if ($Mode -eq 'baseline') {
    if ((Get-FileHash "$target/resources/app.asar").Hash -eq (Get-FileHash 'dist/win-unpacked/resources/app.asar').Hash) { throw 'Upgrade baseline already matches the candidate' }
} else {
    $expected = (Get-FileHash 'dist/win-unpacked/resources/app.asar').Hash
    if ((Get-FileHash "$target/resources/app.asar").Hash -ne $expected) { throw 'Installed archive differs from the built candidate' }
    $acl = (Get-Acl "$target/resources/app.asar").GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier])
    if (!($acl | Where-Object { $_.IdentityReference.Value -eq 'S-1-15-2-2' -and $_.AccessControlType -eq 'Allow' -and ($_.FileSystemRights -band 1) })) { throw 'AppContainer read permission missing' }
    Write-Host "PASS installed archive and permissions $expected"
}
Write-Host "PASS $Mode"
