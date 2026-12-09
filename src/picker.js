// mediamanager-picker: stands in for the blueprint picker fields named in the
// plugin's `replace_pickers` setting. It keeps their value format (a file name
// relative to the field's folder, or a list of them with `multiple`) and
// opens a compact Media Manager to choose, upload, move and rename.

import { defineBrowser, gravApi, toast, esc } from './browser.js';
import { rootForField, within } from './core.js';

defineBrowser();

const FIELD_TAG = window.__GRAV_FIELD_TAG || 'grav-mediamanager--mediamanager-picker';

const PICKER_STYLE = `
:host { display:block; font:inherit; color:var(--foreground,#111); }
* { box-sizing:border-box; }
.chips { display:flex; flex-wrap:wrap; gap:.4rem; margin-bottom:.45rem; }
.chip { display:flex; align-items:center; gap:.45rem; padding:.25rem .35rem .25rem .25rem; border:1px solid var(--border,#ddd); border-radius:var(--radius,.5rem); background:var(--card,#fff); max-width:100%; }
.chip img, .chip .ph { width:36px; height:36px; object-fit:cover; border-radius:4px; background:var(--muted,#f4f4f5); flex:none; }
.chip span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:.9em; }
.chip button { border:0; background:none; cursor:pointer; color:var(--muted-foreground,#71717a); font-size:1rem; line-height:1; padding:.1rem .3rem; }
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
`;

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

    connectedCallback() {
        this._render();
    }

    disconnectedCallback() {
        this._closeDialog();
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
        return v ? [String(v)] : [];
    }

    _emit(v) {
        this._value = v;
        this._lastEmit = JSON.stringify(v);
        this.dispatchEvent(new CustomEvent('change', { detail: v, bubbles: true }));
        this._render();
    }

    async _ensureBaseUrl() {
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
        const t = this.target();
        if (vals.length && this._baseUrl === null) this._ensureBaseUrl();
        const keepDialog = this._dialog;
        this.shadowRoot.innerHTML = `<style>${PICKER_STYLE}</style>
${vals.length ? `<div class="chips">${vals.map((v, i) => {
            const url = this._url(v);
            const img = url && /\.(jpe?g|png|gif|webp|avif|svg|bmp)$/i.test(v) && this._field.preview_images !== false;
            return `<div class="chip">${img ? `<img src="${esc(url)}" alt="">` : '<span class="ph"></span>'}<span title="${esc(v)}">${esc(v)}</span><button type="button" data-remove="${i}" aria-label="Remove ${esc(v)}">×</button></div>`;
        }).join('')}</div>` : `<div class="empty">${t ? 'No file chosen.' : 'Save the page first to add its media.'}</div>`}
<div class="row"><button type="button" class="btn" data-open${t ? '' : ' disabled'}>Browse media…</button>${vals.length ? '<button type="button" class="btn" data-clear>Clear</button>' : ''}</div>`;
        if (keepDialog) this.shadowRoot.appendChild(keepDialog);
        this.shadowRoot.querySelector('[data-open]').addEventListener('click', () => this._openDialog());
        this.shadowRoot.querySelector('[data-clear]')?.addEventListener('click', () => this._emit(this.multiple ? [] : ''));
        for (const b of this.shadowRoot.querySelectorAll('[data-remove]')) {
            b.addEventListener('click', () => {
                const next = vals.filter((_, i) => i !== +b.dataset.remove);
                this._emit(this.multiple ? next : '');
            });
        }
    }

    _openDialog() {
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
