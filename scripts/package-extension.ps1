$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$extDir = Join-Path $root 'browser-extension'
$manifest = Get-Content (Join-Path $extDir 'manifest.json') -Raw | ConvertFrom-Json
$version = $manifest.version

# Ensure store-compliant 16x16, 48x48, 128x128 PNG icons exist from Innote's official icon.
$iconsDir = Join-Path $extDir 'icons'
New-Item -ItemType Directory -Force -Path $iconsDir | Out-Null
$srcIcon = Join-Path $root 'src-tauri\icons\128x128.png'
if (!(Test-Path -LiteralPath $srcIcon)) {
    throw "Missing source icon: $srcIcon"
}
Add-Type -AssemblyName System.Drawing
$img = [System.Drawing.Image]::FromFile($srcIcon)
try {
    foreach ($size in @(16, 48, 128)) {
        $dst = Join-Path $iconsDir "icon$size.png"
        $bmp = New-Object System.Drawing.Bitmap($size, $size)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
        $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $g.DrawImage($img, 0, 0, $size, $size)
        $bmp.Save($dst, [System.Drawing.Imaging.ImageFormat]::Png)
        $g.Dispose()
        $bmp.Dispose()
    }
} finally {
    $img.Dispose()
}

# Build clean store-ready ZIP in release/ (excluding README.md and hidden files).
$releaseDir = Join-Path $root 'release'
New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null
$zipPath = Join-Path $releaseDir "innote-browser-extension-v$version.zip"
if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }

$stageDir = Join-Path ([System.IO.Path]::GetTempPath()) ("innote-ext-stage-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $stageDir | Out-Null
try {
    foreach ($item in @('manifest.json', 'background.js', 'content.js', 'injected.js', 'popup.html', 'popup.js', 'icons')) {
        Copy-Item -Path (Join-Path $extDir $item) -Destination (Join-Path $stageDir $item) -Recurse -Force
    }
    Compress-Archive -Path (Join-Path $stageDir '*') -DestinationPath $zipPath -CompressionLevel Optimal
} finally {
    Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue
}

$sizeKb = [Math]::Round((Get-Item $zipPath).Length / 1KB, 1)
Write-Host "Packaged store-ready extension: $zipPath ($sizeKb KB)"
