param(
    [Parameter(Mandatory=$true)][string]$WebDir,
    [Parameter(Mandatory=$true)][string]$ProjectDir,
    [Parameter(Mandatory=$true)][string]$PackageIdentityName,
    [Parameter(Mandatory=$true)][string]$PackageVersion
)
$ErrorActionPreference = "Stop"
$config = Get-Content -LiteralPath (Join-Path $WebDir "app.json") -Raw | ConvertFrom-Json
if ($PackageIdentityName -cne $config.appId -or $PackageVersion -notmatch '^[1-9]\d{0,4}\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.0$') {
    throw "Validated Windows package metadata does not match app.json."
}
[xml]$manifest = Get-Content -LiteralPath (Join-Path $ProjectDir "Package.appxmanifest") -Raw
if ($config.publisher) {
    if ($config.publisher.Length -gt 8192) { throw "MSIX publisher identity exceeds the 8192-character limit." }
    if ($config.publisher.Contains('\') -or $config.publisher.Contains('+')) { throw "MSIX publisher identity must use comma-separated, single-valued X.500 components." }
    try { [void][System.Security.Cryptography.X509Certificates.X500DistinguishedName]::new($config.publisher) }
    catch { throw "apps.publisher must be a valid X.509 distinguished name: $($config.publisher)" }
    $manifest.Package.Identity.Publisher = $config.publisher
}
else { Write-Warning "Using the template publisher placeholder CN=CoCreate; configure apps.publisher to match the signing certificate before distribution." }
if ($config.publisherDisplayName) { $manifest.Package.Properties.PublisherDisplayName = $config.publisherDisplayName }
$manifest.Package.Identity.Name = $PackageIdentityName
$manifest.Package.Identity.Version = $PackageVersion
$manifest.Package.Properties.DisplayName = $config.name
$manifest.Package.Applications.Application.VisualElements.DisplayName = $config.name
$description = if ($config.description) { $config.description } else { $config.name }
$manifest.Package.Applications.Application.VisualElements.Description = $description
$manifest.Save((Join-Path $ProjectDir "Package.appxmanifest"))
