import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export async function createAssetCatalog(catalogPath) {
	const iconSet = path.join(catalogPath, 'AppIcon.appiconset');
	await fs.rm(catalogPath, { recursive: true, force: true });
	await fs.mkdir(iconSet, { recursive: true });
	await fs.writeFile(path.join(iconSet, 'Contents.json'), JSON.stringify({
		images: [{ filename: 'AppIcon.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
		info: { author: 'xcode', version: 1 }
	}, null, 2) + '\n');
	return path.join(iconSet, 'AppIcon.png');
}

async function prepareIcon(settingsPath) {
	const settings = JSON.parse(await fs.readFile(settingsPath, 'utf8'));
	const output = await createAssetCatalog(settings.COCREATE_IOS_ASSET_CATALOG);
	const swift = path.join(root, 'scripts/ios/generate-app-icon.swift');
	const result = spawnSync('swift', [swift, settings.COCREATE_IOS_ICON_SOURCE || '', output, settings.APP_DISPLAY_NAME], { stdio: 'inherit' });
	if (result.error) throw new Error(`Unable to generate the iOS AppIcon.png with Swift/AppKit: ${result.error.message}`);
	if (result.status !== 0) throw new Error(`Swift/AppKit iOS icon generation failed with status ${result.status}.`);
	return settings.COCREATE_IOS_ASSET_CATALOG;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		if (!process.argv[2]) throw new Error('Usage: prepare-icon.mjs <iOS build metadata.json>');
		console.log(await prepareIcon(process.argv[2]));
	} catch (error) {
		console.error(`iOS icon preparation failed: ${error.message}`);
		process.exitCode = 1;
	}
}

export { prepareIcon };
