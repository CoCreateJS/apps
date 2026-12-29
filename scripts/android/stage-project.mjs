import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const manifestName = '.cocreate-template-files.json';

function relativeFile(value) {
	if (typeof value !== 'string' || !value || value.includes('\\') || path.isAbsolute(value) || value.split('/').some(part => !part || part === '..' || part === '.'))
		throw new Error('Android template file list contains an unsafe path.');
	return value.split('/').join(path.sep);
}

export async function stageAndroidProject(templateRoot, workspaceRoot) {
	const source = await fs.realpath(templateRoot);
	const workspace = path.resolve(workspaceRoot);
	const files = [];
	async function copyTree(relative = '') {
		for (const entry of await fs.readdir(path.join(source, relative), { withFileTypes: true })) {
			if (entry.name === '.gradle' || entry.name === 'build' || entry.name === 'local.properties' || entry.name === '.git' || entry.name === 'node_modules') continue;
			const name = path.posix.join(relative.split(path.sep).join('/'), entry.name);
			const from = path.join(source, ...name.split('/'));
			const to = path.join(workspace, ...name.split('/'));
			if (entry.isSymbolicLink()) throw new Error(`Android template must not contain symlinks: ${name}`);
			if (entry.isDirectory()) {
				await fs.mkdir(to, { recursive: true });
				await copyTree(name);
			} else if (entry.isFile()) {
				await fs.mkdir(path.dirname(to), { recursive: true });
				await fs.copyFile(from, to);
				await fs.chmod(to, (await fs.stat(from)).mode & 0o777);
				files.push(name);
			}
		}
	}

	await fs.mkdir(workspace, { recursive: true });
	let previous = [];
	try { previous = JSON.parse(await fs.readFile(path.join(workspace, manifestName), 'utf8')); }
	catch (error) { if (error.code !== 'ENOENT') throw new Error(`Android staged template manifest is invalid: ${error.message}`); }
	if (!Array.isArray(previous)) throw new Error('Android staged template manifest must contain a file array.');

	await copyTree();
	const current = new Set(files);
	for (const old of previous) {
		const relative = relativeFile(old);
		if (current.has(old)) continue;
		const obsolete = path.join(workspace, relative);
		try {
			const stat = await fs.lstat(obsolete);
			if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Refusing to remove non-file staged template path: ${old}`);
			await fs.unlink(obsolete);
		} catch (error) { if (error.code !== 'ENOENT') throw error; }
		for (let parent = path.dirname(obsolete); parent !== workspace && parent.startsWith(workspace + path.sep); parent = path.dirname(parent)) {
			try { await fs.rmdir(parent); } catch { break; }
		}
	}
	await fs.writeFile(path.join(workspace, manifestName), JSON.stringify(files.sort()) + '\n');
	return workspace;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		const [template, workspace, ...extra] = process.argv.slice(2);
		if (!template || !workspace || extra.length) throw new Error('Usage: stage-project.mjs <read-only-template> <application-build-workspace>');
		console.log(await stageAndroidProject(template, workspace));
	} catch (error) {
		console.error(`Android project staging failed: ${error.message}`);
		process.exitCode = 1;
	}
}
