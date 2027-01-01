import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
const javac = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'javac') : 'javac';

test('Android native launch URL builder preserves path, query, and fragment components', t => {
	if (spawnSync(javac, ['-version'], { encoding: 'utf8' }).error || spawnSync(java, ['-version'], { encoding: 'utf8' }).error) {
		t.skip('JDK 17 or newer is unavailable.');
		return;
	}
	const output = fs.mkdtempSync(path.join(os.tmpdir(), 'apps-android-launch-url-'));
	t.after(() => fs.rmSync(output, { recursive: true, force: true }));
	const helper = path.join(root, 'src/native/android/app/src/main/java/com/cocreate/apps/AppEntryUrl.java');
	const fixture = path.join(root, 'test/android-launch-url/AppEntryUrlValidation.java');
	const compilation = spawnSync(javac, ['--release', '17', '-d', output, helper, fixture], { encoding: 'utf8' });
	assert.equal(compilation.status, 0, compilation.stderr || compilation.stdout);
	const execution = spawnSync(java, ['-cp', output, 'com.cocreate.apps.AppEntryUrlValidation'], { encoding: 'utf8' });
	assert.equal(execution.status, 0, execution.stderr || execution.stdout);
	assert.match(execution.stdout, /Android AppEntryUrl validation passed/);
});
