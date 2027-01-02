import fs from 'node:fs/promises';
import path from 'node:path';

// Resolve packaged URL paths, never network resources or filesystem aliases.
export async function resolveWebAsset(root, from, reference, { allowMissing = false } = {}) {
 if (typeof reference !== 'string' || !reference.trim() || /[\\\u0000-\u001f\u007f]/.test(reference))
  throw new Error('Invalid packaged asset URL.');
 const url = reference.trim();
 if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(url))
  throw new Error('Packaged asset URL must be local: ' + url);
 const pathname = url.split(/[?#]/, 1)[0];
 if (!pathname) throw new Error('Packaged asset URL requires a path.');
 const parts = pathname.startsWith('/') ? [] : from.split('/').slice(0, -1);
 for (const encoded of pathname.split('/')) {
  const part = decodeURIComponent(encoded);
  if (/[\\/:\u0000-\u001f\u007f]/.test(part))
   throw new Error('Invalid packaged asset path: ' + url);
  if (!part || part === '.') continue;
  if (part === '..') {
   if (!parts.length) throw new Error('Packaged asset escapes webDir: ' + url);
   parts.pop();
  } else parts.push(part);
 }
 let resolved = root;
 let missing = false;
 for (const part of parts) {
  resolved = path.join(resolved, part);
  if (missing) continue;
  let stat;
  try { stat = await fs.lstat(resolved); }
  catch (error) {
   if (allowMissing && error.code === 'ENOENT') { missing = true; continue; }
   throw error;
  }
  if (stat.isSymbolicLink())
   throw new Error('Packaged asset must not use symlinks: ' + url);
 }
 if (missing) return parts.join('/');
 let stat;
 try { stat = await fs.stat(resolved); }
 catch (error) {
  if (allowMissing && error.code === 'ENOENT') return parts.join('/');
  throw error;
 }
 if (!stat.isFile()) throw new Error('Packaged asset must be a file: ' + url);
 return parts.join('/');
}

// Resolve one packaged launch URL against its declaring document, keeping URL
// state separate from the decoded filesystem path used for validation.
export async function resolveAppEntry(root, explicitEntry, webManifest) {
	const declared = explicitEntry !== undefined;
	const reference = declared ? explicitEntry : webManifest?.manifest?.start_url ?? 'index.html';
	const from = declared ? 'index.html' : webManifest?.path ?? 'index.html';
	const label = declared ? 'apps.entry' : webManifest?.manifest?.start_url !== undefined ? 'Web manifest start_url' : 'Default application entry';
	if (typeof reference !== 'string' || !reference.trim() || /[\\\u0000-\u001f\u007f]/.test(reference))
		throw new Error(`${label} must be a nonempty local URL path.`);
	const url = reference.trim();
	if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(url)) throw new Error(`${label} must be a local URL path.`);
	if (/%(?![\da-f]{2})/i.test(url)) throw new Error(`${label} contains malformed URL encoding.`);
	const suffixIndex = url.search(/[?#]/);
	const pathname = suffixIndex < 0 ? url : url.slice(0, suffixIndex);
	const suffix = suffixIndex < 0 ? '' : url.slice(suffixIndex);
	if (!pathname) throw new Error(`${label} requires a path.`);
	const directoryURL = pathname.endsWith('/');
	const resourceURL = directoryURL ? pathname + 'index.html' : pathname;
	const declaredPath = resourceURL.split(/[?#]/, 1)[0];
	if (!['.html', '.htm'].includes(path.extname(declaredPath).toLowerCase()))
		throw new Error(`${label} ${url}: entry resource must be an HTML file.`);
	let relativePath;
	try { relativePath = await resolveWebAsset(root, from, resourceURL); }
	catch (error) {
		const message = error.code === 'ENOENT' ? 'entry file does not exist.'
			: error.message.includes('escapes webDir') ? 'entry must stay within webDir.' : error.message;
		throw new Error(`${label} ${url}: ${message}`);
	}
	const entry = relativePath.split('/').map(segment => encodeURIComponent(segment)).join('/') + suffix;
	return { entry, path: relativePath };
}

export function selectPreparedArtwork(app, options = {}) {
 if (app?.artwork === undefined) return [];
 if (!app.artwork || typeof app.artwork !== 'object' || Array.isArray(app.artwork) || !Array.isArray(app.artwork.icons))
  throw new Error('Prepared app.json artwork must contain an icons array.');
 if (app.artwork.icons.some(icon => !icon || typeof icon !== 'object' || Array.isArray(icon) || typeof icon.path !== 'string' || !icon.path.trim()))
  throw new Error('Prepared app.json artwork icons must contain relative resource paths.');
 return selectManifestResources(app.artwork.icons, options);
}

// These canonical names have Windows package roles.
const windowsArtworkNames = new Set([
	'44x44.png', '150x150.png', '50x50.png', '63x63.png', '75x75.png', '100x100.png', '200x200.png'
]);
// Touch, iOS, Android foreground, and favicon roles are separate from manifest.icons.
const nativeOrLinkArtworkNames = new Set(['180x180.png', '432x432-foreground.png', '1024x1024.png', '16x16.png', '32x32.png', '48x48.png']);

function isWebArtwork(resource) {
	if (!resource || typeof resource.src !== 'string' || resource.safeArea !== undefined) return false;
	const source = resource.src.replaceAll('\\', '/');
	const segments = source.split('/').map(segment => segment.toLowerCase());
	if (segments.includes('windows') || segments.includes('store')) return false;
	const name = path.posix.basename(source).toLowerCase();
	const purposes = typeof resource.purpose === 'string'
		? resource.purpose.trim().split(/\s+/)
		: ['any'];
	const hasAny = purposes.includes('any');
	const explicitPurpose = resource.purpose !== undefined;
	const explicitMaskable = explicitPurpose && purposes.includes('maskable') && !hasAny;
	const explicitMonochrome = explicitPurpose && purposes.includes('monochrome') && !hasAny;
	if (explicitMaskable || explicitMonochrome) return true;
	if (windowsArtworkNames.has(name) || nativeOrLinkArtworkNames.has(name)) return false;
	const canonicalAny = ['192x192.png', '512x512.png'].includes(name) && hasAny;
	const canonicalMaskable = name === '512x512-maskable.png' && purposes.includes('maskable');
	return canonicalAny || canonicalMaskable;
}

// Add only declared web artwork that has a safe, existing prepared resource path.
export async function mergeArtworkManifestIcons(root, manifestPath, manifest, inventory = []) {
	if (!Array.isArray(inventory) || !inventory.length ||
		(manifest.icons !== undefined && !Array.isArray(manifest.icons))) return undefined;
	const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
	const existingPaths = new Set();
	for (const icon of icons) {
		if (!icon || typeof icon.src !== 'string' || !icon.src.trim() ||
			/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(icon.src.trim())) continue;
		try { existingPaths.add(await resolveWebAsset(root, manifestPath, icon.src, { allowMissing: true })); }
		catch {}
	}
	const additions = [];
	for (const resource of inventory) {
		if (!isWebArtwork(resource)) continue;
		let resourcePath;
		try { resourcePath = await resolveWebAsset(root, 'app.json', resource.path); }
		catch (error) { if (error.code === 'ENOENT') continue; throw error; }
		if (existingPaths.has(resourcePath)) continue;
		const relativePath = path.posix.relative(path.posix.dirname(manifestPath), resourcePath);
		const src = relativePath.split('/').map(segment => encodeURIComponent(segment)).join('/');
		const purpose = resource.purpose ?? 'any';
		additions.push({ src, sizes: resource.sizes, type: resource.type, purpose });
		existingPaths.add(resourcePath);
	}
	return additions.length ? { ...manifest, icons: [...icons, ...additions] } : undefined;
}

export async function resolvePreparedArtwork(root, resource, options = {}) {
 if (!resource || typeof resource.path !== 'string' || !resource.path.trim()) return undefined;
 return resolveManifestResource(root, 'app.json', { ...resource, src: resource.path }, options);
}

// A limited HTML scanner for static manifest links; skip comments and raw text.
export async function readWebManifest(root, from, reference) {
	const manifestPath = await resolveWebAsset(root, from, reference);
	let manifest;
	try { manifest = JSON.parse(await fs.readFile(path.join(root, manifestPath), 'utf8')); }
	catch (error) {
		if (error instanceof SyntaxError)
			throw new Error(`Web manifest "${manifestPath}" is malformed JSON: ${error.message}`);
		throw error;
	}
	if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
		throw new Error('Web manifest must be a JSON object.');
	return { path: manifestPath, manifest };
}

export async function discoverWebManifest(root, entry, html) {
 const tags = /<!--[\s\S]*?(?:-->|$)|<(script|style|textarea|title|template|noscript)\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/\1\s*>|<(link|base)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
 let href, base = false;
 for (const tag of html.matchAll(tags)) {
  if (!tag[2]) continue;
  const attributes = new Map();
  for (const attr of tag[3].matchAll(/([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g)) {
   const name = attr[1].toLowerCase();
   if (!attributes.has(name)) attributes.set(name, attr[2] ?? attr[3] ?? attr[4] ?? '');
  }
  if (tag[2].toLowerCase() === 'base') {
   if (attributes.has('href')) base = true;
   continue;
  }
  if (!(attributes.get('rel') || '').toLowerCase().split(/\s+/).includes('manifest')) continue;
  if (href !== undefined) throw new Error('Multiple packaged manifest links are unsupported.');
  href = attributes.get('href') || '';
 }
 if (href === undefined) return undefined;
 if (base || href.includes('&')) throw new Error('Manifest discovery requires a static href without HTML entities or a base URL.');
	return readWebManifest(root, entry, href);
}

async function pngDimensions(filePath) {
 const file = await fs.open(filePath, 'r');
 try {
  const header = Buffer.alloc(33);
  const { bytesRead } = await file.read(header, 0, header.length, 0);
  if (bytesRead !== header.length || !header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
      header.readUInt32BE(8) !== 13 || header.toString('ascii', 12, 16) !== 'IHDR') return undefined;
  const width = header.readUInt32BE(16), height = header.readUInt32BE(20);
  return width && height && width <= 0x7fffffff && height <= 0x7fffffff ? { width, height } : undefined;
 } finally { await file.close(); }
}

function resourceRequirements(resource, { type, dimensions } = {}) {
 const expectedType = type || resource?.type || 'a supported PNG image';
 const expectedSize = dimensions && Number.isInteger(dimensions.width) && Number.isInteger(dimensions.height)
  ? `${dimensions.width}x${dimensions.height}` : 'dimensions compatible with its declaration';
 return `${expectedType} with ${expectedSize}`;
}

// Resolve and inspect one selected declaration; undefined means optional and unavailable.
export async function resolveManifestResource(root, from, resource, { required = false, type, dimensions } = {}) {
 const description = resourceRequirements(resource, { type, dimensions });
 const fail = message => {
  if (!required) return undefined;
  throw new Error(`Required manifest resource ${String(resource?.src ?? '(missing src)')} must provide ${description}: ${message}`);
 };
 if (!resource || typeof resource !== 'object' || Array.isArray(resource) || typeof resource.src !== 'string')
  return fail('invalid resource declaration.');
 if ((type !== undefined && typeof type !== 'string') ||
     (resource.type !== undefined && typeof resource.type !== 'string'))
  return fail('invalid media type.');
 if (type !== undefined && resource.type !== undefined &&
     resource.type.toLowerCase() !== type.toLowerCase())
  return fail('declared media type is incompatible.');
 if (type !== undefined && type.toLowerCase() !== 'image/png') return fail('unsupported media type.');
 if (resource.type !== undefined && resource.type.toLowerCase() !== 'image/png') return fail('unsupported declared media type.');
 if (dimensions && (!Number.isInteger(dimensions.width) || !Number.isInteger(dimensions.height) || dimensions.width < 1 || dimensions.height < 1))
  return fail('invalid required dimensions.');

 let relativePath;
 try { relativePath = await resolveWebAsset(root, from, resource.src); }
 catch (error) {
  if (error.code === 'ENOENT') return fail('file does not exist.');
  throw error;
 }
 let actual;
 try { actual = await pngDimensions(path.join(root, relativePath)); }
 catch (error) {
  if (error.code === 'ENOENT') return fail('file does not exist.');
  throw error;
 }
 if (!actual) return fail('file is not a valid PNG header.');
 if (dimensions && (actual.width !== dimensions.width || actual.height !== dimensions.height))
  return fail(`actual dimensions are ${actual.width}x${actual.height}.`);
 if (Object.hasOwn(resource, 'sizes')) {
  const declared = parseSizes(resource.sizes);
  if (!declared?.length || !declared.some(size => size.value === 'any' ||
      (size.width === actual.width && size.height === actual.height)))
   return fail(`actual dimensions are ${actual.width}x${actual.height}, incompatible with declared sizes.`);
 }
 return { path: relativePath, type: 'image/png', width: actual.width, height: actual.height };
}

function parseSizes(value) {
 if (typeof value !== 'string') return null;
 const sizes = [];
 for (const token of value.trim().toLowerCase().split(/\s+/)) {
  if (token === 'any') sizes.push({ value: token, rank: 0 });
  else {
   const match = /^(\d+)x(\d+)$/.exec(token);
   if (match && Number(match[1]) > 0 && Number(match[2]) > 0)
    sizes.push({ value: token, width: Number(match[1]), height: Number(match[2]), rank: Number(match[1]) * Number(match[2]) });
  }
 }
 return sizes;
}

// Select declaration candidates only; consumers resolve and validate their files.
export function selectManifestResources(resources, { sizes, purpose, type, largest = false, icon = false } = {}) {
 if (!Array.isArray(resources)) return [];
 const requestedSizes = sizes === undefined ? undefined : parseSizes(sizes);
 if (sizes !== undefined && (!requestedSizes?.length || requestedSizes.some(size => size.value === 'any'))) return [];
 if (type !== undefined && typeof type !== 'string') return [];
 if (purpose !== undefined && !['any', 'maskable', 'monochrome'].includes(purpose)) return [];
 const matches = [];
 for (const [order, resource] of resources.entries()) {
  if (!resource || typeof resource !== 'object' || Array.isArray(resource) ||
      typeof resource.src !== 'string' || !resource.src.trim()) continue;
  if (type !== undefined && resource.type !== undefined &&
      (typeof resource.type !== 'string' || resource.type.toLowerCase() !== type.toLowerCase())) continue;
  if (icon || purpose !== undefined) {
   const declared = resource.purpose === undefined ? ['any']
    : typeof resource.purpose === 'string' ? resource.purpose.trim().split(/\s+/) : [];
   const purposes = declared.filter(value => ['any', 'maskable', 'monochrome'].includes(value));
   if (!purposes.length || (purpose !== undefined && !purposes.includes(purpose))) continue;
  }
  const hasSizes = Object.hasOwn(resource, 'sizes');
  const declared = hasSizes ? parseSizes(resource.sizes) : [];
  if (hasSizes && !declared?.length) continue;
  if (requestedSizes && !declared.some(size => size.value === 'any' || requestedSizes.some(requested => requested.value === size.value))) continue;
  const rank = declared.reduce((largestSize, size) => Math.max(largestSize, size.rank), 0);
  matches.push({ resource, order, rank });
 }
 if (largest) matches.sort((a, b) => b.rank - a.rank || a.order - b.order);
 return matches.map(match => match.resource);
}

// Choose the largest valid local PNG for each icon purpose; manifest order breaks ties.
export async function selectWebArtwork(root, manifestPath, manifest) {
 const selected = {};
 if (!Array.isArray(manifest?.icons)) return selected;
 for (const [purpose, property] of [['any', 'icon'], ['maskable', 'maskableIcon']]) {
  for (const icon of selectManifestResources(manifest.icons, { purpose, type: 'image/png', largest: true, icon: true })) {
   const resolved = await resolveManifestResource(root, manifestPath, icon, { type: 'image/png' });
   if (!resolved || resolved.width !== resolved.height) continue;
   selected[property] = resolved.path;
   break;
  }
 }
 return selected;
}
