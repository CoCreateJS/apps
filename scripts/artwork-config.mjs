import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveConfigPath } from './config-path.mjs';

async function readConfiguration(configPath) {
    if (path.extname(configPath).toLowerCase() === '.json') return JSON.parse(await readFile(configPath, 'utf8'));
    const modulePayload = await import(pathToFileURL(configPath).href);
    if (modulePayload.default !== undefined) return modulePayload.default;
    if (modulePayload.config !== undefined && typeof modulePayload.config === 'object') return modulePayload.config;
    return modulePayload;
}

export async function loadArtworkConfig(configPath, { cwd = process.env.INIT_CWD || process.cwd() } = {}) {
    const selectedConfigPath = resolveConfigPath(configPath, {
        cwd,
        configName: 'CoCreate.icons.js',
        environmentVariable: null,
        fallbackPath: null,
        label: 'Artwork configuration'
    });
    let config;
    try {
        config = await readConfiguration(selectedConfigPath);
    } catch (error) {
        throw new Error(`Could not load artwork configuration ${selectedConfigPath}: ${error.message}`, { cause: error });
    }
    if (!config || typeof config !== 'object' || Array.isArray(config) || !Object.keys(config).length) {
        throw new Error(`Artwork configuration must export a nonempty object: ${selectedConfigPath}`);
    }
    const configDirectory = path.dirname(selectedConfigPath);
    return {
        config,
        configPath: selectedConfigPath,
        configDirectory,
        sourcePath: typeof config.source === 'string' && config.source.trim()
            ? path.resolve(configDirectory, config.source)
            : undefined,
        outputDirectory: typeof config.output === 'string' && config.output.trim()
            ? path.resolve(configDirectory, config.output)
            : undefined
    };
}
