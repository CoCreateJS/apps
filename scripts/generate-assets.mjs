#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { lstat, mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';

const started = performance.now();
const configArgument = process.argv[2];
if (!configArgument) throw new Error('Usage: node scripts/generate-assets.mjs <icons.json>');
const configPath = resolve(configArgument);
const configDirectory = dirname(configPath);
const config = JSON.parse(await readFile(configPath, 'utf8'));
if (typeof config.source !== 'string' || !config.source.trim()) throw new Error('Configuration requires a master artwork source path');
if (typeof config.output !== 'string' || !config.output.trim()) throw new Error('Configuration requires an output directory');
if (!Array.isArray(config.icons) || !config.icons.length) throw new Error('Configuration requires a non-empty icons array');
const sourcePath = resolve(configDirectory, config.source);
await readFile(sourcePath).catch(() => { throw new Error(`Master artwork not found: ${sourcePath}`); });
const outputDirectory = resolve(configDirectory, config.output);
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
    const filename = resolve(outputDirectory, icon.src);
    if (filename !== outputDirectory && !filename.startsWith(outputDirectory + sep)) throw new Error(`Icon ${icon.src}: output escapes configured directory`);
    if (outputPaths.has(filename)) throw new Error(`Icon ${icon.src}: duplicate output destination ${filename}`);
    outputPaths.add(filename);
    return { ...icon, filename, width, height, purpose: purpose.trim() };
});

const canvasPath = resolve(process.env.COCREATE_CANVAS_PATH || join(import.meta.dirname, '../../canvas/dist/CoCreate-canvas.min.js'));
await readFile(canvasPath).catch(() => { throw new Error(`CoCreate Canvas browser build not found: ${canvasPath}. Set COCREATE_CANVAS_PATH to CoCreate-canvas.min.js.`); });
let executable = process.env.CHROMIUM_PATH || process.env.CHROME_PATH;
if (executable && spawnSync(executable, ['--version'], { encoding: 'utf8' }).error) {
    throw new Error(`Chromium executable not found: ${executable}`);
}
if (!executable) {
    for (const candidate of ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable']) {
        if (!spawnSync(candidate, ['--version'], { encoding: 'utf8' }).error) { executable = candidate; break; }
    }
}
if (!executable) throw new Error('Chromium unavailable. Set CHROMIUM_PATH to an installed Chromium executable.');

const profile = await mkdtemp(join(tmpdir(), 'cocreate-assets-'));
const assetsByToken = new Map([['0', sourcePath]]);
let browser;
let server;
let socket;
let messageId = 0;
const pending = new Map();
const timings = [];
const html = '<!doctype html><meta charset="utf-8"><script src="/canvas.js"></script><canvas></canvas><script>window.__imageFailures=[];const NativeImage=window.Image;window.Image=function(...args){const image=new NativeImage(...args);image.addEventListener("error",()=>window.__imageFailures.push(image.currentSrc||image.src));return image};window.Image.prototype=NativeImage.prototype;</script>';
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
    await new Promise((resolveListen, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolveListen); });
    const serverPort = server.address().port;
    const masterUrl = `http://127.0.0.1:${serverPort}/asset?id=0`;
    const args = ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, `http://127.0.0.1:${serverPort}/`];
    browser = spawn(executable, args, { stdio: 'ignore', detached: process.platform !== 'win32' });
    const activePortFile = join(profile, 'DevToolsActivePort');
    let debugPort;
    for (let attempt = 0; attempt < 100; attempt++) {
        if (browser.exitCode !== null) throw new Error(`Chromium exited with code ${browser.exitCode}`);
        try { debugPort = Number((await readFile(activePortFile, 'utf8')).split('\n')[0]); break; } catch { await new Promise(resolveWait => setTimeout(resolveWait, 50)); }
    }
    if (!debugPort) throw new Error('Chromium did not start its DevTools endpoint');
    const version = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json();
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    const target = targets.find(item => item.type === 'page');
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolveOpen, reject) => { socket.addEventListener('open', resolveOpen, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    socket.addEventListener('message', event => {
        const message = JSON.parse(event.data);
        const task = pending.get(message.id);
        if (!task) return;
        pending.delete(message.id);
        message.error ? task.reject(new Error(message.error.message)) : task.resolve(message.result);
    });
    const cdp = (method, params = {}) => new Promise((resolveMessage, rejectMessage) => {
        const id = ++messageId;
        pending.set(id, { resolve: resolveMessage, reject: rejectMessage });
        socket.send(JSON.stringify({ id, method, params }));
    });
    await cdp('Runtime.enable');
    await cdp('Page.enable');
    const evaluate = async (expression, awaitPromise = true) => {
        const result = await cdp('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || result.exceptionDetails.exception?.description);
        return result.result.value;
    };
    const ready = await evaluate('new Promise(resolve=>{const check=()=>window.CoCreate?.canvas?resolve(true):setTimeout(check,10);check()})');
    if (!ready) throw new Error('CoCreate Canvas failed to initialize');
    await evaluate('window.__assetCanvas=CoCreate.canvas.initElement(document.querySelector("canvas"),{width:1,height:1,objects:[]})');
    for (const asset of assets) {
        const assetStarted = performance.now();
        const { filename: outputFilename, width, height, ...metadata } = asset;
        const document = { ...metadata, width, height, objects: [{ type: 'image', src: masterUrl }] };
        const encoded = await evaluate(`(async()=>{window.__imageFailures=[];const c=window.__assetCanvas;c.render(${JSON.stringify(document)});await c.canvasDocument.ready;if(window.__imageFailures.length)throw new Error('Master artwork failed to load: '+window.__imageFailures.join(', '));const node=c.canvasDocument.children[0];const image=node?.source;if(!image?.naturalWidth||!image?.naturalHeight)throw new Error('Master artwork has no decoded image dimensions');const scale=Math.min(${width}/image.naturalWidth,${height}/image.naturalHeight);node.width=image.naturalWidth*scale;node.height=image.naturalHeight*scale;node.x=(${width}-node.width)/2;node.y=(${height}-node.height)/2;await c.canvasDocument.ready;const blob=await new Promise(resolve=>c.toBlob(resolve,'image/png'));if(!blob)throw new Error('PNG encoding returned no data');return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob)})})()`);
        await mkdir(dirname(outputFilename), { recursive: true });
        const realAssetDirectory = await realpath(dirname(outputFilename));
        if (realAssetDirectory !== realOutputDirectory && !realAssetDirectory.startsWith(realOutputDirectory + sep)) {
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
} finally {
    try { socket?.close(); } catch {}
    if (browser && browser.exitCode === null) {
        try { process.platform === 'win32' ? browser.kill('SIGTERM') : process.kill(-browser.pid, 'SIGTERM'); } catch {}
        await new Promise(resolveExit => {
            browser.once('exit', resolveExit);
            const timeout = setTimeout(() => {
                if (browser.exitCode === null) {
                    try { process.platform === 'win32' ? browser.kill('SIGKILL') : process.kill(-browser.pid, 'SIGKILL'); } catch {}
                }
            }, 2000);
            timeout.unref();
        });
    }
    if (server) await new Promise(resolveClose => server.close(resolveClose));
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
