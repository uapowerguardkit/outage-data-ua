import http from 'node:http';
import { copyFile, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

export async function ensureExists(p) {
    try { await stat(p); } catch (e) { return false; }
    return true;
}

function contentTypeFor(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    switch (ext) {
        case '.html': return 'text/html; charset=utf-8';
        case '.js': return 'text/javascript; charset=utf-8';
        case '.json': return 'application/json; charset=utf-8';
        case '.css': return 'text/css; charset=utf-8';
        case '.png': return 'image/png';
        case '.woff2': return 'font/woff2';
        case '.svg': return 'image/svg+xml';
        default: return 'application/octet-stream';
    }
}

export async function startStaticServer(rootDir) {
    const safeRoot = path.resolve(rootDir);
    const server = http.createServer(async (req, res) => {
        try {
            const parsed = new URL(req.url, 'http://127.0.0.1');
            let filePath = decodeURIComponent(parsed.pathname || '/');
            if (filePath === '/') {
                filePath = '/README.md';
            }
            // Resolve the requested path safely within the root directory
            const abs = path.resolve(safeRoot, '.' + filePath);
            if (!abs.startsWith(safeRoot + path.sep) && abs !== safeRoot) {
                res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('Forbidden');
                return;
            }
            const data = await readFile(abs);
            res.writeHead(200, { 'Content-Type': contentTypeFor(abs) });
            res.end(data);
        } catch (e) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not found');
        }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const baseURL = `http://${addr.address}:${addr.port}`;
    return { server, baseURL };
}

export async function createBrowser() {
    const { chromium } = await import('playwright');
    return chromium.launch({ headless: true });
}

export async function renderPage({
    browser,
    baseURL,
    htmlPath,
    jsonPath,
    outPath,
    variants = [],
    skipBase = false,
    previousBase,
    prepare,
    readySelectors = ['#matrix', '#today', '.summary-card', '[data-schedule-root]'],
    containerSelector = '.container',
    gpvKey,
    dayArg,
    theme,
    deviceScaleFactor,
    timeoutMs = 30000,
    projectRoot
}) {
    const context = await browser.newContext({
        deviceScaleFactor,
        locale: 'uk-UA',
        timezoneId: 'Europe/Kyiv',
    });
    const page = await context.newPage();

    try {
        const jsonBuf = await readFile(jsonPath, 'utf8');
        let scheduleData = null;
        try { scheduleData = JSON.parse(jsonBuf); } catch (e) {
            throw new Error(`Failed to parse JSON: ${e?.message || e}`);
        }

        await page.addInitScript(({ data, gpv }) => {
            window.__SCHEDULE__ = data;
            if (gpv) window.__GPV_KEY__ = gpv;
        }, { data: scheduleData, gpv: gpvKey });

        const relHtml = path.relative(projectRoot, htmlPath).split(path.sep).join('/');
        const source = new URL(relHtml, baseURL);
        source.searchParams.set('theme', theme);
        if (dayArg) source.searchParams.set('day', dayArg);
        const input = { jsonPath, data: scheduleData, gpvKey, dayArg };

        async function capture(output, layer) {
            // Each variant gets a fresh document. Init scripts are scoped to its URL.
            const target = new URL(source);
            if (layer) {
                for (const [key, value] of Object.entries(layer.query || {})) target.searchParams.set(key, value);
                target.searchParams.set('variant', path.basename(output));
                await page.addInitScript(({ href, globals }) => {
                    if (location.href === href) Object.assign(window, globals);
                }, { href: target.href, globals: layer.globals });
                if (layer.script) {
                    const script = await readFile(layer.script, 'utf8');
                    await page.addInitScript({ content: `if (location.href === ${JSON.stringify(target.href)}) { ${script}\n }` });
                }
            }
            await page.goto(target.href, {
                waitUntil: 'load', timeout: Math.max(timeoutMs, 10000),
            });
            if (layer?.style) await page.addStyleTag({ path: layer.style });
            const targets = await page.evaluate(selectors =>
                selectors.filter(selector => document.querySelector(selector)), readySelectors
            );
            if (targets.length === 0) {
                throw new Error(`Template has no readiness target matching ${readySelectors.join(', ')}`);
            }
            // A completed empty state is valid; static markup or blank cells alone are not readiness.
            await page.waitForFunction(selectors => selectors.every(selector =>
                document.querySelector(selector)?.dataset.scheduleReady === 'true'
            ), targets, { timeout: timeoutMs });

            // Templates signal readiness explicitly. Wait for late icons and fonts
            // without adding a network-idle delay to each local screenshot.
            await page.evaluate(async () => {
                await Promise.all([document.fonts.ready, ...Array.from(document.images, image => image.decode())]);
            });
            const container = page.locator(containerSelector);
            if (scheduleData.meta?.fallback) {
                await container.evaluate((root, { message, alert }) => {
                    const bar = document.createElement('div');
                    bar.style.cssText = 'display:block;grid-column:1/-1;flex:none;box-sizing:border-box;width:100%;padding:12px 16px;text-align:center;font:700 18px/1.3 system-ui;color:white';
                    bar.style.background = alert ? '#942a23' : '#174567';
                    if (alert) bar.style.marginBottom = '20px';
                    bar.textContent = message;
                    root.prepend(bar);
                }, { message: scheduleData.attention.text, alert: scheduleData.meta.emergency !== false });
            }
            const bbox = await container.boundingBox();
            if (!bbox) throw new Error(`Failed to measure ${containerSelector} bounding box`);
            await container.screenshot({ path: output, type: 'png' });
            return { width: Math.round(bbox.width), height: Math.round(bbox.height) };
        }

        let size;
        if (!skipBase) size = await capture(outPath, prepare && await prepare(input));
        for (const variant of variants) {
            const output = path.join(path.dirname(outPath), variant.file);
            const layer = await variant.prepare(input);
            if (layer) size = await capture(output, layer);
            else await copyFile(skipBase ? previousBase : outPath, output);
        }
        return size;
    } finally {
        await page.close();
        await context.close();
    }
}
