import { loadAppPackageMetadata, resolveAppVersion } from './config-path.mjs';

export function optionalText(value, name) {
	if (value === undefined) return undefined;
	if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f\u007f]/.test(value))
		throw new Error(`App ${name} must be a nonempty string.`);
	return value.trim();
}

export function packageAuthorName(author) {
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

export function resolveApplicationMetadata(config, configPath, webManifest) {
	const manifestName = webManifest?.manifest?.name;
	const manifestDescription = webManifest?.manifest?.description;
	const needsPackageMetadata = config.version === undefined ||
		(config.name === undefined && manifestName === undefined) ||
		(config.description === undefined && manifestDescription === undefined) ||
		config.publisherDisplayName === undefined;
	const packageMetadata = needsPackageMetadata
		? loadAppPackageMetadata(configPath, { required: config.version === undefined })
		: undefined;
	const name = config.name === undefined ? manifestName ?? packageMetadata?.name : config.name;
	if (typeof name !== 'string' || !name.trim())
		throw new Error('App configuration requires a nonblank name in apps.name or the local web manifest name.');
	const version = resolveAppVersion(config, configPath, packageMetadata);
	const description = optionalText(config.description, 'description')
		?? optionalText(manifestDescription, 'web manifest description')
		?? optionalText(packageMetadata?.description, 'package description')
		?? name;
	return { name, version, description, packageMetadata };
}
