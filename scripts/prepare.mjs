import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import Config from '@cocreate/config';
import { mimeTypes } from '@cocreate/utils/file';
import { discoverWebManifest, mergeArtworkManifestIcons, resolveAppEntry, resolveWebAsset, selectWebArtwork } from './web-manifest.mjs';
import { loadArtworkConfig } from './artwork-config.mjs';
import { loadAppPackageMetadata, resolveAppConfigPath, resolveAppPaths, resolveAppVersion } from './config-path.mjs';

function optionalText(value, name) {
 if (value === undefined) return undefined;
 if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f\u007f]/.test(value))
  throw new Error(`App ${name} must be a nonempty string.`);
 return value.trim();
}

function packageAuthorName(author) {
 const value = author && typeof author === 'object' && !Array.isArray(author) ? author.name : author;
 if (typeof value !== 'string') return undefined;
 const name = value
  .replace(/<[^<>]*>/g, ' ')
  .replace(/\([^()]*\)/g, ' ')
  .replace(/\bhttps?:\/\/[^\s<>]+/gi, ' ')
  .replace(/\bmailto:[^\s<>]+/gi, ' ')
  .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, ' ')
  .replace(/[\s,;]+/g, ' ')
  .trim();
 return name && !/^(?:https?:\/\/|mailto:)/i.test(name) ? name : undefined;
}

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

export async function prepareApp({ configPath, repoRoot, bundlePath, outputDir } = {}) {
 repoRoot ??= path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
	const appPaths = resolveAppPaths(configPath, { packageRoot: repoRoot });
	repoRoot = appPaths.packageRoot;
	configPath = appPaths.configPath;
 const { apps: config } = await Config.prompt({
  apps: {},
  'apps.appId': '',
  'apps.name': '',
  'apps.version': '',
  'apps.description': '',
  'apps.publisher': '',
  'apps.publisherDisplayName': '',
  'apps.icon': '',
  'apps.webDir': '',
  'apps.entry': '',
  'apps.capabilities': {},
  'apps.nativeAuthorization': [],
  'apps.allowedOrigins': {}
 }, true, true, configPath);
 if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('CoCreate configuration requires an apps object.');
 if (!/^[A-Za-z]\w*(?:\.[A-Za-z]\w*)+$/.test(config.appId || '')) throw new Error('App configuration requires appId.');
 const publisher = optionalText(config.publisher, 'publisher');
 if (config.entry !== undefined && (typeof config.entry !== 'string' || !config.entry.trim())) throw new Error('App entry must be a nonempty string when configured.');
 if (config.nativeAuthorization !== undefined && (!Array.isArray(config.nativeAuthorization) || config.nativeAuthorization.some(value => typeof value !== 'string' || !/^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*(?:\.[A-Za-z_$][A-Za-z0-9_$]*(?::[A-Za-z_$][A-Za-z0-9_$]*)*:)?$/.test(value)))) throw new Error('Native authorization entries must be exact type or member names with valid selector components.');
 const remote = typeof config.entry === 'string' && /^https:\/\//i.test(config.entry);
 let remoteUrl;
 try { remoteUrl = remote ? new URL(config.entry) : null; }
 catch { throw new Error('Remote app entry must be a valid HTTPS URL.'); }
 if (remote && (remoteUrl.username || remoteUrl.password || !(config.allowedOrigins || []).includes(remoteUrl.origin))) throw new Error('Remote entry requires an explicitly allowed HTTPS origin without credentials.');
 if (!remote && typeof config.webDir !== 'string') throw new Error('Packaged entry requires webDir.');
 if (config.capabilities !== undefined && (!Array.isArray(config.capabilities) || config.capabilities.some(value => typeof value !== 'string' || !/^apps\.(android|windows|ios)$/.test(value)))) throw new Error('Capabilities must be platform execute names: apps.android, apps.windows or apps.ios.');
 if (config.allowedOrigins !== undefined && (!Array.isArray(config.allowedOrigins) || config.allowedOrigins.some(value => typeof value !== 'string' || !value || value === '*'))) throw new Error('Allowed origins must be explicit origin strings.');
	const source = !remote || config.webDir ? await fs.realpath(path.resolve(appPaths.appRoot, config.webDir)) : null;
 let entry = remote ? remoteUrl.href : undefined;
 const configuredIcon = await normalizeIcon(config.icon, source);
 bundlePath ??= path.join(repoRoot, 'dist/native/CoCreate-apps.native.min.js');
	let bootstrap;
	try { bootstrap = await fs.readFile(bundlePath); }
	catch (error) {
		if (error.code !== 'ENOENT') throw error;
		throw new Error(`Compiled native bridge is missing: ${bundlePath}. Run npm run build:native from the Apps package to compile it.`);
	}
	const output = outputDir ? path.resolve(outputDir) : path.join(appPaths.appRoot, 'build', config.appId, 'web');
 const relativeOutput = source ? path.relative(source, output) : null;
 if (source && !relativeOutput.startsWith('..' + path.sep) && relativeOutput !== '..' && !path.isAbsolute(relativeOutput)) throw new Error('Generated output must be outside webDir.');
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
 if (source) await walk(source);
 let html, webManifest, entryPath;
 if (!remote) {
  const discovery = await resolveAppEntry(source, config.entry);
  const discoveryHTML = await fs.readFile(path.join(source, discovery.path), 'utf8');
  webManifest = await discoverWebManifest(source, discovery.path, discoveryHTML);
  const resolvedEntry = await resolveAppEntry(source, config.entry, webManifest);
  entry = resolvedEntry.entry;
  entryPath = resolvedEntry.path;
  html = resolvedEntry.path === discovery.path ? discoveryHTML : await fs.readFile(path.join(source, resolvedEntry.path), 'utf8');
  if (!/<head(?:\s[^>]*)?>/i.test(html)) throw new Error(`App entry ${entry} must contain a head element for the native bootstrap.`);
 }
 const manifestName = webManifest?.manifest.name;
 const manifestDescription = webManifest?.manifest.description;
 const needsPackageMetadata = config.version === undefined ||
  (config.name === undefined && manifestName === undefined) ||
  (config.description === undefined && manifestDescription === undefined) ||
  config.publisherDisplayName === undefined;
 const packageMetadata = needsPackageMetadata
  ? loadAppPackageMetadata(configPath, { required: config.version === undefined })
  : undefined;
 const name = config.name === undefined ? manifestName ?? packageMetadata?.name : config.name;
 if (typeof name !== 'string' || !name.trim()) throw new Error('App configuration requires a nonblank name in apps.name or the local web manifest name.');
 const version = resolveAppVersion(config, configPath, packageMetadata);
 const description = optionalText(config.description, 'description')
  ?? optionalText(manifestDescription, 'web manifest description')
  ?? optionalText(packageMetadata?.description, 'package description')
  ?? name;
 const publisherDisplayName = optionalText(config.publisherDisplayName, 'publisher display name')
  ?? packageAuthorName(packageMetadata?.author);
 const staging = path.join(path.dirname(output), '.web-' + randomUUID());
 await fs.mkdir(staging, { recursive: true });
 try {
  if (source) await fs.cp(source, staging, { recursive: true });
  const artworkInventory = await prepareArtworkInventory(appPaths.appRoot, staging, source);
  if (artworkInventory) paths.push(...artworkInventory.paths);
  let selectedArtwork = {};
  if (webManifest) {
   const mergedManifest = await mergeArtworkManifestIcons(staging, webManifest.path,
    webManifest.manifest, artworkInventory?.icons);
   const preparedManifest = mergedManifest ?? webManifest.manifest;
   if (mergedManifest)
    await fs.writeFile(path.join(staging, ...webManifest.path.split('/')), JSON.stringify(mergedManifest, null, 2) + '\n');
   selectedArtwork = await selectWebArtwork(staging, webManifest.path, preparedManifest);
  }
  const icon = configuredIcon ?? selectedArtwork.icon;
  await fs.mkdir(path.join(staging, '_cocreate'), { recursive: true });
  await fs.writeFile(path.join(staging, '_cocreate/apps.js'), bootstrap);
  if (!remote) {
  const scriptPath = path.relative(path.dirname(entryPath), '_cocreate/apps.js').split(path.sep).join('/');
  const updated = html.replace(/<head(?:\s[^>]*)?>/i, tag => tag + '\n<script data-cocreate-apps src="' + scriptPath + '"></script>');
  await fs.writeFile(path.join(staging, entryPath), updated);
  }
  const hash = createHash('sha256');
  for (const name of [...paths, '_cocreate/apps.js'].sort()) hash.update(name.split(path.sep).join('/') + '\0').update(await fs.readFile(path.join(staging, name)));
  let revision = null;
  try { revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {}
  const manifest = { appId: config.appId, name, version, description, publisher, publisherDisplayName, icon, maskableIcon: selectedArtwork.maskableIcon, ...(webManifest ? { webManifest: webManifest.path } : {}), ...(artworkInventory ? { artwork: { icons: artworkInventory.icons } } : {}), entry, protocolVersion: 1, capabilities: config.capabilities || [], nativeAuthorization: config.nativeAuthorization || [], allowedOrigins: config.allowedOrigins || [], mimeTypes, revision, assetsSha256: hash.digest('hex') };
  await fs.writeFile(path.join(staging, 'app.json'), JSON.stringify(manifest, null, 2) + '\n');
  await fs.rm(output, { recursive: true, force: true });
  await fs.rename(staging, output);
  return { output, manifest };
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
