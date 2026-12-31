#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { lstat, mkdtemp, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, delimiter, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { loadArtworkConfig } from './artwork-config.mjs';

const started = performance.now();
const configArgument = process.argv[2];
const { config, sourcePath, outputDirectory } = await loadArtworkConfig(configArgument);
if (typeof config.source !== 'string' || !config.source.trim()) throw new Error('Configuration requires a master artwork source path');
if (typeof config.output !== 'string' || !config.output.trim()) throw new Error('Configuration requires an output directory');
if (!Array.isArray(config.icons) || !config.icons.length) throw new Error('Configuration requires a non-empty icons array');
await readFile(sourcePath).catch(() => { throw new Error(`Master artwork not found: ${sourcePath}`); });
const outputPaths = new Set();
const assets = config.icons.map((icon, index) => {
    if (!icon || typeof icon.src !== 'string' || !icon.src.trim()) throw new Error(`Icon ${index + 1}: src destination is required`);
    if (typeof icon.type !== 'string' || icon.type.toLowerCase() !== 'image/png') {
        throw new Error(`Icon ${icon.src}: unsupported output type ${JSON.stringify(icon.type)}; only image/png is supported`);
    }
    if (typeof icon.sizes !== 'string') throw new Error(`Icon ${icon.src}: sizes must declare one WIDTHxHEIGHT value`);
    const match = /^(\d+)x(\d+)$/.exec(icon.sizes.trim());
    if (!match) throw new Error(`Icon ${icon.src}: unsupported sizes ${JSON.stringify(icon.sizes)}; expected one WIDTHxHEIGHT value`);
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (!Number.isSafeInteger(width) || width < 1 || width > 16384 || !Number.isSafeInteger(height) || height < 1 || height > 16384) {
        throw new Error(`Icon ${icon.src}: dimensions must be integers from 1 to 16384`);
    }
    const purpose = icon.purpose ?? 'any';
    const validPurposes = new Set(['any', 'maskable', 'monochrome']);
    if (typeof purpose !== 'string' || !purpose.trim() || purpose.trim().split(/\s+/).some(value => !validPurposes.has(value))) {
        throw new Error(`Icon ${icon.src}: unsupported manifest purpose ${JSON.stringify(purpose)}`);
    }
    const safeCircleDiameter = resolveSafeArea(icon, width, height, purpose.trim());
    if (Object.hasOwn(icon, 'background') && (typeof icon.background !== 'string' || !icon.background.trim())) {
        throw new Error(`Icon ${icon.src}: invalid background ${JSON.stringify(icon.background)}; expected a valid CSS color`);
    }
    const filename = resolve(outputDirectory, icon.src);
    if (!isWithinDirectory(outputDirectory, filename)) throw new Error(`Icon ${icon.src}: output escapes configured directory`);
    if (outputPaths.has(filename)) throw new Error(`Icon ${icon.src}: duplicate output destination ${filename}`);
    outputPaths.add(filename);
    return { ...icon, filename, width, height, purpose: purpose.trim(), safeCircleDiameter };
});

const canvasPath = resolve(process.env.COCREATE_CANVAS_PATH || join(import.meta.dirname, '../../canvas/dist/CoCreate-canvas.min.js'));
await readFile(canvasPath).catch(() => { throw new Error(`CoCreate Canvas browser build not found: ${canvasPath}. Set COCREATE_CANVAS_PATH to CoCreate-canvas.min.js.`); });
let executable = process.env.CHROMIUM_PATH || process.env.CHROME_PATH;
if (executable) {
    const probe = spawnSync(executable, ['--version'], { encoding: 'utf8', timeout: 2000 });
    if (probe.error || probe.status !== 0) throw new Error(`Chromium executable failed its version check: ${executable}${probe.error ? ': ' + probe.error.message : ' (exit ' + probe.status + ')'}`);
}
if (!executable) {
    for (const candidate of ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable']) {
        const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8', timeout: 2000 });
        if (!probe.error && probe.status === 0) { executable = candidate; break; }
    }
}
if (!executable) throw new Error('Chromium unavailable. Set CHROMIUM_PATH to an installed Chromium executable.');
let sandboxArguments = [];
if (process.platform === 'linux') {
    const appArmorUserNamespaces = await readFile('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8').catch(() => '0');
    let browserFile = executable;
    if (!isAbsolute(browserFile) && !browserFile.includes(sep)) {
        for (const directory of (process.env.PATH || '').split(delimiter)) {
            const candidate = join(directory, browserFile);
            try { await stat(candidate); browserFile = candidate; break; } catch {}
        }
    }
    browserFile = await realpath(browserFile).catch(() => browserFile);
    const sandboxHelpers = [process.env.CHROME_DEVEL_SANDBOX, join(dirname(browserFile), 'chrome_sandbox'), join(dirname(browserFile), 'chrome-sandbox')].filter(Boolean);
    let usableSetuidSandbox = false;
    for (const helper of sandboxHelpers) {
        try {
            const info = await stat(helper);
            if (info.uid === 0 && info.mode & 0o4000) { usableSetuidSandbox = true; break; }
        } catch {}
    }
    const runningAsRoot = process.getuid?.() === 0;
    const restrictedUserNamespaces = appArmorUserNamespaces.trim() === '1' && !usableSetuidSandbox;
    if (runningAsRoot || restrictedUserNamespaces) {
        const reason = runningAsRoot
            ? 'the generator is running as root'
            : 'unprivileged user namespaces are restricted and no usable setuid sandbox helper is available';
        if (process.env.COCREATE_CHROMIUM_NO_SANDBOX !== '1') {
            throw new Error(`Chromium sandboxing is unavailable because ${reason}. Unsandboxed execution requires explicit authorization. Set COCREATE_CHROMIUM_NO_SANDBOX=1 to authorize this fallback; disabling the sandbox reduces browser process isolation.`);
        }
        sandboxArguments = ['--no-sandbox'];
        process.stderr.write(`WARNING: Chromium sandboxing is unavailable because ${reason}; explicit authorization was provided. Launching with --no-sandbox reduces browser process isolation.\n`);
    }
}

const BROWSER_STARTUP_TIMEOUT = 10000;
const DEBUG_HTTP_TIMEOUT = 2500;
const DEBUG_TARGET_TIMEOUT = 5000;
const WEBSOCKET_TIMEOUT = 5000;
const CDP_REQUEST_TIMEOUT = 25000;
const PAGE_LOAD_TIMEOUT = 15000;
const CANVAS_READY_TIMEOUT = 20000;
const PNG_EXPORT_TIMEOUT = 15000;
const ASSET_EVALUATION_TIMEOUT = CANVAS_READY_TIMEOUT * 2 + PNG_EXPORT_TIMEOUT * 2 + 5000;
const BROWSER_SHUTDOWN_TIMEOUT = 2500;
const SERVER_SHUTDOWN_TIMEOUT = 3000;

function withTimeout(promise, milliseconds, message) {
    return new Promise((resolvePromise, rejectPromise) => {
        const timer = setTimeout(() => rejectPromise(new Error(message)), milliseconds);
        Promise.resolve(promise).then(value => { clearTimeout(timer); resolvePromise(value); }, error => { clearTimeout(timer); rejectPromise(error); });
    });
}
const pause = milliseconds => new Promise(resolvePause => setTimeout(resolvePause, milliseconds));
function fitImageWithinBounds(width, height, imageWidth, imageHeight, safeCircleDiameter) {
    const boundWidth = safeCircleDiameter === undefined ? width : safeCircleDiameter / Math.sqrt(2);
    const boundHeight = safeCircleDiameter === undefined ? height : safeCircleDiameter / Math.sqrt(2);
    const scale = Math.min(boundWidth / imageWidth, boundHeight / imageHeight);
    const fittedWidth = imageWidth * scale;
    const fittedHeight = imageHeight * scale;
    return { width: fittedWidth, height: fittedHeight, x: (width - fittedWidth) / 2, y: (height - fittedHeight) / 2 };
}
function isWithinDirectory(directory, candidate) {
    const pathFromDirectory = relative(directory, candidate);
    return pathFromDirectory === '' || (pathFromDirectory !== '..' && !pathFromDirectory.startsWith('..' + sep) && !isAbsolute(pathFromDirectory));
}
async function ensureDestinationDirectory(outputDirectory, realOutputDirectory, destinationDirectory, iconSrc) {
    const relativeDirectory = relative(outputDirectory, destinationDirectory);
    let currentDirectory = outputDirectory;
    for (const component of relativeDirectory.split(sep).filter(Boolean)) {
        currentDirectory = join(currentDirectory, component);
        let info;
        try {
            info = await lstat(currentDirectory);
        } catch (error) {
            if (error.code !== 'ENOENT') throw new Error(`Icon ${iconSrc}: cannot inspect output directory ${currentDirectory}: ${error.message}`, { cause: error });
            try { await mkdir(currentDirectory); }
            catch (mkdirError) {
                if (mkdirError.code !== 'EEXIST') throw new Error(`Icon ${iconSrc}: cannot create output directory ${currentDirectory}: ${mkdirError.message}`, { cause: mkdirError });
            }
            try { info = await lstat(currentDirectory); }
            catch (inspectError) { throw new Error(`Icon ${iconSrc}: cannot inspect output directory ${currentDirectory}: ${inspectError.message}`, { cause: inspectError }); }
        }
        if (!info.isDirectory() && !info.isSymbolicLink()) {
            throw new Error(`Icon ${iconSrc}: output path component is not a directory: ${currentDirectory}`);
        }
        let realDirectory;
        try { realDirectory = await realpath(currentDirectory); }
        catch (error) { throw new Error(`Icon ${iconSrc}: cannot resolve output directory ${currentDirectory}: ${error.message}`, { cause: error }); }
        if (!isWithinDirectory(realOutputDirectory, realDirectory)) {
            throw new Error(`Icon ${iconSrc}: output directory resolves outside configured directory: ${currentDirectory}`);
        }
        const resolvedInfo = await stat(currentDirectory).catch(error => {
            throw new Error(`Icon ${iconSrc}: output path component is not an accessible directory: ${currentDirectory}: ${error.message}`, { cause: error });
        });
        if (!resolvedInfo.isDirectory()) throw new Error(`Icon ${iconSrc}: output path component is not a directory: ${currentDirectory}`);
    }
}
function resolveSafeArea(icon, width, height, purpose) {
    const shortestSide = Math.min(width, height);
    const maskable = purpose.split(/\s+/).includes('maskable');
    if (!Object.hasOwn(icon, 'safeArea')) return maskable ? shortestSide * 0.8 : undefined;
    const invalid = detail => { throw new Error(`Icon ${icon.src}: invalid safeArea ${JSON.stringify(icon.safeArea)}; ${detail}`); };
    if (typeof icon.safeArea !== 'string' || !icon.safeArea.trim()) invalid('expected a positive diameter such as "264px" or "80%"');
    const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(px|%)$/.exec(icon.safeArea.trim());
    if (!match) invalid('expected a positive diameter with px or % units');
    const value = Number(match[1]);
    if (!Number.isFinite(value)) invalid('diameter must be finite');
    if (value <= 0) invalid('diameter must be greater than zero');
    if (match[2] === '%' && value > 100) invalid('percentage diameter cannot exceed 100%');
    const diameter = match[2] === '%' ? shortestSide * value / 100 : value;
    if (!Number.isFinite(diameter) || diameter > shortestSide) invalid(`diameter cannot exceed the destination's shortest side (${shortestSide}px)`);
    const maximumMaskableDiameter = shortestSide * 0.8;
    if (maskable && diameter > maximumMaskableDiameter) invalid(`maskable diameter cannot exceed ${maximumMaskableDiameter}px (80% of the shortest side)`);
    return diameter;
}

const profile = await mkdtemp(join(tmpdir(), 'cocreate-assets-'));
const assetsByToken = new Map([['0', sourcePath]]);
let browser;
let browserError;
let browserExit;
let browserDiagnostics = '';
let server;
let socket;
let connectionFailure;
let messageId = 0;
let eventSequence = 0;
const pending = new Map();
const eventHistory = [];
const eventWaiters = new Set();
const timings = [];
const html = `<!doctype html><meta charset="utf-8"><script src="/canvas.js"></script><script>window.__fitImageWithinBounds=(${fitImageWithinBounds.toString()})</script><canvas></canvas><script>window.__imageFailures=[];const NativeImage=window.Image;window.Image=function(...args){const image=new NativeImage(...args);image.addEventListener("error",()=>window.__imageFailures.push(image.currentSrc||image.src));return image};window.Image.prototype=NativeImage.prototype;</script>`;

function failConnection(error) {
    if (connectionFailure) return;
    connectionFailure = error;
    for (const task of pending.values()) { clearTimeout(task.timer); task.reject(error); }
    pending.clear();
    for (const waiter of eventWaiters) { clearTimeout(waiter.timer); waiter.reject(error); }
    eventWaiters.clear();
}
function waitForEvent(method, predicate, label, after = eventSequence) {
    const previous = eventHistory.find(event => event.sequence > after && event.method === method && predicate(event.params));
    if (previous) return Promise.resolve(previous.params);
    return new Promise((resolveEvent, rejectEvent) => {
        const waiter = { method, predicate, resolve: resolveEvent, reject: rejectEvent, timer: null };
        waiter.timer = setTimeout(() => {
            eventWaiters.delete(waiter);
            rejectEvent(new Error(label + ' timed out after ' + PAGE_LOAD_TIMEOUT + 'ms'));
        }, PAGE_LOAD_TIMEOUT);
        eventWaiters.add(waiter);
    });
}
async function fetchDebugJson(url, label) {
    let response;
    try {
        response = await withTimeout(fetch(url, { signal: AbortSignal.timeout(DEBUG_HTTP_TIMEOUT) }), DEBUG_HTTP_TIMEOUT + 250, label + ' timed out');
    } catch (error) { throw new Error(label + ' unavailable at ' + url + ': ' + error.message); }
    if (!response.ok) throw new Error(label + ' returned HTTP ' + response.status + ' at ' + url);
    try { return await withTimeout(response.json(), DEBUG_HTTP_TIMEOUT, label + ' response timed out'); }
    catch (error) { throw new Error(label + ' returned invalid JSON at ' + url + ': ' + error.message); }
}
function waitForChildExit(child, milliseconds) {
    if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
    return new Promise(resolveExit => {
        const finish = exited => { clearTimeout(timer); child.off('exit', onExit); resolveExit(exited); };
        const onExit = () => finish(true);
        const timer = setTimeout(() => finish(false), milliseconds);
        child.once('exit', onExit);
        if (child.exitCode !== null || child.signalCode !== null) finish(true);
    });
}

let primaryError;
try {
    await mkdir(outputDirectory, { recursive: true });
    const realOutputDirectory = await realpath(outputDirectory);
    const writtenDestinations = new Set();
    server = createServer(async (request, response) => {
        try {
            const url = new URL(request.url, 'http://127.0.0.1');
            if (url.pathname === '/') { response.writeHead(200, { 'content-type': 'text/html' }); response.end(html); return; }
            if (url.pathname === '/canvas.js') { response.writeHead(200, { 'content-type': 'text/javascript' }); response.end(await readFile(canvasPath)); return; }
            if (url.pathname === '/asset') {
                const file = assetsByToken.get(url.searchParams.get('id'));
                if (!file) { response.writeHead(404); response.end(); return; }
                const contents = await readFile(file);
                const type = extname(file).toLowerCase() === '.svg' ? 'image/svg+xml' : 'application/octet-stream';
                response.writeHead(200, { 'content-type': type });
                response.end(contents); return;
            }
            response.writeHead(404); response.end();
        } catch (error) {
            if (!response.headersSent) response.writeHead(500);
            response.end(error.message);
        }
    });
    await withTimeout(new Promise((resolveListen, rejectListen) => {
        server.once('error', rejectListen);
        server.listen(0, '127.0.0.1', resolveListen);
    }), DEBUG_HTTP_TIMEOUT, 'Loopback HTTP server startup timed out');
    const serverPort = server.address().port;
    const pageUrl = `http://127.0.0.1:${serverPort}/`;
    const masterUrl = `http://127.0.0.1:${serverPort}/asset?id=0`;
    const args = ['--headless', ...sandboxArguments, '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'];
    browser = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32' });
    browser.stderr.on('data', chunk => { browserDiagnostics = (browserDiagnostics + chunk.toString()).slice(-8192); });
    browser.on('error', error => { browserError = error; });
    browser.once('exit', (code, signal) => { browserExit = { code, signal }; });
    const activePortFile = join(profile, 'DevToolsActivePort');
    const startupDeadline = performance.now() + BROWSER_STARTUP_TIMEOUT;
    let debugPort;
    while (performance.now() < startupDeadline) {
        if (browserError) throw new Error(`Could not start Chromium at ${executable}: ${browserError.message}`);
        if (browserExit) throw new Error(`Chromium exited before DevTools startup (code ${browserExit.code}, signal ${browserExit.signal})${browserDiagnostics ? ': ' + browserDiagnostics.trim() : ''}`);
        try {
            const port = Number((await readFile(activePortFile, 'utf8')).split('\n')[0]);
            if (Number.isInteger(port) && port > 0) { debugPort = port; break; }
        } catch {}
        await pause(50);
    }
    if (!debugPort) throw new Error(`Chromium did not publish its DevTools port within ${BROWSER_STARTUP_TIMEOUT}ms${browserDiagnostics ? ': ' + browserDiagnostics.trim() : ''}`);
    const version = await fetchDebugJson(`http://127.0.0.1:${debugPort}/json/version`, 'DevTools version endpoint');
    const targetDeadline = performance.now() + DEBUG_TARGET_TIMEOUT;
    let target;
    while (performance.now() < targetDeadline) {
        const targets = await fetchDebugJson(`http://127.0.0.1:${debugPort}/json/list`, 'DevTools page target list');
        target = targets.find(item => item.type === 'page' && item.webSocketDebuggerUrl);
        if (target) break;
        if (browserExit) throw new Error(`Chromium exited before creating a page target (code ${browserExit.code}, signal ${browserExit.signal})`);
        await pause(50);
    }
    if (!target) throw new Error(`Chromium did not create a page target within ${DEBUG_TARGET_TIMEOUT}ms`);
    try { socket = new WebSocket(target.webSocketDebuggerUrl); }
    catch (error) { throw new Error(`Could not connect to the DevTools page WebSocket: ${error.message}`); }
    await withTimeout(new Promise((resolveOpen, rejectOpen) => {
        socket.addEventListener('open', resolveOpen, { once: true });
        socket.addEventListener('error', () => rejectOpen(new Error('DevTools page WebSocket connection failed')), { once: true });
        socket.addEventListener('close', () => rejectOpen(new Error('DevTools page WebSocket closed before connecting')), { once: true });
    }), WEBSOCKET_TIMEOUT, `DevTools page WebSocket did not connect within ${WEBSOCKET_TIMEOUT}ms`);
    socket.addEventListener('message', event => {
        let message;
        try { message = JSON.parse(event.data); }
        catch { failConnection(new Error('DevTools sent an invalid WebSocket message')); return; }
        if (message.id) {
            const task = pending.get(message.id);
            if (!task) return;
            pending.delete(message.id);
            clearTimeout(task.timer);
            message.error ? task.reject(new Error(message.error.message)) : task.resolve(message.result);
            return;
        }
        if (!message.method) return;
        const observed = { sequence: ++eventSequence, method: message.method, params: message.params };
        eventHistory.push(observed);
        if (eventHistory.length > 256) eventHistory.shift();
        for (const waiter of eventWaiters) {
            if (waiter.method !== observed.method) continue;
            try {
                if (!waiter.predicate(observed.params)) continue;
                eventWaiters.delete(waiter);
                clearTimeout(waiter.timer);
                waiter.resolve(observed.params);
            } catch (error) {
                eventWaiters.delete(waiter);
                clearTimeout(waiter.timer);
                waiter.reject(error);
            }
        }
    });
    socket.addEventListener('error', () => failConnection(new Error('DevTools page WebSocket failed')));
    socket.addEventListener('close', () => failConnection(new Error('DevTools page WebSocket closed')));
    const cdp = (method, params = {}, timeout = CDP_REQUEST_TIMEOUT) => new Promise((resolveMessage, rejectMessage) => {
        if (connectionFailure) { rejectMessage(connectionFailure); return; }
        const id = ++messageId;
        const timer = setTimeout(() => {
            pending.delete(id);
            rejectMessage(new Error(`CDP ${method} timed out after ${timeout}ms`));
        }, timeout);
        pending.set(id, { resolve: resolveMessage, reject: rejectMessage, timer });
        try { socket.send(JSON.stringify({ id, method, params })); }
        catch (error) { clearTimeout(timer); pending.delete(id); rejectMessage(new Error(`CDP ${method} failed: ${error.message}`)); }
    });
    await cdp('Page.enable');
    await cdp('Runtime.enable');
    await cdp('Page.setLifecycleEventsEnabled', { enabled: true });
    const frameTree = await cdp('Page.getFrameTree');
    const frameId = frameTree.frameTree.frame.id;
    const navigationSequence = eventSequence;
    const navigation = await cdp('Page.navigate', { url: pageUrl });
    if (navigation.errorText) throw new Error(`Chromium could not navigate to the local generator page: ${navigation.errorText}`);
    if (!navigation.loaderId) throw new Error('Chromium did not report a page navigation loader');
    await waitForEvent('Page.lifecycleEvent', event => event.frameId === frameId && event.loaderId === navigation.loaderId && event.name === 'load', 'Generator page load', navigationSequence);
    const evaluate = async (expression, timeout) => {
        const result = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeout);
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'Browser evaluation failed');
        return result.result.value;
    };
    if (!await evaluate('Boolean(window.CoCreate?.canvas)')) throw new Error(`Canvas browser build did not initialize: ${canvasPath}`);
    await evaluate('window.__assetCanvas=CoCreate.canvas.initElement(document.querySelector("canvas"),{width:1,height:1,objects:[]})');
    for (const asset of assets) {
        if (asset.background === undefined) continue;
        const valid = await evaluate(`(()=>{const context=document.createElement('canvas').getContext('2d');context.fillStyle='#010203';const first=context.fillStyle;context.fillStyle=${JSON.stringify(asset.background)};const firstResult=context.fillStyle;context.fillStyle='#040506';const second=context.fillStyle;context.fillStyle=${JSON.stringify(asset.background)};return firstResult!==first||context.fillStyle!==second})()`);
        if (!valid) throw new Error(`Icon ${asset.src}: invalid background ${JSON.stringify(asset.background)}; expected a valid CSS color supported by Canvas`);
    }
    for (const asset of assets) {
        const assetStarted = performance.now();
        const { filename: outputFilename, width, height, background, safeArea, safeCircleDiameter, ...metadata } = asset;
        const objects = [];
        if (background !== undefined) objects.push({ type: 'rectangle', width, height, fill: background });
        objects.push({ type: 'image', src: masterUrl });
        const document = { ...metadata, width, height, objects };
        const encoded = await evaluate(`(async()=>{const bounded=(promise,ms,label)=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error(label)),ms);Promise.resolve(promise).then(value=>{clearTimeout(timer);resolve(value)},error=>{clearTimeout(timer);reject(error)})});window.__imageFailures=[];const c=window.__assetCanvas;c.render(${JSON.stringify(document)});await bounded(c.canvasDocument.ready,${CANVAS_READY_TIMEOUT},'Canvas master resource readiness timed out');if(window.__imageFailures.length)throw new Error('Master artwork failed to load: '+window.__imageFailures.join(', '));const node=c.canvasDocument.children.find(child=>child.type==='image');const image=node?.source;if(!image?.naturalWidth||!image?.naturalHeight)throw new Error('Master artwork has no decoded image dimensions');const fit=window.__fitImageWithinBounds(${width},${height},image.naturalWidth,image.naturalHeight,${safeCircleDiameter});node.width=fit.width;node.height=fit.height;node.x=fit.x;node.y=fit.y;await bounded(c.canvasDocument.ready,${CANVAS_READY_TIMEOUT},'Canvas fitted redraw timed out');const blob=await bounded(new Promise(resolve=>c.toBlob(resolve,'image/png')),${PNG_EXPORT_TIMEOUT},'PNG export timed out');if(!blob)throw new Error('PNG encoding returned no data');return await bounded(new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob)}),${PNG_EXPORT_TIMEOUT},'PNG transfer to Node timed out')})()`, ASSET_EVALUATION_TIMEOUT);
        await ensureDestinationDirectory(outputDirectory, realOutputDirectory, dirname(outputFilename), asset.src);
        const realAssetDirectory = await realpath(dirname(outputFilename));
        if (!isWithinDirectory(realOutputDirectory, realAssetDirectory)) {
            throw new Error(`Icon ${outputFilename}: output directory resolves outside configured directory`);
        }
        const realFilename = resolve(realAssetDirectory, basename(outputFilename));
        if (writtenDestinations.has(realFilename)) throw new Error(`Icon ${outputFilename}: duplicate output destination ${realFilename}`);
        writtenDestinations.add(realFilename);
        try {
            if ((await lstat(outputFilename)).isSymbolicLink()) throw new Error(`Icon ${outputFilename}: output file cannot be a symbolic link`);
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        await writeFile(outputFilename, Buffer.from(encoded, 'base64'));
        timings.push({ filename: outputFilename, milliseconds: Math.round(performance.now() - assetStarted) });
        process.stdout.write(`Generated ${outputFilename} (${width}x${height}; ${asset.type}; purpose=${asset.purpose})\n`);
    }
    process.stdout.write(`Chromium ${version.Browser}; generated ${timings.length} assets; total ${((performance.now() - started) / 1000).toFixed(2)}s\n`);
    for (const timing of timings) process.stdout.write(`${basename(timing.filename)}: ${(timing.milliseconds / 1000).toFixed(2)}s\n`);
} catch (error) {
    primaryError = error;
    throw error;
} finally {
    const cleanupErrors = [];
    try { failConnection(new Error('Generator is shutting down')); } catch (error) { cleanupErrors.push(error); }
    try { socket?.close(); } catch (error) { cleanupErrors.push(error); }
    if (browser?.pid) {
        try { process.platform === 'win32' ? browser.kill('SIGTERM') : process.kill(-browser.pid, 'SIGTERM'); }
        catch (error) { if (error.code !== 'ESRCH') cleanupErrors.push(error); }
        let exited = await waitForChildExit(browser, BROWSER_SHUTDOWN_TIMEOUT);
        if (!exited) {
            try { process.platform === 'win32' ? browser.kill('SIGKILL') : process.kill(-browser.pid, 'SIGKILL'); }
            catch (error) { if (error.code !== 'ESRCH') cleanupErrors.push(error); }
            exited = await waitForChildExit(browser, BROWSER_SHUTDOWN_TIMEOUT);
        }
        if (!exited) cleanupErrors.push(new Error('Chromium did not exit within ' + BROWSER_SHUTDOWN_TIMEOUT * 2 + 'ms'));
    }
    if (server) {
        try {
            await withTimeout(new Promise((resolveClose, rejectClose) => server.close(error => error ? rejectClose(error) : resolveClose())), SERVER_SHUTDOWN_TIMEOUT, 'HTTP server shutdown timed out');
        } catch (error) {
            server.closeAllConnections?.();
            cleanupErrors.push(error);
        }
    }
    try { await withTimeout(rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }), SERVER_SHUTDOWN_TIMEOUT, 'Temporary browser profile cleanup timed out'); }
    catch (error) { cleanupErrors.push(error); }
    if (cleanupErrors.length) {
        const message = 'Cleanup issue: ' + cleanupErrors.map(error => error.message).join('; ');
        if (primaryError) process.stderr.write(message + '\n');
        else throw new Error(message);
    }
}
