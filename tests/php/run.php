<?php

/**
 * Media Manager file-operation tests. No PHPUnit needed: run inside the Grav
 * container (or anywhere Grav's vendor/autoload.php is):
 *
 *   docker exec wingspread php /var/www/html/user/plugins/mediamanager/tests/php/run.php
 *
 * Every test works in its own scratch folder under the system temp dir.
 */

declare(strict_types=1);

use Grav\Plugin\MediaManager\Exif;
use Grav\Plugin\MediaManager\MediaException;
use Grav\Plugin\MediaManager\MediaFiles;

$autoload = getenv('GRAV_AUTOLOAD') ?: '/var/www/html/vendor/autoload.php';
if (is_file($autoload)) {
    require $autoload;
}
spl_autoload_register(function (string $class): void {
    $prefix = 'Grav\\Plugin\\MediaManager\\';
    if (str_starts_with($class, $prefix)) {
        require __DIR__ . '/../../classes/' . str_replace('\\', '/', substr($class, strlen($prefix))) . '.php';
    }
});

$tests = [];
$failures = 0;
$assertions = 0;

function test(string $name, callable $fn): void
{
    global $tests;
    $tests[$name] = $fn;
}

function ok(bool $cond, string $msg = 'expected true'): void
{
    global $assertions;
    $assertions++;
    if (!$cond) {
        throw new RuntimeException($msg);
    }
}

function eq(mixed $a, mixed $b, string $msg = ''): void
{
    ok($a === $b, ($msg ? $msg . ': ' : '') . 'expected ' . var_export($b, true) . ', got ' . var_export($a, true));
}

function throws(callable $fn, int $status = 0, string $msg = ''): MediaException
{
    try {
        $fn();
    } catch (MediaException $e) {
        if ($status) {
            eq($e->status(), $status, $msg ?: $e->getMessage());
        }
        ok(true);
        return $e;
    }
    throw new RuntimeException('expected a MediaException' . ($msg ? ": {$msg}" : ''));
}

function scratch(): string
{
    $dir = sys_get_temp_dir() . '/mm-test-' . bin2hex(random_bytes(5));
    mkdir($dir, 0775, true);
    return $dir;
}

function rmrf(string $dir): void
{
    if (is_link($dir) || is_file($dir)) {
        @unlink($dir);
        return;
    }
    if (!is_dir($dir)) {
        return;
    }
    foreach (scandir($dir) as $n) {
        if ($n !== '.' && $n !== '..') {
            rmrf($dir . '/' . $n);
        }
    }
    @rmdir($dir);
}

function put(string $root, string $rel, string $content = 'x'): void
{
    $abs = $root . '/' . $rel;
    if (!is_dir(dirname($abs))) {
        mkdir(dirname($abs), 0775, true);
    }
    file_put_contents($abs, $content);
}

function jpeg(string $abs, int $w = 8, int $h = 6): void
{
    if (!is_dir(dirname($abs))) {
        mkdir(dirname($abs), 0775, true);
    }
    $im = imagecreatetruecolor($w, $h);
    imagefill($im, 0, 0, imagecolorallocate($im, 200, 40, 90));
    imagejpeg($im, $abs, 90);
}

function files(string $root): MediaFiles
{
    return new MediaFiles($root, ['url' => '/user/media']);
}

// ----------------------------------------------------------------------
// Paths
// ----------------------------------------------------------------------

test('clean rejects traversal, hidden and empty segments', function () {
    foreach (['..', 'a/../b', '.hidden', 'a/.git/x', 'a//b', "a\0b", 'a/./b'] as $bad) {
        throws(fn() => MediaFiles::clean($bad), 422, $bad);
    }
    eq(MediaFiles::clean('/a/b/'), 'a/b');
    eq(MediaFiles::clean(''), '');
});

test('a symlink cannot lead outside the root', function () {
    $root = scratch();
    $outside = scratch();
    put($outside, 'secret.jpg');
    symlink($outside, $root . '/evil');
    $f = files($root);
    throws(fn() => $f->abs('evil/secret.jpg'), 403);
    throws(fn() => $f->list('evil'), 403);
    throws(fn() => $f->move(['evil/secret.jpg'], ''), 403);
    eq(array_column($f->list()['folders'], 'name'), [], 'links are not listed');
    symlink($outside . '/secret.jpg', $root . '/link.jpg');
    throws(fn() => $f->fileAbs('link.jpg'), 403);
    eq($f->list()['files'], []);
    ok(is_file($outside . '/secret.jpg'), 'outside file untouched');
    rmrf($root);
    rmrf($outside);
});

test('dangerous and unknown extensions are not media', function () {
    $f = files(scratch());
    ok(!$f->isMediaName('shell.php'));
    ok(!$f->isMediaName('shell.php.jpg'));
    ok(!$f->isMediaName('page.html'));
    ok(!$f->isMediaName('noext'));
    ok($f->isMediaName('Photo.JPG'));
    ok($f->isMediaName('clip.mp4'));
    rmrf($f->root());
});

// ----------------------------------------------------------------------
// Move and the recursion guard
// ----------------------------------------------------------------------

test('a folder is never moved into itself or a descendant', function () {
    $root = scratch();
    put($root, 'a/b/c/x.jpg');
    $f = files($root);
    $r = $f->move(['a'], 'a');
    eq($r['moved'], []);
    eq($r['skipped'][0]['reason'], 'a folder cannot be moved into itself');
    $r = $f->move(['a'], 'a/b/c');
    eq($r['moved'], []);
    ok(is_file($root . '/a/b/c/x.jpg'), 'tree intact');
    $r = $f->move(['a/b'], 'a/b/c');
    eq($r['moved'], []);
    // Moving a child out to the root is fine.
    $r = $f->move(['a/b/c'], '');
    eq($r['moved'], [['from' => 'a/b/c', 'to' => 'c']]);
    ok(is_file($root . '/c/x.jpg'));
    rmrf($root);
});

test('a selection with a folder and its own contents moves the folder once', function () {
    $root = scratch();
    put($root, 'a/x.jpg');
    put($root, 'a/sub/y.jpg');
    mkdir($root . '/dest');
    $f = files($root);
    $r = $f->move(['a/x.jpg', 'a', 'a/sub', 'a/sub/y.jpg', 'a'], 'dest');
    eq($r['moved'], [['from' => 'a', 'to' => 'dest/a']]);
    ok(is_file($root . '/dest/a/x.jpg') && is_file($root . '/dest/a/sub/y.jpg'));
    eq(MediaFiles::topLevel(['b/c', 'b', 'bc', 'b/c/d']), ['b', 'bc']);
    rmrf($root);
});

test('moving into the folder an item is already in does nothing', function () {
    $root = scratch();
    put($root, 'a/x.jpg');
    $f = files($root);
    $r = $f->move(['a/x.jpg'], 'a');
    eq($r['moved'], []);
    ok(is_file($root . '/a/x.jpg'));
    rmrf($root);
});

test('name conflicts: fail, skip, rename and overwrite', function () {
    $root = scratch();
    put($root, 'x.jpg', 'top');
    put($root, 'a/x.jpg', 'inner');
    $f = files($root);
    throws(fn() => $f->move(['a/x.jpg'], ''), 409);
    ok(is_file($root . '/a/x.jpg'), 'fail moves nothing');
    $r = $f->move(['a/x.jpg'], '', 'skip');
    eq(count($r['skipped']), 1);
    $r = $f->move(['a/x.jpg'], '', 'rename');
    eq($r['moved'][0]['to'], 'x-1.jpg');
    eq(file_get_contents($root . '/x.jpg'), 'top');
    put($root, 'a/x.jpg', 'newer');
    $r = $f->move(['a/x.jpg'], '', 'overwrite');
    eq($r['moved'][0]['to'], 'x.jpg');
    eq(file_get_contents($root . '/x.jpg'), 'newer');
    rmrf($root);
});

test('two selected files with one name get distinct names', function () {
    $root = scratch();
    put($root, 'a/x.jpg', '1');
    put($root, 'b/x.jpg', '2');
    mkdir($root . '/d');
    $f = files($root);
    $r = $f->move(['a/x.jpg', 'b/x.jpg'], 'd', 'rename');
    eq(count($r['moved']), 2);
    ok(is_file($root . '/d/x.jpg') && is_file($root . '/d/x-1.jpg'));
    rmrf($root);
});

test('sidecars and media order follow a move', function () {
    $root = scratch();
    put($root, 'a/x.jpg');
    put($root, 'a/y.jpg');
    put($root, 'a/x.jpg.meta.yaml', "title: X\n");
    put($root, 'b/z.jpg');
    $f = files($root);
    $f->writeOrder('a', ['y.jpg', 'x.jpg']);
    $f->writeOrder('b', ['z.jpg']);
    $f->move(['a/x.jpg'], 'b');
    ok(is_file($root . '/b/x.jpg.meta.yaml'), 'sidecar moved');
    ok(!is_file($root . '/a/x.jpg.meta.yaml'));
    eq($f->readOrder('a'), ['y.jpg']);
    eq($f->readOrder('b'), ['z.jpg', 'x.jpg']);
    eq($f->readMeta('b/x.jpg'), ['title' => 'X']);
    rmrf($root);
});

test('folders holding non-media files are not moved, renamed or deleted', function () {
    $root = scratch();
    put($root, 'theme/templates/x.html.twig', '{{ x }}');
    put($root, 'theme/img.png');
    mkdir($root . '/d');
    $f = files($root);
    $r = $f->move(['theme'], 'd');
    eq($r['moved'], []);
    throws(fn() => $f->rename('theme', 'other'), 422);
    $r = $f->delete(['theme']);
    eq($r['deleted'], []);
    ok(is_file($root . '/theme/templates/x.html.twig'));
    rmrf($root);
});

test('non-media files are never moved or deleted', function () {
    $root = scratch();
    put($root, 'run.php', '<?php');
    mkdir($root . '/d');
    $f = files($root);
    eq($f->move(['run.php'], 'd')['moved'], []);
    eq($f->delete(['run.php'])['deleted'], []);
    ok(is_file($root . '/run.php'));
    rmrf($root);
});

test('deep nesting and symlink loops do not hang the tree, rename or delete', function () {
    $root = scratch();
    $path = '';
    for ($i = 0; $i < 30; $i++) {
        $path = MediaFiles::join($path, 'd' . $i);
    }
    mkdir($root . '/' . $path, 0775, true);
    put($root, $path . '/deep.jpg');
    symlink($root . '/d0', $root . '/d0/d1/loop');
    $f = files($root);
    $t0 = microtime(true);
    $tree = $f->tree();
    ok(microtime(true) - $t0 < 5, 'tree finished quickly');
    eq($tree['children'][0]['name'], 'd0');
    $all = $f->filesIn('', true);
    ok(count($all) <= 1, 'recursive listing does not follow the loop');
    eq($f->move(['d0'], $path)['moved'], [], 'top folder into its deepest descendant');
    $r = $f->delete(['d0']);
    // The loop is a symlink, which makes d0 not media-only: refused, and nothing outside touched.
    eq($r['deleted'], []);
    rmrf($root);
});

test('pack makes a folder and moves the items into it', function () {
    $root = scratch();
    put($root, 'x.jpg');
    put($root, 'y.png');
    $f = files($root);
    $r = $f->pack('', 'bundle', ['x.jpg', 'y.png']);
    eq($r['folder'], 'bundle');
    eq(count($r['moved']), 2);
    ok(is_file($root . '/bundle/x.jpg') && is_file($root . '/bundle/y.png'));
    throws(fn() => $f->pack('', 'bundle', []), 409);
    throws(fn() => $f->pack('', '../escape', []), 422);
    rmrf($root);
});

test('a root without folders refuses folder paths', function () {
    $root = scratch();
    put($root, 'x.jpg');
    put($root, 'child/y.jpg');
    $f = new MediaFiles($root, ['folders' => false]);
    eq($f->list()['folders'], []);
    throws(fn() => $f->makeFolder('', 'new'), 422);
    throws(fn() => $f->abs('child/y.jpg'), 422);
    rmrf($root);
});

// ----------------------------------------------------------------------
// Rename
// ----------------------------------------------------------------------

test('single rename keeps the sidecar and refuses clashes and bad names', function () {
    $root = scratch();
    put($root, 'x.jpg');
    put($root, 'x.jpg.meta.yaml', "alt: hi\n");
    put($root, 'y.jpg');
    $f = files($root);
    eq($f->rename('x.jpg', 'z.jpg'), 'z.jpg');
    ok(is_file($root . '/z.jpg.meta.yaml'));
    throws(fn() => $f->rename('z.jpg', 'y.jpg'), 409);
    throws(fn() => $f->rename('z.jpg', 'z.php'), 422);
    throws(fn() => $f->rename('z.jpg', '../z.jpg'), 422);
    throws(fn() => $f->rename('z.jpg', '.z.jpg'), 422);
    rmrf($root);
});

test('bulk rename by regex with filters', function () {
    $root = scratch();
    foreach (['IMG_001.jpg', 'IMG_002.jpg', 'IMG_003.png', 'other.jpg'] as $n) {
        put($root, $n);
    }
    put($root, 'sub/IMG_004.jpg');
    $f = files($root);
    $plan = $f->renamePlan(['mode' => 'regex', 'pattern' => '^IMG_(\d+)$', 'replacement' => 'photo-$1', 'filter' => ['extensions' => ['jpg']]]);
    $map = array_column($plan, 'to', 'from');
    eq($map['IMG_001.jpg'], 'photo-001.jpg');
    ok(!isset($map['IMG_003.png']), 'extension filter');
    eq($map['other.jpg'], 'other.jpg');
    ok(!isset($map['sub/IMG_004.jpg']), 'not recursive by default');
    $plan = $f->renamePlan(['mode' => 'regex', 'pattern' => 'IMG', 'replacement' => 'pic', 'filter' => ['recursive' => true, 'regex' => '00[34]']]);
    eq(array_column($plan, 'from'), ['IMG_003.png', 'sub/IMG_004.jpg']);
    $plan = $f->renamePlan(['mode' => 'regex', 'pattern' => 'IMG', 'replacement' => 'pic', 'filter' => ['directory' => 'sub']]);
    eq(array_column($plan, 'to'), ['sub/pic_004.jpg']);
    rmrf($root);
});

test('bulk rename with prefix and suffix, on a selection', function () {
    $root = scratch();
    put($root, 'a.jpg');
    put($root, 'b.mp4');
    put($root, 'c.jpg');
    $f = files($root);
    $r = $f->renameApply(['mode' => 'affix', 'prefix' => '2026-', 'suffix' => '-web', 'targets' => ['a.jpg', 'b.mp4']]);
    eq(array_column($r['renamed'], 'to'), ['2026-a-web.jpg', '2026-b-web.mp4']);
    ok(is_file($root . '/c.jpg'), 'unselected file untouched');
    rmrf($root);
});

test('bulk rename reports conflicts and refuses dangerous results', function () {
    $root = scratch();
    put($root, 'a1.jpg');
    put($root, 'a2.jpg');
    put($root, 'b.jpg');
    $f = files($root);
    $plan = $f->renamePlan(['mode' => 'regex', 'pattern' => '\d', 'replacement' => '']);
    $st = array_column($plan, 'status', 'from');
    eq($st['a1.jpg'], 'conflict');
    eq($st['a2.jpg'], 'conflict');
    $plan = $f->renamePlan(['mode' => 'regex', 'pattern' => 'a1', 'replacement' => 'b']);
    eq(array_column($plan, 'status', 'from')['a1.jpg'], 'conflict', 'existing file');
    $plan = $f->renamePlan(['mode' => 'regex', 'pattern' => '\.jpg$', 'replacement' => '.php', 'keep_extension' => false]);
    eq(array_column($plan, 'status', 'from')['b.jpg'], 'invalid');
    $plan = $f->renamePlan(['mode' => 'regex', 'pattern' => 'b', 'replacement' => '../b']);
    eq(array_column($plan, 'status', 'from')['b.jpg'], 'invalid');
    $r = $f->renameApply(['mode' => 'regex', 'pattern' => '\d', 'replacement' => '']);
    eq($r['renamed'], [], 'conflicting entries are not applied');
    ok(is_file($root . '/a1.jpg') && is_file($root . '/a2.jpg'));
    throws(fn() => $f->renamePlan(['mode' => 'regex', 'pattern' => '([']), 422);
    rmrf($root);
});

test('bulk rename handles chains through temporary names', function () {
    $root = scratch();
    put($root, '1.jpg', 'one');
    put($root, '11.jpg', 'eleven');
    $f = files($root);
    // 1 -> 11 while 11 -> 111: the first name is free only because the second moves away.
    $plan = $f->renamePlan(['mode' => 'affix', 'prefix' => '1']);
    eq(array_column($plan, 'status'), ['ok', 'ok']);
    $r = $f->renameApply(['mode' => 'affix', 'prefix' => '1']);
    eq(count($r['renamed']), 2);
    eq(file_get_contents($root . '/11.jpg'), 'one');
    eq(file_get_contents($root . '/111.jpg'), 'eleven');
    ok(!is_file($root . '/1.jpg'));
    eq(glob($root . '/.mm-rename-*'), [], 'no temporary files left');
    rmrf($root);
});

// ----------------------------------------------------------------------
// Delete, order, metadata, uploads
// ----------------------------------------------------------------------

test('delete removes files, sidecars, order entries and media-only folders', function () {
    $root = scratch();
    put($root, 'x.jpg');
    put($root, 'x.jpg.meta.yaml', "a: b\n");
    put($root, 'y.jpg');
    put($root, 'f/z.jpg');
    put($root, 'f/g/w.png');
    $f = files($root);
    $f->writeOrder('', ['y.jpg', 'x.jpg']);
    $r = $f->delete(['x.jpg', 'f', 'f/z.jpg']);
    eq($r['deleted'], ['f', 'x.jpg']);
    ok(!file_exists($root . '/x.jpg.meta.yaml') && !is_dir($root . '/f'));
    eq($f->readOrder(''), ['y.jpg']);
    throws(fn() => $f->delete(['']), 422);
    rmrf($root);
});

test('metadata merges, removes and refuses reserved keys', function () {
    $root = scratch();
    put($root, 'x.jpg');
    $f = files($root);
    eq($f->writeMeta('x.jpg', ['title' => 'T', 'alt' => 'A']), ['title' => 'T', 'alt' => 'A']);
    eq($f->writeMeta('x.jpg', ['alt' => '']), ['title' => 'T']);
    throws(fn() => $f->writeMeta('x.jpg', ['width' => 5]), 422);
    throws(fn() => $f->writeMeta('x.jpg', ['bad key' => 5]), 422);
    $f->writeMeta('x.jpg', ['title' => null]);
    ok(!is_file($root . '/x.jpg.meta.yaml'), 'empty sidecar removed');
    throws(fn() => $f->writeMeta('nope.jpg', ['a' => 1]), 404);
    rmrf($root);
});

test('stored uploads get a free name and refuse unsafe names', function () {
    $root = scratch();
    put($root, 'x.jpg', 'old');
    $tmp = tempnam(sys_get_temp_dir(), 'mmup');
    file_put_contents($tmp, 'new');
    $f = files($root);
    eq($f->store($tmp, '', 'x.jpg'), 'x-1.jpg');
    $tmp = tempnam(sys_get_temp_dir(), 'mmup');
    file_put_contents($tmp, 'replaced');
    eq($f->store($tmp, '', 'x.jpg', true), 'x.jpg');
    eq(file_get_contents($root . '/x.jpg'), 'replaced');
    throws(fn() => $f->store($tmp, '', 'evil.php'), 422);
    throws(fn() => $f->store($tmp, '', 'evil.php.png'), 422);
    throws(fn() => $f->store($tmp, '../', 'x.png'), 422);
    @unlink($tmp);
    rmrf($root);
});

test('list hides sidecars, order files, dot files and non-media', function () {
    $root = scratch();
    put($root, 'x.jpg');
    put($root, 'x.jpg.meta.yaml', 'a: 1');
    put($root, 'media_order.yaml', "media_order:\n  - x.jpg\n");
    put($root, '.hidden.jpg');
    put($root, 'run.php');
    put($root, 'notes.md');
    $f = new MediaFiles($root, ['types' => ['jpg' => 'image']]);
    eq(array_column($f->list()['files'], 'name'), ['x.jpg']);
    rmrf($root);
});

// ----------------------------------------------------------------------
// EXIF
// ----------------------------------------------------------------------

test('EXIF text tags can be written, kept and stripped without re-encoding', function () {
    $root = scratch();
    jpeg($root . '/p.jpg', 16, 9);
    $abs = $root . '/p.jpg';
    $scan = fn() => Exif::segments((string) file_get_contents($abs))['tail'];
    $tailBefore = $scan();
    Exif::write($abs, ['Artist' => 'Ri', 'Copyright' => '© 2026 Someone', 'ImageDescription' => 'A test picture']);
    $r = Exif::read($abs);
    eq($r['sections']['IFD0']['Artist'] ?? null, 'Ri');
    eq($r['sections']['IFD0']['Copyright'] ?? null, '© 2026 Someone');
    eq($scan(), $tailBefore, 'image data untouched');
    // Edit again: one tag changes, the others stay.
    Exif::write($abs, ['Artist' => 'Someone Else', 'ImageDescription' => '']);
    $r = Exif::read($abs);
    eq($r['sections']['IFD0']['Artist'] ?? null, 'Someone Else');
    eq($r['sections']['IFD0']['Copyright'] ?? null, '© 2026 Someone');
    ok(!isset($r['sections']['IFD0']['ImageDescription']), 'cleared tag removed');
    ok(@imagecreatefromjpeg($abs) !== false, 'still decodes');
    eq(getimagesize($abs)[0], 16);
    throws(fn() => Exif::write($abs, ['Nope' => 'x']), 422);
    throws(fn() => Exif::write($abs, ['DateTime' => 'yesterday']), 422);
    throws(fn() => Exif::write($abs, ['Artist' => "bad\x01"]), 422);
    throws(fn() => Exif::write($abs, ['Artist' => str_repeat('x', 2001)]), 422);
    rmrf($root);
});

test('stripping EXIF keeps the orientation', function () {
    $root = scratch();
    $abs = $root . '/o.jpg';
    jpeg($abs);
    // Give it an orientation of 6 and an artist.
    $bytes = (string) file_get_contents($abs);
    ['segments' => $seg, 'tail' => $tail] = Exif::segments($bytes);
    $tiff = Exif::editTiff("II*\0" . pack('V', 8) . pack('v', 0) . pack('V', 0), [0x0112 => 6, 0x013B => 'Artist Name']);
    array_unshift($seg, ['marker' => 0xE1, 'data' => "Exif\0\0" . $tiff]);
    file_put_contents($abs, Exif::assemble($seg, $tail));
    eq((int) (exif_read_data($abs)['Orientation'] ?? 0), 6);
    Exif::strip($abs);
    $data = @exif_read_data($abs);
    eq((int) ($data['Orientation'] ?? 0), 6, 'orientation kept');
    ok(!isset($data['Artist']), 'artist gone');
    // A picture with orientation 1 loses the block completely.
    jpeg($abs);
    Exif::write($abs, ['Artist' => 'x']);
    Exif::strip($abs);
    ok(strpos((string) file_get_contents($abs), "Exif\0\0") === false);
    rmrf($root);
});

test('damaged JPEGs are refused, not crashed on', function () {
    $root = scratch();
    put($root, 'bad.jpg', "\xFF\xD8\xFF\xE1\x00\x02garbage");
    throws(fn() => Exif::write($root . '/bad.jpg', ['Artist' => 'x']), 422);
    put($root, 'short.jpg', "\xFF\xD8\xFF\xE1\xFF\xFF");
    throws(fn() => Exif::strip($root . '/short.jpg'), 422);
    put($root, 'notjpeg.jpg', 'hello');
    throws(fn() => Exif::write($root . '/notjpeg.jpg', ['Artist' => 'x']), 422);
    $r = Exif::read($root . '/bad.jpg');
    eq($r['sections'], []);
    rmrf($root);
});

// ----------------------------------------------------------------------
// Load: repeated moves keep the tree consistent and memory flat
// ----------------------------------------------------------------------

test('500 files moved back and forth 30 times stay consistent with flat memory', function () {
    $root = scratch();
    mkdir($root . '/a');
    mkdir($root . '/b');
    for ($i = 0; $i < 500; $i++) {
        put($root, sprintf('a/f%03d.jpg', $i), (string) $i);
    }
    $f = files($root);
    $f->writeOrder('a', array_map(fn($i) => sprintf('f%03d.jpg', $i), range(0, 499)));
    $mem = [];
    for ($round = 0; $round < 30; $round++) {
        [$from, $to] = $round % 2 ? ['b', 'a'] : ['a', 'b'];
        $items = array_map(fn($x) => $x['path'], $f->list($from)['files']);
        $r = $f->move($items, $to);
        eq(count($r['moved']), 500, "round {$round}");
        gc_collect_cycles();
        $mem[] = memory_get_usage();
    }
    eq(count(glob($root . '/b/*.jpg')), 0);
    eq(count(glob($root . '/a/*.jpg')), 500);
    eq(file_get_contents($root . '/a/f123.jpg'), '123');
    foreach (['a', 'b'] as $d) {
        foreach ($f->readOrder($d) as $n) {
            ok(is_file("{$root}/{$d}/{$n}"), "stale order entry {$d}/{$n}");
        }
    }
    ok(max(array_slice($mem, 5)) - min(array_slice($mem, 5)) < 512 * 1024, 'memory did not grow: ' . implode(',', $mem));
    rmrf($root);
});

test('plugin swaps picker field types at any depth', function () {
    require_once __DIR__ . '/../../mediamanager.php';
    $fields = [
        ['name' => 'a', 'type' => 'mediapicker', 'folder' => '@self'],
        ['name' => 'tabs', 'type' => 'tabs', 'fields' => [
            ['name' => 'b', 'type' => 'section', 'fields' => [
                ['name' => 'c', 'type' => 'filepicker'],
                ['name' => 'd', 'type' => 'mediapicker'],
            ]],
        ]],
    ];
    $out = \Grav\Plugin\MediaManagerPlugin::swapPickers($fields, ['mediapicker'], 'themes/x');
    eq($out[0]['type'], 'mediamanager-picker');
    eq($out[0]['mm_type'], 'mediapicker');
    eq($out[0]['mm_scope'], 'themes/x');
    eq($out[1]['fields'][0]['fields'][0]['type'], 'filepicker');
    eq($out[1]['fields'][0]['fields'][1]['type'], 'mediamanager-picker');
    $both = \Grav\Plugin\MediaManagerPlugin::swapPickers([
        ['type' => 'filepicker'],
        ['type' => 'filepicker', 'accept' => ['image/*', '.mp4']],
        ['type' => 'filepicker', 'accept' => ['.yaml']],
        ['type' => 'filepicker', 'accept' => '.json'],
    ], ['mediapicker', 'filepicker'], '', 0, ['jpg', 'mp4', 'png']);
    eq(array_column($both, 'type'), ['mediamanager-picker', 'mediamanager-picker', 'filepicker', 'filepicker']);
    // Admin2's own media field keeps its sources and multiple flag for the picker to use.
    $media = \Grav\Plugin\MediaManagerPlugin::swapPickers([
        ['type' => 'media', 'sources' => ['page', 'site', 'url'], 'multiple' => true, 'folder' => 'media://samples'],
    ], ['mediapicker', 'filepicker', 'media'], '', 0, ['jpg']);
    eq($media[0]['type'], 'mediamanager-picker');
    eq($media[0]['mm_type'], 'media');
    eq($media[0]['sources'], ['page', 'site', 'url']);
    eq($media[0]['multiple'], true);
    eq($media[0]['folder'], 'media://samples');
    $kept = \Grav\Plugin\MediaManagerPlugin::swapPickers([['type' => 'media']], ['mediapicker', 'filepicker'], '');
    eq($kept[0]['type'], 'media');
});

test('font files are their own kind, with a font MIME type, and pickers that ask for fonts are swapped', function () {
    require_once __DIR__ . '/../../mediamanager.php';
    $root = scratch();
    put($root, 'Face.woff2', 'wOF2');
    put($root, 'Face.ttf');
    $files = files($root);
    eq($files->kind('Face.woff2'), 'font');
    eq($files->kind('Face.OTF'), 'font');
    eq($files->describe('', 'Face.woff2')['mime'], 'font/woff2');
    eq($files->describe('', 'Face.ttf')['mime'], 'font/ttf');
    ok(\Grav\Plugin\MediaManagerPlugin::acceptsMediaOnly(['font/*'], ['jpg']));
    ok(\Grav\Plugin\MediaManagerPlugin::acceptsMediaOnly(['.woff2', '.ttf'], ['jpg', 'woff2', 'ttf']));
    rmrf($root);
});

// ----------------------------------------------------------------------

$only = $argv[1] ?? null;
$start = microtime(true);
foreach ($tests as $name => $fn) {
    if ($only !== null && !str_contains($name, $only)) {
        continue;
    }
    try {
        $fn();
        echo "  ok   {$name}\n";
    } catch (Throwable $e) {
        $failures++;
        echo "  FAIL {$name}\n       " . get_class($e) . ': ' . $e->getMessage() . ' @ ' . basename($e->getFile()) . ':' . $e->getLine() . "\n";
    }
}
printf("\n%d tests, %d assertions, %d failed (%.2fs, peak %.1f MB)\n", count($tests), $assertions, $failures, microtime(true) - $start, memory_get_peak_usage() / 1048576);
exit($failures ? 1 : 0);
