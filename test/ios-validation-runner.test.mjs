import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const runner = path.join(root, 'scripts/ios/validate-native.sh');

function mockedAppleHost(t, options = {}) {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'apps-ios-runner-test-'));
	const bin = path.join(directory, 'bin');
	const work = path.join(directory, 'work');
	fs.mkdirSync(bin);
	fs.mkdirSync(work);
	fs.writeFileSync(path.join(bin, 'uname'), '#!/bin/sh\necho Darwin\n', { mode: 0o755 });
	fs.writeFileSync(path.join(bin, 'xcrun'), `#!/usr/bin/env bash
set -eu
printf '%s\\n' "$*" >> "$IOS_VALIDATE_MOCK_LOG"
if [[ "\${1:-}" == --sdk && "\${3:-}" == swiftc && "\${4:-}" == --version ]]; then
	printf 'Apple Swift version %s (mock)\\n' "\${IOS_VALIDATE_MOCK_SWIFT_VERSION:-6.4.4}"
	exit 0
fi
if [[ -n "\${IOS_VALIDATE_MOCK_FAIL_COMPILE:-}" && "$*" == *"$IOS_VALIDATE_MOCK_FAIL_COMPILE"* ]]; then
	echo "mock compiler failure: $IOS_VALIDATE_MOCK_FAIL_COMPILE" >&2
	exit 31
fi
output=
previous=
for argument in "$@"; do
	if [[ "$previous" == -o ]]; then output="$argument"; fi
	previous="$argument"
done
[[ -n "$output" ]] || { echo 'mock xcrun expected -o output' >&2; exit 32; }
mkdir -p "$(dirname "$output")"
if [[ "$output" == *.o ]]; then
	echo 'mock object' > "$output"
else
	name="$(basename "$output")"
	{
		printf '#!/usr/bin/env bash\\n'
		printf 'echo "mock fixture executed: %s"\\n' "$name"
		printf '[[ "\${IOS_VALIDATE_MOCK_FAIL_EXEC:-}" != "%s" ]] || exit 33\\n' "$name"
	} > "$output"
	chmod +x "$output"
fi
`, { mode: 0o755 });
	const log = path.join(directory, 'xcrun.log');
	t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
	return {
		directory,
		work,
		log,
		env: {
			...process.env,
			PATH: `${bin}${path.delimiter}${process.env.PATH}`,
			TMPDIR: work,
			IOS_VALIDATE_MOCK_LOG: log,
			...options
		}
	};
}

function run(mode, env) {
	return spawnSync('bash', [runner, ...(mode ? [mode] : [])], {
		cwd: root,
		env,
		encoding: 'utf8'
	});
}

test('package registers the unified iOS validation command', () => {
	const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
	assert.equal(packageJson.scripts['apps:ios:validate'], 'bash scripts/ios/validate-native.sh');
});

test('Linux reports the Apple toolchain requirement without invoking xcrun', { skip: process.platform === 'darwin' }, () => {
	const result = run();
	assert.equal(result.status, 2);
	assert.match(result.stderr, /requires macOS and Xcode command-line tools/);
});

for (const [mode, expectedFlag] of [
	['swift5', '-swift-version 5'],
	['strict5', '-strict-concurrency=complete'],
	['swift6', '-swift-version 6'],
	['optimized5', '-O']
]) {
	test(`${mode} compiles and executes all five fixtures`, (t) => {
		const mock = mockedAppleHost(t);
		const result = run(mode, mock.env);
		assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
		assert.match(result.stdout, /Apple-native validation passed: 5\/5 fixtures/);
		const commands = fs.readFileSync(mock.log, 'utf8');
		assert.match(commands, new RegExp(expectedFlag.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')));
		assert.match(commands, /NativeInvocationAdapter\.m/);
		assert.match(commands, /NativeEvaluatorValidation\.swift/);
		assert.match(commands, /NativeAuthorizationValidation\.swift/);
		assert.match(commands, /NativeRequestsValidation\.swift/);
		assert.match(commands, /NativeInvocationEvaluatorValidation\.swift/);
		assert.deepEqual(fs.readdirSync(mock.work), [], 'fixture artifacts are removed after success');
	});
}

test('requested Swift 6 mode fails clearly when only Swift 5 is installed', (t) => {
	const mock = mockedAppleHost(t, { IOS_VALIDATE_MOCK_SWIFT_VERSION: '5.9.2' });
	const result = run('swift6', mock.env);
	assert.equal(result.status, 2);
	assert.match(result.stderr, /Swift 6 validation was requested/);
	assert.match(fs.readFileSync(mock.log, 'utf8'), /swiftc --version/);
	assert.doesNotMatch(fs.readFileSync(mock.log, 'utf8'), /NativeEvaluate\.swift/);
	assert.deepEqual(fs.readdirSync(mock.work), []);
});

test('compiler failure is reported, propagated, and cleans temporary files', (t) => {
	const mock = mockedAppleHost(t, { IOS_VALIDATE_MOCK_FAIL_COMPILE: 'NativeEvaluatorValidation.swift' });
	const result = run('swift5', mock.env);
	assert.equal(result.status, 31);
	assert.match(result.stdout, /Compile Swift evaluator fixture/);
	assert.match(result.stderr, /mock compiler failure/);
	assert.deepEqual(fs.readdirSync(mock.work), [], 'fixture artifacts are removed after failure');
});

test('fixture execution failure is reported and propagated', (t) => {
	const mock = mockedAppleHost(t, { IOS_VALIDATE_MOCK_FAIL_EXEC: 'evaluator-validation' });
	const result = run('swift5', mock.env);
	assert.equal(result.status, 33);
	assert.match(result.stdout, /Run Swift evaluator fixture/);
	assert.match(result.stderr, /FAILED running Swift evaluator fixture/);
	assert.deepEqual(fs.readdirSync(mock.work), [], 'fixture artifacts are removed after failure');
});
