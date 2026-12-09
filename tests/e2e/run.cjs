// End-to-end tests for the Media Manager in Admin2.
//
//   node tests/e2e/run.cjs
//
// Needs a running Grav site with Admin2 and this plugin. Settings by environment:
//   MM_BASE        site URL (default http://127.0.0.1:8080)
//   MM_ADMIN       admin route (default /admin)
//   MM_USER/MM_PASS admin login (default admin / admin)
//   MM_USER_DIR    the site's user/ folder on this machine (default ~/Documents/WingspreadDocker)
//   MM_CONTAINER   Docker container to read PHP errors and EXIF from (default wingspread; empty to skip)
//   PLAYWRIGHT     path to the playwright package (default: require('playwright'))
//
// Everything happens in user/media/mediamanager-e2e, a temporary page
// (user/pages/mediamanager-e2e-page) and a temporary page blueprint
// (user/blueprints/pages/mm-e2e.yaml). All three are removed at the end.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');

const BASE = process.env.MM_BASE || 'http://127.0.0.1:8080';
const ADMIN = process.env.MM_ADMIN || '/admin';
const USER = process.env.MM_USER || 'admin';
const PASS = process.env.MM_PASS || 'admin';
const USER_DIR = process.env.MM_USER_DIR || path.join(os.homedir(), 'Documents/WingspreadDocker');
const CONTAINER = process.env.MM_CONTAINER ?? 'wingspread';
const FIX = path.join(__dirname, 'fixtures');
const OUT = path.join(__dirname, 'output');
const E2E = 'mediamanager-e2e';
const MEDIA = path.join(USER_DIR, 'media', E2E);
const PAGE_DIR = path.join(USER_DIR, 'pages', 'mediamanager-e2e-page');
const BLUEPRINT = path.join(USER_DIR, 'blueprints', 'pages', 'mm-e2e.yaml');

let passed = 0;
const failures = [];
const pageErrors = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function check(cond, msg) {
    if (!cond) throw new Error(msg);
}

/** Wait until fn() is truthy (it may be async), then check it. */
async function until(fn, msg, timeout = 8000) {
    const end = Date.now() + timeout;
    let v;
    while (Date.now() < end) {
        v = await fn();
        if (v) return v;
        await sleep(100);
    }
    check(v, typeof msg === 'function' ? msg() : msg);
    return v;
}

async function step(name, fn) {
    try {
        await fn();
        passed++;
        console.log(`  ok   ${name}`);
    } catch (e) {
        failures.push(name);
        console.log(`  FAIL ${name}\n       ${e.message.split('\n')[0]}`);
    }
}

// ----------------------------------------------------------------------
// Fixtures
// ----------------------------------------------------------------------

function rmrf(p) {
    fs.rmSync(p, { recursive: true, force: true });
}

function seed() {
    rmrf(MEDIA);
    fs.mkdirSync(path.join(MEDIA, 'trip', 'deep'), { recursive: true });
    for (const f of ['sunset.jpg', 'desert.jpg', 'dusk.jpg', 'logo.png', 'clip.webm', 'clip.mp4', 'tone.mp3', 'notes.pdf']) {
        fs.copyFileSync(path.join(FIX, f), path.join(MEDIA, f));
    }
    fs.copyFileSync(path.join(FIX, 'ocean.jpg'), path.join(MEDIA, 'trip', 'ocean.jpg'));
    fs.copyFileSync(path.join(FIX, 'forest.jpg'), path.join(MEDIA, 'trip', 'forest.jpg'));
    fs.copyFileSync(path.join(FIX, 'logo.png'), path.join(MEDIA, 'trip', 'deep', 'mark.png'));

    rmrf(PAGE_DIR);
    fs.mkdirSync(PAGE_DIR, { recursive: true });
    fs.writeFileSync(path.join(PAGE_DIR, 'mm-e2e.md'), "---\ntitle: 'Media Manager E2E'\nvisible: false\npublished: false\n---\nTemporary page for the Media Manager tests.\n");
    fs.copyFileSync(path.join(FIX, 'sunset.jpg'), path.join(PAGE_DIR, 'sunset.jpg'));

    fs.mkdirSync(path.dirname(BLUEPRINT), { recursive: true });
    fs.writeFileSync(BLUEPRINT, `title: Media Manager E2E
'@extends':
  type: default
  context: blueprints://pages

form:
  fields:
    tabs:
      type: tabs
      active: 1
      fields:
        content:
          fields:
            header.hero_image:
              type: filepicker
              label: Hero Image
              preview_images: true
            header.gallery:
              type: mediapicker
              label: Gallery
              folder: user://media/${E2E}
              multiple: true
              preview_images: true
            header.background_override:
              type: media
              label: Background Override
              sources: [page, site, url]
            header.slides:
              type: media
              label: Slides
              multiple: true
`);
}

function cleanup() {
    rmrf(MEDIA);
    rmrf(PAGE_DIR);
    rmrf(BLUEPRINT);
    try {
        fs.rmdirSync(path.dirname(BLUEPRINT));
        fs.rmdirSync(path.dirname(path.dirname(BLUEPRINT)));
    } catch { /* not empty: other blueprints live there */ }
}

const exists = (rel) => fs.existsSync(path.join(MEDIA, rel));
const list = (rel = '') => fs.readdirSync(path.join(MEDIA, rel)).filter((n) => !n.startsWith('.')).sort();

function php(code) {
    if (!CONTAINER) return null;
    return execFileSync('docker', ['exec', CONTAINER, 'php', '-r', code], { encoding: 'utf8' });
}

function logSize() {
    if (!CONTAINER) return 0;
    return Number(execFileSync('docker', ['exec', CONTAINER, 'sh', '-c', 'wc -c < /var/www/html/logs/grav.log 2>/dev/null || echo 0'], { encoding: 'utf8' }).trim());
}

function logSince(offset) {
    if (!CONTAINER) return '';
    return execFileSync('docker', ['exec', CONTAINER, 'sh', '-c', `tail -c +${offset + 1} /var/www/html/logs/grav.log 2>/dev/null || true`], { encoding: 'utf8' });
}

// ----------------------------------------------------------------------
// Browser helpers
// ----------------------------------------------------------------------

async function login(page) {
    await page.goto(`${BASE}${ADMIN}/login`);
    await page.waitForSelector('input[type=password]');
    await page.fill('input[type=text], input[name=username]', USER);
    await page.fill('input[type=password]', PASS);
    await page.keyboard.press('Enter');
    await page.waitForURL((u) => !u.pathname.endsWith('/login'), { timeout: 15000 });
}

function mmOf(page) {
    return page.locator('mm-browser').first();
}

const tile = (mm, rel) => mm.locator(`.tile[data-path="${rel}"]`);

async function idle(mm) {
    for (let i = 0; i < 200; i++) {
        const text = await mm.locator('[data-status]').textContent();
        if (!/Loading|Uploading/.test(text || '')) break;
        await sleep(50);
    }
    await sleep(150);
}

async function openManager(page, folder = E2E) {
    await page.goto(`${BASE}${ADMIN}/plugin/mediamanager`);
    const mm = mmOf(page);
    await tile(mm, folder).waitFor({ timeout: 15000 });
    await tile(mm, folder).dblclick();
    await tile(mm, `${folder}/sunset.jpg`).waitFor();
    await idle(mm);
    return mm;
}

async function selected(mm) {
    return mm.locator('.tile.sel').evaluateAll((els) => els.map((e) => e.dataset.path));
}

/** HTML5 drag with real mouse moves, as a person would. */
async function drag(page, from, to, { pos } = {}) {
    await from.scrollIntoViewIfNeeded();
    await from.hover();
    await sleep(80);
    await page.mouse.down();
    const a = await from.boundingBox();
    await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 + 12, { steps: 4 });
    await sleep(120);
    const started = await from.evaluate((el) => el.getRootNode().querySelector('.mm').classList.contains('dragging'));
    if (!started) console.log('       (drag did not start on the first move)');
    const target = typeof to === 'function' ? to() : to;
    await target.waitFor({ state: 'visible' });
    const b = await target.boundingBox();
    const x = pos ? b.x + pos.x : b.x + b.width / 2;
    const y = pos ? b.y + pos.y : b.y + b.height / 2;
    await page.mouse.move(x, y, { steps: 8 });
    await sleep(120);
    await page.mouse.up();
    await sleep(500);
}

async function modal(mm) {
    const m = mm.locator('.backdrop .modal');
    await m.waitFor();
    return m;
}

async function heapAfterGc(cdp) {
    await cdp.send('HeapProfiler.collectGarbage');
    await sleep(100);
    await cdp.send('HeapProfiler.collectGarbage');
    const { metrics } = await cdp.send('Performance.getMetrics');
    const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
    return { heap: m.JSHeapUsedSize, nodes: m.Nodes, listeners: m.JSEventListeners, documents: m.Documents };
}

async function liveInstances(page, cdp, expr) {
    await cdp.send('HeapProfiler.collectGarbage');
    const { result } = await cdp.send('Runtime.evaluate', { expression: expr });
    const { objects } = await cdp.send('Runtime.queryObjects', { prototypeObjectId: result.objectId });
    const { result: count } = await cdp.send('Runtime.callFunctionOn', {
        objectId: objects.objectId, functionDeclaration: 'function () { return this.length; }', returnByValue: true,
    });
    await cdp.send('Runtime.releaseObject', { objectId: objects.objectId });
    await cdp.send('Runtime.releaseObject', { objectId: result.objectId });
    return count.value;
}

// ----------------------------------------------------------------------

(async () => {
    seed();
    fs.mkdirSync(OUT, { recursive: true });
    const logStart = logSize();
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1500, height: 950 } });
    const page = await context.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));
    const moveRequests = [];
    page.on('request', (r) => {
        if (r.url().includes('/mediamanager/move')) moveRequests.push(r.postData());
    });

    try {
        await login(page);
        console.log('Media Manager e2e');

        // 1. Its own page in the sidebar, apart from Media.
        await step('1. Media Manager has its own sidebar page', async () => {
            await page.goto(`${BASE}${ADMIN}/dashboard`);
            const link = page.locator('a', { hasText: 'Media Manager' }).first();
            await link.waitFor();
            await link.click();
            await page.waitForURL(/\/plugin\/mediamanager/);
            await mmOf(page).locator('.tile').first().waitFor();
            check(await page.locator(`a[href$="${ADMIN}/media"]`).count() >= 1, 'the built-in Media page is still there');
        });

        let mm = await openManager(page);

        // 2. Search and filters on their own row; file actions across the top of the navigator frame.
        await step('2. search and filters have their own row; file actions head the navigator frame', async () => {
            const s = await mm.locator('.search').boundingBox();
            const f = await mm.locator('.filterbar').boundingBox();
            const ops = await mm.locator('.frame > .opsbar').boundingBox();
            const pane = await mm.locator('.frame > .gridpane').boundingBox();
            const frame = await mm.locator('.frame').boundingBox();
            check(s.width <= 215, `search is ${s.width}px wide`);
            check(Math.abs(s.y - f.y) < f.height, 'search sits in the filter row');
            check(ops.y > f.y + f.height, 'file actions are below the filter row');
            check(Math.abs(ops.y - frame.y) < 3 && ops.y + ops.height <= pane.y + 1, 'file actions run across the top of the frame, above the grid');
            check(Math.abs(ops.width - frame.width) < 3, 'file action row spans the frame');
            for (const act of ['upload', 'newfolder', 'move', 'rename', 'bulkrename', 'delete', 'selectall', 'deselect']) {
                check(await mm.locator(`.opsbar [data-act=${act}]`).count() === 1, `${act} is in the frame row`);
            }
            for (const act of ['types', 'sortdir', 'view']) {
                check(await mm.locator(`.filterbar [data-act=${act}]`).count() === 1, `${act} is in the filter row`);
            }
            await page.setViewportSize({ width: 820, height: 950 });
            await sleep(300);
            const s2 = await mm.locator('.search').boundingBox();
            const f2 = await mm.locator('.filterbar').boundingBox();
            check(s2.y + s2.height <= f2.y + 1, 'search above the filters');
            check(s2.width > s.width, 'search widens when stacked');
            await page.screenshot({ path: path.join(OUT, 'narrow.png') });
            for (const [w, h] of [[1500, 500], [820, 500], [1500, 950]]) {
                await page.setViewportSize({ width: w, height: h });
                await sleep(300);
                const r = await mm.locator('.grid').evaluate((g) => {
                    const t = g.querySelector('.tile:not(.up)');
                    const gs = getComputedStyle(g);
                    // What is actually visible: the grid pane, cut by its frame and by the element itself.
                    const pane = g.parentElement.getBoundingClientRect();
                    const frame = g.closest('.frame').getBoundingClientRect();
                    const host = g.getRootNode().host.getBoundingClientRect();
                    const visible = Math.min(pane.bottom, frame.bottom - 1, host.bottom) - pane.top;
                    return { pane: visible, tile: t.offsetHeight, gap: parseFloat(gs.rowGap), pad: parseFloat(gs.paddingTop) + parseFloat(gs.paddingBottom) };
                });
                const rows = (r.pane - r.pad + r.gap) / (r.tile + r.gap);
                check(rows >= 3.95, `${w}x${h}: grid shows ${rows.toFixed(2)} rows`);
            }
            await page.screenshot({ path: path.join(OUT, 'layout.png') });
        });

        await step('2. breadcrumbs: folders with more than one subfolder are dropdowns', async () => {
            const nav = await mm.locator('.nav').boundingBox();
            const f = await mm.locator('.filters').boundingBox();
            const ops = await mm.locator('.opsbar').boundingBox();
            const pv = await mm.locator('aside.preview').boundingBox();
            check(f.y + f.height <= nav.y + 1 && nav.y + nav.height <= ops.y + 1, 'filters, then breadcrumbs, then the file toolbar');
            check(Math.abs(ops.y - pv.y) < 2, `file toolbar level with the preview top (${ops.y} vs ${pv.y})`);
            const rootDd = mm.locator('.crumbs [data-crumbdd=""]');
            check(await rootDd.count() === 1, 'the media root (many subfolders) has a dropdown');
            check(await mm.locator(`.crumbs [data-crumbdd="${E2E}"]`).count() === 0, 'a folder with one subfolder has none');
            await rootDd.click();
            const item = mm.locator(`.crumbs .dd-panel button[data-path="${E2E}"]`);
            await item.waitFor();
            check(await item.evaluate((b) => b.classList.contains('on')), 'the current branch is marked');
            await page.keyboard.press('Escape');
            await until(async () => await mm.locator('.dd-panel').count() === 0, 'Escape closes the folder dropdown');
            await mm.locator('.crumb[data-path=""]').click();
            await mm.locator(`.tile[data-path="${E2E}"]`).waitFor();
            await mm.locator('.crumbs [data-crumbdd=""]').click();
            await mm.locator(`.crumbs .dd-panel button[data-path="${E2E}"]`).click();
            await until(async () => await mm.locator(`.crumb[data-path="${E2E}"]`).count() === 1 && await mm.locator('.dd-panel').count() === 0, 'choosing a folder opens it');
            await tile(mm, `${E2E}/trip`).waitFor();
        });

        // 3. Type dropdown with checkboxes.
        await step('3. type filter is a dropdown of checkboxes', async () => {
            await mm.locator('[data-act=types]').click();
            const panel = mm.locator('.dd-panel');
            await panel.waitFor();
            await panel.locator('input[data-kind="*"]').uncheck();
            check(await mm.locator('.tile.file, .tile.folder').count() === 0, 'nothing ticked shows nothing');
            await panel.locator('input[data-kind="video"]').check();
            const videos = await mm.locator('.tile.file').evaluateAll((els) => els.map((e) => e.dataset.path));
            check(videos.length === 2 && videos.every((p) => /clip\./.test(p)), `videos only: ${videos}`);
            await panel.locator('input[data-kind="folder"]').check();
            check(await tile(mm, `${E2E}/trip`).count() === 1, 'folders back');
            check((await mm.locator('[data-types-label]').innerText()).includes('Video'), 'label names the types');
            await panel.locator('input[data-kind="*"]').check();
            await page.mouse.click(5, 5);
            check(await mm.locator('.dd-panel').count() === 0, 'closes on an outside click');
            check(await mm.locator('.tile.file').count() === 8, 'all files back');
        });

        // 6. Selection rules.
        await step('6. checkbox multi-select, adding clicks, Ctrl/Shift, Ctrl+A, Ctrl+D', async () => {
            await tile(mm, `${E2E}/sunset.jpg`).click();
            await tile(mm, `${E2E}/desert.jpg`).click();
            check((await selected(mm)).length === 1, 'plain click replaces a single selection');
            await tile(mm, `${E2E}/dusk.jpg`).locator('.check').click();
            check((await selected(mm)).length === 2, 'checkbox adds');
            await tile(mm, `${E2E}/logo.png`).click();
            check((await selected(mm)).length === 3, 'with two selected a plain click adds');
            await tile(mm, `${E2E}/logo.png`).click({ modifiers: ['Control'] });
            check((await selected(mm)).length === 2, 'Ctrl+click toggles off');
            await page.keyboard.press('Control+d');
            check((await selected(mm)).length === 0, 'Ctrl+D clears');
            await tile(mm, `${E2E}/clip.mp4`).click();
            await tile(mm, `${E2E}/logo.png`).click({ modifiers: ['Shift'] });
            const range = await selected(mm);
            check(range.length >= 3, `Shift selects a range: ${range}`);
            await page.keyboard.press('Control+a');
            check((await selected(mm)).length === 9, 'Ctrl+A selects all (8 files and a folder)');
            await page.keyboard.press('Control+d');
            await tile(mm, `${E2E}/sunset.jpg`).click();
            await tile(mm, `${E2E}/desert.jpg`).click();
            check((await selected(mm)).join() === `${E2E}/desert.jpg`, 'single mode again after Ctrl+D');
        });

        // 5. Preview pane, player, metadata and EXIF.
        await step('5. preview pane is always there and plays video', async () => {
            await page.keyboard.press('Control+d');
            check(await mm.locator('aside.preview').isVisible(), 'preview shown with nothing selected');
            await tile(mm, `${E2E}/clip.webm`).click();
            const frame = mm.locator('aside.preview .pv-media');
            await mm.locator('aside.preview video').waitFor();
            const box = await frame.boundingBox();
            check(Math.abs(box.width - box.height) < 2, `preview frame is square: ${box.width}x${box.height}`);
            check(await mm.locator('aside.preview video').evaluate((v) => v.paused && !v.controls && getComputedStyle(v).objectFit === 'contain'), 'video waits, fitted, until clicked');
            await frame.click();
            const video = mm.locator('.viewer video');
            await video.waitFor();
            const t = await video.evaluate(async (v) => {
                v.muted = true;
                await v.play();
                await new Promise((r) => setTimeout(r, 1500));
                v.pause();
                return v.currentTime;
            });
            check(t > 0.5, `video played to ${t}s in the viewer`);
            await page.keyboard.press('Escape');
            await until(async () => await mm.locator('.viewer').count() === 0, 'Escape closes the viewer');
            await tile(mm, `${E2E}/desert.jpg`).click();
            const img = mm.locator('aside.preview .pv-media img');
            await img.waitFor();
            check(await img.evaluate((i) => getComputedStyle(i).objectFit === 'contain'), 'image fitted in the frame');
            const fb = await mm.locator('aside.preview .pv-media').boundingBox();
            check(Math.abs(fb.width - fb.height) < 2, `image frame is square: ${fb.width}x${fb.height}`);
            await mm.locator('aside.preview .pv-media').click();
            const big = mm.locator('.viewer img');
            await big.waitFor();
            await until(() => big.evaluate((i) => i.complete && i.naturalWidth > 0), 'viewer image loads');
            const fit = await big.boundingBox();
            await big.click();
            await until(() => mm.locator('.viewer.zoomed').count().then((n) => n === 1), 'clicking the image zooms in');
            const nat = await big.evaluate((i) => [i.naturalWidth, i.getBoundingClientRect().width]);
            check(Math.abs(nat[0] - nat[1]) < 2, `zoomed to full size: ${nat}, fit width ${fit.width}`);
            await big.click();
            await until(() => mm.locator('.viewer.zoomed').count().then((n) => n === 0), 'clicking again zooms out');
            await mm.locator('.viewer .vw-close').click();
            await until(async () => await mm.locator('.viewer').count() === 0, 'close button closes the viewer');
            await tile(mm, `${E2E}/tone.mp3`).click();
            await mm.locator('aside.preview audio').waitFor();
            check(await mm.locator('aside.preview video').count() === 0, 'the video is gone when another file is shown');
            await tile(mm, `${E2E}/desert.jpg`).click({ modifiers: ['Control'] });
            await mm.locator('aside.preview', { hasText: '2 items selected' }).waitFor();
        });

        await step('5. metadata is saved to the sidecar', async () => {
            await page.keyboard.press('Control+d');
            await tile(mm, `${E2E}/sunset.jpg`).click();
            const form = mm.locator('form[data-form=meta]');
            await form.waitFor();
            await form.locator('input[name=title]').fill('Red sky');
            await form.locator('input[name=alt]').fill('A red sky at evening');
            await form.locator('[data-pv=addmeta]').click();
            await form.locator('.field-k').last().fill('credit');
            await form.locator('.field-v').last().fill('E2E');
            await form.locator('button[type=submit]').click();
            await until(() => exists('sunset.jpg.meta.yaml'), 'sidecar written');
            const y = fs.readFileSync(path.join(MEDIA, 'sunset.jpg.meta.yaml'), 'utf8');
            check(/title: 'Red sky'|title: Red sky/.test(y) && /credit: E2E/.test(y), y);
        });

        await step('5. EXIF is shown, edited and stripped', async () => {
            const ex = mm.locator('form[data-form=exif]');
            await ex.waitFor();
            await ex.locator('input[name=Artist]').fill('E2E Tester');
            await ex.locator('input[name=Copyright]').fill('CC BY 4.0');
            await ex.locator('button[type=submit]').click();
            await mm.locator('form[data-form=exif] .exif-table', { hasText: 'E2E Tester' }).waitFor({ state: 'attached', timeout: 5000 });
            if (CONTAINER) {
                const artist = php(`echo exif_read_data('/var/www/html/user/media/${E2E}/sunset.jpg')['Artist'] ?? '';`);
                check(artist === 'E2E Tester', `exif_read_data says ${artist}`);
            }
            await mm.locator('form[data-form=exif] [data-pv=stripexif]').click();
            const m = await modal(mm);
            await m.locator('footer .danger').click();
            if (CONTAINER) {
                let artist;
                await until(() => (artist = php(`echo @exif_read_data('/var/www/html/user/media/${E2E}/sunset.jpg')['Artist'] ?? 'none';`)) === 'none', () => `artist after strip: ${artist}`);
            }
            await idle(mm);
            await page.screenshot({ path: path.join(OUT, 'preview-exif.png') });
        });

        // 4. Drag and drop: move, multi-move, reorder, delete.
        await step('4. dragging a tile onto a folder moves it', async () => {
            await page.keyboard.press('Control+d');
            await drag(page, tile(mm, `${E2E}/notes.pdf`), tile(mm, `${E2E}/trip`));
            await until(() => exists('trip/notes.pdf') && !exists('notes.pdf'), 'notes.pdf moved into trip');
        });

        await step('6+4. multi-selected tiles drag together', async () => {
            await tile(mm, `${E2E}/desert.jpg`).locator('.check').click();
            await tile(mm, `${E2E}/dusk.jpg`).locator('.check').click();
            await drag(page, tile(mm, `${E2E}/dusk.jpg`), tile(mm, `${E2E}/trip`));
            await until(() => exists('trip/desert.jpg') && exists('trip/dusk.jpg'), 'both moved');
        });

        await step('4. dragging between tiles reorders and saves media_order.yaml', async () => {
            const names = () => mm.locator('.tile.file').evaluateAll((els) => els.map((e) => e.dataset.path.split('/').pop()));
            const before = await names();
            const last = before[before.length - 1];
            await drag(page, tile(mm, `${E2E}/${last}`), tile(mm, `${E2E}/${before[0]}`), { pos: { x: 6, y: 60 } });
            let after;
            await until(async () => { after = await names(); return after[0] === last; }, () => `${last} is first: ${after}`);
            const yaml = fs.readFileSync(path.join(MEDIA, 'media_order.yaml'), 'utf8');
            check(yaml.indexOf(last) < yaml.indexOf(before[0]), yaml);
        });

        await step('4. dropping on Delete deletes after a confirm', async () => {
            check(await mm.locator('.trash').count() === 0, 'there is no separate delete zone');
            await page.keyboard.press('Control+d');
            await drag(page, tile(mm, `${E2E}/logo.png`), mm.locator('.opsbar [data-act=delete]'));
            const m = await modal(mm);
            await m.locator('footer .danger').click();
            await until(() => !exists('logo.png'), 'logo.png deleted');
            await idle(mm);
        });

        await step('4. dropping on New folder packs the dropped items into a new folder', async () => {
            fs.copyFileSync(path.join(FIX, 'logo.png'), path.join(MEDIA, 'drop-a.png'));
            fs.copyFileSync(path.join(FIX, 'logo.png'), path.join(MEDIA, 'drop-b.png'));
            await mm.evaluate((el) => el.load());
            await tile(mm, `${E2E}/drop-b.png`).waitFor();
            await page.keyboard.press('Control+d');
            await drag(page, tile(mm, `${E2E}/drop-a.png`), mm.locator('.opsbar [data-act=newfolder]'));
            const m = await modal(mm);
            await m.locator('input[name=name]').fill('dropped');
            await m.locator('footer .primary').click();
            await until(() => exists('dropped/drop-a.png') && !exists('drop-a.png'), 'drop-a.png packed into dropped');
            check(exists('drop-b.png'), 'only the dropped item moved');
            await idle(mm);
        });

        await step('4. dropping on Move opens the folder dialog for the dropped items', async () => {
            await page.keyboard.press('Control+d');
            await drag(page, tile(mm, `${E2E}/drop-b.png`), mm.locator('.opsbar [data-act=move]'));
            const m = await modal(mm);
            await m.locator(`.tree [data-dest="${E2E}/dropped"]`).click();
            await m.locator('footer .primary').click();
            await until(() => exists('dropped/drop-b.png') && !exists('drop-b.png'), 'drop-b.png moved into dropped');
            await idle(mm);
            await page.keyboard.press('Control+d');
            await drag(page, tile(mm, `${E2E}/dropped`), mm.locator('.opsbar [data-act=delete]'));
            const m2 = await modal(mm);
            await m2.locator('footer .danger').click();
            await until(() => !exists('dropped'), 'the dropped folder was deleted by a drop on Delete');
            await idle(mm);
        });

        await step('4. a folder dropped on itself does nothing', async () => {
            const n = moveRequests.length;
            await drag(page, tile(mm, `${E2E}/trip`), tile(mm, `${E2E}/trip`), { pos: { x: 60, y: 60 } });
            check(moveRequests.length === n, 'no move request was sent');
            check(exists('trip/ocean.jpg'), 'trip intact');
        });

        // 10. Up one layer.
        await step('10. "Up one layer" takes drops; returning selects what was moved', async () => {
            await tile(mm, `${E2E}/trip`).dblclick();
            await tile(mm, `${E2E}/trip/ocean.jpg`).waitFor();
            await idle(mm);
            await tile(mm, `${E2E}/trip/ocean.jpg`).locator('.check').click();
            await tile(mm, `${E2E}/trip/forest.jpg`).locator('.check').click();
            await drag(page, tile(mm, `${E2E}/trip/forest.jpg`), mm.locator('.tile.up'));
            await until(() => exists('ocean.jpg') && exists('forest.jpg'), 'moved up');
            await tile(mm, `${E2E}/trip/deep`).waitFor();
            await idle(mm);
            await mm.locator('.tile.up').click();
            await tile(mm, `${E2E}/ocean.jpg`).waitFor();
            await idle(mm);
            const sel = await selected(mm);
            check(sel.includes(`${E2E}/ocean.jpg`) && sel.includes(`${E2E}/forest.jpg`) && sel.length === 2, `auto-selected: ${sel}`);
        });

        await step('10. any other move in between forgets that', async () => {
            await page.keyboard.press('Control+d');
            await tile(mm, `${E2E}/trip`).dblclick();
            await tile(mm, `${E2E}/trip/dusk.jpg`).waitFor();
            await idle(mm);
            await drag(page, tile(mm, `${E2E}/trip/dusk.jpg`), mm.locator('.tile.up'));
            await drag(page, tile(mm, `${E2E}/trip/desert.jpg`), tile(mm, `${E2E}/trip/deep`));
            await mm.locator('.tile.up').click();
            await tile(mm, `${E2E}/dusk.jpg`).waitFor();
            await idle(mm);
            check((await selected(mm)).length === 0, 'nothing auto-selected');
        });

        // 7. New folder packs the selection; Move dialog; Bulk rename.
        await step('7. New folder moves the selection into it', async () => {
            await tile(mm, `${E2E}/ocean.jpg`).locator('.check').click();
            await tile(mm, `${E2E}/forest.jpg`).locator('.check').click();
            await mm.locator('[data-act=newfolder]').click();
            const m = await modal(mm);
            await m.locator('input[name=name]').fill('packed');
            check(await m.locator('input[name=pack]').isChecked(), 'pack is ticked by default');
            await m.locator('footer .primary').click();
            await until(() => exists('packed') && list('packed').join() === 'forest.jpg,ocean.jpg', () => `packed: ${exists('packed') && list('packed')}`);
            await until(async () => (await selected(mm)).join() === `${E2E}/packed`, 'the new folder is selected');
        });

        await step('7. the Move dialog refuses a folder into itself and moves elsewhere', async () => {
            await page.keyboard.press('Control+d');
            await tile(mm, `${E2E}/trip`).click();
            await mm.locator('[data-act=move]').click();
            const m = await modal(mm);
            check(await m.locator(`.tree [data-dest="${E2E}/trip"]`).isDisabled(), 'trip itself is disabled');
            check(await m.locator(`.tree [data-dest="${E2E}/trip/deep"]`).isDisabled(), 'its subfolder is disabled');
            await m.locator(`.tree [data-dest="${E2E}/packed"]`).click();
            await m.locator('footer .primary').click();
            await until(() => exists('packed/trip/deep/mark.png'), 'trip moved into packed');
            await idle(mm);
        });

        await step('7. bulk rename by regex with an extension filter', async () => {
            await page.keyboard.press('Control+d');
            await mm.locator('[data-act=bulkrename]').click();
            const m = await modal(mm);
            check(!(await m.locator('input[name=prefix]').isVisible()), 'the prefix/suffix pane is hidden on the regex tab');
            await m.locator('input[name=pattern]').fill('^(d\\w+)$');
            await m.locator('input[name=replacement]').fill('sand-$1');
            await m.locator('input[name=exts]').fill('jpg');
            let rows;
            await until(async () => (rows = await m.locator('.plan tr.st-ok').count()) === 1, () => `one jpg starts with d: ${rows}`);
            await m.locator('footer .primary').click();
            await until(() => exists('sand-dusk.jpg') && !exists('dusk.jpg'), () => list().join());
            await idle(mm);
        });

        await step('7. bulk rename with prefix and suffix, recursive into a folder', async () => {
            await mm.locator('[data-act=bulkrename]').click();
            const m = await modal(mm);
            await m.locator('.tabs [data-mode=affix]').click();
            await m.locator('input[name=prefix]').fill('pk-');
            await m.locator('input[name=suffix]').fill('-v2');
            await m.locator('select[name=scope]').selectOption('folder');
            await m.locator('select[name=dir]').selectOption(`${E2E}/packed`);
            await m.locator('input[name=recursive]').check();
            await m.locator('input[name=fregex]').fill('^(ocean|forest|mark)');
            let planned;
            await until(async () => (planned = await m.locator('.plan tr.st-ok').count()) === 3 && (await m.locator('.plan tr').count()) === 4, () => `three files planned, saw ${planned}`);
            await m.locator('footer .primary').click();
            await until(() => exists('packed/pk-ocean-v2.jpg') && exists('packed/trip/deep/pk-mark-v2.png'), () => list('packed').join());
            await idle(mm);
        });

        // 8. Context menu.
        await step('8. right-click offers the bar actions and renames', async () => {
            await tile(mm, `${E2E}/sunset.jpg`).click({ button: 'right' });
            const menu = mm.locator('.menu');
            await menu.waitFor();
            const labels = await menu.locator('button').allInnerTexts();
            for (const want of ['Rename', 'Move to', 'New folder', 'Bulk rename', 'Replace', 'Strip EXIF', 'Delete']) {
                check(labels.some((l) => l.includes(want)), `menu lacks ${want}: ${labels.join(' | ')}`);
            }
            await menu.locator('button[data-act=rename]').click();
            const m = await modal(mm);
            await m.locator('input[name=name]').fill('red-sky.jpg');
            await m.locator('footer .primary').click();
            await until(() => exists('red-sky.jpg') && exists('red-sky.jpg.meta.yaml'), 'renamed with its sidecar');
            await idle(mm);
            await mm.locator('.grid').click({ button: 'right', position: { x: 600, y: 560 } });
            const blank = await mm.locator('.menu button').allInnerTexts();
            check(blank.some((l) => l.includes('Upload')) && blank.some((l) => l.includes('Select all')), blank.join(' | '));
            await page.keyboard.press('Escape');
            check(await mm.locator('.menu').count() === 0, 'Escape closes the menu');
        });

        // Uploads in the page.
        await step('upload from the file picker and by dropping files on the window', async () => {
            await mm.locator('input[data-file]').setInputFiles(path.join(FIX, 'ocean.jpg'));
            await tile(mm, `${E2E}/ocean.jpg`).waitFor();
            check(exists('ocean.jpg'), 'uploaded');
            const bytes = fs.readFileSync(path.join(FIX, 'forest.jpg')).toString('base64');
            await page.evaluate((b64) => {
                const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
                const dt = new DataTransfer();
                dt.items.add(new File([bin], 'dropped.jpg', { type: 'image/jpeg' }));
                window.__mmDT = dt;
                document.body.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }));
                document.body.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
            }, bytes);
            await mm.locator('.dropzone').waitFor({ state: 'visible' });
            check((await mm.locator('.dropzone').innerText()).includes('Drop here to upload'), 'overlay text');
            await page.evaluate(() => document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: window.__mmDT, bubbles: true, cancelable: true })));
            await tile(mm, `${E2E}/dropped.jpg`).waitFor();
            check(exists('dropped.jpg'), 'dropped file uploaded to the open folder');
            check((await selected(mm)).join() === `${E2E}/dropped.jpg`, 'and selected');
        });

        await step('a large file uploads in chunks', async () => {
            const big = path.join(OUT, 'big.mp4');
            const buf = Buffer.alloc(9 * 1024 * 1024 + 123, 7);
            fs.copyFileSync(path.join(FIX, 'clip.mp4'), big);
            fs.appendFileSync(big, buf);
            const posts = [];
            const onReq = (r) => { if (r.url().includes('/mediamanager/upload')) posts.push(1); };
            page.on('request', onReq);
            await mm.locator('input[data-file]').setInputFiles(big);
            await tile(mm, `${E2E}/big.mp4`).waitFor({ timeout: 30000 });
            page.off('request', onReq);
            check(posts.length >= 3, `${posts.length} chunks`);
            check(fs.statSync(path.join(MEDIA, 'big.mp4')).size === fs.statSync(big).size, 'sizes match');
            fs.rmSync(big);
        });

        // Leaks in the page.
        await step('no leaks: 40 folder trips, 20 dialogs, 20 menus, 15 video previews and viewers', async () => {
            const cdp = await context.newCDPSession(page);
            await cdp.send('Performance.enable');
            const cycle = async () => {
                await tile(mm, `${E2E}/packed`).dblclick();
                await mm.locator('.tile.up').waitFor();
                await idle(mm);
                await mm.locator('.tile.up').click();
                await tile(mm, `${E2E}/packed`).waitFor();
                await idle(mm);
            };
            for (let i = 0; i < 5; i++) await cycle();
            const base = await heapAfterGc(cdp);
            for (let i = 0; i < 40; i++) await cycle();
            for (let i = 0; i < 20; i++) {
                await mm.locator('[data-act=bulkrename]').click();
                await modal(mm);
                await page.keyboard.press('Escape');
                await tile(mm, `${E2E}/ocean.jpg`).click({ button: 'right' });
                await mm.locator('.menu').waitFor();
                await page.keyboard.press('Escape');
            }
            for (let i = 0; i < 15; i++) {
                await tile(mm, `${E2E}/clip.webm`).click();
                await mm.locator('aside.preview video').waitFor();
                await mm.locator('aside.preview .pv-media').click();
                await mm.locator('.viewer video').waitFor();
                await page.keyboard.press('Escape');
                await tile(mm, `${E2E}/ocean.jpg`).click();
                await mm.locator('aside.preview img').waitFor();
            }
            await sleep(500);
            const end = await heapAfterGc(cdp);
            const videos = await liveInstances(page, cdp, 'HTMLVideoElement.prototype');
            console.log(`       heap ${(base.heap / 1048576).toFixed(1)} → ${(end.heap / 1048576).toFixed(1)} MB, nodes ${base.nodes} → ${end.nodes}, listeners ${base.listeners} → ${end.listeners}, live <video> ${videos}`);
            check(end.heap - base.heap < 3 * 1048576, 'heap grew by more than 3 MB');
            check(end.listeners - base.listeners < 60, 'event listeners piled up');
            check(end.nodes - base.nodes < 1500, 'DOM nodes piled up');
            check(videos <= 1, `${videos} video elements still alive`);
            await cdp.detach();
        });

        // 9. The picker on a page.
        await step('9. the page picker opens a compact Media Manager on the page media', async () => {
            await page.goto(`${BASE}${ADMIN}/pages/edit/mediamanager-e2e-page`);
            const field = page.locator('grav-mediamanager--mediamanager-picker').first();
            await field.waitFor({ timeout: 15000 });
            await field.getByText('Browse media').click();
            const pm = field.locator('mm-browser');
            await pm.locator('.tile[data-path="sunset.jpg"]').waitFor();
            check(await pm.getAttribute('mode') === 'picker', 'compact mode');
            check(await pm.locator('aside.preview').isVisible(), 'preview present in the picker');
            await page.screenshot({ path: path.join(OUT, 'picker.png') });
        });

        await step('9. dragging a file over the window shows "Drop here to upload" and uploads to the picker folder', async () => {
            const field = page.locator('grav-mediamanager--mediamanager-picker').first();
            const pm = field.locator('mm-browser');
            const bytes = fs.readFileSync(path.join(FIX, 'desert.jpg')).toString('base64');
            await page.evaluate((b64) => {
                const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
                const dt = new DataTransfer();
                dt.items.add(new File([bin], 'hero.jpg', { type: 'image/jpeg' }));
                window.__mmDT = dt;
                document.body.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }));
                document.body.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
            }, bytes);
            await pm.locator('.dropzone').waitFor({ state: 'visible' });
            await page.screenshot({ path: path.join(OUT, 'picker-drop.png') });
            await page.evaluate(() => document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: window.__mmDT, bubbles: true, cancelable: true })));
            await pm.locator('.tile[data-path="hero.jpg"]').waitFor();
            await sleep(500);
            const files = fs.readdirSync(PAGE_DIR).filter((n) => n.endsWith('.jpg')).sort();
            check(files.join() === 'hero.jpg,sunset.jpg', `page folder has ${files} (no second copy from Admin2's own drop handler)`);
        });

        await step('9. Select puts the file name in the field, as the built-in picker does', async () => {
            const field = page.locator('grav-mediamanager--mediamanager-picker').first();
            await field.locator('.df [data-pick]').click();
            await field.locator('.chip', { hasText: 'hero.jpg' }).waitFor();
            check(await field.evaluate((el) => el.value) === 'hero.jpg', 'value is the bare file name');
            check(await field.locator('dialog[open]').count() === 0, 'dialog closed');
        });

        await step('9. a multiple picker on a site media folder keeps adding names', async () => {
            const field = page.locator('grav-mediamanager--mediamanager-picker').nth(1);
            await field.getByText('Browse media').click();
            const pm = field.locator('mm-browser');
            await pm.locator(`.tile[data-path="${E2E}/ocean.jpg"]`).waitFor();
            await pm.locator(`.tile[data-path="${E2E}/ocean.jpg"]`).click();
            await pm.locator(`.tile[data-path="${E2E}/red-sky.jpg"]`).click({ modifiers: ['Control'] });
            await field.locator('.df [data-pick]').click();
            await field.locator('.chip').nth(1).waitFor();
            const v = await field.evaluate((el) => el.value);
            check(JSON.stringify([...v].sort()) === JSON.stringify(['ocean.jpg', 'red-sky.jpg']), JSON.stringify(v));
            await field.getByText('Browse media').click();
            await pm.locator(`.tile[data-path="${E2E}/packed"]`).dblclick();
            await pm.locator(`.tile[data-path="${E2E}/packed/pk-ocean-v2.jpg"]`).dblclick();
            await field.locator('.chip').nth(2).waitFor();
            const v2 = await field.evaluate((el) => el.value);
            check(v2[2] === 'packed/pk-ocean-v2.jpg', `subfolder value is relative: ${v2[2]}`);
        });

        await step("9. Admin2's media field: Select media is the full Media Manager with page, library and URL sources", async () => {
            const imgsOk = (field) => field.evaluate((el) => [...el.shadowRoot.querySelectorAll('.chip')].map((c) => {
                const im = c.querySelector('img');
                return !!im && im.complete && im.naturalWidth > 0;
            }));
            check(await page.locator('grav-mediamanager--mediamanager-picker').nth(1).locator('.mv').count() === 0, 'mediapicker chips have no reorder arrows');
            const bg = page.locator('grav-mediamanager--mediamanager-picker').nth(2);
            check(await bg.evaluate((el) => el.field.mm_type) === 'media', 'the media field is replaced');
            await bg.getByText('Select media').click();
            const pm = bg.locator('mm-browser');
            await pm.locator('.tile[data-path="sunset.jpg"]').waitFor();
            check(await bg.locator('[data-src=page]').getAttribute('aria-selected') === 'true', 'starts on This page');
            check(await pm.locator('.filters').isVisible() && await pm.locator('.opsbar').isVisible() && await pm.locator('aside.preview').isVisible(), 'filters, file actions and preview are all there');
            await bg.locator('[data-src=site]').click();
            await pm.locator(`.tile[data-path="${E2E}"]`).dblclick();
            await pm.locator(`.tile[data-path="${E2E}/ocean.jpg"]`).click();
            await bg.locator('.df [data-pick]').click();
            await bg.locator('.chip img').waitFor();
            check(await bg.evaluate((el) => el.value) === `media://${E2E}/ocean.jpg`, 'a library file is saved as media://');
            await until(async () => (await imgsOk(bg)).every(Boolean), 'library thumbnail loads');

            const slides = page.locator('grav-mediamanager--mediamanager-picker').nth(3);
            await slides.getByText('Add media').click();
            await slides.locator('mm-browser .tile[data-path="sunset.jpg"]').dblclick();
            await slides.locator('.chip').first().waitFor();
            await slides.getByText('Add media').click();
            await slides.locator('mm-browser .tile').first().waitFor();
            await slides.locator('[data-src=url]').click();
            const url = `${BASE}/user/media/${E2E}/ocean.jpg`;
            await slides.locator('.urlpane input').fill(url);
            await slides.locator('.df [data-pick]').click();
            await slides.locator('.chip').nth(1).waitFor();
            check(JSON.stringify(await slides.evaluate((el) => el.value)) === JSON.stringify(['sunset.jpg', url]), 'page file and URL are added in order');
            await until(async () => { const ok = await imgsOk(slides); return ok.length === 2 && ok.every(Boolean); }, 'page and URL thumbnails load');
            await slides.locator('[data-move="0:1"]').click();
            check(JSON.stringify(await slides.evaluate((el) => el.value)) === JSON.stringify([url, 'sunset.jpg']), 'reordered');
            const tiles = await slides.evaluate((el) => [...el.shadowRoot.querySelectorAll('.chip .sq')].map((q) => q.getBoundingClientRect()));
            check(tiles.length === 2 && tiles.every((r) => r.width >= 90 && Math.abs(r.width - r.height) < 1.5), `selected media are square tiles: ${tiles.map((r) => `${Math.round(r.width)}x${Math.round(r.height)}`)}`);
            check(Math.abs(tiles[0].top - tiles[1].top) < 1 && tiles[1].left > tiles[0].right, 'tiles sit side by side in a grid');
            check(await slides.evaluate((el) => [...el.shadowRoot.querySelectorAll('.chip img')].every((i) => getComputedStyle(i).objectFit === 'contain')), 'tile images are fitted, not cropped');
            await slides.locator('.chip img').first().click();
            const viewer = slides.locator('dialog.viewer[open] img');
            await viewer.waitFor();
            const vb = await viewer.boundingBox();
            check(vb && Math.max(vb.width, vb.height) > 300, `clicking a tile opens a large view: ${vb && `${Math.round(vb.width)}x${Math.round(vb.height)}`}`);
            await page.screenshot({ path: path.join(OUT, 'media-field-viewer.png') });
            await viewer.click();
            await until(async () => (await slides.locator('dialog.viewer').count()) === 0, 'clicking the large view closes it');
            check(JSON.stringify(await slides.evaluate((el) => el.value)) === JSON.stringify([url, 'sunset.jpg']), 'viewing does not change the value');
            await page.screenshot({ path: path.join(OUT, 'media-field.png') });
        });

        await step('9. no leaks: the picker opened and closed 25 times', async () => {
            const cdp = await context.newCDPSession(page);
            await cdp.send('Performance.enable');
            const field = page.locator('grav-mediamanager--mediamanager-picker').first();
            const once = async () => {
                await field.getByText('Browse media').click();
                await field.locator('mm-browser .tile').first().waitFor();
                await sleep(150);
                await page.keyboard.press('Escape');
                await field.locator('dialog').waitFor({ state: 'detached' });
            };
            for (let i = 0; i < 3; i++) await once();
            const base = await heapAfterGc(cdp);
            for (let i = 0; i < 25; i++) await once();
            const end = await heapAfterGc(cdp);
            const live = await liveInstances(page, cdp, "customElements.get('mm-browser').prototype");
            console.log(`       heap ${(base.heap / 1048576).toFixed(1)} → ${(end.heap / 1048576).toFixed(1)} MB, listeners ${base.listeners} → ${end.listeners}, live <mm-browser> ${live}`);
            check(live === 0, `${live} browsers still alive after closing`);
            check(end.listeners - base.listeners < 20, 'listeners piled up');
            check(end.heap - base.heap < 3 * 1048576, 'heap grew by more than 3 MB');
            await cdp.detach();
        });

        // API guards.
        await step('API: refuses traversal, private folders and moves into itself', async () => {
            const call = (method, p, body) => page.evaluate(async ([m, url, b]) => {
                try {
                    return { ok: true, data: m === 'get' ? await window.__GRAV_API.get(url, b) : await window.__GRAV_API.post(url, b) };
                } catch (e) {
                    return { ok: false, status: e.status, message: e.message };
                }
            }, [method, p, body]);
            let r = await call('get', '/mediamanager/list', { root: 'media', path: '../config' });
            check(!r.ok && r.status === 422, JSON.stringify(r));
            r = await call('get', '/mediamanager/list', { root: 'folder:|user://accounts' });
            check(!r.ok && r.status === 403, JSON.stringify(r));
            r = await call('get', '/mediamanager/list', { root: 'folder:|user://config' });
            check(!r.ok && r.status === 403, JSON.stringify(r));
            r = await call('get', '/mediamanager/list', { root: 'folder:|user://plugins' });
            check(!r.ok && r.status === 403, JSON.stringify(r));
            r = await call('post', '/mediamanager/move', { root: 'media', items: [E2E], to: `${E2E}/packed` });
            check(r.ok && r.data.moved.length === 0 && /itself/.test(r.data.skipped[0].reason), JSON.stringify(r));
            r = await call('post', '/mediamanager/upload', { root: 'media', path: E2E, name: 'x.php', upload_id: 'a'.repeat(32), offset: 0, total: 3, data: btoa('abc') });
            check(!r.ok && r.status === 422, JSON.stringify(r));
            r = await call('post', '/mediamanager/rename', { root: 'media', path: `${E2E}/ocean.jpg`, name: '../../ocean.jpg' });
            check(!r.ok && r.status === 422, JSON.stringify(r));
            const anon = await fetch(`${BASE}/api/v1/mediamanager/list?root=media`);
            check(anon.status === 401 || anon.status === 403, `anonymous: ${anon.status}`);
        });

        await step('no page errors, no PHP errors', async () => {
            check(pageErrors.length === 0, pageErrors.join('; '));
            const log = logSince(logStart).split('\n').filter((l) => /grav\.(ERROR|CRITICAL|ALERT|EMERGENCY)|PHP (Fatal|Warning|Notice|Deprecated)|Uncaught/.test(l) && !/storesync/.test(l));
            check(log.length === 0, log.join('\n'));
        });
    } finally {
        await browser.close();
        if (!process.env.MM_KEEP) cleanup();
    }
    console.log(`\n${passed} passed, ${failures.length} failed${failures.length ? `: ${failures.join('; ')}` : ''}`);
    process.exit(failures.length ? 1 : 0);
})().catch((e) => {
    console.error(e);
    if (!process.env.MM_KEEP) cleanup();
    process.exit(1);
});
