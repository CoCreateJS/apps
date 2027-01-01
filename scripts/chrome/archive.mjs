import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const pythonProbe = 'import sys, zipfile; print(sys.version.split()[0]); print("zipfile-ready")';
const pythonArchive = String.raw`
import pathlib, shutil, stat, sys, zipfile
source = pathlib.Path(sys.argv[1]).resolve(strict=True)
archive_path = pathlib.Path(sys.argv[2])
files = sorted((item for item in source.rglob('*') if item.is_file()), key=lambda item: item.relative_to(source).as_posix())
if (source / 'manifest.json') not in files:
    raise SystemExit('Chrome build is missing manifest.json at its root.')
for item in source.rglob('*'):
    if item.is_symlink():
        raise SystemExit('Chrome build contains an unsupported symbolic link: ' + str(item.relative_to(source)))
with zipfile.ZipFile(archive_path, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9, strict_timestamps=True) as archive:
    for item in files:
        name = item.relative_to(source).as_posix()
        info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        info.create_system = 3
        info.external_attr = (stat.S_IFREG | 0o644) << 16
        with item.open('rb') as source_file, archive.open(info, 'w') as entry:
            shutil.copyfileobj(source_file, entry)
with zipfile.ZipFile(archive_path, 'r') as archive:
    names = archive.namelist()
    expected = [item.relative_to(source).as_posix() for item in files]
    if names != expected:
        raise SystemExit('Chrome ZIP entry list does not match the staged build.')
    if 'manifest.json' not in names:
        raise SystemExit('Chrome ZIP manifest.json is not at the archive root.')
    corrupt = archive.testzip()
    if corrupt is not None:
        raise SystemExit('Chrome ZIP integrity check failed at: ' + corrupt)
    for item in files:
        name = item.relative_to(source).as_posix()
        if archive.read(name) != item.read_bytes():
            raise SystemExit('Chrome ZIP content mismatch for: ' + name)
`;

function run(command, args) {
	return spawnSync(command, args, { encoding: 'utf8', timeout: 120000, maxBuffer: 1024 * 1024 });
}

export function findPythonZipTool({ host = process.platform, run: runCommand = run } = {}) {
	const candidates = host === 'win32'
		? [['py', ['-3']], ['python3', []], ['python', []]]
		: [['python3', []], ['python', []]];
	for (const [command, prefix] of candidates) {
		const result = runCommand(command, [...prefix, '-c', pythonProbe]);
		if (!result.error && result.status === 0) {
			const version = (result.stdout || '').trim().split(/\r?\n/)[0];
			const parts = version.split('.').map(Number);
			if (parts[0] > 3 || (parts[0] === 3 && parts[1] >= 8)) return { available: true, command, prefix, version };
		}
	}
	return { available: false, command: candidates[0][0], prefix: candidates[0][1], error: 'Python 3.8 or newer with the standard-library zipfile module is required.' };
}

export async function createChromeArchive({ sourceDirectory, archivePath, tool = findPythonZipTool(), runCommand = run } = {}) {
	if (!tool.available) throw new Error(tool.error || 'Python 3.8 or newer with zipfile is required to create the Chrome distribution archive.');
	const source = path.resolve(sourceDirectory);
	const destination = path.resolve(archivePath);
	const destinationRelative = path.relative(source, destination);
	if (!path.isAbsolute(destinationRelative) && destinationRelative !== '..' && !destinationRelative.startsWith(`..${path.sep}`))
		throw new Error('Chrome ZIP output must remain outside the unpacked Chrome build directory.');
	const manifestPath = path.join(source, 'manifest.json');
	const manifest = await fs.lstat(manifestPath).catch(() => undefined);
	if (!manifest?.isFile() || manifest.isSymbolicLink())
		throw new Error(`Chrome build must contain a regular manifest.json at its root: ${manifestPath}`);
	await fs.mkdir(path.dirname(destination), { recursive: true });
	const temporary = path.join(path.dirname(destination), `.${path.basename(destination)}.${randomUUID()}.tmp`);
	const previous = path.join(path.dirname(destination), `.${path.basename(destination)}.${randomUUID()}.previous`);
	try {
		const result = runCommand(tool.command, [...tool.prefix, '-c', pythonArchive, source, temporary]);
		if (result.error || result.status !== 0) {
			const output = `${result.stderr || ''}${result.stdout || ''}`.trim();
			throw new Error(`Chrome ZIP generation failed${output ? `: ${output}` : result.error ? `: ${result.error.message}` : ` with exit code ${result.status}`}.`);
		}
		const archiveStat = await fs.lstat(temporary);
		if (!archiveStat.isFile() || archiveStat.isSymbolicLink() || archiveStat.size === 0)
			throw new Error('Chrome ZIP generation did not produce a nonempty regular archive.');
		let hadPrevious = false;
		try {
			const old = await fs.lstat(destination);
			if (old.isSymbolicLink() || !old.isFile()) throw new Error(`Chrome archive path is not a regular file: ${destination}`);
			await fs.rename(destination, previous);
			hadPrevious = true;
		} catch (error) { if (error.code !== 'ENOENT') throw error; }
		try { await fs.rename(temporary, destination); }
		catch (error) {
			if (hadPrevious) await fs.rename(previous, destination);
			throw error;
		}
		if (hadPrevious) await fs.rm(previous, { force: true });
		return { archivePath: destination, bytes: (await fs.stat(destination)).size };
	} catch (error) {
		await fs.rm(temporary, { force: true });
		await fs.rm(previous, { force: true });
		throw error;
	}
}
