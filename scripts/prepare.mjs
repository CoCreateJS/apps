import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mimeTypes } from '@cocreate/utils/file';
import { mergeArtworkManifestIcons, resolveWebAsset, selectWebArtwork } from './web-manifest.mjs';
import { loadArtworkConfig } from './artwork-config.mjs';
import { resolveAppConfigPath } from './config-path.mjs';
import { resolveApplicationDefinition } from './application-definition.mjs';

async function normalizeIcon(value, source) {
 if (value === undefined) return undefined;
 if (typeof value !== 'string' || !value.trim() || value.includes('\\'))
  throw new Error('App icon must be a nonempty relative image path within webDir.');
 if (!source) throw new Error('A configured app icon requires a packaged webDir.');
 const iconPath = value.trim();
 const resolved = path.resolve(source, iconPath);
 const relative = path.relative(source, resolved);
 if (path.isAbsolute(iconPath) || path.win32.isAbsolute(iconPath) || relative === '..' ||
     relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
  throw new Error('Configured app icon must remain inside webDir.');
 if (!['.png', '.jpg', '.jpeg', '.bmp', '.gif', '.tif', '.tiff'].includes(path.extname(iconPath).toLowerCase()))
  throw new Error('Configured app icon must be a supported raster image (PNG, JPEG, BMP, GIF, or TIFF).');
 let file;
 try { file = await fs.lstat(resolved); }
 catch { throw new Error(`Configured app icon does not exist: ${iconPath}`); }
 if (!file.isFile() || file.isSymbolicLink())
  throw new Error(`Configured app icon must be a regular file: ${iconPath}`);
 return relative.split(path.sep).join('/');
}

async function prepareArtworkInventory(appRoot, staging, webRoot) {
 const configFile = path.join(appRoot, 'CoCreate.icons.js');
 try { await fs.lstat(configFile); }
 catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }

 const { config, outputDirectory } = await loadArtworkConfig(undefined, { cwd: appRoot });
 if (!outputDirectory) throw new Error(`Artwork configuration requires an output directory: ${configFile}`);
 if (!Array.isArray(config.icons) || !config.icons.length)
  throw new Error(`Artwork configuration requires a non-empty icons array: ${configFile}`);

 try {
  const outputStat = await fs.lstat(outputDirectory);
  if (outputStat.isSymbolicLink()) throw new Error(`Artwork output directory must not be a symlink: ${outputDirectory}`);
  if (!outputStat.isDirectory()) throw new Error(`Artwork output path is not a directory: ${outputDirectory}`);
 } catch (error) {
  if (error.code !== 'ENOENT') throw error;
 }

 let webOutputDirectory;
 if (webRoot) {
  try {
   const resolvedOutputDirectory = await fs.realpath(outputDirectory);
   const relativeOutputDirectory = path.relative(webRoot, resolvedOutputDirectory);
   if (relativeOutputDirectory !== '..' && !relativeOutputDirectory.startsWith('..' + path.sep) &&
       !path.isAbsolute(relativeOutputDirectory))
    webOutputDirectory = relativeOutputDirectory.split(path.sep).join('/');
  } catch (error) {
   if (error.code !== 'ENOENT') throw error;
  }
 }

 const icons = [];
 const copiedPaths = new Set();
 const declaredPaths = new Set();
 for (const [index, declaration] of config.icons.entries()) {
  if (!declaration || typeof declaration !== 'object' || Array.isArray(declaration) ||
      typeof declaration.src !== 'string' || !declaration.src.trim())
   throw new Error(`Artwork configuration icon ${index + 1} requires a relative src path: ${configFile}`);
  if (path.isAbsolute(declaration.src) || path.win32.isAbsolute(declaration.src) || declaration.src.trim().startsWith('/'))
   throw new Error(`Artwork configuration icon ${declaration.src}: src must be relative to the output directory.`);
  if (declaration.type !== 'image/png')
   throw new Error(`Artwork configuration icon ${declaration.src}: type must be image/png.`);
  const size = typeof declaration.sizes === 'string' && /^(\d+)x(\d+)$/.exec(declaration.sizes.trim());
  if (!size || Number(size[1]) < 1 || Number(size[2]) < 1 || Number(size[1]) > 16384 || Number(size[2]) > 16384)
   throw new Error(`Artwork configuration icon ${declaration.src}: sizes must be one WIDTHxHEIGHT value from 1 to 16384.`);
  if (declaration.purpose !== undefined && (typeof declaration.purpose !== 'string' || !declaration.purpose.trim() ||
      declaration.purpose.trim().split(/\s+/).some(purpose => !['any', 'maskable', 'monochrome'].includes(purpose))))
   throw new Error(`Artwork configuration icon ${declaration.src}: purpose is invalid.`);
  if (declaration.safeArea !== undefined && (typeof declaration.safeArea !== 'string' || !/^(?:[+-]?(?:\d+(?:\.\d*)?|\.\d+))(?:px|%)$/.test(declaration.safeArea.trim())))
   throw new Error(`Artwork configuration icon ${declaration.src}: safeArea must be a pixel or percentage value.`);
  if (declaration.background !== undefined && (typeof declaration.background !== 'string' || !declaration.background.trim()))
   throw new Error(`Artwork configuration icon ${declaration.src}: background must be a nonempty color string.`);

  const outputPath = await resolveWebAsset(outputDirectory, 'icons.json', declaration.src, { allowMissing: true });
  if (declaredPaths.has(outputPath)) throw new Error(`Artwork configuration contains a duplicate resource destination: ${declaration.src}`);
  declaredPaths.add(outputPath);
  const source = path.join(outputDirectory, ...outputPath.split('/'));
  let sourceStat;
  try { sourceStat = await fs.lstat(source); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (sourceStat && (!sourceStat.isFile() || sourceStat.isSymbolicLink()))
   throw new Error(`Artwork resource must be a regular file: ${declaration.src}`);
  const webPath = sourceStat && webOutputDirectory !== undefined
   ? path.posix.join(webOutputDirectory, outputPath)
   : undefined;
  const packagedPath = webPath ?? path.posix.join('_cocreate', 'artwork', outputPath);
  const destination = path.join(staging, ...packagedPath.split('/'));
  if (sourceStat && webPath !== undefined) {
   await resolveWebAsset(staging, 'app.json', webPath);
  } else if (sourceStat && !copiedPaths.has(packagedPath)) {
   await fs.mkdir(path.dirname(destination), { recursive: true });
   await fs.copyFile(source, destination);
   copiedPaths.add(packagedPath);
  }
  icons.push({ ...declaration, path: packagedPath });
 }
 return { icons, paths: [...copiedPaths] };
}

export async function prepareApp({ application, configPath, cwd, repoRoot, bundlePath, outputDir } = {}) {
	repoRoot ??= path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
	application ??= await resolveApplicationDefinition({ configPath, cwd, packageRoot: repoRoot });
	if (!application || typeof application !== 'object' || !application.projectRoot || !application.sourceScope ||
		!application.webManifest || !application.start || !application.metadata || !application.id)
		throw new Error('Native preparation requires a normalized application definition.');
	const source = application.sourceScope;
	const webManifest = { path: application.webManifest.path, manifest: application.webManifest.contents };
	const entry = application.start.url;
	const entryPath = application.start.path;
	const { name, version, description, publisher, publisherDisplayName, icon: configuredIcon } = application.metadata;
	const capabilities = application.capabilities ?? [];
	const nativeAuthorization = application.nativeAuthorization ?? [];
	const allowedOrigins = application.allowedOrigins ?? [];
	if (!Array.isArray(nativeAuthorization) || nativeAuthorization.some(value => typeof value !== 'string' || !/^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*(?:\.[A-Za-z_$][A-Za-z0-9_$]*(?::[A-Za-z_$][A-Za-z0-9_$]*)*:)?$/.test(value))) throw new Error('Native authorization entries must be exact type or member names with valid selector components.');
	if (!Array.isArray(capabilities) || capabilities.some(value => typeof value !== 'string' || !/^apps\.(android|windows|ios)$/.test(value))) throw new Error('Capabilities must be platform execute names: apps.android, apps.windows or apps.ios.');
	if (!Array.isArray(allowedOrigins) || allowedOrigins.some(value => typeof value !== 'string' || !value || value === '*')) throw new Error('Allowed origins must be explicit origin strings.');
	const configuredIconPath = await normalizeIcon(configuredIcon, source);
	bundlePath ??= path.join(repoRoot, 'dist/native/CoCreate-apps.native.min.js');
	let bootstrap;
	try { bootstrap = await fs.readFile(bundlePath); }
	catch (error) {
		if (error.code !== 'ENOENT') throw error;
		throw new Error(`Compiled native bridge is missing: ${bundlePath}. Run npm run build:native from the Apps package to compile it.`);
	}
	const output = outputDir ? path.resolve(outputDir) : path.join(application.projectRoot, 'build', application.id, 'web');
	const relativeOutput = path.relative(source, output);
	if (!relativeOutput.startsWith('..' + path.sep) && relativeOutput !== '..' && !path.isAbsolute(relativeOutput))
		throw new Error('Generated output must be outside webDir.');
	const paths = [];
	async function walk(dir, prefix = '') {
		for (const item of await fs.readdir(dir, { withFileTypes: true })) {
			const name = path.join(prefix, item.name);
			if (item.isSymbolicLink()) throw new Error('Web assets must not contain symlinks: ' + name);
			if (prefix === '' && ['_cocreate', 'app.json'].includes(item.name)) throw new Error('Reserved generated asset name: ' + item.name);
			if (item.isDirectory()) await walk(path.join(dir, item.name), name);
			else if (item.isFile()) paths.push(name);
		}
	}
	await walk(source);
	const html = await fs.readFile(path.join(source, ...entryPath.split('/')), 'utf8');
	if (!/<head(?:\s[^>]*)?>/i.test(html)) throw new Error(`App entry ${entry} must contain a head element for the native bootstrap.`);
	const staging = path.join(path.dirname(output), '.web-' + randomUUID());
	await fs.mkdir(staging, { recursive: true });
	try {
		await fs.cp(source, staging, { recursive: true });
		const artworkInventory = await prepareArtworkInventory(application.projectRoot, staging, source);
		if (artworkInventory) paths.push(...artworkInventory.paths);
		let selectedArtwork = {};
		const mergedManifest = await mergeArtworkManifestIcons(staging, webManifest.path,
			webManifest.manifest, artworkInventory?.icons);
		const preparedManifest = mergedManifest ?? webManifest.manifest;
		if (mergedManifest)
			await fs.writeFile(path.join(staging, ...webManifest.path.split('/')), JSON.stringify(mergedManifest, null, 2) + '\n');
		selectedArtwork = await selectWebArtwork(staging, webManifest.path, preparedManifest);
		const icon = configuredIconPath ?? selectedArtwork.icon;
		await fs.mkdir(path.join(staging, '_cocreate'), { recursive: true });
		await fs.writeFile(path.join(staging, '_cocreate/apps.js'), bootstrap);
		const scriptPath = path.relative(path.dirname(entryPath), '_cocreate/apps.js').split(path.sep).join('/');
		const withNativeBridge = html.replace(/<head(?:\s[^>]*)?>/i, tag => tag + '\n<script data-cocreate-apps src="' + scriptPath + '"></script>');
		await fs.writeFile(path.join(staging, entryPath), withNativeBridge);
		const hash = createHash('sha256');
		for (const name of [...paths, '_cocreate/apps.js'].sort()) hash.update(name.split(path.sep).join('/') + '\0').update(await fs.readFile(path.join(staging, name)));
		let revision = null;
		try { revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {}
		const manifest = {
			appId: application.id, name, version, description, publisher, publisherDisplayName, icon,
			maskableIcon: selectedArtwork.maskableIcon, webManifest: webManifest.path,
			...(artworkInventory ? { artwork: { icons: artworkInventory.icons } } : {}), entry,
			protocolVersion: 1, capabilities, nativeAuthorization, allowedOrigins, mimeTypes,
			revision, assetsSha256: hash.digest('hex')
		};
		await fs.writeFile(path.join(staging, 'app.json'), JSON.stringify(manifest, null, 2) + '\n');
		await fs.rm(output, { recursive: true, force: true });
		await fs.rename(staging, output);
		return { output, manifest, application };
	} catch (error) { await fs.rm(staging, { recursive: true, force: true }); throw error; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
 try {
  const args = process.argv.slice(2);
  let configPath, outputDir;
  for (let index = 0; index < args.length; index++) {
   const option = args[index];
   if (option !== '--config' && option !== '--output') throw new Error('Usage: prepare.mjs [--config <application-config-path>] [--output <prepared-web-directory>]');
   const value = args[++index];
   if (!value) throw new Error(`Usage: prepare.mjs [--config <application-config-path>] [--output <prepared-web-directory>]`);
   if (option === '--config') {
    if (configPath !== undefined) throw new Error('The --config option may be supplied only once.');
    configPath = value;
   } else {
    if (outputDir !== undefined) throw new Error('The --output option may be supplied only once.');
    outputDir = value;
   }
  }
  console.log((await prepareApp({ configPath: resolveAppConfigPath(configPath), outputDir })).output);
 }
 catch (error) { console.error('Apps app preparation failed: ' + error.message); process.exitCode = 1; }
}
