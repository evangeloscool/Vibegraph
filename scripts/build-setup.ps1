$ErrorActionPreference = 'Stop'
Push-Location (Split-Path $PSScriptRoot)
try {
    $out = 'outputs\submission\Vibegraph-0.1.0-Beta'
    New-Item -ItemType Directory -Force $out | Out-Null
    $package = Join-Path ([IO.Path]::GetTempPath()) ("Vibegraph-" + [guid]::NewGuid().ToString('N') + '.msi')
    $compiler = Join-Path $env:windir 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
    $uninstaller = $package + '.uninstall.exe'
    $cleanup = $package + '.cleanup.exe'
    & $compiler /nologo /target:winexe /platform:x64 /optimize+ /win32icon:src-tauri\icons\icon.ico "/out:$uninstaller" scripts\VibegraphUninstall.cs
    if ($LASTEXITCODE -ne 0) {throw 'Uninstaller build failed'}
    & $compiler /nologo /target:winexe /platform:x64 /optimize+ "/out:$cleanup" scripts\VibegraphCleanup.cs
    if ($LASTEXITCODE -ne 0) {throw 'Cleanup build failed'}
    python scripts\build-beta-msi.py $package $uninstaller $cleanup
    if ($LASTEXITCODE -ne 0) {throw 'MSI build failed'}
    & $compiler /nologo /target:winexe /platform:x64 /optimize+ /win32icon:src-tauri\icons\icon.ico "/resource:$package,app.msi" /resource:PRIVACY.md,privacy /resource:LICENSE,license /resource:BRANDING.md,branding /resource:THIRD_PARTY_NOTICES.txt,thirdparty /resource:src-tauri\icons\128x128.png,logo.png "/out:$out\Vibegraph_0.1.0-beta_x64-setup.exe" scripts\VibegraphSetup.cs
    if ($LASTEXITCODE -ne 0) {throw 'Setup build failed'}
} finally {
    foreach ($helper in @($uninstaller, $cleanup)) {
        if ($helper -and (Test-Path -LiteralPath $helper)) {Remove-Item -LiteralPath $helper}
    }
    if ($package -and (Test-Path -LiteralPath $package)) {Remove-Item -LiteralPath $package}
    Pop-Location
}

