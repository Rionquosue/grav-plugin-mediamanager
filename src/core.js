// Media Manager: logic with no DOM, shared by the page and the picker and
// tested on its own (tests/js/core.test.mjs).

export const KINDS = ['image', 'video', 'audio', 'font', 'document', 'folder'];

export const KIND_LABELS = {
    image: 'Images',
    video: 'Video',
    audio: 'Audio',
    font: 'Fonts',
    document: 'Documents',
    folder: 'Folders',
};

/** Font file extensions: the font kind, shown in their own face. */
export const FONT_EXT = /\.(ttf|otf|woff2?)(\?|#|$)/i;

export function parentPath(path) {
    const i = path.lastIndexOf('/');
    return i < 0 ? '' : path.slice(0, i);
}

export function joinPath(dir, name) {
    return dir ? `${dir}/${name}` : name;
}

export function baseName(path) {
    const i = path.lastIndexOf('/');
    return i < 0 ? path : path.slice(i + 1);
}

/** Whether path is ancestor or inside it. */
export function within(path, ancestor) {
    return ancestor === '' || path === ancestor || path.startsWith(`${ancestor}/`);
}

export function humanSize(bytes) {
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
export class Selection {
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
export class UpLayerCache {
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
export function filterItems(items, { query = '', kinds = null } = {}) {
    const q = query.trim().toLowerCase();
    return items.filter((it) => {
        if (kinds && kinds.size < KINDS.length) {
            const k = it.isFolder ? 'folder' : KINDS.includes(it.kind) ? it.kind : 'document';
            if (!kinds.has(k)) return false;
        }
        return !q || it.name.toLowerCase().includes(q);
    });
}

export function sortItems(items, key = 'custom', dir = 'asc') {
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
export function reorder(names, moving, beforeName) {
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
export function movableInto(paths, dest, folderPaths = new Set()) {
    return paths.filter((p) => {
        if (parentPath(p) === dest) return false;
        if (folderPaths.has(p) && within(dest, p)) return false;
        return true;
    });
}

/** Client-side preview of a prefix/suffix rename on one file name. */
export function affixName(name, prefix, suffix, keepExt = true) {
    const dot = name.lastIndexOf('.');
    if (keepExt && dot > 0) return prefix + name.slice(0, dot) + suffix + name.slice(dot);
    return prefix + name + suffix;
}

export function randomId() {
    const a = new Uint8Array(16);
    globalThis.crypto.getRandomValues(a);
    return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Split a file into chunk descriptors for the upload loop. */
export function chunkPlan(total, size = 4 * 1024 * 1024) {
    const out = [];
    for (let o = 0; o < total; o += size) out.push([o, Math.min(total, o + size)]);
    if (!out.length) out.push([0, 0]);
    return out;
}

/** Map a blueprint field's folder (and scope) to a Media Manager root and path. */
export function rootForField(folder, scope, pageRoute) {
    const f = (folder || '@self').trim();
    if (['@self', 'self@', '@self@', '@self/', 'self@/', ''].includes(f)) {
        return pageRoute ? { root: `page:${pageRoute}`, path: '' } : null;
    }
    const m = /^user:\/\/media\/?(.*)$/.exec(f);
    if (m) return { root: 'media', path: m[1].replace(/\/+$/, ''), base: m[1].replace(/\/+$/, '') };
    return { root: `folder:${scope || ''}|${f}`, path: '' };
}
