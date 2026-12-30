param(
	[ValidateSet("Package", "Run")]
	[string]$Action = "Package",
	[ValidateSet("Debug", "Release")]
	[string]$Configuration = "Release",
	[ValidateSet("x64", "arm64", "x86")]
	[string]$Architecture = "x64"
)

$ErrorActionPreference = "Stop"
$invocationDirectory = $env:INIT_CWD
if (-not $invocationDirectory) { $invocationDirectory = (Get-Location).Path }
$env:INIT_CWD = $invocationDirectory
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path
$windowsProject = Join-Path $repoRoot "src/native/windows"

if ([System.Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
	throw "Windows builds must run on Windows."
}
$projects = @(Get-ChildItem -Path $windowsProject -Filter "*.csproj" -File -Recurse |
    Where-Object { $_.FullName -notmatch "[\\/](bin|obj)[\\/]" })
if ($env:COCREATE_WINDOWS_PROJECT) {
    $project = Get-Item -LiteralPath $env:COCREATE_WINDOWS_PROJECT
} elseif ($projects.Count -eq 1) {
    $project = $projects[0]
} elseif ($projects.Count -gt 1) {
    throw "Multiple projects found. Set COCREATE_WINDOWS_PROJECT to the app .csproj."
} else {
    throw "Windows host project is not scaffolded yet under $windowsProject."
}
if (-not (Get-Command winapp -ErrorAction SilentlyContinue)) {
    throw "winapp is missing. Run apps:windows:setup first."
}

Push-Location $repoRoot
try {
	$configPath = (& node (Join-Path $repoRoot "scripts/config-path.mjs")).Trim()
	if ($LASTEXITCODE -ne 0) { throw "Application configuration selection failed." }
	$env:COCREATE_APPS_CONFIG = $configPath
    $prepared = & node scripts/prepare.mjs --config $configPath
    if ($LASTEXITCODE -ne 0) { throw "App preparation failed." }
    $env:CoCreateWebDir = (Resolve-Path -LiteralPath ($prepared | Select-Object -Last 1)).Path
    $metadataOutput = & node scripts/windows/package-metadata.mjs (Join-Path $env:CoCreateWebDir "app.json") $Architecture $Configuration
    if ($LASTEXITCODE -ne 0) { throw "Windows package identity or version validation failed." }
    $packageMetadata = $metadataOutput | ConvertFrom-Json
    $appRootOutput = & node (Join-Path $repoRoot "scripts/config-path.mjs") --app-root --config $configPath
    if ($LASTEXITCODE -ne 0) { throw "Application path resolution failed." }
    if ($null -eq $appRootOutput) { throw "Application path resolution returned no path." }
    $appRoot = [string]($appRootOutput | Select-Object -Last 1)
    if ([string]::IsNullOrWhiteSpace($appRoot)) { throw "Application path resolution returned no path." }
    $appRoot = $appRoot.Trim()
    $buildRoot = $env:COCREATE_WINDOWS_BUILD_DIR
    if (-not $buildRoot) { $buildRoot = Join-Path $appRoot "build/$($packageMetadata.appId)/windows" }
    elseif (-not [System.IO.Path]::IsPathRooted($buildRoot)) { $buildRoot = Join-Path $appRoot $buildRoot }
    $packageDir = Join-Path (Join-Path $buildRoot $Architecture) $Configuration
    $distributionDirectory = (& node (Join-Path $repoRoot "scripts/config-path.mjs") --distribution windows).Trim()
    if ($LASTEXITCODE -ne 0) { throw "Windows distribution path resolution failed." }
    $sourceDir = $project.DirectoryName
    & node (Join-Path $repoRoot "scripts/stage-template.mjs") $sourceDir $packageDir --exclude-dir .vs
    if ($LASTEXITCODE -ne 0) { throw "Windows project template staging failed." }
    $project = Get-Item -LiteralPath (Join-Path $packageDir $project.Name)
    & node (Join-Path $PSScriptRoot "prepare-artwork.mjs") $env:CoCreateWebDir $packageDir
    if ($LASTEXITCODE -ne 0) { throw "Windows package artwork preparation failed." }
    & "$PSScriptRoot/prepare-package.ps1" -WebDir $env:CoCreateWebDir -ProjectDir $packageDir -PackageIdentityName $packageMetadata.appId -PackageVersion $packageMetadata.packageVersion
} finally {
    Pop-Location
}

if ($Action -eq "Run") {
	& winapp run $project.FullName -c $Configuration --arch $Architecture
} else {
	New-Item -ItemType Directory -Force -Path $distributionDirectory | Out-Null
	$outputPath = Join-Path $distributionDirectory $packageMetadata.fileName
	# Store or external-signing workflows should sign the generated package separately.
	& winapp pack $project.FullName -c $Configuration --arch $Architecture --no-sign --output $outputPath
}

if ($LASTEXITCODE -ne 0) {
	throw "Windows $Action failed (exit code $LASTEXITCODE)."
}
if ($Action -eq "Package") {
	Write-Host "Unsigned MSIX package: $outputPath"
}
