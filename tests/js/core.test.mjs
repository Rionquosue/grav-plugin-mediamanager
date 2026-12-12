// node --test tests/js
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    Selection, UpLayerCache, filterItems, sortItems, reorder, movableInto, rootForField,
    affixName, chunkPlan, within, parentPath, humanSize, KINDS, FONT_EXT,
} from '../../src/core.js';

const ids = ['a', 'b', 'c', 'd', 'e'];
const fresh = () => { const s = new Selection(); s.setItems(ids); return s; };

test('plain click selects one item', () => {
    const s = fresh();
    s.click('b');
    s.click('c');
    assert.deepEqual(s.list(), ['c']);
});

test('checkbox turns on multi-select; plain clicks then add', () => {
    const s = fresh();
    s.click('a', { checkbox: true });
    assert.equal(s.multi, true);
    s.click('c');
    s.click('e');
    assert.deepEqual(s.list(), ['a', 'c', 'e']);
    s.click('c'); // clicking one already selected keeps the selection
    assert.deepEqual(s.list(), ['a', 'c', 'e']);
    assert.equal(s.focus, 'c');
    s.click('a', { checkbox: true }); // checkbox removes
    assert.deepEqual(s.list(), ['c', 'e']);
});

test('with two or more selected, further plain clicks add', () => {
    const s = fresh();
    s.click('a');
    s.click('b', { ctrl: true });
    s.click('d');
    assert.deepEqual(s.list(), ['a', 'b', 'd']);
});

test('ctrl toggles, shift selects a range, ctrl+shift adds a range', () => {
    const s = fresh();
    s.click('b');
    s.click('d', { shift: true });
    assert.deepEqual(s.list(), ['b', 'c', 'd']);
    s.click('c', { ctrl: true });
    assert.deepEqual(s.list(), ['b', 'd']);
    s.click('a');
    s.click('b', { shift: true });
    assert.deepEqual(s.list(), ['a', 'b']);
    s.click('e', { ctrl: true });
    s.click('c', { ctrl: true, shift: true });
    assert.deepEqual(s.list(), ['a', 'b', 'c', 'd', 'e']);
});

test('shift range from below the anchor', () => {
    const s = fresh();
    s.click('d');
    s.click('b', { shift: true });
    assert.deepEqual(s.list(), ['b', 'c', 'd']);
});

test('select all and clear', () => {
    const s = fresh();
    s.selectAll();
    assert.equal(s.size, 5);
    s.clear();
    assert.equal(s.size, 0);
    assert.equal(s.multi, false);
    s.click('a');
    s.click('b');
    assert.deepEqual(s.list(), ['b'], 'single mode again after clear');
});

test('items that disappear leave the selection', () => {
    const s = fresh();
    s.selectAll();
    s.setItems(['a', 'e']);
    assert.deepEqual(s.list(), ['a', 'e']);
    s.setItems([]);
    assert.equal(s.multi, false);
});

test('up-layer cache selects the moved items once, in the right folder only', () => {
    const c = new UpLayerCache();
    c.record('media', 'photos', ['photos/x.jpg', 'photos/y.jpg']);
    assert.equal(c.take('media', 'other'), null);
    assert.equal(c.take('pagex', 'photos'), null);
    assert.deepEqual(c.take('media', 'photos'), ['photos/x.jpg', 'photos/y.jpg']);
    assert.equal(c.take('media', 'photos'), null, 'only once');
});

test('any other move forgets the up-layer cache', () => {
    const c = new UpLayerCache();
    c.record('media', '', ['x.jpg']);
    c.invalidate();
    assert.equal(c.take('media', ''), null);
});

test('type filter with checkboxes and search', () => {
    const items = [
        { name: 'a.jpg', kind: 'image' }, { name: 'b.mp4', kind: 'video' },
        { name: 'c.mp3', kind: 'audio' }, { name: 'd.pdf', kind: 'document' },
        { name: 'Docs', isFolder: true, kind: 'folder' },
    ];
    assert.equal(filterItems(items, { kinds: new Set(KINDS) }).length, 5);
    assert.deepEqual(filterItems(items, { kinds: new Set(['image', 'video']) }).map((i) => i.name), ['a.jpg', 'b.mp4']);
    assert.deepEqual(filterItems(items, { kinds: new Set(['folder']) }).map((i) => i.name), ['Docs']);
    assert.deepEqual(filterItems(items, { query: 'D' }).map((i) => i.name), ['d.pdf', 'Docs']);
    assert.equal(filterItems(items, { kinds: new Set() }).length, 0, 'nothing ticked shows nothing');
    assert.equal(filterItems(items, {}).length, 5, 'no filter shows everything');
});

test('sorting', () => {
    const items = [{ name: 'b10', size: 1, modified: 3 }, { name: 'b2', size: 3, modified: 1 }, { name: 'a', size: 2, modified: 2 }];
    assert.deepEqual(sortItems(items, 'name').map((i) => i.name), ['a', 'b2', 'b10']);
    assert.deepEqual(sortItems(items, 'size', 'desc').map((i) => i.name), ['b2', 'a', 'b10']);
    assert.deepEqual(sortItems(items, 'custom').map((i) => i.name), ['b10', 'b2', 'a']);
});

test('reorder moves a block before a target or to the end', () => {
    const n = ['a', 'b', 'c', 'd', 'e'];
    assert.deepEqual(reorder(n, ['d'], 'b'), ['a', 'd', 'b', 'c', 'e']);
    assert.deepEqual(reorder(n, ['a', 'c'], 'e'), ['b', 'd', 'a', 'c', 'e']);
    assert.deepEqual(reorder(n, ['b'], null), ['a', 'c', 'd', 'e', 'b']);
    assert.deepEqual(reorder(n, ['b', 'c'], 'c'), n, 'dropping on itself keeps the order');
    assert.deepEqual(reorder(n, ['zzz'], 'a'), n);
});

test('a folder can never be dropped into itself or below itself', () => {
    const folders = new Set(['a', 'a/b']);
    assert.deepEqual(movableInto(['a'], 'a', folders), []);
    assert.deepEqual(movableInto(['a'], 'a/b/c', folders), []);
    assert.deepEqual(movableInto(['a/b'], 'a', folders), [], 'already there');
    assert.deepEqual(movableInto(['a/b', 'x.jpg'], '', folders), ['a/b']);
    assert.deepEqual(movableInto(['ab'], 'a', new Set(['ab'])), ['ab'], 'a sibling with a shared prefix is fine');
});

test('path helpers', () => {
    assert.equal(parentPath('a/b/c.jpg'), 'a/b');
    assert.equal(parentPath('c.jpg'), '');
    assert.ok(within('a/b', 'a'));
    assert.ok(!within('ab', 'a'));
    assert.ok(within('x', ''));
    assert.equal(humanSize(1536), '1.5 KB');
});

test('picker folders map to roots', () => {
    assert.deepEqual(rootForField('@self', '', '/blog/post'), { root: 'page:/blog/post', path: '' });
    assert.equal(rootForField('@self', '', null), null);
    assert.deepEqual(rootForField('user://media/heroes', '', null), { root: 'media', path: 'heroes', base: 'heroes' });
    assert.deepEqual(rootForField('theme://images', 'themes/x', null), { root: 'folder:themes/x|theme://images', path: '' });
});

test('prefix and suffix keep the extension', () => {
    assert.equal(affixName('a.b.jpg', 'x-', '-y'), 'x-a.b-y.jpg');
    assert.equal(affixName('noext', 'x-', '', true), 'x-noext');
    assert.equal(affixName('a.jpg', '', '-y', false), 'a.jpg-y');
});

test('chunk plan covers the file exactly', () => {
    assert.deepEqual(chunkPlan(10, 4), [[0, 4], [4, 8], [8, 10]]);
    assert.deepEqual(chunkPlan(0, 4), [[0, 0]]);
});

test('font files: their own type filter, and recognised by extension', () => {
    const items = [{ name: 'a.jpg', kind: 'image' }, { name: 'Face.woff2', kind: 'font' }];
    assert.deepEqual(filterItems(items, { kinds: new Set(['font']) }).map((i) => i.name), ['Face.woff2']);
    for (const name of ['a.ttf', 'b.OTF', 'c.woff', 'd.woff2?m=1']) assert.ok(FONT_EXT.test(name), name);
    assert.ok(!FONT_EXT.test('e.woff3'));
});
