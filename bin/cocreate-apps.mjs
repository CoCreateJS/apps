#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const usage = `Usage:
  cocreate-apps prepare [--config <path>] [--output <path>]
  cocreate-apps generate icons [<config-path> | --config <path>]
  cocreate-apps build <android|windows|ios|chrome> [options]
  cocreate-apps doctor [android|windows|ios|chrome] [--config <path>]
  cocreate-apps --help`;

function findNpmCli() {
	if (process.env.npm_execpath) return process.env.npm_execpath;
	const command = process.platform === 'win32' ? 'where.exe' : 'which';
	const lookup = spawnSync(command, ['npm'], { encoding: 'utf8' });
	if (lookup.status === 0) {
		for (const found of lookup.stdout.split(/\r?\n/).filter(Boolean)) {
			const resolved = path.resolve(found.trim());
			const candidates = [resolved];
			try { candidates.push(fs.realpathSync(resolved)); } catch {}
			const directory = path.dirname(resolved);
			candidates.push(path.join(directory, 'node_modules/npm/bin/npm-cli.js'));
			for (const candidate of candidates) {
				if (candidate.endsWith('.js') && fs.existsSync(candidate)) return candidate;
			}
		}
	}
	throw new Error('npm is required for Apps platform dispatch; run this command from an npm script or install npm on PATH.');
}

function run(script, args, env = process.env) {
	const result = spawnSync(process.execPath, [path.join(packageRoot, 'scripts', script), ...args], {
		cwd: process.cwd(),
		env,
		stdio: 'inherit'
	});
	if (result.error) {
		console.error(result.error.message);
		process.exitCode = 1;
	} else if (result.signal) {
		process.kill(process.pid, result.signal);
	} else {
		process.exitCode = result.status ?? 1;
	}
}

const [command, ...args] = process.argv.slice(2);
if (!command || command === '--help' || command === '-h') {
	console.log(usage);
} else if (command === 'prepare') {
	run('prepare.mjs', args);
} else if (command === 'generate') {
	if (!args.length) {
		console.error(`Missing generation target. Expected "icons".\n${usage}`);
		process.exitCode = 2;
	} else if (args[0] !== 'icons') {
		console.error(`Unsupported generation target: ${args[0]}. Expected "icons".\n${usage}`);
		process.exitCode = 2;
	} else {
		const configArgs = args.slice(1);
		let configPath;
		if (configArgs.length === 1 && configArgs[0] === '--config') {
			console.error('Missing configuration path after --config.');
			process.exitCode = 2;
		} else if (configArgs[0] === '--config' && configArgs.length === 2 && configArgs[1]) {
			configPath = configArgs[1];
		} else if (configArgs.length === 0) {
			configPath = undefined;
		} else if (configArgs.length === 1 && !configArgs[0].startsWith('-')) {
			configPath = configArgs[0];
		} else {
			console.error(`Invalid generate icons arguments. Use an optional config path or --config <path>.\n${usage}`);
			process.exitCode = 2;
		}
		if (process.exitCode === undefined) run('generate-assets.mjs', configPath === undefined ? [] : [configPath]);
	}
} else if (command === 'build' || command === 'doctor') {
	try {
		const npmExecPath = findNpmCli();
		run('platform.mjs', [command, ...args], { ...process.env, npm_execpath: npmExecPath });
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
} else {
	console.error(`Unknown command: ${command}\n${usage}`);
	process.exitCode = 2;
}
