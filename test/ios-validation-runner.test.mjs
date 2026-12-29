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
		printf 'echo "fixture args: $*" >> "$IOS_VALIDATE_MOCK_LOG"\\n'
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

test('Linux without remote settings reports the Apple toolchain requirement without invoking xcrun', { skip: process.platform === 'darwin' }, () => {
	const result = run();
	assert.equal(result.status, 2);
	assert.match(result.stderr, /requires macOS or both COCREATE_IOS_SSH_HOST and COCREATE_IOS_REMOTE_DIR/);
});

test('incomplete remote configuration fails clearly', { skip: process.platform === 'darwin' }, () => {
	const result = run('swift5', { ...process.env, COCREATE_IOS_SSH_HOST: 'mac.example', COCREATE_IOS_REMOTE_DIR: '' });
	assert.equal(result.status, 2);
	assert.match(result.stderr, /requires both COCREATE_IOS_SSH_HOST and COCREATE_IOS_REMOTE_DIR/);
});

test('unsupported mode fails before host selection', () => {
	const result = run('swift7', process.env);
	assert.equal(result.status, 2);
	assert.match(result.stderr, /Unknown validation mode 'swift7'/);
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
		assert.match(commands, /test\/native-ast-conformance\.json/);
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

function mockedRemoteHost(t, options = {}) {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'apps-ios-remote-validation-test-'));
	const bin = path.join(directory, 'bin');
	fs.mkdirSync(bin);
	const log = path.join(directory, 'ssh.log');
	const input = path.join(directory, 'ssh-input');
	fs.writeFileSync(path.join(bin, 'git'), `#!/usr/bin/env bash
case "$*" in
  *'rev-parse HEAD'*) printf '%s\\n' "\${IOS_VALIDATE_LOCAL_REVISION:-${'a'.repeat(40)}}" ;;
  *'status --porcelain'*) printf '%s' "\${IOS_VALIDATE_LOCAL_STATUS:-}" ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 });
	fs.writeFileSync(path.join(bin, 'ssh'), `#!/usr/bin/env bash
printf '%s\\n' "$1" "$2" > "$IOS_VALIDATE_SSH_LOG"
cat > "$IOS_VALIDATE_SSH_INPUT"
printf 'remote fixture stdout\\n'
printf 'remote fixture stderr\\n' >&2
exit "\${IOS_VALIDATE_SSH_EXIT:-0}"
`, { mode: 0o755 });
	t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
	return {
		directory,
		log,
		input,
		env: {
			...process.env,
			PATH: `${bin}${path.delimiter}${process.env.PATH}`,
			IOS_VALIDATE_SSH_LOG: log,
			IOS_VALIDATE_SSH_INPUT: input,
			COCREATE_IOS_SSH_HOST: 'mac-fixture',
			COCREATE_IOS_REMOTE_DIR: path.join(directory, 'remote checkout with spaces'),
			...options
		}
	};
}

for (const mode of ['swift5', 'strict5', 'swift6', 'optimized5']) {
	test(`remote validation forwards ${mode} and the safe spaced checkout path`, { skip: process.platform === 'darwin' }, (t) => {
		const mock = mockedRemoteHost(t);
		const result = run(mode, mock.env);
		assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
		assert.match(result.stdout, /remote fixture stdout/);
		assert.match(result.stderr, /remote fixture stderr/);
		const [host, command] = fs.readFileSync(mock.log, 'utf8').trim().split('\n');
		assert.equal(host, 'mac-fixture');
		assert.match(command, /bash -s --/);
		assert.match(command, /remote\\ checkout\\ with\\ spaces/);
		assert.ok(command.endsWith(` ${mode}`));
		assert.equal(fs.readFileSync(mock.input, 'utf8'), fs.readFileSync(path.join(root, 'scripts/ios/validate-remote.sh'), 'utf8'));
	});
}

test('remote validation preserves the SSH failure status and both output streams', { skip: process.platform === 'darwin' }, (t) => {
	const mock = mockedRemoteHost(t, { IOS_VALIDATE_SSH_EXIT: '43' });
	const result = run('swift5', mock.env);
	assert.equal(result.status, 43);
	assert.match(result.stdout, /remote fixture stdout/);
	assert.match(result.stderr, /remote fixture stderr/);
});

test('remote validation script rejects missing, mismatched, and dirty checkouts', (t) => {
	const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'apps-ios-remote-script-test-'));
	const bin = path.join(directory, 'bin');
	const remote = path.join(directory, 'remote checkout with spaces');
	fs.mkdirSync(bin);
	fs.mkdirSync(path.join(remote, 'scripts/ios'), { recursive: true });
	fs.mkdirSync(path.join(remote, 'src/native/ios/App'), { recursive: true });
	fs.mkdirSync(path.join(remote, 'test/ios-native-evaluator'), { recursive: true });
	fs.mkdirSync(path.join(remote, 'test'), { recursive: true });
	fs.mkdirSync(path.join(remote, 'test/ios-native-authorization'), { recursive: true });
	fs.mkdirSync(path.join(remote, 'test/ios-native-requests'), { recursive: true });
	fs.mkdirSync(path.join(remote, 'test/ios-native-invocation'), { recursive: true });
	fs.mkdirSync(path.join(remote, '.git'));
	const files = [
		'scripts/ios/validate-native.sh', 'scripts/ios/validate-remote.sh',
		'src/native/ios/App/NativeAST.swift', 'src/native/ios/App/NativeAuthorization.swift',
		'src/native/ios/App/NativeResponse.swift', 'src/native/ios/App/NativeRequests.swift',
		'src/native/ios/App/NativeEvaluate.swift', 'src/native/ios/App/NativeInvocationAdapter.m',
		'src/native/ios/App/NativeInvocationBridgingHeader.h',
		'test/ios-native-evaluator/NativeEvaluatorValidation.swift',
		'test/native-ast-conformance.json',
		'test/ios-native-authorization/NativeAuthorizationValidation.swift',
		'test/ios-native-requests/NativeRequestsValidation.swift',
		'test/ios-native-invocation/NativeInvocationValidation.m',
		'test/ios-native-invocation/NativeInvocationEvaluatorValidation.swift'
	];
	for (const relativePath of files) fs.writeFileSync(path.join(remote, relativePath), 'fixture');
	fs.writeFileSync(path.join(remote, 'scripts/ios/validate-native.sh'), '#!/bin/sh\nprintf "remote fixtures mode=%s\\n" "$1"\n');
	fs.writeFileSync(path.join(bin, 'git'), `#!/usr/bin/env bash
case "$*" in
  *'rev-parse HEAD'*) printf '%s\\n' "\${IOS_VALIDATE_REMOTE_REVISION:-${'b'.repeat(40)}}" ;;
  *'status --porcelain'*) printf '%s' "\${IOS_VALIDATE_REMOTE_STATUS:-}" ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 });
	fs.writeFileSync(path.join(bin, 'uname'), '#!/bin/sh\necho Darwin\n', { mode: 0o755 });
	fs.writeFileSync(path.join(bin, 'xcrun'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
	t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
	const validateRemote = (repo, options = {}) => spawnSync('bash', [path.join(root, 'scripts/ios/validate-remote.sh'), repo, 'b'.repeat(40), 'strict5'], {
		cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, ...options }
	});
	const missing = validateRemote(path.join(directory, 'missing'));
	assert.equal(missing.status, 1);
	assert.match(missing.stderr, /checkout does not exist/);
	const mismatch = validateRemote(remote, { IOS_VALIDATE_REMOTE_REVISION: 'c'.repeat(40) });
	assert.equal(mismatch.status, 1);
	assert.match(mismatch.stderr, /revision mismatch/);
	const dirty = validateRemote(remote, { IOS_VALIDATE_REMOTE_STATUS: ' M src/native/ios/App/NativeEvaluate.swift' });
	assert.equal(dirty.status, 1);
	assert.match(dirty.stderr, /has tracked or untracked changes/);
	fs.rmSync(path.join(remote, 'test/ios-native-invocation/NativeInvocationEvaluatorValidation.swift'));
	const missingFixture = validateRemote(remote);
	assert.equal(missingFixture.status, 1);
	assert.match(missingFixture.stderr, /missing required validation input/);
	fs.writeFileSync(path.join(remote, 'test/ios-native-invocation/NativeInvocationEvaluatorValidation.swift'), 'fixture');
	fs.rmSync(path.join(bin, 'xcrun'));
	const missingXcrun = validateRemote(remote);
	assert.equal(missingXcrun.status, 2);
	assert.match(missingXcrun.stderr, /requires xcrun/);
	fs.writeFileSync(path.join(bin, 'xcrun'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
	const clean = validateRemote(remote);
	assert.equal(clean.status, 0, clean.stderr);
	assert.match(clean.stdout, /remote fixtures mode=strict5/);
});
