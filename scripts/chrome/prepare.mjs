import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolveWebAsset } from '../web-manifest.mjs';
import { generateChromeManifest, resolveChromeManifest } from './manifest.mjs';
import { transformHTMLResources } from './transform-html.mjs';
import { stageHostBootstrap } from '../host-bootstrap.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function within(root, target) {
	const relative = path.relative(root, target);
	return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}

function manifestResourcePaths(manifest) {
	const resources = new Set();
	const add = value => { if (typeof value === 'string' && value.trim()) resources.add(value); };
	const addIconMap = value => { if (value && typeof value === 'object' && !Array.isArray(value)) Object.values(value).forEach(add); };
	add(manifest.side_panel?.default_path);
	add(manifest.background?.service_worker);
	add(manifest.action?.default_popup);
	addIconMap(manifest.icons);
	addIconMap(manifest.action?.default_icon);
	add(manifest.options_page);
	add(manifest.options_ui?.page);
	add(manifest.devtools_page);
	if (manifest.chrome_url_overrides && typeof manifest.chrome_url_overrides === 'object')
		Object.values(manifest.chrome_url_overrides).forEach(add);
	for (const script of manifest.content_scripts || []) {
		for (const key of ['js', 'css']) if (Array.isArray(script?.[key])) script[key].forEach(add);
	}
	for (const declaration of manifest.web_accessible_resources || []) {
		if (Array.isArray(declaration?.resources)) declaration.resources.forEach(add);
	}
	for (const declaration of manifest.declarative_net_request?.rule_resources || []) add(declaration?.path);
	for (const page of manifest.sandbox?.pages || []) add(page);
	return [...resources];
}

async function copyWebResourcePath(webRoot, outputRoot, relative, copied, reference = relative, destinationRelative = relative, rejectConflict = false) {
	const source = path.join(webRoot, ...relative.split('/'));
	const destination = path.join(outputRoot, ...destinationRelative.split('/'));
	if (!within(webRoot, source) || !within(outputRoot, destination))
		throw new Error(`Chrome manifest resource escapes its application or output directory: ${reference}`);
	const stat = await fs.lstat(source);
	if (!stat.isFile() || stat.isSymbolicLink())
		throw new Error(`Chrome manifest resource must be a regular local file: ${reference}`);
	if (copied.has(destinationRelative)) {
		if (rejectConflict) {
			const [sourceBytes, existingBytes] = await Promise.all([fs.readFile(source), fs.readFile(destination)]);
			if (!sourceBytes.equals(existingBytes))
				throw new Error(`Chrome artwork conflicts with an existing packaged distribution file: ${destinationRelative}`);
		}
		return destinationRelative;
	}
	await fs.mkdir(path.dirname(destination), { recursive: true });
	await fs.copyFile(source, destination);
	copied.add(destinationRelative);
	return destinationRelative;
}

async function copyWebResource(webRoot, outputRoot, reference, copied) {
	if (!reference.includes('*')) {
		const relative = await resolveWebAsset(webRoot, 'manifest.json', reference);
		return copyWebResourcePath(webRoot, outputRoot, relative, copied, reference);
	}
	const pattern = await resolveWebAsset(webRoot, 'manifest.json', reference, { allowMissing: true });
	const expression = new RegExp(`^${pattern.split('').map(character => character === '*' ? '.*' :
		/[\\^$+?.()|{}\[\]]/.test(character) ? `\\${character}` : character).join('')}$`);
	const firstWildcard = pattern.indexOf('*');
	const directoryPart = pattern.slice(0, firstWildcard).replace(/[^/]*$/, '').replace(/\/$/, '');
	const searchRoot = path.join(webRoot, ...directoryPart.split('/').filter(Boolean));
	let rootStat;
	try { rootStat = await fs.lstat(searchRoot); }
	catch (error) { if (error.code === 'ENOENT') throw new Error(`Chrome manifest resource pattern matched no local files: ${reference}`); throw error; }
	if (rootStat.isSymbolicLink() || !rootStat.isDirectory())
		throw new Error(`Chrome manifest resource pattern requires a regular local directory: ${reference}`);
	const matches = [];
	async function walk(directory) {
		for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
			const file = path.join(directory, entry.name);
			const stat = await fs.lstat(file);
			if (stat.isSymbolicLink()) throw new Error(`Chrome manifest resource pattern cannot traverse symlinks: ${reference}`);
			if (stat.isDirectory()) await walk(file);
			else if (stat.isFile()) {
				const relative = path.relative(webRoot, file).split(path.sep).join('/');
				if (expression.test(relative)) matches.push(relative);
			}
		}
	}
	await walk(searchRoot);
	if (!matches.length) throw new Error(`Chrome manifest resource pattern matched no local files: ${reference}`);
	for (const relative of matches.sort()) await copyWebResourcePath(webRoot, outputRoot, relative, copied, reference);
	return matches;
}

async function copyDirectory(source, destination, { required = true } = {}) {
	let rootStat;
	try { rootStat = await fs.lstat(source); }
	catch (error) {
		if (!required && error.code === 'ENOENT') return [];
		if (error.code === 'ENOENT') throw new Error(`Required application distribution directory is missing: ${source}`);
		throw error;
	}
	if (rootStat.isSymbolicLink() || !rootStat.isDirectory())
		throw new Error(`Application distribution path must be a regular directory: ${source}`);
	const copied = [];
	async function walk(current, relative = '') {
		for (const entry of await fs.readdir(current, { withFileTypes: true })) {
			const childRelative = path.join(relative, entry.name);
			const childSource = path.join(current, entry.name);
			const childDestination = path.join(destination, childRelative);
			const stat = await fs.lstat(childSource);
			if (stat.isSymbolicLink()) throw new Error(`Application distribution must not contain symlinks: ${childRelative}`);
			if (stat.isDirectory()) {
				await fs.mkdir(childDestination, { recursive: true });
				await walk(childSource, childRelative);
			} else if (stat.isFile()) {
				await fs.mkdir(path.dirname(childDestination), { recursive: true });
				await fs.copyFile(childSource, childDestination);
				copied.push(childRelative.split(path.sep).join('/'));
			} else throw new Error(`Application distribution contains an unsupported resource: ${childRelative}`);
		}
	}
	await fs.mkdir(destination, { recursive: true });
	await walk(source);
	return copied;
}

async function directoryMetrics(root) {
	let files = 0;
	let bytes = 0;
	async function walk(directory) {
		for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
			const file = path.join(directory, entry.name);
			if (entry.isDirectory()) await walk(file);
			else if (entry.isFile()) { files++; bytes += (await fs.stat(file)).size; }
		}
	}
	await walk(root);
	return { files, bytes };
}

export async function prepareChromeAssets({ configPath, cwd, packageRoot: selectedPackageRoot = packageRoot, outputDir } = {}) {
	const resolved = await resolveChromeManifest({ configPath, cwd, packageRoot: selectedPackageRoot });
	const applicationRoot = await fs.realpath(resolved.appPaths.appRoot);
	const destination = path.resolve(applicationRoot,
		outputDir ?? process.env.COCREATE_CHROME_BUILD_DIR ?? path.join('build', resolved.app.appId, 'chrome'));
	if (destination === applicationRoot || !within(applicationRoot, destination) || within(resolved.source.webRoot, destination))
		throw new Error('Chrome output must remain inside the application directory and outside webDir.');
	const parent = path.dirname(destination);
	await fs.mkdir(parent, { recursive: true });
	const realParent = await fs.realpath(parent);
	if (!within(applicationRoot, realParent) || within(resolved.source.webRoot, realParent))
		throw new Error('Chrome output parent must remain inside the application directory and outside webDir.');
	const staging = path.join(parent, `.chrome-stage-${randomUUID()}`);
	const previous = path.join(parent, `.chrome-previous-${randomUUID()}`);
	await fs.mkdir(staging, { recursive: true });
	try {
		const generated = await generateChromeManifest({ configPath, cwd, packageRoot: selectedPackageRoot, outputDir: staging });
		const copied = new Set();
		const entryPath = resolved.source.entryPath;
		const entrySource = path.join(resolved.source.webRoot, ...entryPath.split('/'));
		const entryDestination = path.join(staging, ...entryPath.split('/'));
		if (!within(resolved.source.webRoot, entrySource) || !within(staging, entryDestination))
			throw new Error('Resolved Chrome application entry escapes its source or output directory.');
		const entryStat = await fs.lstat(entrySource);
		if (!entryStat.isFile() || entryStat.isSymbolicLink()) throw new Error(`Application entry must be a regular local file: ${entryPath}`);
		await fs.mkdir(path.dirname(entryDestination), { recursive: true });
		await fs.copyFile(entrySource, entryDestination);
		copied.add(entryPath);
		const hostBootstrap = await stageHostBootstrap({
			stagingRoot: staging,
			entryPath,
			html: await fs.readFile(entryDestination, 'utf8'),
			host: generated.applicationHost
		});
		if (hostBootstrap.scriptPath) {
			await fs.writeFile(entryDestination, hostBootstrap.html);
			copied.add(hostBootstrap.scriptPath);
		}

		const distributionSource = path.join(resolved.source.webRoot, 'dist');
		const distributionFiles = await copyDirectory(distributionSource, path.join(staging, 'dist'));
		for (const file of distributionFiles) copied.add(path.posix.join('dist', file));

		if (resolved.source.webManifestPath)
			await copyWebResource(resolved.source.webRoot, staging, resolved.source.webManifestPath, copied);
		const generatedChromeIconPaths = new Set();
		for (const icon of Object.values(generated.chromeIcons || {})) {
			generatedChromeIconPaths.add(icon.path);
			await copyWebResourcePath(resolved.source.webRoot, staging, icon.source, copied, icon.source, icon.path, true);
		}
		for (const resource of manifestResourcePaths(generated.manifest)) {
			if (generatedChromeIconPaths.has(resource)) continue;
			await copyWebResource(resolved.source.webRoot, staging, resource, copied);
		}

		const htmlRewrites = [];
		const unresolvedResources = [];
		const missingExecutables = [];
		async function transformStagedHTML(directory) {
			for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
				const file = path.join(directory, entry.name);
				if (entry.isDirectory()) await transformStagedHTML(file);
				else if (entry.isFile() && /\.html?$/i.test(entry.name)) {
					const documentPath = path.relative(staging, file).split(path.sep).join('/');
					const original = await fs.readFile(file, 'utf8');
					const transformed = await transformHTMLResources(original, {
						documentPath, stagedRoot: staging, origin: resolved.chromeConfig.origin
					});
					if (transformed.html !== original) await fs.writeFile(file, transformed.html);
					htmlRewrites.push(...transformed.rewrites);
					unresolvedResources.push(...transformed.unresolved);
					missingExecutables.push(...transformed.missingExecutables);
				}
			}
		}
		await transformStagedHTML(staging);
		if (missingExecutables.length) {
			throw new Error(`Chrome staging is missing required local executable assets: ${missingExecutables.map(item => `${item.document}: ${item.reference}`).join(', ')}`);
		}
		if (unresolvedResources.length) {
			throw new Error(`Chrome staging found unresolved resources${resolved.chromeConfig.origin ? '' : '; configure the top-level host in CoCreate.config.js'}: ${unresolvedResources.map(item => `${item.document}: ${item.reference}`).join(', ')}`);
		}

		let hadPrevious = false;
		try {
			const targetStat = await fs.lstat(destination);
			if (targetStat.isSymbolicLink() || !targetStat.isDirectory())
				throw new Error(`Chrome output path must be a regular directory: ${destination}`);
			await fs.rename(destination, previous);
			hadPrevious = true;
		} catch (error) {
			if (error.code !== 'ENOENT') throw error;
		}
		try { await fs.rename(staging, destination); }
		catch (error) {
			if (hadPrevious) await fs.rename(previous, destination);
			throw error;
		}
		if (hadPrevious) await fs.rm(previous, { recursive: true, force: true });
		const metrics = await directoryMetrics(destination);
		return { ...generated, output: destination, files: metrics.files, bytes: metrics.bytes, htmlRewrites };
	} catch (error) {
		await fs.rm(staging, { recursive: true, force: true });
		await fs.rm(previous, { recursive: true, force: true });
		throw error;
	}
}

async function main() {
	let configPath;
	let outputDir;
	const args = process.argv.slice(2);
	for (let index = 0; index < args.length; index++) {
		const option = args[index];
		const value = args[++index];
		if (!value || !['--config', '--output'].includes(option))
			throw new Error('Usage: prepare.mjs [--config <application-config-path>] [--output <chrome-build-directory>]');
		if (option === '--config') {
			if (configPath !== undefined) throw new Error('The --config option may be supplied only once.');
			configPath = value;
		} else {
			if (outputDir !== undefined) throw new Error('The --output option may be supplied only once.');
			outputDir = value;
		}
	}
	const result = await prepareChromeAssets({ configPath, outputDir });
	console.log(JSON.stringify({ output: result.output, files: result.files, bytes: result.bytes, rewrittenResources: result.htmlRewrites.length }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try { await main(); }
	catch (error) {
		console.error(`Chrome asset preparation failed: ${error.message}`);
		process.exitCode = 1;
	}
}
