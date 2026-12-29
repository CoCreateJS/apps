import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveManifestResource, resolveWebAsset } from '../web-manifest.mjs';

const foreground = {
	src: '/assets/images/icons/432x432-foreground.png',
	sizes: '432x432',
	type: 'image/png'
};
const adaptiveIcon = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background" />
    <foreground android:drawable="@drawable/ic_launcher_foreground" />
</adaptive-icon>
`;

function validBackgroundColor(value) {
	return typeof value === 'string' && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value.trim())
		? value.trim().toLowerCase()
		: undefined;
}

export async function prepareAndroidLauncherArtwork(webRoot, outputDir) {
	let app;
	try {
		app = JSON.parse(await fs.readFile(path.join(webRoot, 'app.json'), 'utf8'));
	} catch (error) {
		throw new Error(`Android launcher artwork requires a readable prepared app.json: ${error.message}`);
	}

	const resolvedForeground = await resolveManifestResource(webRoot, 'app.json', foreground, {
		required: true,
		type: 'image/png',
		dimensions: { width: 432, height: 432 }
	});

	if (typeof app?.webManifest !== 'string' || !app.webManifest.trim()) {
		throw new Error('Android adaptive launcher artwork requires a web manifest with an opaque background_color in #RGB or #RRGGBB form.');
	}

	let manifest;
	try {
		const manifestPath = await resolveWebAsset(webRoot, 'app.json', app.webManifest);
		manifest = JSON.parse(await fs.readFile(path.join(webRoot, manifestPath), 'utf8'));
	} catch (error) {
		throw new Error(`Android launcher background validation could not read the prepared web manifest: ${error.message}`);
	}
	const backgroundColor = validBackgroundColor(manifest?.background_color);
	if (!backgroundColor) {
		throw new Error('Android adaptive launcher artwork requires web manifest background_color in opaque #RGB or #RRGGBB form.');
	}

	const foregroundDir = path.join(outputDir, 'drawable-xxxhdpi');
	const iconDir = path.join(outputDir, 'mipmap-anydpi-v26');
	const valuesDir = path.join(outputDir, 'values');
	await Promise.all([foregroundDir, iconDir, valuesDir].map(directory => fs.mkdir(directory, { recursive: true })));
	const foregroundPath = path.join(foregroundDir, 'ic_launcher_foreground.png');
	await fs.copyFile(path.join(webRoot, resolvedForeground.path), foregroundPath);
	await fs.writeFile(path.join(iconDir, 'ic_launcher.xml'), adaptiveIcon);
	await fs.writeFile(path.join(valuesDir, 'launcher_colors.xml'),
		`<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${backgroundColor}</color>\n</resources>\n`);
	return { foregroundPath, iconPath: path.join(iconDir, 'ic_launcher.xml'), backgroundColor };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		if (process.argv.length !== 4) throw new Error('Usage: prepare-launcher-artwork.mjs <prepared-web-directory> <generated-resource-directory>');
		await prepareAndroidLauncherArtwork(process.argv[2], process.argv[3]);
	} catch (error) {
		console.error(`Android launcher artwork preparation failed: ${error.message}`);
		process.exitCode = 1;
	}
}
