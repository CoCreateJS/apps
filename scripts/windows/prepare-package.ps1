param(
    [Parameter(Mandatory=$true)][string]$WebDir,
    [Parameter(Mandatory=$true)][string]$ProjectDir
)
$ErrorActionPreference = "Stop"
$config = Get-Content -LiteralPath (Join-Path $WebDir "app.json") -Raw | ConvertFrom-Json
$version = $config.version -split '\.'
if ($version.Count -ne 3 -or @($version | Where-Object { $_ -notmatch '^\d+$' -or [int]$_ -gt 65535 }).Count) {
    throw "MSIX requires a numeric three-part application version."
}
[xml]$manifest = Get-Content -LiteralPath (Join-Path $ProjectDir "Package.appxmanifest") -Raw
$manifest.Package.Identity.Name = $config.appId
if ($config.publisher) { $manifest.Package.Identity.Publisher = $config.publisher }
else { Write-Warning "Using the template publisher placeholder CN=CoCreate; configure apps.publisher to match the signing certificate before distribution." }
if ($config.publisherDisplayName) { $manifest.Package.Properties.PublisherDisplayName = $config.publisherDisplayName }
$manifest.Package.Identity.Version = "$($config.version).0"
$manifest.Package.Properties.DisplayName = $config.name
$manifest.Package.Applications.Application.VisualElements.DisplayName = $config.name
$description = if ($config.description) { $config.description } else { $config.name }
$manifest.Package.Applications.Application.VisualElements.Description = $description
$manifest.Save((Join-Path $ProjectDir "Package.appxmanifest"))
Add-Type -AssemblyName System.Drawing
$assets = Join-Path $ProjectDir "Assets"
New-Item -ItemType Directory -Force -Path $assets | Out-Null
$sourceArtwork = $null
if ($config.icon) {
    $webRoot = [System.IO.Path]::GetFullPath($WebDir)
    if (-not $webRoot.EndsWith([string][System.IO.Path]::DirectorySeparatorChar)) {
        $webRoot += [System.IO.Path]::DirectorySeparatorChar
    }
    $sourcePath = [System.IO.Path]::GetFullPath((Join-Path $WebDir $config.icon))
    if (-not $sourcePath.StartsWith($webRoot, [System.StringComparison]::OrdinalIgnoreCase) -or
        -not (Test-Path -LiteralPath $sourcePath -PathType Leaf)) {
        throw "Configured app icon is missing or outside the prepared web directory: $($config.icon)"
    }
    try { $sourceArtwork = [System.Drawing.Image]::FromFile($sourcePath) }
    catch { throw "Configured app icon could not be decoded: $($config.icon)" }
}
try {
    foreach ($size in @(44, 50, 150)) {
        $name = if ($size -eq 50) { "StoreLogo.png" } else { "Square${size}x${size}Logo.png" }
        $bitmap = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        try {
            if ($sourceArtwork) {
                $graphics.Clear([System.Drawing.Color]::Transparent)
                $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
                $scale = [Math]::Min($size / [double]$sourceArtwork.Width, $size / [double]$sourceArtwork.Height)
                $width = [Math]::Max(1, [int][Math]::Round($sourceArtwork.Width * $scale))
                $height = [Math]::Max(1, [int][Math]::Round($sourceArtwork.Height * $scale))
                $x = [int][Math]::Floor(($size - $width) / 2)
                $y = [int][Math]::Floor(($size - $height) / 2)
                $graphics.DrawImage($sourceArtwork, [System.Drawing.Rectangle]::new($x, $y, $width, $height))
            } else {
                $graphics.Clear([System.Drawing.Color]::FromArgb(32, 48, 64))
                $font = New-Object System.Drawing.Font("Segoe UI", ($size / 2), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
                $format = New-Object System.Drawing.StringFormat
                try {
                    $format.Alignment = [System.Drawing.StringAlignment]::Center
                    $format.LineAlignment = [System.Drawing.StringAlignment]::Center
                    $graphics.DrawString($config.name.Trim().Substring(0, 1), $font, [System.Drawing.Brushes]::White, [System.Drawing.RectangleF]::new(0, 0, $size, $size), $format)
                } finally { $font.Dispose(); $format.Dispose() }
            }
            try {
                $bitmap.Save((Join-Path $assets $name), [System.Drawing.Imaging.ImageFormat]::Png)
            } catch { throw "Unable to generate Windows app artwork '$name': $($_.Exception.Message)" }
        } finally { $graphics.Dispose(); $bitmap.Dispose() }
    }
} finally {
    if ($sourceArtwork) { $sourceArtwork.Dispose() }
}
