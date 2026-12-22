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
if ($config.publisherDisplayName) { $manifest.Package.Properties.PublisherDisplayName = $config.publisherDisplayName }
$manifest.Package.Identity.Version = "$($config.version).0"
$manifest.Package.Properties.DisplayName = $config.name
$manifest.Package.Applications.Application.VisualElements.DisplayName = $config.name
$manifest.Package.Applications.Application.VisualElements.Description = $config.name
$manifest.Save((Join-Path $ProjectDir "Package.appxmanifest"))
Add-Type -AssemblyName System.Drawing
$assets = Join-Path $ProjectDir "Assets"
New-Item -ItemType Directory -Force -Path $assets | Out-Null
foreach ($size in @(44, 50, 150)) {
    $name = if ($size -eq 50) { "StoreLogo.png" } else { "Square${size}x${size}Logo.png" }
    $bitmap = New-Object System.Drawing.Bitmap($size, $size)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    try {
        $graphics.Clear([System.Drawing.Color]::FromArgb(32, 48, 64))
        $font = New-Object System.Drawing.Font("Segoe UI", ($size / 2), [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
        $format = New-Object System.Drawing.StringFormat
        try {
            $format.Alignment = [System.Drawing.StringAlignment]::Center
            $format.LineAlignment = [System.Drawing.StringAlignment]::Center
            $graphics.DrawString($config.name.Trim().Substring(0, 1), $font, [System.Drawing.Brushes]::White, [System.Drawing.RectangleF]::new(0, 0, $size, $size), $format)
            $bitmap.Save((Join-Path $assets $name), [System.Drawing.Imaging.ImageFormat]::Png)
        } finally { $font.Dispose(); $format.Dispose() }
    } finally { $graphics.Dispose(); $bitmap.Dispose() }
}
