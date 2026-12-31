#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { lstat, mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';

const started = performance.now();
const configArgument = process.argv[2];
if (!configArgument) throw new Error('Usage: node scripts/generate-assets.mjs <config.json>');
const configPath = resolve(configArgument);
const configDirectory = resolve(configPath, '..');
const config = JSON.parse(await readFile(configPath, 'utf8'));
if (typeof config.output !== 'string' || !Array.isArray(config.assets) || !config.assets.length) {
    throw new Error('Configuration requires an output directory and a non-empty assets array');
}
const outputDirectory = resolve(configDirectory, config.output);
const assets = config.assets.map((asset, index) => {
    if (!asset || typeof asset.filename !== 'string' || !asset.filename.trim()) throw new Error(`Asset ${index + 1}: filename is required`);
    if (!Number.isInteger(asset.width) || asset.width < 1 || asset.width > 16384 || !Number.isInteger(asset.height) || asset.height < 1 || asset.height > 16384) {
        throw new Error(`Asset ${asset.filename}: width and height must be integers from 1 to 16384`);
    }
    const filename = resolve(outputDirectory, asset.filename);
    if (filename !== outputDirectory && !filename.startsWith(outputDirectory + sep)) throw new Error(`Asset ${asset.filename}: output escapes configured directory`);
    if (!asset.document || typeof asset.document !== 'object') throw new Error(`Asset ${asset.filename}: document is required`);
    return { ...asset, filename };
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
const assetsByToken = new Map();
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
    server = createServer(async (request, response) => {
        try {
            const url = new URL(request.url, 'http://127.0.0.1');
            if (url.pathname === '/') { response.writeHead(200, { 'content-type': 'text/html' }); response.end(html); return; }
            if (url.pathname === '/canvas.js') { response.writeHead(200, { 'content-type': 'text/javascript' }); response.end(await readFile(canvasPath)); return; }
            if (url.pathname === '/asset') {
                const file = assetsByToken.get(url.searchParams.get('id'));
                if (!file) { response.writeHead(404); response.end(); return; }
                const contents = await readFile(file);
                response.writeHead(200, { 'content-type': extname(file).toLowerCase() === '.svg' ? 'image/svg+xml' : 'application/octet-stream' });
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
        const composition = structuredClone(asset.document);
        const visit = value => {
            if (!value || typeof value !== 'object') return;
            if (Array.isArray(value)) { value.forEach(visit); return; }
            for (const key of ['src']) {
                if (typeof value[key] === 'string' && !/^(data:|blob:|https?:|#)/i.test(value[key])) {
                    const file = resolve(configDirectory, value[key]);
                    const token = String(assetsByToken.size);
                    assetsByToken.set(token, file);
                    const url = `http://127.0.0.1:${serverPort}/asset?id=${token}`;
                    value[key] = url;
                }
            }
            Object.values(value).forEach(visit);
        };
        visit(composition);
        composition.width = asset.width;
        composition.height = asset.height;
        if (!Array.isArray(composition.objects) && !Array.isArray(composition.children)) throw new Error(`Asset ${asset.filename}: document needs an objects or children array`);
        const encoded = await evaluate(`(async()=>{window.__imageFailures=[];const c=window.__assetCanvas;c.width=${asset.width};c.height=${asset.height};c.render(${JSON.stringify(composition)});await c.canvasDocument.ready;if(window.__imageFailures.length)throw new Error('Image resource failed: '+window.__imageFailures.join(', '));const blob=await new Promise(resolve=>c.toBlob(resolve,'image/png'));if(!blob)throw new Error('Native toBlob returned no PNG');return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob)})})()`);
        await mkdir(dirname(asset.filename), { recursive: true });
        const realAssetDirectory = await realpath(dirname(asset.filename));
        if (realAssetDirectory !== realOutputDirectory && !realAssetDirectory.startsWith(realOutputDirectory + sep)) {
            throw new Error(`Asset ${asset.filename}: output directory resolves outside configured directory`);
        }
        try {
            if ((await lstat(asset.filename)).isSymbolicLink()) throw new Error(`Asset ${asset.filename}: output file cannot be a symbolic link`);
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        await writeFile(asset.filename, Buffer.from(encoded, 'base64'));
        timings.push({ filename: asset.filename, milliseconds: Math.round(performance.now() - assetStarted) });
        process.stdout.write(`Generated ${asset.filename} (${asset.width}x${asset.height})\n`);
    }
    process.stdout.write(`Chromium ${version.Browser}; total ${((performance.now() - started) / 1000).toFixed(2)}s\n`);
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
