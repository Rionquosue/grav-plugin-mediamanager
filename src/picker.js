// mediamanager-picker: stands in for the blueprint picker fields named in the
// plugin's `replace_pickers` setting. It keeps their value format and opens a
// compact Media Manager to choose, upload, move and rename.
//
//   mediapicker / filepicker  a file name relative to the field's folder, or a
//                             list of them with `multiple`
//   media (Admin2's field)    a file of the page (its name), a site library
//                             file (`media://path`) or a URL, from the field's
//                             `sources`; a list with `multiple`, in order

import { defineBrowser, gravApi, toast, esc, fontSample, applyFonts } from './browser.js';
import { rootForField, within, FONT_EXT } from './core.js';

defineBrowser();

const FIELD_TAG = window.__GRAV_FIELD_TAG || 'grav-mediamanager--mediamanager-picker';

const PICKER_STYLE = `
:host { display:block; min-width:0; max-width:100%; container-type:inline-size; font:inherit; color:var(--foreground,#111); }
* { box-sizing:border-box; }
.chips { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:.5rem; margin-bottom:.5rem; max-width:760px; }
@container (max-width:460px) { .chips { grid-template-columns:repeat(3,minmax(0,1fr)); } }
@container (max-width:260px) { .chips { grid-template-columns:repeat(2,minmax(0,1fr)); } }
.chip { position:relative; display:flex; flex-direction:column; gap:.3rem; min-width:0; padding:.3rem; border:1px solid var(--border,#ddd); border-radius:var(--radius,.5rem); background:var(--card,#fff); }
.chip .sq { position:relative; aspect-ratio:1; border-radius:4px; overflow:hidden; background:var(--muted,#f4f4f5); }
.chip img, .chip .ph { display:block; width:100%; height:100%; object-fit:contain; }
.chip .sq { container-type:inline-size; display:grid; place-items:center; }
.chip .font-sample { display:block; max-width:100%; overflow:hidden; white-space:nowrap; line-height:1.15; color:var(--foreground,#18181b); font-size:38cqi; }
.chip .font-sample.loading { visibility:hidden; }
.chip .sq > svg { width:42%; height:42%; color:var(--muted-foreground,#71717a); }
.chip img { cursor:zoom-in; }
dialog.viewer { width:auto; height:auto; max-width:none; max-height:none; padding:0; border:0; background:transparent; overflow:visible; cursor:zoom-out; }
dialog.viewer[open] { display:block; }
dialog.viewer::backdrop { background:rgba(0,0,0,.82); }
dialog.viewer img { display:block; max-width:94vw; max-height:92vh; object-fit:contain; border-radius:4px; }
dialog.viewer figcaption { color:#fff; text-align:center; font-size:.9em; margin-top:.5rem; }
.chip > span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:.8em; text-align:center; }
.chip button { position:absolute; border:0; cursor:pointer; color:#fff; background:rgba(0,0,0,.55); font-size:.95rem; line-height:1; width:1.6rem; height:1.6rem; border-radius:999px; display:grid; place-items:center; padding:0; }
.chip button:hover { background:rgba(0,0,0,.8); }
.chip [data-remove] { top:.3rem; right:.3rem; }
.row { display:flex; gap:.4rem; flex-wrap:wrap; }
.btn { display:inline-flex; align-items:center; gap:.35rem; padding:.42rem .75rem; border:1px solid var(--border,#ddd); border-radius:var(--radius,.5rem); background:var(--card,#fff); color:inherit; font:inherit; cursor:pointer; }
.btn:hover { background:var(--accent,#f4f4f5); }
.btn.primary { background:var(--primary,#2463eb); border-color:var(--primary,#2463eb); color:var(--primary-foreground,#fff); }
.btn:disabled { opacity:.45; cursor:default; }
.empty { color:var(--muted-foreground,#71717a); font-size:.9em; margin-bottom:.45rem; }
dialog { width:min(1100px,96vw); height:min(760px,92vh); padding:0; border:1px solid var(--border,#ddd); border-radius:var(--radius,.5rem); background:var(--card,#fff); color:var(--foreground,#111); }
dialog::backdrop { background:rgba(0,0,0,.45); }
dialog[open] { display:flex; flex-direction:column; }
.dh { display:flex; align-items:center; justify-content:space-between; padding:.7rem 1rem; border-bottom:1px solid var(--border,#ddd); font-weight:600; }
.db { flex:1; min-height:0; padding:.7rem 1rem; }
.df { display:flex; align-items:center; gap:.5rem; padding:.6rem 1rem; border-top:1px solid var(--border,#ddd); }
.df .info { flex:1; color:var(--muted-foreground,#71717a); font-size:.9em; }
.x { border:0; background:none; font-size:1.3rem; cursor:pointer; color:inherit; }
.chip .mv { bottom:.3rem; }
.chip .mv[data-dir="-1"] { left:.3rem; }
.chip .mv[data-dir="1"] { right:.3rem; }
.chip .mv:disabled { opacity:.3; cursor:default; }
.chip .ext { display:grid; place-items:center; font-size:.85rem; font-weight:600; color:var(--muted-foreground,#71717a); }
.dh .title { display:flex; align-items:center; gap:1rem; }
.tabs { display:inline-flex; gap:2px; padding:2px; border:1px solid var(--border,#ddd); border-radius:var(--radius,.5rem); background:var(--muted,#f4f4f5); font-weight:400; }
.tabs button { border:0; background:none; padding:.3rem .7rem; border-radius:calc(var(--radius,.5rem) - 2px); font:inherit; font-size:.9em; color:inherit; cursor:pointer; }
.tabs button[aria-selected=true] { background:var(--card,#fff); box-shadow:0 1px 2px rgba(0,0,0,.12); font-weight:600; }
.tabs button:disabled { opacity:.45; cursor:default; }
.urlpane { display:flex; flex-direction:column; gap:.6rem; max-width:640px; }
.urlpane[hidden] { display:none; }
.media-dialog .db { display:flex; flex-direction:column; overflow:hidden; }
.media-dialog .db mm-browser { flex:1; min-height:0; }
.urlpane input { padding:.5rem .7rem; border:1px solid var(--border,#ddd); border-radius:var(--radius,.5rem); background:var(--background,var(--card,#fff)); color:inherit; font:inherit; }
.urlpane img { max-width:100%; max-height:360px; object-fit:contain; border-radius:var(--radius,.5rem); background:var(--muted,#f4f4f5); }
.urlpane p { margin:0; color:var(--muted-foreground,#71717a); font-size:.9em; }
`;

const MEDIA_SOURCES = ['page', 'site', 'url'];
const SOURCE_LABELS = { page: 'This page', site: 'Media library', url: 'URL' };
const IMAGE_EXT = /\.(jpe?g|png|gif|webp|avif|svg|bmp)(\?|#|$)/i;
const isUrl = (v) => /^(https?:)?\/\//i.test(v) || v.startsWith('data:');
const isLibrary = (v) => v.startsWith('media://');
const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');

/** The page being edited, from Admin2's URL (/admin/pages/<route>). */
function pageRoute() {
    const base = (window.__GRAV_ADMIN_BASE || '/admin').replace(/\/$/, '');
    const path = decodeURIComponent(location.pathname);
    const prefix = `${base}/pages/`;
    if (!path.startsWith(prefix)) return null;
    let route = path.slice(prefix.length).replace(/\/+$/, '');
    route = route.replace(/^(edit|page)\//, '');
    if (!route || route === 'new' || route.startsWith('new/')) return null;
    return `/${route}`;
}

class MediaManagerPicker extends HTMLElement {
    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this._field = null;
        this._value = '';
        this._baseUrl = null;
        this._lastEmit = null;
    }

    set field(f) {
        this._field = f || {};
        this._target = null;
        this._render();
    }

    get field() {
        return this._field;
    }

    set value(v) {
        const s = JSON.stringify(v ?? '');
        if (s === this._lastEmit) return;
        this._value = v ?? (this.multiple ? [] : '');
        this._render();
    }

    get value() {
        return this._value;
    }

    get multiple() {
        return !!this._field?.multiple;
    }

    /** Standing in for Admin2's `media` field (page, library and URL sources). */
    get isMedia() {
        return this._field?.mm_type === 'media';
    }

    _sources() {
        const s = Array.isArray(this._field?.sources) ? this._field.sources.filter((x) => MEDIA_SOURCES.includes(x)) : [];
        return s.length ? s : MEDIA_SOURCES;
    }

    /** The library folder a `media` field starts in (its `folder`, inside user://media). */
    _libraryFolder() {
        return String(this._field?.folder ?? '').trim().replace(/^media:\/\//, '').replace(/^user:\/\/media\/?/, '').replace(/^\/+|\/+$/g, '');
    }

    connectedCallback() {
        this._render();
    }

    disconnectedCallback() {
        this._closeDialog();
        this._viewer?.close();
    }

    /** Large view of a chosen image; a click or tap anywhere, or Escape, closes it. */
    _openViewer(src, label) {
        this._viewer?.remove();
        const v = document.createElement('dialog');
        v.className = 'viewer';
        v.innerHTML = `<figure style="margin:0"><img src="${esc(src)}" alt="${esc(label)}"><figcaption>${esc(label)}</figcaption></figure>`;
        v.addEventListener('click', () => v.close());
        v.addEventListener('close', () => { v.remove(); if (this._viewer === v) this._viewer = null; });
        this.shadowRoot.appendChild(v);
        this._viewer = v;
        v.showModal();
    }

    /** Root and base folder for this field, or null when there isn't one (a page not saved yet). */
    target() {
        if (this._target !== undefined && this._target !== null) return this._target;
        const f = this._field || {};
        this._target = rootForField(f.folder, f.mm_scope, pageRoute());
        if (this._target && this._target.base === undefined) this._target.base = this._target.path || '';
        return this._target;
    }

    _values() {
        const v = this._value;
        if (Array.isArray(v)) return v.filter(Boolean).map(String);
        if (this.isMedia && this.multiple && typeof v === 'string') return v.split(',').map((x) => x.trim()).filter(Boolean);
        return v ? [String(v)] : [];
    }

    _emit(v) {
        this._value = v;
        this._lastEmit = JSON.stringify(v);
        this.dispatchEvent(new CustomEvent('change', { detail: v, bubbles: true }));
        this._render();
    }

    /** Base URLs of the page's folder and the site library, for a `media` field's thumbnails.
     *  Each is fetched the first time a value needs it, so files added later from another source get thumbnails too. */
    async _ensureMediaUrls() {
        this._mediaUrls ??= { page: '', site: '' };
        this._mediaAsked ??= new Set();
        const route = pageRoute();
        const want = this._values();
        const jobs = [];
        const fetch = (key, root) => {
            if (this._mediaAsked.has(key)) return;
            this._mediaAsked.add(key);
            jobs.push(gravApi().get('/mediamanager/list', { params: { root, path: '' } }).then((d) => { this._mediaUrls[key] = d.base_url || ''; }).catch(() => {}));
        };
        if (route && want.some((v) => !isUrl(v) && !isLibrary(v))) fetch('page', `page:${route}`);
        if (want.some(isLibrary)) fetch('site', 'media');
        if (!jobs.length) return;
        await Promise.all(jobs);
        this._render();
    }

    _mediaUrl(v) {
        if (isUrl(v)) return v;
        const u = this._mediaUrls || {};
        if (isLibrary(v)) return u.site ? `${u.site}/${encPath(v.slice(8))}` : '';
        return u.page ? `${u.page}/${encPath(v)}` : '';
    }

    _mediaLabel(v) {
        if (isLibrary(v)) return v.slice(8);
        if (isUrl(v)) {
            try {
                return new URL(v, location.href).pathname.split('/').pop() || v;
            } catch {
                return v;
            }
        }
        return v;
    }

    async _ensureBaseUrl() {
        if (this.isMedia) return this._ensureMediaUrls();
        const t = this.target();
        if (!t || this._baseUrl !== null) return;
        this._baseUrl = '';
        try {
            const data = await gravApi().get('/mediamanager/list', { params: { root: t.root, path: '' } });
            this._baseUrl = data.base_url || '';
            this._render();
        } catch {
            /* thumbnails stay as placeholders */
        }
    }

    _url(value) {
        const t = this.target();
        if (!this._baseUrl || !t) return '';
        const rel = t.base ? `${t.base}/${value}` : value;
        return `${this._baseUrl}/${rel.split('/').map(encodeURIComponent).join('/')}`;
    }

    _render() {
        if (!this._field) return;
        const vals = this._values();
        const media = this.isMedia;
        const t = media ? null : this.target();
        const canOpen = media ? this._sources().some((s) => s !== 'page' || pageRoute()) : !!t;
        if (vals.length && (media || this._baseUrl === null)) this._ensureBaseUrl();
        const keepDialog = this._dialog;
        const many = media && this.multiple && vals.length > 1;
        const chip = (v, i) => {
            const url = media ? this._mediaUrl(v) : this._url(v);
            const label = media ? this._mediaLabel(v) : v;
            const img = url && (IMAGE_EXT.test(v) || (media && isUrl(v))) && this._field.preview_images !== false;
            const ext = (label.split('?')[0].split('.').pop() || '').toUpperCase().slice(0, 4);
            const font = url && FONT_EXT.test(v);
            const thumb = img ? `<img src="${esc(url)}" alt="" data-thumb>` : font ? fontSample(url, 'Aa') : `<span class="ph ext">${esc(ext)}</span>`;
            const move = many ? `<button type="button" class="mv" data-move="${i}:-1" data-dir="-1" aria-label="Move earlier"${i === 0 ? ' disabled' : ''}>‹</button><button type="button" class="mv" data-move="${i}:1" data-dir="1" aria-label="Move later"${i === vals.length - 1 ? ' disabled' : ''}>›</button>` : '';
            return `<div class="chip"><div class="sq">${thumb}${move}<button type="button" data-remove="${i}" aria-label="Remove ${esc(label)}">×</button></div><span title="${esc(v)}">${esc(label)}</span></div>`;
        };
        const emptyText = media ? 'No media chosen.' : t ? 'No file chosen.' : 'Save the page first to add its media.';
        this.shadowRoot.innerHTML = `<style>${PICKER_STYLE}</style>
${vals.length ? `<div class="chips">${vals.map(chip).join('')}</div>` : `<div class="empty">${emptyText}</div>`}
<div class="row"><button type="button" class="btn" data-open${canOpen ? '' : ' disabled'}>${media ? (this.multiple ? 'Add media…' : vals.length ? 'Change…' : 'Select media…') : 'Browse media…'}</button>${vals.length ? '<button type="button" class="btn" data-clear>Clear</button>' : ''}</div>`;
        if (keepDialog) this.shadowRoot.appendChild(keepDialog);
        this.shadowRoot.querySelector('[data-open]').addEventListener('click', () => this._openDialog());
        this.shadowRoot.querySelector('[data-clear]')?.addEventListener('click', () => this._emit(this.multiple ? [] : ''));
        applyFonts(this.shadowRoot);
        for (const img of this.shadowRoot.querySelectorAll('img[data-thumb]')) {
            img.addEventListener('error', () => img.replaceWith(Object.assign(document.createElement('span'), { className: 'ph' })), { once: true });
            img.addEventListener('click', () => this._openViewer(img.src, img.closest('.chip').querySelector(':scope > span').textContent));
        }
        for (const b of this.shadowRoot.querySelectorAll('[data-remove]')) {
            b.addEventListener('click', () => {
                const next = vals.filter((_, i) => i !== +b.dataset.remove);
                this._emit(this.multiple ? next : '');
            });
        }
        for (const b of this.shadowRoot.querySelectorAll('[data-move]')) {
            b.addEventListener('click', () => {
                const [i, d] = b.dataset.move.split(':').map(Number);
                const next = [...vals];
                [next[i], next[i + d]] = [next[i + d], next[i]];
                this._emit(next);
            });
        }
    }

    _openDialog() {
        if (this.isMedia) return this._openMediaDialog();
        const t = this.target();
        if (!t || this._dialog) return;
        const d = document.createElement('dialog');
        d.innerHTML = `<div class="dh"><span>${esc(this._field.label || 'Choose media')}</span><button class="x" type="button" data-close aria-label="Close">×</button></div>
<div class="db"></div>
<div class="df"><span class="info">${this.multiple ? 'Select one or more files.' : 'Select a file.'} Double-click picks at once. Drop files anywhere to upload them here.</span><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" data-pick disabled>Select</button></div>`;
        const browser = document.createElement('mm-browser');
        browser.setAttribute('mode', 'picker');
        browser.api = gravApi();
        browser.root = t.root;
        browser.path = t.path || '';
        browser.base = t.base || '';
        browser.multiple = this.multiple;
        browser.accept = Array.isArray(this._field.accept) ? this._field.accept : this._field.accept ? [this._field.accept] : [];
        d.querySelector('.db').appendChild(browser);
        const pickBtn = d.querySelector('[data-pick]');
        const selectedFiles = () => browser.selectedItems().filter((i) => !i.isFolder);
        browser.addEventListener('mm-select', () => {
            pickBtn.disabled = selectedFiles().length === 0;
        });
        browser.addEventListener('mm-pick', (e) => this._pick(e.detail.items));
        pickBtn.addEventListener('click', () => this._pick(selectedFiles()));
        for (const c of d.querySelectorAll('[data-close]')) c.addEventListener('click', () => this._closeDialog());
        d.addEventListener('cancel', (e) => {
            // Escape closes menus and modals inside the browser first.
            if (browser.shadowRoot.querySelector('.menu,.backdrop')) e.preventDefault();
            else this._closeDialog();
        });
        d.addEventListener('close', () => this._closeDialog());
        this._dialog = d;
        this.shadowRoot.appendChild(d);
        d.showModal();
    }

    /**
     * Admin2's "Select media" window, as the full Media Manager: one source at
     * a time (this page, the site library or a URL), switched at the top.
     */
    _openMediaDialog() {
        if (this._dialog) return;
        const route = pageRoute();
        const sources = this._sources();
        const usable = (s) => s !== 'page' || !!route;
        const first = this._values()[0];
        const fromValue = first ? (isUrl(first) ? 'url' : isLibrary(first) ? 'site' : 'page') : null;
        let source = [fromValue, 'page', 'site', 'url'].find((s) => s && sources.includes(s) && usable(s));
        const tabs = sources.length > 1
            ? `<span class="tabs" role="tablist">${sources.map((s) => `<button type="button" role="tab" data-src="${s}"${usable(s) ? '' : ' disabled title="Save the page first to use its media"'}>${SOURCE_LABELS[s]}</button>`).join('')}</span>`
            : '';
        const d = document.createElement('dialog');
        d.className = 'media-dialog';
        d.innerHTML = `<div class="dh"><span class="title"><span>${esc(this._field.label ? `${this._field.label}: select media` : 'Select media')}</span>${tabs}</span><button class="x" type="button" data-close aria-label="Close">×</button></div>
<div class="db"><div class="urlpane" hidden><label for="mm-url">Address of an image or file</label><input id="mm-url" type="url" placeholder="https://example.com/picture.jpg" autocomplete="off"><img alt="" hidden><p>The address is saved as it is; nothing is uploaded.</p></div></div>
<div class="df"><span class="info"></span><button class="btn" type="button" data-close>Cancel</button><button class="btn primary" type="button" data-pick disabled>Select</button></div>`;
        const browser = document.createElement('mm-browser');
        browser.setAttribute('mode', 'picker');
        browser.api = gravApi();
        browser.multiple = this.multiple;
        browser.accept = Array.isArray(this._field.accept) ? this._field.accept : this._field.accept ? [this._field.accept] : [];
        d.querySelector('.db').appendChild(browser);
        const urlPane = d.querySelector('.urlpane');
        const urlInput = urlPane.querySelector('input');
        const urlImg = urlPane.querySelector('img');
        const pickBtn = d.querySelector('[data-pick]');
        const info = d.querySelector('.info');
        const selectedFiles = () => browser.selectedItems().filter((i) => !i.isFolder);
        const update = () => {
            pickBtn.disabled = source === 'url' ? !isUrl(urlInput.value.trim()) : selectedFiles().length === 0;
        };
        const show = (s, first = false) => {
            source = s;
            for (const b of d.querySelectorAll('[data-src]')) b.setAttribute('aria-selected', String(b.dataset.src === s));
            const url = s === 'url';
            urlPane.hidden = !url;
            browser.style.display = url ? 'none' : '';
            info.textContent = url
                ? 'Type the address of a file on another site.'
                : `${this.multiple ? 'Select one or more files.' : 'Select a file.'} Double-click picks at once. Drop files anywhere to upload them here.`;
            if (first && s !== 'url') { /* the browser loads its starting folder itself */ } else if (s === 'page') browser.open({ root: `page:${route}`, path: '', base: '' });
            else if (s === 'site') browser.open({ root: 'media', path: this._libraryFolder(), base: '' });
            else urlInput.focus();
            update();
        };
        browser.root = source === 'page' ? `page:${route}` : 'media';
        browser.path = source === 'site' ? this._libraryFolder() : '';
        browser.base = '';
        for (const b of d.querySelectorAll('[data-src]')) b.addEventListener('click', () => { if (b.dataset.src !== source) show(b.dataset.src); });
        browser.addEventListener('mm-select', update);
        browser.addEventListener('mm-pick', (e) => this._pickMedia(source, e.detail.items));
        urlInput.addEventListener('input', () => {
            const v = urlInput.value.trim();
            urlImg.hidden = !(isUrl(v) && IMAGE_EXT.test(v));
            if (!urlImg.hidden) urlImg.src = v;
            update();
        });
        urlInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !pickBtn.disabled) {
                e.preventDefault();
                pickBtn.click();
            }
        });
        urlImg.addEventListener('error', () => { urlImg.hidden = true; });
        pickBtn.addEventListener('click', () => {
            if (source === 'url') this._pickValues([urlInput.value.trim()]);
            else this._pickMedia(source, selectedFiles());
        });
        for (const c of d.querySelectorAll('[data-close]')) c.addEventListener('click', () => this._closeDialog());
        d.addEventListener('cancel', (e) => {
            if (browser.shadowRoot?.querySelector('.menu,.backdrop,.viewer,.dd-panel')) e.preventDefault();
            else this._closeDialog();
        });
        d.addEventListener('close', () => this._closeDialog());
        this._dialog = d;
        this.shadowRoot.appendChild(d);
        d.showModal();
        show(source, true);
    }

    _pickMedia(source, items) {
        const files = items.filter((i) => !i.isFolder);
        if (!files.length) return;
        this._pickValues(files.map((f) => (source === 'site' ? `media://${f.path}` : f.path)));
    }

    _pickValues(vals) {
        if (!vals.length) return;
        if (this.multiple) {
            const cur = this._values();
            this._emit([...cur, ...vals.filter((v) => !cur.includes(v))]);
        } else {
            this._emit(vals[0]);
        }
        this._closeDialog();
    }

    _closeDialog() {
        const d = this._dialog;
        if (!d) return;
        this._dialog = null;
        if (d.open) d.close();
        d.remove(); // disconnects <mm-browser>, which drops its listeners and media
    }

    _pick(items) {
        const t = this.target();
        const files = items.filter((i) => !i.isFolder);
        if (!files.length || !t) return;
        const rel = [];
        for (const f of files) {
            if (t.base && !within(f.path, t.base)) {
                toast(`${f.name} is outside ${t.base}; choose a file inside it.`, 'warning');
                return;
            }
            rel.push(t.base ? f.path.slice(t.base.length + 1) : f.path);
        }
        if (this.multiple) {
            const cur = this._values();
            this._emit([...cur, ...rel.filter((r) => !cur.includes(r))]);
        } else {
            this._emit(rel[0]);
        }
        this._baseUrl = null;
        this._closeDialog();
    }
}

if (!customElements.get(FIELD_TAG)) customElements.define(FIELD_TAG, MediaManagerPicker);
