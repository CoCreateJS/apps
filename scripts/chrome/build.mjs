import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveAppDistributionPath } from '../config-path.mjs';
import { prepareChromeAssets } from './prepare.mjs';
import { createChromeArchive } from './archive.mjs';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export async function buildChromeDistribution({ configPath, cwd, packageRoot: selectedPackageRoot = packageRoot, outputDir, distributionDir, archiveTool, archiveRun } = {}) {
	const prepared = await prepareChromeAssets({ configPath, cwd, packageRoot: selectedPackageRoot, outputDir });
	const distributionDirectory = distributionDir ?? resolveAppDistributionPath({ output: prepared.application.outputRoot }, 'chrome', {
		appRoot: prepared.application.projectRoot,
		override: process.env.COCREATE_CHROME_DIST_DIR
	});
	const archivePath = path.join(distributionDirectory, `${prepared.application.id}-${prepared.application.metadata.version}.zip`);
	const archive = await createChromeArchive({ sourceDirectory: prepared.output, archivePath, tool: archiveTool, runCommand: archiveRun });
	return { ...prepared, distributionDirectory, archivePath: archive.archivePath, archiveBytes: archive.bytes };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		const result = await buildChromeDistribution();
		console.log(JSON.stringify({
			buildDirectory: result.output,
			archivePath: result.archivePath,
			archiveBytes: result.archiveBytes,
			stagedFiles: result.files,
			stagedBytes: result.bytes
		}));
	} catch (error) {
		console.error(`Chrome distribution build failed: ${error.message}`);
		process.exitCode = 1;
	}
}
