import fs from 'node:fs/promises';
import path from 'node:path';

// Resolve packaged URL paths, never network resources or filesystem aliases.
export async function resolveWebAsset(root, from, reference) {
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
 for (const part of parts) {
  resolved = path.join(resolved, part);
  if ((await fs.lstat(resolved)).isSymbolicLink())
   throw new Error('Packaged asset must not use symlinks: ' + url);
 }
 if (!(await fs.stat(resolved)).isFile()) throw new Error('Packaged asset must be a file: ' + url);
 return parts.join('/');
}

// A limited HTML scanner for static manifest links; skip comments and raw text.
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
 const manifestPath = await resolveWebAsset(root, entry, href);
 const manifest = JSON.parse(await fs.readFile(path.join(root, manifestPath), 'utf8'));
 if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
  throw new Error('Web manifest must be a JSON object.');
 return { path: manifestPath, manifest };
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

function declaredSizes(icon) {
 if (icon.sizes === undefined || icon.sizes === '') return [];
 if (typeof icon.sizes !== 'string') throw new Error('Web manifest icon sizes must be a string.');
 return icon.sizes.trim().split(/\s+/).filter(size => size && size !== 'any').map(size => {
  const match = /^(\d+)x(\d+)$/.exec(size);
  if (!match || !Number(match[1]) || !Number(match[2])) throw new Error('Invalid web manifest icon size: ' + size);
  return { width: Number(match[1]), height: Number(match[2]) };
 });
}

// Choose declared local PNGs only; manifest order breaks equal-size ties.
export async function selectWebArtwork(root, manifestPath, manifest) {
 const selected = {};
 if (!Array.isArray(manifest?.icons)) return selected;
 for (const icon of manifest.icons) {
  if (!icon || typeof icon !== 'object' || Array.isArray(icon) || typeof icon.src !== 'string') continue;
  const purposes = icon.purpose === undefined ? ['any']
   : typeof icon.purpose === 'string' ? icon.purpose.trim().split(/\s+/) : [];
  const candidates = [];
  if (purposes.includes('any')) candidates.push('icon');
  if (purposes.includes('maskable')) candidates.push('maskableIcon');
  if (!candidates.length) continue;
  const relativePath = await resolveWebAsset(root, manifestPath, icon.src);
  const dimensions = await pngDimensions(path.join(root, relativePath));
  if (!dimensions) continue;
  if (!dimensions.width || dimensions.width !== dimensions.height) continue;
  const sizes = declaredSizes(icon);
  if (sizes.some(size => size.width !== dimensions.width || size.height !== dimensions.height))
   throw new Error(`Web manifest icon dimensions do not match ${relativePath}.`);
  for (const purpose of candidates) {
   if (!selected[purpose] || dimensions.width > selected[purpose].size)
    selected[purpose] = { path: relativePath, size: dimensions.width };
  }
 }
 return Object.fromEntries(Object.entries(selected).map(([purpose, value]) => [purpose, value.path]));
}
