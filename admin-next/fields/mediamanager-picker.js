// Media Manager for Admin2. Built from src/ by build.mjs; edit the sources, then run `node build.mjs`.
(() => {
// ---- src/core.js ----
// Media Manager: logic with no DOM, shared by the page and the picker and
// tested on its own (tests/js/core.test.mjs).

const KINDS = ['image', 'video', 'audio', 'font', 'document', 'folder'];

const KIND_LABELS = {
    image: 'Images',
    video: 'Video',
    audio: 'Audio',
    font: 'Fonts',
    document: 'Documents',
    folder: 'Folders',
};

/** Font file extensions: the font kind, shown in their own face. */
const FONT_EXT = /\.(ttf|otf|woff2?)(\?|#|$)/i;

function parentPath(path) {
    const i = path.lastIndexOf('/');
    return i < 0 ? '' : path.slice(0, i);
}

function joinPath(dir, name) {
    return dir ? `${dir}/${name}` : name;
}

function baseName(path) {
    const i = path.lastIndexOf('/');
    return i < 0 ? path : path.slice(i + 1);
}

/** Whether path is ancestor or inside it. */
function within(path, ancestor) {
    return ancestor === '' || path === ancestor || path.startsWith(`${ancestor}/`);
}

function humanSize(bytes) {
    if (!Number.isFinite(bytes) || bytes < 0) return '';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let n = bytes;
    let u = 0;
    while (n >= 1024 && u < units.length - 1) {
        n /= 1024;
        u++;
    }
    return `${u === 0 ? n : n.toFixed(n < 10 ? 1 : 0)} ${units[u]}`;
}

/**
 * Selection rules:
 *  - the tile checkbox toggles an item and turns multi-select on;
 *  - once two or more items are selected (or multi-select is on), a plain
 *    click adds to the selection instead of replacing it;
 *  - Ctrl/Cmd+click toggles one item; Shift+click selects the range from the
 *    anchor (Ctrl+Shift adds the range to what's already selected);
 *  - selectAll / clear for Ctrl+A / Ctrl+D.
 */
class Selection {
    constructor() {
        this.order = [];
        this.selected = new Set();
        this.anchor = null;
        this.focus = null;
        this.multi = false;
    }

    /** The items in view, in display order. Drops selected items that are gone. */
    setItems(ids) {
        this.order = ids.slice();
        const present = new Set(ids);
        for (const id of [...this.selected]) {
            if (!present.has(id)) this.selected.delete(id);
        }
        if (this.anchor !== null && !present.has(this.anchor)) this.anchor = null;
        if (this.focus !== null && !present.has(this.focus)) this.focus = null;
        if (this.selected.size === 0) this.multi = false;
    }

    has(id) {
        return this.selected.has(id);
    }

    get size() {
        return this.selected.size;
    }

    list() {
        return this.order.filter((id) => this.selected.has(id));
    }

    click(id, { ctrl = false, shift = false, checkbox = false } = {}) {
        if (checkbox) {
            this.multi = true;
            if (this.selected.has(id)) {
                this.selected.delete(id);
            } else {
                this.selected.add(id);
            }
            this.anchor = id;
            this.focus = this.selected.has(id) ? id : this.focus;
            if (this.selected.size === 0) this.multi = false;
            return;
        }
        if (shift && this.anchor !== null && this.order.includes(this.anchor)) {
            const a = this.order.indexOf(this.anchor);
            const b = this.order.indexOf(id);
            const [lo, hi] = a < b ? [a, b] : [b, a];
            if (!ctrl) this.selected.clear();
            for (let i = lo; i <= hi; i++) this.selected.add(this.order[i]);
            this.focus = id;
            return;
        }
        if (ctrl) {
            if (this.selected.has(id)) {
                this.selected.delete(id);
            } else {
                this.selected.add(id);
            }
            this.anchor = id;
            this.focus = this.selected.has(id) ? id : null;
            if (this.selected.size === 0) this.multi = false;
            return;
        }
        if (this.multi || this.selected.size >= 2) {
            // Adding to a multi-selection; clicking one already in it just shows it.
            this.selected.add(id);
            this.multi = true;
            this.anchor = id;
            this.focus = id;
            return;
        }
        this.selected.clear();
        this.selected.add(id);
        this.anchor = id;
        this.focus = id;
    }

    /** Make id the only selection (what a drag or right-click on an unselected item does). */
    only(id) {
        this.selected.clear();
        this.selected.add(id);
        this.anchor = id;
        this.focus = id;
        this.multi = false;
    }

    set(ids) {
        this.selected = new Set(ids.filter((id) => this.order.includes(id)));
        this.anchor = ids.length ? ids[ids.length - 1] : null;
        this.focus = this.anchor;
        this.multi = this.selected.size >= 2;
    }

    selectAll() {
        this.selected = new Set(this.order);
        this.multi = this.selected.size >= 2;
        if (this.focus === null && this.order.length) this.focus = this.order[0];
    }

    clear() {
        this.selected.clear();
        this.multi = false;
        this.anchor = null;
        this.focus = null;
    }
}

/**
 * Remembers what was dropped on "Up one layer", so that opening the parent
 * folder (and only that) selects those items, until any other move happens.
 */
class UpLayerCache {
    constructor() {
        this.entry = null;
    }

    /** dest: the folder the items went to; paths: their new paths. */
    record(root, dest, paths) {
        this.entry = paths.length ? { root, dest, paths: paths.slice() } : null;
    }

    /** Any other move action forgets the cache. */
    invalidate() {
        this.entry = null;
    }

    /**
     * Call on opening a folder. Returns the paths to select, once, when the
     * folder is where the cached items went; null otherwise.
     */
    take(root, path) {
        if (!this.entry) return null;
        if (this.entry.root === root && this.entry.dest === path) {
            const paths = this.entry.paths;
            this.entry = null;
            return paths;
        }
        return null;
    }

    peek() {
        return this.entry;
    }
}

/** @param {{query?: string, kinds?: Set<string>}} filter */
function filterItems(items, { query = '', kinds = null } = {}) {
    const q = query.trim().toLowerCase();
    return items.filter((it) => {
        if (kinds && kinds.size < KINDS.length) {
            const k = it.isFolder ? 'folder' : KINDS.includes(it.kind) ? it.kind : 'document';
            if (!kinds.has(k)) return false;
        }
        return !q || it.name.toLowerCase().includes(q);
    });
}

function sortItems(items, key = 'custom', dir = 'asc') {
    const mul = dir === 'desc' ? -1 : 1;
    const cmp = {
        name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
        size: (a, b) => (a.size || 0) - (b.size || 0),
        modified: (a, b) => (a.modified || 0) - (b.modified || 0),
        type: (a, b) => (a.ext || '').localeCompare(b.ext || '') || a.name.localeCompare(b.name),
    }[key];
    if (!cmp) return items.slice(); // custom: server order
    return items.slice().sort((a, b) => cmp(a, b) * mul);
}

/**
 * New order of names after dropping `moving` before `beforeName` (null = at
 * the end). Names not in `names` are ignored.
 */
function reorder(names, moving, beforeName) {
    const set = new Set(moving.filter((n) => names.includes(n)));
    if (!set.size) return names.slice();
    const rest = names.filter((n) => !set.has(n));
    const block = names.filter((n) => set.has(n));
    let at = beforeName === null || set.has(beforeName) ? -1 : rest.indexOf(beforeName);
    if (beforeName !== null && set.has(beforeName)) {
        // Dropped on one of the moved items: keep the block where that item was.
        const idx = names.indexOf(beforeName);
        at = rest.findIndex((n) => names.indexOf(n) > idx);
    }
    if (at < 0) at = rest.length;
    return [...rest.slice(0, at), ...block, ...rest.slice(at)];
}

/**
 * Which of the dragged paths may be dropped into folder `dest`: never a
 * folder into itself or below itself, and nothing already in dest.
 */
function movableInto(paths, dest, folderPaths = new Set()) {
    return paths.filter((p) => {
        if (parentPath(p) === dest) return false;
        if (folderPaths.has(p) && within(dest, p)) return false;
        return true;
    });
}

/** Client-side preview of a prefix/suffix rename on one file name. */
function affixName(name, prefix, suffix, keepExt = true) {
    const dot = name.lastIndexOf('.');
    if (keepExt && dot > 0) return prefix + name.slice(0, dot) + suffix + name.slice(dot);
    return prefix + name + suffix;
}

function randomId() {
    const a = new Uint8Array(16);
    globalThis.crypto.getRandomValues(a);
    return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Split a file into chunk descriptors for the upload loop. */
function chunkPlan(total, size = 4 * 1024 * 1024) {
    const out = [];
    for (let o = 0; o < total; o += size) out.push([o, Math.min(total, o + size)]);
    if (!out.length) out.push([0, 0]);
    return out;
}

/** Map a blueprint field's folder (and scope) to a Media Manager root and path. */
function rootForField(folder, scope, pageRoute) {
    const f = (folder || '@self').trim();
    if (['@self', 'self@', '@self@', '@self/', 'self@/', ''].includes(f)) {
        return pageRoute ? { root: `page:${pageRoute}`, path: '' } : null;
    }
    const m = /^user:\/\/media\/?(.*)$/.exec(f);
    if (m) return { root: 'media', path: m[1].replace(/\/+$/, ''), base: m[1].replace(/\/+$/, '') };
    return { root: `folder:${scope || ''}|${f}`, path: '' };
}

// ---- src/browser.js ----
// <mm-browser>: the Media Manager file browser, used full-size by the Media
// Manager page and compact (mode="picker") inside the picker field's dialog.


const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const ICONS = {
    folder: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.3l2 2h8.7A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z" fill="currentColor" opacity=".85"/></svg>',
    up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5l-6 6h4v8h4v-8h4z" fill="currentColor"/></svg>',
    video: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 9v6l5-3z" fill="currentColor"/></svg>',
    audio: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 17.5V6l10-2v11.5" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="7" cy="17.5" r="2.5" fill="currentColor"/><circle cx="17" cy="15.5" r="2.5" fill="currentColor"/></svg>',
    document: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M14 3v4h4M9 12h6M9 15h6M9 18h4" stroke="currentColor" stroke-width="1.4"/></svg>',
    font: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19l5-14h1l5 14M6.2 13.5h6.6M15.5 19v-1.2a2.7 2.7 0 0 1 5 0V19m0-5.5V19" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    image: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="9" cy="10" r="2" fill="currentColor"/><path d="M4 18l5-5 4 4 3-3 4 4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
    trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
    upload: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M4 15v4h16v-4" fill="none" stroke="currentColor" stroke-width="1.9"/></svg>',
    newfolder: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.3l2 2h8.7A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 10v6M9 13h6" stroke="currentColor" stroke-width="1.8"/></svg>',
    move: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h14M13 6.5L18.5 12 13 17.5" fill="none" stroke="currentColor" stroke-width="1.9"/></svg>',
    rename: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
    bulk: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18l4-11 4 11M4.5 14h5M14 7h6M14 12h6M14 17h6" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
    checkall: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M7.5 12.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
    checknone: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke="currentColor" stroke-width="1.8"/></svg>',
    grid: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" fill="currentColor"/></svg>',
    list: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" stroke-width="2"/></svg>',
};

const STYLE = `
:host { display:block; color:var(--foreground,#111); font:14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif; --mm-r:var(--radius,.5rem); --mm-tile:132px; }
:host([mode=picker]) { --mm-tile:104px; height:100%; }
* { box-sizing:border-box; }
[hidden] { display:none !important; }
button, input, select, textarea { font:inherit; color:inherit; }
.bar .btn, .bar select { font-size:.92em; }
button { cursor:pointer; }
.mm { container-type:inline-size; display:flex; flex-direction:column; gap:.6rem; height:100%; min-height:420px; position:relative; }
/* Toolbar: one row on wide screens with a short search; on narrow ones the search sits on its own row above the management bar. */
.filters { display:grid; grid-template-columns:1fr; gap:.5rem; }
.search { position:relative; }
.search input { width:100%; padding:.45rem .7rem .45rem 2rem; border:1px solid var(--border,#ddd); border-radius:var(--mm-r); background:var(--card,#fff); }
.search svg { position:absolute; left:.6rem; top:50%; width:14px; height:14px; transform:translateY(-50%); opacity:.55; }
.bar { display:flex; flex-wrap:wrap; gap:.35rem; align-items:center; }
@container (min-width: 900px) {
  .filters { grid-template-columns:minmax(140px,210px) 1fr; align-items:center; }
}
.btn { display:inline-flex; align-items:center; gap:.3rem; padding:.4rem .6rem; border:1px solid var(--border,#ddd); border-radius:var(--mm-r); background:var(--card,#fff); white-space:nowrap; }
.btn:hover:not(:disabled) { background:var(--accent,#f4f4f5); }
.btn:disabled { opacity:.45; cursor:default; }
.btn.primary { background:var(--primary,#2463eb); border-color:var(--primary,#2463eb); color:var(--primary-foreground,#fff); }
.btn.danger { color:var(--destructive,#ef4444); }
.btn.icon { padding:.4rem .45rem; }
.btn svg { width:16px; height:16px; }
.sep { width:1px; align-self:stretch; background:var(--border,#ddd); margin:0 .15rem; }
.spacer { flex:1; }
:host([mode=picker]) .bar .label { display:none; }
.dd { position:relative; }
.dd-panel { position:absolute; z-index:30; top:calc(100% + 4px); left:0; min-width:190px; padding:.4rem; background:var(--popover,var(--card,#fff)); border:1px solid var(--border,#ddd); border-radius:var(--mm-r); box-shadow:0 8px 24px rgba(0,0,0,.14); }
.dd-panel label { display:flex; gap:.5rem; align-items:center; padding:.3rem .45rem; border-radius:calc(var(--mm-r) - 2px); cursor:pointer; }
.dd-panel label:hover { background:var(--accent,#f4f4f5); }
.dd-panel hr { border:0; border-top:1px solid var(--border,#ddd); margin:.3rem 0; }
.nav { display:flex; align-items:center; gap:.5rem; flex-wrap:wrap; min-height:2rem; }
.nav select { padding:.3rem .5rem; border:1px solid var(--border,#ddd); border-radius:var(--mm-r); background:var(--card,#fff); }
.crumbs { display:flex; flex-wrap:wrap; align-items:center; gap:.15rem; }
.crumb { border:1px dashed transparent; background:none; padding:.15rem .4rem; border-radius:calc(var(--mm-r) - 2px); color:var(--primary,#2463eb); }
.crumb:last-child { color:inherit; font-weight:600; cursor:default; }
.crumb.over { border-color:var(--primary,#2463eb); background:var(--accent,#f4f4f5); }
.crumbs .slash { opacity:.45; }
.crumbs .dd { display:inline-flex; align-items:center; }
.crumb-dd { border:0; background:none; padding:.15rem .25rem; margin-left:-.1rem; border-radius:calc(var(--mm-r) - 2px); color:var(--muted-foreground,#71717a); line-height:1; }
.crumb-dd:hover, .crumb-dd[aria-expanded=true] { background:var(--accent,#f4f4f5); color:inherit; }
.dd-panel.folders { max-height:320px; overflow:auto; padding:.3rem; }
.dd-panel.folders button { display:flex; gap:.45rem; align-items:center; width:100%; text-align:left; border:0; background:none; padding:.32rem .5rem; border-radius:calc(var(--mm-r) - 2px); white-space:nowrap; }
.dd-panel.folders button:hover { background:var(--accent,#f4f4f5); }
.dd-panel.folders button.on { font-weight:600; color:var(--primary,#2463eb); }
.dd-panel.folders svg { width:15px; height:15px; flex:none; color:var(--primary,#2463eb); }
.body { display:grid; grid-template-columns:minmax(0,1fr) clamp(240px,30%,380px); gap:.8rem; flex:1; min-height:0; }
:host([mode=picker]) .body { grid-template-columns:minmax(0,1fr) clamp(200px,28%,300px); }
@container (max-width: 560px) { .body { grid-template-columns:1fr; } .preview { max-height:none; } }
.pane { position:relative; border:1px solid var(--border,#ddd); border-radius:var(--mm-r); background:var(--card,#fff); min-height:0; overflow:auto; }
/* The navigator frame: file actions across the top, the scrolling grid below. */
.frame { display:flex; flex-direction:column; min-height:0; border:1px solid var(--border,#ddd); border-radius:var(--mm-r); background:var(--card,#fff); overflow:hidden; }
.opsbar { flex:none; padding:.45rem .55rem; border-bottom:1px solid var(--border,#ddd); background:color-mix(in srgb,var(--muted,#f4f4f5) 55%,var(--card,#fff)); }
.gridpane { position:relative; flex:1; min-height:var(--mm-rows-min,0px); overflow:auto; }
/* On the page the grid keeps four rows: let the frame and body grow to fit it instead of clipping. */
:host(:not([mode=picker])) .body, :host(:not([mode=picker])) .frame { min-height:auto; }
.grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(var(--mm-tile),1fr)); gap:.6rem; padding:.7rem; align-content:start; min-height:100%; }
.grid.list { grid-template-columns:1fr; gap:2px; }
.tile { position:relative; display:flex; flex-direction:column; border:1px solid var(--border,#ddd); border-radius:var(--mm-r); background:var(--background,var(--card,#fff)); user-select:none; outline:none; }
.tile:hover { border-color:color-mix(in srgb,var(--primary,#2463eb) 45%,var(--border,#ddd)); }
.tile.sel { border-color:var(--primary,#2463eb); box-shadow:0 0 0 2px color-mix(in srgb,var(--primary,#2463eb) 35%,transparent); }
.tile.focus { outline:2px solid var(--primary,#2463eb); outline-offset:1px; }
.tile.over { border-color:var(--primary,#2463eb); background:color-mix(in srgb,var(--primary,#2463eb) 12%,transparent); }
.tile.drop-before::before, .tile.drop-after::after { content:""; position:absolute; top:4px; bottom:4px; width:3px; border-radius:2px; background:var(--primary,#2463eb); }
.tile.drop-before::before { left:-5px; } .tile.drop-after::after { right:-5px; }
.grid.list .tile.drop-before::before { left:4px; right:4px; top:-3px; bottom:auto; height:3px; width:auto; }
.grid.list .tile.drop-after::after { left:4px; right:4px; bottom:-3px; top:auto; height:3px; width:auto; }
.tile.dragging { opacity:.45; }
.thumb { aspect-ratio:1; display:grid; place-items:center; overflow:hidden; border-radius:calc(var(--mm-r) - 1px) calc(var(--mm-r) - 1px) 0 0; background:var(--muted,#f4f4f5); color:var(--muted-foreground,#71717a); }
.thumb img { width:100%; height:100%; object-fit:contain; pointer-events:none; }
.thumb svg { width:42%; height:42%; }
.thumb { container-type:inline-size; }
.font-sample { display:block; max-width:100%; overflow:hidden; white-space:nowrap; text-align:center; line-height:1.15; color:var(--foreground,#18181b); font-size:38cqi; }
.font-sample.loading { visibility:hidden; }
.tile.folder .thumb, .tile.up .thumb { color:var(--primary,#2463eb); background:color-mix(in srgb,var(--primary,#2463eb) 8%,var(--muted,#f4f4f5)); }
.meta { padding:.35rem .5rem .45rem; min-width:0; }
.name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:.86em; font-weight:500; }
.sub { font-size:.76em; color:var(--muted-foreground,#71717a); }
.check { position:absolute; top:6px; left:6px; z-index:2; width:22px; height:22px; display:grid; place-items:center; border-radius:6px; background:color-mix(in srgb,var(--card,#fff) 88%,transparent); box-shadow:0 1px 3px rgba(0,0,0,.2); opacity:0; transition:opacity .12s; cursor:pointer; }
.check input { margin:0; cursor:pointer; }
.tile:hover .check, .tile.sel .check, .mm.multi .check { opacity:1; }
.grid.list .tile { flex-direction:row; align-items:center; border-radius:calc(var(--mm-r) - 2px); }
.grid.list .thumb { width:40px; height:40px; flex:none; border-radius:4px; margin:4px 4px 4px 36px; }
.grid.list .check { top:50%; transform:translateY(-50%); opacity:1; box-shadow:none; background:none; }
.grid.list .meta { display:flex; gap:1rem; align-items:center; flex:1; }
.grid.list .name { flex:1; }
.empty { grid-column:1/-1; padding:2rem; text-align:center; color:var(--muted-foreground,#71717a); }
/* While dragging, Delete, New folder and Move take drops. */
.mm.dragging .opsbar [data-drop=op] { border-style:dashed; border-color:color-mix(in srgb,var(--primary,#2463eb) 55%,var(--border,#ddd)); }
.mm.dragging .opsbar [data-drop=op].danger { border-color:color-mix(in srgb,var(--destructive,#ef4444) 60%,var(--border,#ddd)); }
.opsbar [data-drop=op].over { border-style:solid; border-color:var(--primary,#2463eb); background:color-mix(in srgb,var(--primary,#2463eb) 14%,var(--card,#fff)); box-shadow:0 0 0 2px color-mix(in srgb,var(--primary,#2463eb) 30%,transparent); }
.opsbar [data-drop=op].danger.over { border-color:var(--destructive,#ef4444); background:color-mix(in srgb,var(--destructive,#ef4444) 14%,var(--card,#fff)); box-shadow:0 0 0 2px color-mix(in srgb,var(--destructive,#ef4444) 30%,transparent); }
.preview { padding:.8rem; display:flex; flex-direction:column; gap:.8rem; }
.pv-media { position:relative; flex:none; width:100%; aspect-ratio:1; border-radius:calc(var(--mm-r) - 2px); background:var(--muted,#f4f4f5); display:grid; place-items:center; overflow:hidden; color:var(--muted-foreground,#71717a); }
.pv-media img, .pv-media video { width:100%; height:100%; object-fit:contain; display:block; }
.pv-media[data-pv=view] { cursor:zoom-in; padding:0; border:0; font:inherit; }
.pv-media[data-pv=view]:focus-visible { outline:2px solid var(--ring,#3b82f6); outline-offset:2px; }
.pv-play { position:absolute; inset:0; margin:auto; width:56px; height:56px; border-radius:50%; background:rgba(0,0,0,.55); color:#fff; display:grid; place-items:center; pointer-events:none; }
.pv-play svg { width:24px; height:24px; margin-left:3px; }
.viewer { position:fixed; inset:0; z-index:1200; background:rgba(0,0,0,.88); display:flex; }
.viewer .vw-stage { flex:1; overflow:auto; display:grid; place-items:center; }
.viewer img, .viewer video { max-width:calc(100vw - 2rem); max-height:calc(100vh - 2rem); object-fit:contain; display:block; }
.viewer img { cursor:zoom-in; }
.viewer.zoomed .vw-stage { place-items:start; }
.viewer.zoomed img { max-width:none; max-height:none; cursor:zoom-out; margin:auto; }
.viewer .vw-close { position:absolute; top:.6rem; right:.6rem; width:2.2rem; height:2.2rem; border-radius:50%; border:0; background:rgba(255,255,255,.15); color:#fff; font-size:1.3rem; line-height:1; cursor:pointer; }
.viewer .vw-close:hover { background:rgba(255,255,255,.3); }
.pv-media audio { width:100%; margin:1rem .5rem; }
.pv-media svg { width:56px; height:56px; }
.pv-font { display:flex; flex-direction:column; justify-content:center; gap:.4rem; padding:1rem; text-align:center; color:var(--foreground,#18181b); overflow:hidden; }
.pv-font .big { font-size:4.5rem; line-height:1.1; }
.pv-font .line { font-size:1.05rem; line-height:1.3; white-space:normal; overflow-wrap:anywhere; }
.pv-title { font-weight:600; word-break:break-all; }
.kv { display:grid; grid-template-columns:auto 1fr; gap:.2rem .8rem; font-size:.85em; }
.kv dt { color:var(--muted-foreground,#71717a); }
.kv dd { margin:0; word-break:break-all; }
.section { border-top:1px solid var(--border,#ddd); padding-top:.7rem; display:flex; flex-direction:column; gap:.45rem; }
.section h4 { margin:0; font-size:.8em; text-transform:uppercase; letter-spacing:.04em; color:var(--muted-foreground,#71717a); display:flex; justify-content:space-between; align-items:center; }
.field { display:flex; flex-direction:column; gap:.2rem; font-size:.85em; }
.field input, .field textarea, .field select, .modal input[type=text], .modal select, .modal textarea { padding:.38rem .55rem; border:1px solid var(--border,#ddd); border-radius:calc(var(--mm-r) - 2px); background:var(--background,var(--card,#fff)); width:100%; }
.row { display:flex; gap:.4rem; align-items:center; flex-wrap:wrap; }
[data-details] { display:flex; flex-direction:column; gap:.6rem; }
.row .btn { font-size:.88em; padding:.32rem .55rem; text-decoration:none; }
.exif-table { width:100%; border-collapse:collapse; font-size:.8em; }
.exif-table th { text-align:left; padding:.3rem .2rem .15rem; color:var(--muted-foreground,#71717a); font-weight:600; }
.exif-table td { padding:.12rem .2rem; border-top:1px solid color-mix(in srgb,var(--border,#ddd) 60%,transparent); vertical-align:top; word-break:break-all; }
.exif-table td:first-child { color:var(--muted-foreground,#71717a); width:42%; }
.muted { color:var(--muted-foreground,#71717a); font-size:.85em; }
.status { display:flex; align-items:center; gap:.6rem; min-height:1.5rem; font-size:.85em; color:var(--muted-foreground,#71717a); }
.progress { flex:0 0 160px; height:6px; border-radius:3px; background:var(--muted,#f4f4f5); overflow:hidden; }
.progress i { display:block; height:100%; background:var(--primary,#2463eb); width:0; }
.dropzone { position:absolute; inset:0; z-index:40; display:none; place-items:center; background:color-mix(in srgb,var(--background,#fff) 78%,transparent); border:3px dashed var(--primary,#2463eb); border-radius:var(--mm-r); font-size:1.3rem; font-weight:600; color:var(--primary,#2463eb); pointer-events:none; }
.mm.drop-files .dropzone { display:grid; }
.menu { position:fixed; z-index:1000; min-width:200px; padding:.3rem; background:var(--popover,var(--card,#fff)); border:1px solid var(--border,#ddd); border-radius:var(--mm-r); box-shadow:0 10px 30px rgba(0,0,0,.18); }
.menu button { display:flex; width:100%; justify-content:space-between; gap:1rem; padding:.42rem .6rem; border:0; background:none; text-align:left; border-radius:calc(var(--mm-r) - 3px); }
.menu button:hover:not(:disabled), .menu button:focus-visible { background:var(--accent,#f4f4f5); outline:none; }
.menu button:disabled { opacity:.4; cursor:default; }
.menu button.danger { color:var(--destructive,#ef4444); }
.menu kbd { font:inherit; font-size:.8em; color:var(--muted-foreground,#71717a); }
.menu hr { border:0; border-top:1px solid var(--border,#ddd); margin:.25rem 0; }
.backdrop { position:fixed; inset:0; z-index:1100; display:grid; place-items:center; background:rgba(0,0,0,.4); padding:1rem; }
.modal { width:min(560px,100%); max-height:90vh; overflow:auto; background:var(--card,#fff); border:1px solid var(--border,#ddd); border-radius:var(--mm-r); box-shadow:0 20px 50px rgba(0,0,0,.3); }
.modal.wide { width:min(860px,100%); }
.modal header { padding:.9rem 1rem .4rem; font-weight:600; font-size:1.05rem; }
.modal .content { padding:.4rem 1rem 1rem; display:flex; flex-direction:column; gap:.7rem; }
.modal footer { display:flex; justify-content:flex-end; gap:.5rem; padding:.7rem 1rem; border-top:1px solid var(--border,#ddd); }
.modal label.check-line { display:flex; gap:.45rem; align-items:center; }
.tree { max-height:320px; overflow:auto; border:1px solid var(--border,#ddd); border-radius:calc(var(--mm-r) - 2px); padding:.3rem; }
.tree button { display:block; width:100%; text-align:left; border:0; background:none; padding:.3rem .45rem; border-radius:4px; }
.tree button:hover { background:var(--accent,#f4f4f5); }
.tree button.on { background:var(--primary,#2463eb); color:var(--primary-foreground,#fff); }
.tree button:disabled { opacity:.4; cursor:not-allowed; }
.tabs { display:flex; gap:.3rem; }
.tabs button { padding:.35rem .7rem; border:1px solid var(--border,#ddd); background:none; border-radius:calc(var(--mm-r) - 2px); }
.tabs button.on { background:var(--primary,#2463eb); border-color:var(--primary,#2463eb); color:var(--primary-foreground,#fff); }
.grid2 { display:grid; grid-template-columns:1fr 1fr; gap:.6rem; }
.plan { max-height:260px; overflow:auto; border:1px solid var(--border,#ddd); border-radius:calc(var(--mm-r) - 2px); }
.plan table { width:100%; border-collapse:collapse; font-size:.82em; }
.plan td, .plan th { padding:.25rem .45rem; border-bottom:1px solid color-mix(in srgb,var(--border,#ddd) 60%,transparent); text-align:left; word-break:break-all; }
.plan .st-conflict, .plan .st-invalid { color:var(--destructive,#ef4444); }
.plan .st-unchanged { color:var(--muted-foreground,#71717a); }
.error { color:var(--destructive,#ef4444); font-size:.85em; }
.dragimg { position:fixed; top:-200px; left:-200px; padding:.35rem .7rem; border-radius:999px; background:var(--primary,#2463eb); color:var(--primary-foreground,#fff); font-weight:600; font-size:13px; }
`;

const EXIF_EDITABLE = ['ImageDescription', 'Artist', 'Copyright', 'DateTime', 'Make', 'Model', 'Software'];
const META_FIELDS = [['title', 'Title'], ['alt', 'Alt text'], ['caption', 'Caption'], ['description', 'Description']];
const DRAG_TYPE = 'application/x-mediamanager';

class MMBrowser extends HTMLElement {
    constructor() {
        super();
        this.attachShadow({ mode: 'open' });
        this.api = null;
        this.root = 'media';
        this.path = '';
        this.base = '';
        this.accept = [];
        this.multiple = false;
        this.sel = new Selection();
        this.upCache = new UpLayerCache();
        this.data = { folders: [], files: [], writable: false, folders_allowed: true, label: '' };
        this.filter = { query: '', kinds: new Set(KINDS) };
        this.sortKey = 'custom';
        this.sortDir = 'asc';
        this.view = 'grid';
        this.info = null;
        this.roots = [];
        this.extraActions = [];
        this._seq = 0;
        this._infoSeq = 0;
        this._infoTimer = 0;
        this._drag = null;
        this._busy = false;
        this._built = false;
    }

    get mode() {
        return this.getAttribute('mode') || 'page';
    }

    connectedCallback() {
        this._ac = new AbortController();
        if (!this._built) this._build();
        this._listen();
        if (this.getAttribute('mode') !== 'picker') {
            this._ro = new ResizeObserver(() => this._fitRows());
            this._ro.observe(this.$.grid);
            this._ro.observe(this.$.mm);
        }
        if (this.api) this.load(this.path);
    }

    disconnectedCallback() {
        this._ac?.abort();
        this._ac = null;
        this._ro?.disconnect();
        this._ro = null;
        clearTimeout(this._infoTimer);
        clearTimeout(this._dropTimer);
        this._releaseMedia();
        this._closeMenu();
        this._closeModal();
        this._closeViewer();
        this._seq++;
        this._infoSeq++;
    }

    /**
     * Keep room for at least four rows of image tiles, whatever the window
     * height: the grid gets a minimum height and the element grows past its
     * set height when it needs to (the page then scrolls).
     */
    _fitRows() {
        const { grid, gridpane, mm } = this.$;
        const w = grid.clientWidth;
        if (!w) return;
        const cs = getComputedStyle(grid);
        const gap = parseFloat(cs.columnGap) || 0;
        const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
        const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
        const min = parseFloat(getComputedStyle(this).getPropertyValue('--mm-tile')) || 132;
        const cols = Math.max(1, Math.floor((w - pad + gap) / (min + gap)));
        const colW = (w - pad - (cols - 1) * gap) / cols;
        const tile = this.view === 'grid' && grid.querySelector('.tile:not(.up) .thumb');
        if (tile) this._metaH = tile.parentElement.offsetHeight - tile.offsetHeight;
        const rowH = colW + (this._metaH || 44);
        const need = Math.ceil(padY + 4 * rowH + 3 * (parseFloat(cs.rowGap) || gap));
        if (need !== this._rowsMin) {
            this._rowsMin = need;
            mm.style.setProperty('--mm-rows-min', `${need}px`);
        }
        // Everything around the grid, plus the grid's minimum.
        const total = Math.ceil(mm.scrollHeight - gridpane.offsetHeight + need);
        // min-height only wins over the set height when it is larger.
        if (this.style.minHeight !== `${total}px`) this.style.minHeight = `${total}px`;
    }

    /** Start (or restart) in a root and folder. */
    open({ root = this.root, path = '', base = this.base } = {}) {
        this.root = root;
        this.base = base;
        this.upCache.invalidate();
        if (this.isConnected) this.load(path);
        else this.path = path;
    }

    // ------------------------------------------------------------------
    // Skeleton
    // ------------------------------------------------------------------

    _build() {
        this._built = true;
        const picker = this.mode === 'picker';
        this.shadowRoot.innerHTML = `<style>${STYLE}</style>
<div class="mm" part="root">
  <div class="filters">
    <div class="search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 20l-4-4" stroke="currentColor" stroke-width="2"/></svg><input type="search" placeholder="Search this folder" aria-label="Search"></div>
    <div class="bar filterbar" role="toolbar" aria-label="Search and filters">
      <div class="dd" data-dd="types"><button class="btn" data-act="types" aria-haspopup="true" aria-expanded="false">Types: <span data-types-label>All</span> ▾</button></div>
      <select class="btn" data-sort aria-label="Sort">
        <option value="custom">Custom</option><option value="name">Name</option><option value="modified">Date</option><option value="size">Size</option><option value="type">Type</option>
      </select>
      <button class="btn icon" data-act="sortdir" title="Sort direction" aria-label="Sort direction">↑</button>
      <button class="btn icon" data-act="view" title="Grid or list" aria-label="Grid or list">${ICONS.list}</button>
    </div>
  </div>
  <div class="nav"><select data-root aria-label="Media root"></select><nav class="crumbs" aria-label="Folder"></nav></div>
  <div class="body">
    <div class="frame">
      <div class="bar opsbar" role="toolbar" aria-label="File actions">
        <button class="btn primary" data-act="upload" title="Upload">${ICONS.upload}<span class="label">Upload</span></button>
        <button class="btn" data-act="newfolder" data-drop="op" title="New folder (moves the selection into it; or drop items here)">${ICONS.newfolder}<span class="label">New folder</span></button>
        <button class="btn" data-act="move" data-drop="op" title="Move to… (or drop items here)">${ICONS.move}<span class="label">Move</span></button>
        <button class="btn" data-act="rename" title="Rename (F2)">${ICONS.rename}<span class="label">Rename</span></button>
        <button class="btn" data-act="bulkrename" title="Bulk rename">${ICONS.bulk}<span class="label">Bulk rename</span></button>
        <button class="btn danger" data-act="delete" data-drop="op" title="Delete (Del; or drop items here)">${ICONS.trash} <span class="label">Delete</span></button>
        <span class="spacer"></span>
        <button class="btn icon" data-act="selectall" title="Select all (Ctrl+A)" aria-label="Select all">${ICONS.checkall}</button>
        <button class="btn icon" data-act="deselect" title="Deselect all (Ctrl+D)" aria-label="Deselect all">${ICONS.checknone}</button>
      </div>
      <div class="gridpane"><div class="grid" role="listbox" aria-multiselectable="true" tabindex="0"></div></div>
    </div>
    <aside class="pane preview" aria-label="Preview"></aside>
  </div>
  <div class="status"><span data-status></span><span class="progress" hidden><i></i></span></div>
  <div class="dropzone">Drop here to upload</div>
  <input type="file" multiple hidden data-file>
  <input type="file" hidden data-replace>
  <div class="dragimg" aria-hidden="true"></div>
</div>`;
        const $ = (s) => this.shadowRoot.querySelector(s);
        this.$ = {
            mm: $('.mm'), search: $('.search input'), bars: [...this.shadowRoot.querySelectorAll('.bar')], sort: $('[data-sort]'),
            root: $('[data-root]'), crumbs: $('.crumbs'), grid: $('.grid'), gridpane: $('.gridpane'),
            opsbar: $('.opsbar'), preview: $('.preview'), status: $('[data-status]'), progress: $('.progress'),
            file: $('[data-file]'), replace: $('[data-replace]'), dragimg: $('.dragimg'),
        };
        this._renderPreview();
    }

    _listen() {
        const signal = this._ac.signal;
        const on = (el, type, fn, opts = {}) => el.addEventListener(type, fn, { signal, ...opts });
        const $ = this.$;

        on($.search, 'input', () => {
            this.filter.query = $.search.value;
            this._renderGrid();
        });
        on($.sort, 'change', () => {
            this.sortKey = $.sort.value;
            this._renderGrid();
        });
        on($.root, 'change', () => this.open({ root: $.root.value, path: '', base: '' }));
        for (const bar of $.bars) on(bar, 'click', (e) => {
            const b = e.target.closest('[data-act]');
            if (b && !b.disabled) this._action(b.dataset.act, b);
        });
        on($.crumbs, 'click', (e) => {
            const dd = e.target.closest('[data-crumbdd]');
            if (dd) {
                this._toggleCrumbMenu(dd);
                return;
            }
            if (e.target.closest('.dd-panel')) this._closeTypes();
            const c = e.target.closest('[data-path]');
            if (c && c.dataset.path !== this.path) this.load(c.dataset.path);
        });
        on($.file, 'change', () => {
            const files = [...$.file.files];
            $.file.value = '';
            if (files.length) this.upload(files);
        });
        on($.replace, 'change', () => {
            const f = $.replace.files[0];
            $.replace.value = '';
            if (f && this._replaceTarget) this.upload([f], { replace: this._replaceTarget });
        });

        // Grid: clicks, double clicks, the context menu, drag and drop.
        on($.grid, 'click', (e) => this._onGridClick(e));
        on($.grid, 'dblclick', (e) => this._onGridDbl(e));
        on($.grid, 'contextmenu', (e) => this._onContext(e));
        on($.grid, 'dragstart', (e) => this._onDragStart(e));
        on($.grid, 'dragend', () => this._endDrag());
        for (const el of [$.grid, $.crumbs, $.opsbar]) {
            on(el, 'dragover', (e) => this._onDragOver(e));
            on(el, 'dragleave', (e) => this._onDragLeave(e));
            on(el, 'drop', (e) => this._onDrop(e));
        }
        on($.preview, 'click', (e) => this._onPreviewClick(e));
        on($.preview, 'submit', (e) => this._onPreviewSubmit(e));

        // Files dragged in from the desktop: anywhere over the window while this
        // is shown. Captured on window so Admin2's own page-media drop handler
        // doesn't also take the files.
        const doc = this.ownerDocument;
        const fileDrag = (e) => {
            if (!this._isFileDrag(e) || !this._shown()) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = this.data.writable ? 'copy' : 'none';
            if (this.data.writable) $.mm.classList.add('drop-files');
            clearTimeout(this._dropTimer);
            this._dropTimer = setTimeout(() => $.mm.classList.remove('drop-files'), 250);
        };
        on(window, 'dragenter', fileDrag, { capture: true });
        on(window, 'dragover', fileDrag, { capture: true });
        on(window, 'drop', (e) => {
            if (!this._isFileDrag(e) || !this._shown()) return;
            e.preventDefault();
            e.stopPropagation();
            clearTimeout(this._dropTimer);
            $.mm.classList.remove('drop-files');
            const files = [...(e.dataTransfer.files || [])];
            if (files.length && this.data.writable) this.upload(files);
        }, { capture: true });

        on(doc, 'keydown', (e) => this._onKey(e));
        on(doc, 'pointerdown', (e) => {
            if (!e.composedPath().includes(this.shadowRoot.querySelector('.menu'))) this._closeMenu();
            const dd = this.shadowRoot.querySelector('.dd-panel');
            if (dd && !e.composedPath().includes(dd.parentElement)) this._closeTypes();
        }, { capture: true });
        on(window, 'blur', () => this._closeMenu());
        on(window, 'resize', () => this._closeMenu());
    }

    // ------------------------------------------------------------------
    // Loading
    // ------------------------------------------------------------------

    async load(path = this.path) {
        if (!this.api) return;
        const seq = ++this._seq;
        this._status('Loading…');
        try {
            if (!this.roots.length && this.mode === 'page') {
                this.roots = await this.api.get('/mediamanager/roots').catch(() => []);
                if (seq !== this._seq) return;
                this.api.get('/mediamanager/actions').then((a) => { this.extraActions = Array.isArray(a) ? a : []; }).catch(() => {});
            }
            const treeP = this.api.get('/mediamanager/tree', { params: { root: this.root } }).catch(() => null);
            const data = await this.api.get('/mediamanager/list', { params: { root: this.root, path } });
            if (seq !== this._seq) return;
            this._tree = await treeP;
            if (seq !== this._seq) return;
            const changedFolder = path !== this.path;
            this.path = data.path ?? path;
            this.data = data;
            this._pvDirty = true;
            if (changedFolder) this.sel.clear();
            this._applyItems();
            const pending = this.upCache.take(this.root, this.path);
            if (pending) this.sel.set(pending);
            this._status('');
            this._renderAll();
            this.dispatchEvent(new CustomEvent('mm-navigate', { detail: { root: this.root, path: this.path }, bubbles: true, composed: true }));
        } catch (err) {
            if (seq !== this._seq) return;
            this._status('');
            if (path !== '' && err?.status === 404) {
                this.load('');
                return;
            }
            this._renderError(err);
        }
    }

    /** The items shown, in display order (folders first). */
    _visible() {
        const folders = this.data.folders.map((f) => ({ ...f, isFolder: true, kind: 'folder' }));
        const files = this.data.files.map((f) => ({ ...f, isFolder: false }));
        const accepted = this.accept?.length ? files.filter((f) => this._accepts(f)) : files;
        const list = [...sortItems(filterItems(folders, this.filter), this.sortKey === 'custom' ? 'name' : this.sortKey, this.sortDir),
            ...sortItems(filterItems(accepted, this.filter), this.sortKey, this.sortDir)];
        if (this.sortKey === 'custom' && this.sortDir === 'desc') {
            const nf = list.filter((i) => i.isFolder);
            return [...nf, ...list.filter((i) => !i.isFolder).reverse()];
        }
        return list;
    }

    _accepts(file) {
        return this.accept.some((a) => {
            const t = a.toLowerCase().trim();
            if (t.includes('*')) return (file.mime || '').startsWith(t.replace('*', ''));
            if (t.startsWith('.')) return file.name.toLowerCase().endsWith(t);
            return (file.mime || '') === t;
        });
    }

    _applyItems() {
        this._items = this._visible();
        this._byPath = new Map(this._items.map((i) => [i.path, i]));
        this.sel.setItems(this._items.map((i) => i.path));
    }

    _item(path) {
        return this._byPath?.get(path) ?? null;
    }

    // ------------------------------------------------------------------
    // Rendering
    // ------------------------------------------------------------------

    _renderAll() {
        this._renderNav();
        this._renderGrid();
    }

    /** Subfolders of a folder, from the folder tree (empty when unknown). */
    _subfolders(path) {
        let node = this._tree;
        if (!node) return [];
        for (const part of path ? path.split('/') : []) {
            node = node.children?.find((c) => c.name === part);
            if (!node) return [];
        }
        return node.children || [];
    }

    _toggleCrumbMenu(btn) {
        const wrap = btn.parentElement;
        const open = wrap.querySelector('.dd-panel');
        this._closeTypes();
        if (open) return;
        const here = this.path;
        const items = this._subfolders(btn.dataset.crumbdd).map((c) => {
            const on = here === c.path || here.startsWith(`${c.path}/`);
            return `<button type="button" data-path="${esc(c.path)}"${on ? ' class="on"' : ''}>${ICONS.folder}<span>${esc(c.name)}</span></button>`;
        });
        wrap.insertAdjacentHTML('beforeend', `<div class="dd-panel folders" role="menu">${items.join('')}</div>`);
        btn.setAttribute('aria-expanded', 'true');
    }

    _renderNav() {
        const $ = this.$;
        const rootLabel = this.data.label || 'Media';
        const roots = this.roots.length ? this.roots : [{ root: this.root, label: rootLabel }];
        if (!roots.some((r) => r.root === this.root)) roots.push({ root: this.root, label: rootLabel });
        $.root.innerHTML = roots.map((r) => `<option value="${esc(r.root)}"${r.root === this.root ? ' selected' : ''}>${esc(r.label)}</option>`).join('');
        $.root.hidden = this.mode === 'picker' || roots.length < 2;
        const parts = this.path ? this.path.split('/') : [];
        let acc = '';
        // A folder with more than one subfolder gets a dropdown of them beside its crumb.
        const crumb = (path, label) => {
            const btn = `<button class="crumb" data-path="${esc(path)}" data-drop="folder">${esc(label)}</button>`;
            const kids = this._subfolders(path);
            if (kids.length < 2) return btn;
            return `<span class="dd" data-dd="crumb">${btn}<button class="crumb-dd" data-crumbdd="${esc(path)}" aria-haspopup="true" aria-expanded="false" aria-label="Folders in ${esc(label)}" title="Folders in ${esc(label)}">▾</button></span>`;
        };
        const crumbs = [crumb('', rootLabel)];
        for (const p of parts) {
            acc = joinPath(acc, p);
            crumbs.push(`<span class="slash">/</span>${crumb(acc, p)}`);
        }
        $.crumbs.innerHTML = crumbs.join('');
        this._renderTypesLabel();
    }

    _renderGrid() {
        if (!this.$) return;
        if (this._ro) queueMicrotask(() => this._fitRows());
        this._applyItems();
        const $ = this.$;
        $.grid.classList.toggle('list', this.view === 'list');
        const html = [];
        if (this.path !== '') {
            html.push(`<div class="tile up" data-up="1" data-drop="folder" data-path="${esc(parentPath(this.path))}" title="Up one layer: open, or drop items here to move them up">
  <div class="thumb">${ICONS.up}</div><div class="meta"><div class="name">Up one layer</div><div class="sub">${esc(parentPath(this.path) ? baseName(parentPath(this.path)) : (this.data.label || 'Media'))}</div></div></div>`);
        }
        for (const it of this._items) {
            const sel = this.sel.has(it.path);
            const focus = this.sel.focus === it.path;
            const cls = `tile ${it.isFolder ? 'folder' : 'file'}${sel ? ' sel' : ''}${focus ? ' focus' : ''}`;
            const thumb = it.isFolder
                ? ICONS.folder
                : it.kind === 'image' && it.url
                    ? `<img src="${esc(this._src(it))}" alt="" loading="lazy" decoding="async" draggable="false">`
                    : it.kind === 'font' && it.url
                        ? fontSample(this._src(it), 'Aa')
                        : ICONS[it.kind] || ICONS.document;
            const sub = it.isFolder ? `${it.count} file${it.count === 1 ? '' : 's'}` : [humanSize(it.size), it.width ? `${it.width}×${it.height}` : ''].filter(Boolean).join(' · ');
            html.push(`<div class="${cls}" role="option" aria-selected="${sel}" data-path="${esc(it.path)}"${it.isFolder ? ' data-drop="folder"' : ''} draggable="${this.data.writable ? 'true' : 'false'}" title="${esc(it.name)}">
  <label class="check" title="Select"><input type="checkbox" tabindex="-1"${sel ? ' checked' : ''} aria-label="Select ${esc(it.name)}"></label>
  <div class="thumb">${thumb}</div><div class="meta"><div class="name">${esc(it.name)}</div><div class="sub">${esc(sub)}</div></div></div>`);
        }
        if (!this._items.length) {
            const filtered = this.data.files.length + this.data.folders.length > 0;
            html.push(`<div class="empty">${filtered ? 'Nothing matches the search or type filter.' : 'This folder is empty. Drop files here to upload them.'}</div>`);
        }
        $.grid.innerHTML = html.join('');
        applyFonts($.grid);
        $.mm.classList.toggle('multi', this.sel.multi || this.sel.size >= 2);
        this._renderBarState();
        this._schedulePreview();
    }

    _src(it) {
        return it.modified ? `${it.url}?m=${it.modified}` : it.url;
    }

    /** Update selection classes without rebuilding the grid. */
    _renderSelection() {
        for (const tile of this.$.grid.querySelectorAll('.tile[data-path]:not(.up)')) {
            const p = tile.dataset.path;
            const s = this.sel.has(p);
            tile.classList.toggle('sel', s);
            tile.classList.toggle('focus', this.sel.focus === p);
            tile.setAttribute('aria-selected', String(s));
            const cb = tile.querySelector('input');
            if (cb) cb.checked = s;
        }
        this.$.mm.classList.toggle('multi', this.sel.multi || this.sel.size >= 2);
        this._renderBarState();
        this._schedulePreview();
        this.dispatchEvent(new CustomEvent('mm-select', { detail: { items: this.selectedItems() }, bubbles: true, composed: true }));
    }

    _barBtn(sel) {
        for (const bar of this.$.bars) {
            const b = bar.querySelector(sel);
            if (b) return b;
        }
        return null;
    }

    _renderBarState() {
        const n = this.sel.size;
        const w = this.data.writable;
        const set = (act, enabled) => {
            const b = this._barBtn(`[data-act="${act}"]`);
            if (b) b.disabled = !enabled;
        };
        set('upload', w);
        set('newfolder', w && this.data.folders_allowed !== false);
        set('move', w && n > 0);
        set('rename', w && n === 1);
        set('bulkrename', w && this.data.files.length > 0);
        set('delete', w && n > 0);
        set('selectall', this._items?.length > 0);
        set('deselect', n > 0);
        this._barBtn('[data-act="sortdir"]').textContent = this.sortDir === 'asc' ? '↑' : '↓';
        this._barBtn('[data-act="view"]').innerHTML = this.view === 'grid' ? ICONS.list : ICONS.grid;
        const files = this.data.files.length;
        const folders = this.data.folders.length;
        if (!this._busy) {
            this._status(n ? `${n} selected` : `${folders} folder${folders === 1 ? '' : 's'}, ${files} file${files === 1 ? '' : 's'}`);
        }
    }

    _renderTypesLabel() {
        const k = this.filter.kinds;
        const label = this.shadowRoot.querySelector('[data-types-label]');
        if (!label) return;
        label.textContent = k.size === KINDS.length ? 'All' : k.size === 0 ? 'None' : [...k].map((x) => KIND_LABELS[x]).join(', ');
    }

    _renderError(err) {
        this.$.grid.innerHTML = `<div class="empty error">${esc(errText(err))}</div>`;
    }

    _status(text) {
        if (this.$) this.$.status.textContent = text;
    }

    // ------------------------------------------------------------------
    // Preview pane
    // ------------------------------------------------------------------

    _schedulePreview() {
        clearTimeout(this._infoTimer);
        this._infoTimer = setTimeout(() => this._renderPreview(), 90);
    }

    _releaseMedia() {
        for (const m of this.$?.preview.querySelectorAll('video,audio') ?? []) {
            try {
                m.pause();
                m.removeAttribute('src');
                m.load();
            } catch { /* already gone */ }
        }
    }

    async _renderPreview() {
        const pv = this.$.preview;
        const selected = this.sel.list();
        const focus = this.sel.focus && this.sel.has(this.sel.focus) ? this.sel.focus : selected.length === 1 ? selected[0] : null;
        const key = `${this.root}|${focus}|${selected.length}`;
        if (key === this._pvKey && !this._pvDirty) return;
        this._pvKey = key;
        this._pvDirty = false;
        this._releaseMedia();
        const seq = ++this._infoSeq;

        if (selected.length > 1) {
            const items = selected.map((p) => this._item(p)).filter(Boolean);
            const size = items.reduce((s, i) => s + (i.size || 0), 0);
            pv.innerHTML = `<div class="pv-title">${items.length} items selected</div>
<dl class="kv"><dt>Files</dt><dd>${items.filter((i) => !i.isFolder).length}</dd><dt>Folders</dt><dd>${items.filter((i) => i.isFolder).length}</dd><dt>Total size</dt><dd>${humanSize(size)}</dd></dl>
<div class="row">${this.data.writable ? '<button class="btn" data-pv="move">Move…</button><button class="btn" data-pv="pack">Into new folder…</button><button class="btn" data-pv="bulkrename">Bulk rename…</button><button class="btn danger" data-pv="delete">Delete</button>' : ''}</div>
<p class="muted">Click more items to add them. Ctrl+D clears the selection.</p>`;
            return;
        }
        const item = focus ? this._item(focus) : null;
        if (!item) {
            const files = this.data.files;
            const size = files.reduce((s, f) => s + (f.size || 0), 0);
            pv.innerHTML = `<div class="pv-media">${ICONS.image}</div><div class="pv-title">No file selected</div>
<dl class="kv"><dt>Folder</dt><dd>${esc(this.path || '/')}</dd><dt>Folders</dt><dd>${this.data.folders.length}</dd><dt>Files</dt><dd>${files.length}</dd><dt>Size</dt><dd>${humanSize(size)}</dd></dl>
<p class="muted">Click a file to preview it here. Videos and audio play in this pane.</p>`;
            return;
        }
        if (item.isFolder) {
            pv.innerHTML = `<div class="pv-media">${ICONS.folder}</div><div class="pv-title">${esc(item.name)}</div>
<dl class="kv"><dt>Files</dt><dd>${item.count}</dd><dt>Path</dt><dd>${esc(item.path)}</dd></dl>
<div class="row"><button class="btn" data-pv="open">Open folder</button>${this.data.writable ? '<button class="btn" data-pv="rename">Rename</button><button class="btn" data-pv="move">Move…</button><button class="btn danger" data-pv="delete">Delete</button>' : ''}</div>`;
            return;
        }
        pv.innerHTML = `${this._mediaHtml(item)}<div class="pv-title">${esc(item.name)}</div>${this._detailsHtml(item, null)}<p class="muted" data-loading>Loading details…</p>`;
        applyFonts(pv);
        let info;
        try {
            info = await this.api.get('/mediamanager/info', { params: { root: this.root, path: item.path } });
        } catch (err) {
            if (seq === this._infoSeq) pv.querySelector('[data-loading]').textContent = errText(err);
            return;
        }
        if (seq !== this._infoSeq || !this.isConnected) return;
        this.info = info;
        pv.querySelector('[data-loading]')?.remove();
        pv.querySelector('[data-details]')?.replaceWith(this._frag(this._detailsHtml(item, info)));
        pv.insertAdjacentHTML('beforeend', this._metaHtml(info) + this._exifHtml(info));
    }

    _frag(html) {
        const t = document.createElement('template');
        t.innerHTML = html;
        return t.content;
    }

    _mediaHtml(item) {
        const src = esc(this._src(item));
        if (item.kind === 'image' && item.url) return `<button type="button" class="pv-media" data-pv="view" title="Open larger"><img src="${src}" alt=""></button>`;
        if (item.kind === 'video' && item.url) return `<button type="button" class="pv-media" data-pv="view" title="Play"><video preload="metadata" muted playsinline src="${src}"></video><span class="pv-play"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></span></button>`;
        if (item.kind === 'audio' && item.url) return `<div class="pv-media">${ICONS.audio}<audio controls preload="metadata" src="${src}"></audio></div>`;
        if (item.kind === 'font' && item.url) {
            return `<div class="pv-media pv-font">${fontSample(this._src(item), 'Aa', 'big')}${fontSample(this._src(item), 'The quick brown fox jumps over the lazy dog', 'line')}${fontSample(this._src(item), '0123456789 &amp;?!', 'line')}</div>`;
        }
        return `<div class="pv-media">${ICONS[item.kind] || ICONS.document}</div>`;
    }

    _detailsHtml(item, info) {
        const rows = [
            ['Type', item.mime || item.ext],
            ['Size', humanSize(item.size)],
            item.width ? ['Dimensions', `${item.width} × ${item.height}px`] : null,
            ['Modified', item.modified ? new Date(item.modified * 1000).toLocaleString() : ''],
            ['Path', item.path],
        ].filter(Boolean);
        const link = item.url ? `<div class="row"><a class="btn" href="${esc(item.url)}" target="_blank" rel="noopener">Open</a><button class="btn" data-pv="copyurl">Copy URL</button>${this.data.writable ? '<button class="btn" data-pv="rename">Rename</button><button class="btn" data-pv="replace">Replace…</button><button class="btn danger" data-pv="delete">Delete</button>' : ''}</div>` : '';
        void info;
        return `<div data-details><dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>${link}</div>`;
    }

    _metaHtml(info) {
        const meta = info.meta || {};
        const known = new Set(META_FIELDS.map(([k]) => k));
        const extra = Object.entries(meta).filter(([k, v]) => !known.has(k) && (typeof v !== 'object' || v === null));
        const dis = this.data.writable ? '' : ' disabled';
        const picker = this.mode === 'picker';
        return `<form class="section" data-form="meta"${picker ? '' : ''}>
<h4>Metadata <span class="muted">${esc(info.name)}.meta.yaml</span></h4>
${META_FIELDS.map(([k, label]) => `<label class="field">${label}${k === 'description' ? `<textarea name="${k}" rows="2"${dis}>${esc(meta[k] ?? '')}</textarea>` : `<input name="${k}" value="${esc(meta[k] ?? '')}"${dis}>`}</label>`).join('')}
<div data-extra>${extra.map(([k, v]) => this._extraRow(k, v, dis)).join('')}</div>
${this.data.writable ? '<div class="row"><button type="button" class="btn" data-pv="addmeta">Add field</button><span class="spacer"></span><button class="btn primary" type="submit">Save metadata</button></div>' : ''}
</form>`;
    }

    _extraRow(k = '', v = '', dis = '') {
        return `<div class="row" data-extra-row><input placeholder="key" value="${esc(k)}" style="flex:1" class="field-k"${dis}><input placeholder="value" value="${esc(v)}" style="flex:2" class="field-v"${dis}></div>`;
    }

    _exifHtml(info) {
        if (!info.exif) return '';
        const ex = info.exif;
        const ifd0 = ex.sections?.IFD0 || {};
        const editable = ex.can_edit && this.data.writable;
        const sections = Object.entries(ex.sections || {});
        const table = sections.length
            ? `<table class="exif-table">${sections.map(([s, tags]) => `<tr><th colspan="2">${esc(s)}</th></tr>${Object.entries(tags).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}`).join('')}</table>`
            : '<p class="muted">This file has no EXIF data.</p>';
        const gps = ex.gps ? `<p class="muted">Location: <a href="https://www.openstreetmap.org/?mlat=${ex.gps.lat}&mlon=${ex.gps.lng}#map=15/${ex.gps.lat}/${ex.gps.lng}" target="_blank" rel="noopener">${ex.gps.lat}, ${ex.gps.lng}</a></p>` : '';
        const form = editable
            ? `${EXIF_EDITABLE.map((k) => `<label class="field">${k}<input name="${k}" value="${esc(ifd0[k] ?? '')}"${k === 'DateTime' ? ' placeholder="2026:12:08 14:30:00"' : ''}></label>`).join('')}
<div class="row"><button type="button" class="btn danger" data-pv="stripexif" title="Remove EXIF (keeps the orientation)">Strip EXIF</button><span class="spacer"></span><button class="btn primary" type="submit">Save EXIF</button></div>`
            : '<p class="muted">EXIF can be edited on JPEG files.</p>';
        return `<form class="section" data-form="exif"><h4>EXIF</h4>${form}${gps}<details${sections.length && !this._exifOpen ? '' : ' open'} data-exif-details><summary class="muted">All tags</summary>${table}</details></form>`;
    }

    async _onPreviewSubmit(e) {
        e.preventDefault();
        const form = e.target;
        const path = this.info?.path;
        if (!path) return;
        try {
            if (form.dataset.form === 'meta') {
                const fields = {};
                for (const [k] of META_FIELDS) fields[k] = form.elements[k].value.trim();
                const old = this.info.meta || {};
                const seen = new Set();
                for (const row of form.querySelectorAll('[data-extra-row]')) {
                    const k = row.querySelector('.field-k').value.trim();
                    if (!k) continue;
                    seen.add(k);
                    fields[k] = row.querySelector('.field-v').value;
                }
                for (const k of Object.keys(old)) {
                    if (!(k in fields) && !seen.has(k) && (typeof old[k] !== 'object' || old[k] === null)) fields[k] = null;
                }
                const r = await this.api.post('/mediamanager/meta', { root: this.root, path, fields });
                this.info.meta = r.meta;
                toast('Metadata saved.');
            } else if (form.dataset.form === 'exif') {
                const tags = {};
                for (const k of EXIF_EDITABLE) tags[k] = form.elements[k].value;
                await this.api.post('/mediamanager/exif', { root: this.root, path, tags });
                toast('EXIF saved.');
                this._pvDirty = true;
                await this.load(this.path);
            }
        } catch (err) {
            toast(errText(err), 'error');
        }
    }

    _onPreviewClick(e) {
        const b = e.target.closest('[data-pv]');
        if (!b) return;
        const act = b.dataset.pv;
        if (act === 'addmeta') {
            b.closest('form').querySelector('[data-extra]').insertAdjacentHTML('beforeend', this._extraRow());
            return;
        }
        if (act === 'copyurl') {
            const it = this._item(this.sel.focus);
            if (it?.url) navigator.clipboard?.writeText(new URL(it.url, location.href).href).then(() => toast('URL copied.'), () => {});
            return;
        }
        if (act === 'open') {
            this.load(this.sel.focus);
            return;
        }
        if (act === 'view') {
            this._openViewer(this._item(this.sel.focus));
            return;
        }
        if (act === 'pack') {
            this._action('newfolder');
            return;
        }
        this._action(act);
    }

    // ------------------------------------------------------------------
    // Selection and clicks
    // ------------------------------------------------------------------

    selectedItems() {
        return this.sel.list().map((p) => this._item(p)).filter(Boolean);
    }

    _tileOf(e) {
        return e.target.closest?.('.tile');
    }

    _onGridClick(e) {
        const tile = this._tileOf(e);
        if (!tile) {
            if (!e.ctrlKey && !e.metaKey && !e.shiftKey && e.target === this.$.grid) {
                this.sel.clear();
                this._renderSelection();
            }
            return;
        }
        if (tile.dataset.up) {
            this.load(tile.dataset.path);
            return;
        }
        const path = tile.dataset.path;
        const checkbox = !!e.target.closest('.check');
        if (checkbox && e.target.tagName !== 'INPUT') {
            e.preventDefault(); // the label would click the box a second time
        }
        this.sel.click(path, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, checkbox });
        this._renderSelection();
    }

    _onGridDbl(e) {
        const tile = this._tileOf(e);
        if (!tile || tile.dataset.up || e.target.closest('.check')) return;
        const it = this._item(tile.dataset.path);
        if (!it) return;
        if (it.isFolder) {
            this.load(it.path);
        } else if (this.mode === 'picker') {
            this.sel.only(it.path);
            this._renderSelection();
            this.dispatchEvent(new CustomEvent('mm-pick', { detail: { items: [it] }, bubbles: true, composed: true }));
        } else if (it.url) {
            window.open(it.url, '_blank', 'noopener');
        }
    }

    _openViewer(item) {
        if (!item?.url || (item.kind !== 'image' && item.kind !== 'video')) return;
        this._closeViewer();
        const src = esc(this._src(item));
        const media = item.kind === 'video'
            ? `<video controls autoplay playsinline src="${src}"></video>`
            : `<img src="${src}" alt="${esc(item.name)}">`;
        const v = this._frag(`<div class="viewer" role="dialog" aria-modal="true" aria-label="${esc(item.name)}"><div class="vw-stage">${media}</div><button type="button" class="vw-close" aria-label="Close">×</button></div>`).firstElementChild;
        const stage = v.querySelector('.vw-stage');
        v.addEventListener('click', (e) => {
            const img = e.target.closest('img');
            if (img) {
                // Toggle between fit and full size, keeping the clicked point under the pointer.
                const r = img.getBoundingClientRect();
                const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
                v.classList.toggle('zoomed');
                if (v.classList.contains('zoomed')) {
                    stage.scrollLeft = fx * img.offsetWidth - stage.clientWidth / 2;
                    stage.scrollTop = fy * img.offsetHeight - stage.clientHeight / 2;
                }
                return;
            }
            if (e.target.closest('video')) return;
            this._closeViewer();
        });
        this.shadowRoot.appendChild(v);
        this._viewer = v;
        v.querySelector('.vw-close').focus();
    }

    _closeViewer() {
        const v = this._viewer;
        if (!v) return;
        this._viewer = null;
        const vid = v.querySelector('video');
        if (vid) { vid.pause(); vid.removeAttribute('src'); vid.load(); }
        v.remove();
    }

    _onKey(e) {
        if (!this._shown()) return;
        if (this._viewer) {
            if (e.key === 'Escape') this._closeViewer();
            return;
        }
        if (e.key === 'Escape' && this.shadowRoot.querySelector('.dd-panel')) {
            this._closeTypes();
            return;
        }
        if (this._modal) {
            if (e.key === 'Escape') this._closeModal();
            return;
        }
        if (e.key === 'Escape' && this.shadowRoot.querySelector('.menu')) {
            this._closeMenu();
            return;
        }
        const path = e.composedPath();
        const t = path[0];
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
        // Ignore keys meant for other parts of the admin (dialogs, editors) unless they hit this element or the page body.
        if (!path.includes(this) && t !== document.body && t !== document.documentElement) return;
        const mod = e.ctrlKey || e.metaKey;
        const key = e.key.toLowerCase();
        if (mod && key === 'a') {
            e.preventDefault();
            this.sel.selectAll();
            this._renderSelection();
        } else if (mod && key === 'd') {
            e.preventDefault();
            this.sel.clear();
            this._renderSelection();
        } else if ((e.key === 'Delete' || (e.key === 'Backspace' && mod)) && this.sel.size && this.data.writable) {
            e.preventDefault();
            this._action('delete');
        } else if (e.key === 'F2' && this.sel.size === 1 && this.data.writable) {
            e.preventDefault();
            this._action('rename');
        } else if (e.key === 'Enter' && this.sel.size === 1) {
            const it = this._item(this.sel.list()[0]);
            if (it?.isFolder) this.load(it.path);
            else if (it && this.mode === 'picker') this.dispatchEvent(new CustomEvent('mm-pick', { detail: { items: [it] }, bubbles: true, composed: true }));
        } else if (e.key === 'Escape' && this.sel.size) {
            this.sel.clear();
            this._renderSelection();
        }
    }

    // ------------------------------------------------------------------
    // Drag and drop
    // ------------------------------------------------------------------

    _isFileDrag(e) {
        return !this._drag && [...(e.dataTransfer?.types || [])].includes('Files');
    }

    /** Whether this browser is on screen (not in a closed dialog or hidden tab). */
    _shown() {
        return this.isConnected && this.getClientRects().length > 0;
    }

    _onDragStart(e) {
        const tile = this._tileOf(e);
        if (!tile || tile.dataset.up || !this.data.writable) {
            e.preventDefault();
            return;
        }
        const path = tile.dataset.path;
        if (!this.sel.has(path)) {
            this.sel.only(path);
            this._renderSelection();
        }
        const items = this.sel.list();
        this._drag = { root: this.root, items };
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(this._drag));
        e.dataTransfer.setData('text/plain', items.join('\n'));
        if (items.length > 1) {
            this.$.dragimg.textContent = `${items.length} items`;
            e.dataTransfer.setDragImage(this.$.dragimg, 10, 10);
        }
        // Mark after the browser has taken its drag picture.
        requestAnimationFrame(() => {
            if (!this._drag) return;
            this.$.mm.classList.add('dragging');
            // The dragged items, not the selection, decide what the drop buttons do.
            if (this.data.writable) {
                for (const b of this.$.opsbar.querySelectorAll('[data-drop=op]')) {
                    b.disabled = b.dataset.act === 'newfolder' && this.data.folders_allowed === false;
                }
            }
            for (const p of items) this.$.grid.querySelector(`.tile[data-path="${cssEsc(p)}"]`)?.classList.add('dragging');
        });
    }

    _endDrag() {
        this._drag = null;
        this.$.mm.classList.remove('dragging');
        this._clearDropMarks();
        this._renderBarState();
        for (const t of this.$.grid.querySelectorAll('.tile.dragging')) t.classList.remove('dragging');
    }

    _clearDropMarks() {
        for (const el of this.shadowRoot.querySelectorAll('.over,.drop-before,.drop-after')) el.classList.remove('over', 'drop-before', 'drop-after');
    }

    /** What a drag over e.target would do: {kind, el, dest?, before?} or null. */
    _dropTarget(e) {
        if (!this._drag) return null;
        const op = e.target.closest?.('[data-drop="op"]');
        if (op) return op.disabled ? { kind: 'none', el: op } : { kind: 'op', el: op, act: op.dataset.act };
        const folderEl = e.target.closest?.('[data-drop="folder"]');
        if (folderEl) {
            const dest = folderEl.dataset.path;
            const folders = new Set(this.data.folders.map((f) => f.path));
            const ok = movableInto(this._drag.items, dest, folders);
            if (!ok.length || this._drag.items.includes(dest)) return { kind: 'none', el: folderEl };
            return { kind: 'move', el: folderEl, dest, up: !!folderEl.dataset.up, items: ok };
        }
        const tile = e.target.closest?.('.tile.file');
        if (tile && !this.filter.query && this._drag.items.every((p) => !this._item(p)?.isFolder)) {
            const r = tile.getBoundingClientRect();
            const after = this.view === 'list' ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2;
            return { kind: 'reorder', el: tile, path: tile.dataset.path, after };
        }
        return null;
    }

    _onDragOver(e) {
        if (!this._drag) return;
        const t = this._dropTarget(e);
        this._clearDropMarks();
        if (!t || t.kind === 'none') {
            e.dataTransfer.dropEffect = 'none';
            return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (t.kind === 'reorder') t.el.classList.add(t.after ? 'drop-after' : 'drop-before');
        else t.el.classList.add('over');
    }

    _onDragLeave(e) {
        if (this._drag && !e.currentTarget.contains(e.relatedTarget)) this._clearDropMarks();
    }

    async _onDrop(e) {
        if (!this._drag) return;
        const t = this._dropTarget(e);
        const drag = this._drag;
        this._endDrag();
        if (!t || t.kind === 'none') return;
        e.preventDefault();
        e.stopPropagation();
        if (t.kind === 'op') {
            if (t.act === 'delete') this._confirmDelete(drag.items);
            else if (t.act === 'newfolder') this._newFolderDialog(drag.items);
            else if (t.act === 'move') this._moveDialog(drag.items);
        } else if (t.kind === 'move') {
            await this.moveItems(t.items, t.dest, { up: t.up });
        } else if (t.kind === 'reorder') {
            await this._reorder(drag.items, t.path, t.after);
        }
    }

    async _reorder(moving, targetPath, after) {
        const names = this._visible().filter((i) => !i.isFolder).map((i) => i.name);
        const movingNames = moving.map(baseName);
        let before = baseName(targetPath);
        if (after) {
            const idx = names.indexOf(before);
            let j = idx + 1;
            while (j < names.length && movingNames.includes(names[j])) j++;
            before = j < names.length ? names[j] : null;
        }
        let order = reorder(names, movingNames, before);
        if (this.sortKey === 'custom' && this.sortDir === 'desc') order = order.reverse();
        this.upCache.invalidate();
        try {
            await this.api.post('/mediamanager/order', { root: this.root, path: this.path, order });
            this.sortKey = 'custom';
            this.sortDir = 'asc';
            this.$.sort.value = 'custom';
            await this.load(this.path);
            this.sel.set(moving);
            this._renderSelection();
        } catch (err) {
            toast(errText(err), 'error');
        }
    }

    // ------------------------------------------------------------------
    // Operations
    // ------------------------------------------------------------------

    async moveItems(items, dest, { up = false, conflict = 'rename' } = {}) {
        if (!items.length) return null;
        try {
            const r = await this.api.post('/mediamanager/move', { root: this.root, items, to: dest, conflict });
            if (up) this.upCache.record(this.root, dest, r.moved.map((m) => m.to));
            else this.upCache.invalidate();
            this._report('Moved', r.moved.length, r.skipped);
            await this.load(this.path);
            return r;
        } catch (err) {
            toast(errText(err), 'error');
            return null;
        }
    }

    _report(verb, n, skipped = []) {
        if (n) toast(`${verb} ${n} item${n === 1 ? '' : 's'}.`);
        if (skipped?.length) {
            toast(`${skipped.length} skipped: ${skipped.slice(0, 3).map((s) => `${baseName(s.path)} (${s.reason})`).join('; ')}${skipped.length > 3 ? '…' : ''}`, 'warning');
        }
    }

    async upload(files, { replace = null } = {}) {
        if (!this.data.writable) return;
        const done = [];
        this._busy = true;
        const bar = this.$.progress;
        bar.hidden = false;
        const total = files.reduce((s, f) => s + f.size, 0) || 1;
        let sent = 0;
        try {
            for (const file of files) {
                this._status(`Uploading ${file.name}…`);
                const id = randomId();
                let last = null;
                for (const [a, b] of chunkPlan(file.size)) {
                    const data = await toBase64(file.slice(a, b));
                    last = await this.api.post('/mediamanager/upload', {
                        root: this.root, path: this.path, name: file.name, upload_id: id,
                        offset: a, total: file.size, data, replace,
                    });
                    sent += b - a;
                    bar.firstElementChild.style.width = `${Math.round((sent / total) * 100)}%`;
                    if (!this.isConnected) return;
                }
                if (last?.file) done.push(last.file.path);
            }
            toast(replace ? 'File replaced.' : `Uploaded ${done.length} file${done.length === 1 ? '' : 's'}.`);
        } catch (err) {
            toast(errText(err), 'error');
        } finally {
            this._busy = false;
            bar.hidden = true;
            bar.firstElementChild.style.width = '0';
        }
        this._pvDirty = true;
        await this.load(this.path);
        if (done.length) {
            this.sel.set(done);
            this._renderSelection();
        }
    }

    async _action(act, btn) {
        const items = this.sel.list();
        switch (act) {
            case 'types': return this._toggleTypes(btn);
            case 'sortdir':
                this.sortDir = this.sortDir === 'asc' ? 'desc' : 'asc';
                return this._renderGrid();
            case 'view':
                this.view = this.view === 'grid' ? 'list' : 'grid';
                return this._renderGrid();
            case 'upload': return this.$.file.click();
            case 'selectall':
                this.sel.selectAll();
                return this._renderSelection();
            case 'deselect':
                this.sel.clear();
                return this._renderSelection();
            case 'newfolder': return this._newFolderDialog(items);
            case 'move': return items.length && this._moveDialog(items);
            case 'rename': return items.length === 1 && this._renameDialog(items[0]);
            case 'bulkrename': return this._bulkRenameDialog(items.filter((p) => !this._item(p)?.isFolder));
            case 'delete': return items.length && this._confirmDelete(items);
            case 'replace': {
                const it = this._item(items[0]);
                if (!it || it.isFolder) return;
                this._replaceTarget = it.path;
                this.$.replace.accept = `.${it.ext}`;
                return this.$.replace.click();
            }
            case 'stripexif': return this._stripExif(items);
            case 'copyurl': {
                const it = this._item(items[0]);
                if (it?.url) navigator.clipboard?.writeText(new URL(it.url, location.href).href).then(() => toast('URL copied.'), () => {});
                return;
            }
            case 'open': {
                const it = this._item(items[0]);
                if (it?.isFolder) this.load(it.path);
                else if (it?.url) window.open(it.url, '_blank', 'noopener');
                return;
            }
            case 'pick': {
                const files = this.selectedItems().filter((i) => !i.isFolder);
                if (files.length) this.dispatchEvent(new CustomEvent('mm-pick', { detail: { items: files }, bubbles: true, composed: true }));
                return;
            }
            default:
                if (act.startsWith('x:')) return this._extraAction(act.slice(2), items);
        }
        return undefined;
    }

    async _stripExif(items) {
        const jpegs = items.filter((p) => /\.jpe?g$/i.test(p));
        if (!jpegs.length) return;
        const ok = await this._confirm('Strip EXIF', `Remove the EXIF data from ${jpegs.length} JPEG file${jpegs.length === 1 ? '' : 's'}? The camera, date and location tags are removed; the orientation is kept.`, 'Strip EXIF', true);
        if (!ok) return;
        try {
            const r = await this.api.post('/mediamanager/exif/strip', { root: this.root, items: jpegs });
            this._report('Stripped EXIF from', r.stripped.length, r.skipped);
            this._pvDirty = true;
            await this.load(this.path);
        } catch (err) {
            toast(errText(err), 'error');
        }
    }

    async _extraAction(id, items) {
        try {
            const r = await this.api.post('/mediamanager/action', { root: this.root, id, items });
            toast(typeof r.result === 'string' ? r.result : 'Done.');
            await this.load(this.path);
        } catch (err) {
            toast(errText(err), 'error');
        }
    }

    // ------------------------------------------------------------------
    // Type filter dropdown
    // ------------------------------------------------------------------

    _toggleTypes(btn) {
        const wrap = btn.parentElement;
        if (wrap.querySelector('.dd-panel')) return this._closeTypes();
        this._closeTypes();
        const k = this.filter.kinds;
        wrap.insertAdjacentHTML('beforeend', `<div class="dd-panel" role="group" aria-label="File types">
<label><input type="checkbox" data-kind="*"${k.size === KINDS.length ? ' checked' : ''}> All types</label><hr>
${KINDS.map((x) => `<label><input type="checkbox" data-kind="${x}"${k.has(x) ? ' checked' : ''}> ${KIND_LABELS[x]}</label>`).join('')}</div>`);
        btn.setAttribute('aria-expanded', 'true');
        const panel = wrap.querySelector('.dd-panel');
        panel.addEventListener('change', (e) => {
            const kind = e.target.dataset.kind;
            if (kind === '*') {
                this.filter.kinds = e.target.checked ? new Set(KINDS) : new Set();
            } else if (e.target.checked) {
                this.filter.kinds.add(kind);
            } else {
                this.filter.kinds.delete(kind);
            }
            for (const cb of panel.querySelectorAll('input')) {
                cb.checked = cb.dataset.kind === '*' ? this.filter.kinds.size === KINDS.length : this.filter.kinds.has(cb.dataset.kind);
            }
            this._renderTypesLabel();
            this._renderGrid();
        });
        return undefined;
    }

    /** Close whichever dropdown is open (types or a breadcrumb's folders). */
    _closeTypes() {
        const p = this.shadowRoot.querySelector('.dd-panel');
        if (p) {
            p.remove();
            for (const b of this.shadowRoot.querySelectorAll('[aria-haspopup][aria-expanded=true]')) b.setAttribute('aria-expanded', 'false');
        }
    }

    // ------------------------------------------------------------------
    // Context menu
    // ------------------------------------------------------------------

    _onContext(e) {
        e.preventDefault();
        const tile = this._tileOf(e);
        if (tile && !tile.dataset.up && !this.sel.has(tile.dataset.path)) {
            this.sel.only(tile.dataset.path);
            this._renderSelection();
        }
        const onItem = tile && !tile.dataset.up;
        const items = onItem ? this.selectedItems() : [];
        const n = items.length;
        const w = this.data.writable;
        const one = n === 1 ? items[0] : null;
        const entries = [];
        if (onItem) {
            entries.push(['open', one?.isFolder ? 'Open folder' : 'Open file', 'Enter', n === 1]);
            if (this.mode === 'picker') entries.push(['pick', n > 1 ? 'Use selected files' : 'Use this file', '', items.some((i) => !i.isFolder)]);
            entries.push(['copyurl', 'Copy URL', '', one && !one.isFolder]);
            entries.push('-');
            entries.push(['rename', 'Rename', 'F2', w && n === 1]);
            entries.push(['move', 'Move to…', '', w && n > 0]);
            entries.push(['newfolder', `New folder with ${n === 1 ? 'this' : `these ${n}`}…`, '', w && this.data.folders_allowed !== false]);
            entries.push(['bulkrename', 'Bulk rename…', '', w && items.some((i) => !i.isFolder)]);
            entries.push(['replace', 'Replace file…', '', w && one && !one.isFolder]);
            entries.push(['stripexif', 'Strip EXIF', '', w && items.some((i) => /\.jpe?g$/i.test(i.name))]);
            for (const a of this.extraActions) {
                const fits = items.every((i) => !i.isFolder && (!a.kinds.length || a.kinds.includes(i.kind))) && (a.multiple || n === 1);
                entries.push([`x:${a.id}`, a.label, '', w && fits]);
            }
            entries.push('-');
            entries.push(['delete', n > 1 ? `Delete ${n} items` : 'Delete', 'Del', w && n > 0, 'danger']);
        } else {
            entries.push(['upload', 'Upload files…', '', w]);
            entries.push(['newfolder', 'New folder…', '', w && this.data.folders_allowed !== false]);
            entries.push(['bulkrename', 'Bulk rename…', '', w && this.data.files.length > 0]);
            entries.push('-');
            entries.push(['selectall', 'Select all', 'Ctrl+A', this._items.length > 0]);
            entries.push(['deselect', 'Deselect all', 'Ctrl+D', this.sel.size > 0]);
        }
        this._openMenu(e.clientX, e.clientY, entries);
    }

    _openMenu(x, y, entries) {
        this._closeMenu();
        const menu = document.createElement('div');
        menu.className = 'menu';
        menu.setAttribute('role', 'menu');
        menu.innerHTML = entries.map((en) => (en === '-' ? '<hr>' : `<button role="menuitem" data-act="${esc(en[0])}" class="${en[4] || ''}"${en[3] ? '' : ' disabled'}><span>${esc(en[1])}</span><kbd>${esc(en[2])}</kbd></button>`)).join('');
        this.shadowRoot.appendChild(menu);
        const r = menu.getBoundingClientRect();
        menu.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
        menu.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
        menu.addEventListener('click', (e) => {
            const b = e.target.closest('button[data-act]');
            if (!b || b.disabled) return;
            this._closeMenu();
            this._action(b.dataset.act);
        });
        menu.querySelector('button:not(:disabled)')?.focus();
    }

    _closeMenu() {
        this.shadowRoot?.querySelector('.menu')?.remove();
    }

    // ------------------------------------------------------------------
    // Dialogs
    // ------------------------------------------------------------------

    /** Show a modal; resolves with the value the action callbacks return, or null on cancel. */
    _modalOpen({ title, body, actions, wide = false, onMount }) {
        this._closeModal();
        return new Promise((resolve) => {
            const back = document.createElement('div');
            back.className = 'backdrop';
            back.innerHTML = `<div class="modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}"><header>${esc(title)}</header><div class="content">${body}</div><footer>
${actions.map((a, i) => `<button class="btn ${a.cls || ''}" data-i="${i}" type="button">${esc(a.label)}</button>`).join('')}</footer></div>`;
            this.shadowRoot.appendChild(back);
            const modal = back.firstElementChild;
            const finish = (v) => {
                if (this._modal !== back) return;
                this._modal = null;
                back.remove();
                resolve(v);
            };
            this._modal = back;
            back._finish = finish;
            back.addEventListener('pointerdown', (e) => { if (e.target === back) finish(null); });
            modal.querySelector('footer').addEventListener('click', async (e) => {
                const b = e.target.closest('[data-i]');
                if (!b) return;
                const a = actions[+b.dataset.i];
                if (!a.run) return finish(null);
                b.disabled = true;
                try {
                    const v = await a.run(modal);
                    if (v !== undefined) finish(v);
                } catch (err) {
                    const box = modal.querySelector('.error') || modal.querySelector('.content').appendChild(Object.assign(document.createElement('p'), { className: 'error' }));
                    box.textContent = errText(err);
                } finally {
                    b.disabled = false;
                }
                return undefined;
            });
            modal.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox') {
                    e.preventDefault();
                    modal.querySelector('footer .primary, footer .danger')?.click();
                }
            });
            onMount?.(modal);
            (modal.querySelector('input[type=text],select,textarea') || modal.querySelector('footer .primary,footer .danger'))?.focus();
        });
    }

    _closeModal() {
        if (this._modal) this._modal._finish(null);
    }

    _confirm(title, text, label = 'OK', danger = false) {
        return this._modalOpen({
            title,
            body: `<p>${esc(text)}</p>`,
            actions: [{ label: 'Cancel' }, { label, cls: danger ? 'danger' : 'primary', run: () => true }],
        });
    }

    async _confirmDelete(items) {
        const list = items.map((p) => this._item(p) || { path: p, name: baseName(p) });
        const folders = list.filter((i) => i.isFolder).length;
        const text = list.length === 1
            ? `Delete ${list[0].name}${list[0].isFolder ? ' and everything in it' : ''}?`
            : `Delete ${list.length} items${folders ? ` (${folders} folder${folders === 1 ? '' : 's'} with everything in them)` : ''}?`;
        const ok = await this._confirm('Delete', `${text} This can't be undone.`, 'Delete', true);
        if (!ok) return;
        try {
            const r = await this.api.post('/mediamanager/delete', { root: this.root, items });
            this.upCache.invalidate();
            this._report('Deleted', r.deleted.length, r.skipped);
            this.sel.clear();
            await this.load(this.path);
        } catch (err) {
            toast(errText(err), 'error');
        }
    }

    async _renameDialog(path) {
        const it = this._item(path);
        if (!it) return;
        const r = await this._modalOpen({
            title: `Rename ${it.isFolder ? 'folder' : 'file'}`,
            body: `<label class="field">New name<input type="text" name="name" value="${esc(it.name)}"></label>`,
            onMount: (m) => {
                const input = m.querySelector('input');
                const dot = it.isFolder ? -1 : it.name.lastIndexOf('.');
                setTimeout(() => input.setSelectionRange(0, dot > 0 ? dot : it.name.length), 0);
            },
            actions: [{ label: 'Cancel' }, {
                label: 'Rename', cls: 'primary', run: async (m) => {
                    const name = m.querySelector('input').value.trim();
                    if (!name || name === it.name) return null;
                    return this.api.post('/mediamanager/rename', { root: this.root, path, name });
                },
            }],
        });
        if (r?.path) {
            this.upCache.invalidate();
            await this.load(this.path);
            this.sel.set([r.path]);
            this._renderSelection();
        }
    }

    async _newFolderDialog(items) {
        const n = items.length;
        const r = await this._modalOpen({
            title: 'New folder',
            body: `<label class="field">Folder name<input type="text" name="name" placeholder="new-folder"></label>
${n ? `<label class="check-line"><input type="checkbox" name="pack" checked> Move the ${n} selected item${n === 1 ? '' : 's'} into it</label>` : ''}`,
            actions: [{ label: 'Cancel' }, {
                label: 'Create', cls: 'primary', run: async (m) => {
                    const name = m.querySelector('[name=name]').value.trim();
                    if (!name) throw new Error('Enter a folder name.');
                    const pack = !!m.querySelector('[name=pack]')?.checked;
                    return this.api.post('/mediamanager/folder', { root: this.root, parent: this.path, name, items: pack ? items : [] });
                },
            }],
        });
        if (!r) return;
        if (r.moved?.length) this.upCache.invalidate();
        this._report('Moved', r.moved?.length || 0, r.skipped);
        await this.load(this.path);
        this.sel.set([r.folder]);
        this._renderSelection();
    }

    async _moveDialog(items) {
        let tree;
        try {
            tree = await this.api.get('/mediamanager/tree', { params: { root: this.root } });
        } catch (err) {
            toast(errText(err), 'error');
            return;
        }
        const folders = new Set(items.filter((p) => this._item(p)?.isFolder));
        const rows = [];
        const walk = (node, depth) => {
            const blocked = [...folders].some((f) => within(node.path, f)) || movableInto(items, node.path, folders).length === 0;
            rows.push(`<button type="button" data-dest="${esc(node.path)}" style="padding-left:${0.45 + depth * 1.1}rem"${blocked ? ' disabled' : ''}>${ICONS.folder.replace('<svg', '<svg width="14" height="14" style="vertical-align:-2px;margin-right:.35rem"')}${esc(node.name || this.data.label || 'Media')}</button>`);
            for (const c of node.children || []) walk(c, depth + 1);
        };
        walk(tree, 0);
        let dest = null;
        const r = await this._modalOpen({
            title: `Move ${items.length} item${items.length === 1 ? '' : 's'}`,
            body: `<div class="tree" role="listbox">${rows.join('')}</div>
<label class="field">If a name is taken<select name="conflict"><option value="rename">Keep both (number the new one)</option><option value="skip">Skip it</option><option value="overwrite">Replace the existing file</option></select></label>`,
            onMount: (m) => m.querySelector('.tree').addEventListener('click', (e) => {
                const b = e.target.closest('[data-dest]');
                if (!b || b.disabled) return;
                for (const x of m.querySelectorAll('.tree .on')) x.classList.remove('on');
                b.classList.add('on');
                dest = b.dataset.dest;
            }),
            actions: [{ label: 'Cancel' }, {
                label: 'Move', cls: 'primary', run: async (m) => {
                    if (dest === null) throw new Error('Choose a folder.');
                    return { dest, conflict: m.querySelector('[name=conflict]').value };
                },
            }],
        });
        if (r) await this.moveItems(items, r.dest, { conflict: r.conflict });
    }

    async _bulkRenameDialog(selected) {
        const subfolders = this.data.folders.map((f) => f.path);
        let mode = 'regex';
        let timer = 0;
        let previewSeq = 0;
        const spec = (m) => {
            const f = (n) => m.querySelector(`[name=${n}]`);
            const scope = f('scope').value;
            const exts = f('exts').value.split(/[\s,]+/).filter(Boolean);
            const s = {
                mode,
                pattern: f('pattern').value,
                replacement: f('replacement').value,
                ignore_case: f('icase').checked,
                prefix: f('prefix').value,
                suffix: f('suffix').value,
                keep_extension: f('keepext').checked,
                filter: { regex: f('fregex').value, extensions: exts },
            };
            if (scope === 'selected') {
                s.targets = selected;
            } else {
                s.filter.directory = f('dir').value;
                s.filter.recursive = f('recursive').checked;
            }
            return s;
        };
        const preview = async (m) => {
            const seq = ++previewSeq;
            const box = m.querySelector('.plan');
            const s = spec(m);
            if (mode === 'regex' && !s.pattern) {
                box.innerHTML = '<p class="muted" style="padding:.5rem">Enter a pattern to see the new names.</p>';
                return;
            }
            try {
                const r = await this.api.post('/mediamanager/rename/preview', { root: this.root, spec: s });
                if (seq !== previewSeq) return;
                const changes = r.plan.filter((p) => p.status !== 'unchanged').length;
                box.innerHTML = r.plan.length
                    ? `<table><tr><th>Now</th><th>New name</th><th></th></tr>${r.plan.map((p) => `<tr class="st-${p.status}"><td>${esc(p.from)}</td><td>${esc(baseName(p.to))}</td><td>${esc(p.status === 'ok' ? '' : p.reason || p.status)}</td></tr>`).join('')}</table>`
                    : '<p class="muted" style="padding:.5rem">No files match the filters.</p>';
                m.querySelector('[data-count]').textContent = `${r.plan.filter((p) => p.status === 'ok').length} of ${r.plan.length} will be renamed${changes && r.plan.some((p) => p.status === 'conflict' || p.status === 'invalid') ? '; the ones marked in red are left as they are' : ''}.`;
            } catch (err) {
                if (seq === previewSeq) box.innerHTML = `<p class="error" style="padding:.5rem">${esc(errText(err))}</p>`;
            }
        };
        const r = await this._modalOpen({
            title: 'Bulk rename',
            wide: true,
            body: `<div class="tabs"><button type="button" data-mode="regex" class="on">Regular expression</button><button type="button" data-mode="affix">Prefix and suffix</button></div>
<div data-pane="regex" class="grid2"><label class="field">Find (regex)<input type="text" name="pattern" placeholder="^IMG_(\\d+)"></label><label class="field">Replace with<input type="text" name="replacement" placeholder="photo-$1"></label>
<label class="check-line"><input type="checkbox" name="icase"> Ignore case</label></div>
<div data-pane="affix" class="grid2" hidden><label class="field">Prefix<input type="text" name="prefix" placeholder="2026-"></label><label class="field">Suffix<input type="text" name="suffix" placeholder="-web"></label></div>
<label class="check-line"><input type="checkbox" name="keepext" checked> Keep the extension (change only the part before it)</label>
<fieldset class="section" style="border:0;padding:.6rem 0 0;margin:0"><h4>Which files</h4>
<div class="grid2"><label class="field">Rename<select name="scope"><option value="selected"${selected.length ? '' : ' disabled'}>The ${selected.length} selected file${selected.length === 1 ? '' : 's'}</option><option value="folder"${selected.length ? '' : ' selected'}>Files in a folder</option></select></label>
<label class="field">Folder<select name="dir"><option value="${esc(this.path)}">${esc(this.path || '/')} (this folder)</option>${subfolders.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('')}</select></label>
<label class="field">Only names matching (regex)<input type="text" name="fregex" placeholder="\\.(jpe?g|png)$"></label>
<label class="field">Only extensions<input type="text" name="exts" placeholder="jpg, png"></label>
<label class="check-line"><input type="checkbox" name="recursive"> Include subfolders</label></div></fieldset>
<p class="muted" data-count></p><div class="plan"></div>`,
            onMount: (m) => {
                const sync = () => {
                    const folderScope = m.querySelector('[name=scope]').value === 'folder';
                    m.querySelector('[name=dir]').disabled = !folderScope;
                    m.querySelector('[name=recursive]').disabled = !folderScope;
                    clearTimeout(timer);
                    timer = setTimeout(() => preview(m), 250);
                };
                m.querySelector('.tabs').addEventListener('click', (e) => {
                    const b = e.target.closest('[data-mode]');
                    if (!b) return;
                    mode = b.dataset.mode;
                    for (const x of m.querySelectorAll('.tabs button')) x.classList.toggle('on', x === b);
                    for (const p of m.querySelectorAll('[data-pane]')) p.hidden = p.dataset.pane !== mode;
                    sync();
                });
                m.addEventListener('input', sync);
                m.addEventListener('change', sync);
                sync();
            },
            actions: [{ label: 'Cancel' }, {
                label: 'Rename', cls: 'primary', run: async (m) => {
                    clearTimeout(timer);
                    return this.api.post('/mediamanager/rename/apply', { root: this.root, spec: spec(m) });
                },
            }],
        });
        clearTimeout(timer);
        previewSeq++;
        if (!r) return;
        this.upCache.invalidate();
        this._report('Renamed', r.renamed.length, []);
        await this.load(this.path);
        const here = r.renamed.map((x) => x.to).filter((p) => parentPath(p) === this.path);
        if (here.length) {
            this.sel.set(here);
            this._renderSelection();
        }
    }
}

// ----------------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------------

/**
 * Font previews: a font file is loaded with the FontFace API under a family name of its own, once per
 * URL, and the samples that name it are set in that face. A file that doesn't load as a font shows the
 * font icon instead.
 */
const fontFaces = new Map();

function fontFamily(url) {
    if (!fontFaces.has(url)) {
        const family = `mm-font-${fontFaces.size + 1}`;
        const face = new FontFace(family, `url(${JSON.stringify(url)})`);
        fontFaces.set(url, face.load().then((loaded) => {
            document.fonts.add(loaded);
            return family;
        }));
    }
    return fontFaces.get(url);
}

/** A sample of text to be set in the font at url; applyFonts() loads it. `text` is HTML. */
function fontSample(url, text, className = '') {
    return `<span class="font-sample loading ${className}" data-font="${esc(url)}" aria-hidden="true">${text}</span>`;
}

/** Load and apply the fonts of every sample under root. */
function applyFonts(root) {
    for (const el of root.querySelectorAll('[data-font]')) {
        fontFamily(el.dataset.font).then((family) => {
            el.style.fontFamily = `"${family}"`;
            el.classList.remove('loading');
        }, () => {
            const box = el.closest('.thumb, .pv-media, .sq');
            if (box && !box.dataset.fontFailed) {
                box.dataset.fontFailed = '1';
                box.classList.remove('pv-font');
                box.innerHTML = ICONS.font;
            }
        });
    }
}

function errText(err) {
    if (!err) return 'Something went wrong.';
    return err.detail || err.body?.detail || err.message || String(err);
}

function toast(message, type = 'success') {
    const t = window.__GRAV_TOAST;
    if (t) {
        const fn = typeof t[type] === 'function' ? t[type] : typeof t === 'function' ? t : null;
        if (fn) return fn.call(t, message);
    }
    if (type === 'error') console.warn('[mediamanager]', message);
    return undefined;
}

function cssEsc(s) {
    return window.CSS?.escape ? CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&');
}

/** Base64 of a Blob, without a data: URL prefix. */
async function toBase64(blob) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) {
        bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    }
    return btoa(bin);
}

/** The API object both entry points hand to <mm-browser>. */
function gravApi() {
    const api = window.__GRAV_API;
    if (!api) throw new Error('Admin2 API client is not available.');
    return {
        // Admin2's client takes the query object itself as the second argument.
        get: (path, opts) => api.get(path, opts?.params),
        post: (path, body) => api.post(path, body),
    };
}

function defineBrowser() {
    if (!customElements.get('mm-browser')) customElements.define('mm-browser', MMBrowser);
}

// ---- src/picker.js ----
// mediamanager-picker: stands in for the blueprint picker fields named in the
// plugin's `replace_pickers` setting. It keeps their value format and opens a
// compact Media Manager to choose, upload, move and rename.
//
//   mediapicker / filepicker  a file name relative to the field's folder, or a
//                             list of them with `multiple`
//   media (Admin2's field)    a file of the page (its name), a site library
//                             file (`media://path`) or a URL, from the field's
//                             `sources`; a list with `multiple`, in order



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
})();
