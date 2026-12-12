<?php

declare(strict_types=1);

namespace Grav\Plugin\MediaManager;

/**
 * File operations inside one media root: a folder on disk that nothing here
 * may leave. Every path the browser sends is relative to the root, made of
 * plain segments (no empty, `.`, `..` or dot-led segments), and is checked
 * again against the real path on disk so a symlink can't lead outside.
 *
 * This class knows nothing about Grav's request or user objects, so the tests
 * can run it on a scratch folder.
 */
final class MediaFiles
{
    /** Files kept beside a medium that move, rename and delete with it. */
    public const SIDECAR = '.meta.yaml';

    /** The file Grav reads a folder's custom media order from. */
    public const ORDER_FILE = 'media_order.yaml';

    /** Deepest folder the tree, recursive rename and folder delete will walk. */
    private const MAX_DEPTH = 24;

    /** Most entries the tree and recursive rename will look at. */
    private const MAX_ENTRIES = 20000;

    private string $root;

    /** @var array<string, string> lowercase extension => kind */
    private array $types;

    /** @var list<string> */
    private array $dangerous;

    private bool $folders;

    /** @var list<string> lowercase names hidden at the top of the root (a page's own files) */
    private array $hiddenTop;

    private string $url;

    /**
     * @param string $root Absolute folder; created if missing when $create is set.
     * @param array{
     *     types?: array<string, string>,
     *     dangerous?: list<string>,
     *     folders?: bool,
     *     hidden_top?: list<string>,
     *     url?: string,
     *     create?: bool,
     * } $options
     */
    public function __construct(string $root, array $options = [])
    {
        if (!is_dir($root) && !empty($options['create'])) {
            @mkdir($root, 0775, true);
        }
        $real = realpath($root);
        if ($real === false || !is_dir($real)) {
            throw new MediaException('The media folder does not exist.', 404);
        }
        $this->root = rtrim(str_replace('\\', '/', $real), '/');
        $this->types = [];
        foreach ($options['types'] ?? self::defaultTypes() as $ext => $kind) {
            $this->types[strtolower((string) $ext)] = (string) $kind;
        }
        $this->dangerous = array_map('strtolower', $options['dangerous'] ?? ['php', 'php3', 'php4', 'php5', 'phtml', 'phar', 'pht', 'exe', 'sh', 'js', 'html', 'htm', 'shtml', 'svgz', 'htaccess', 'cgi', 'pl', 'py', 'asp', 'aspx', 'jsp']);
        $this->folders = $options['folders'] ?? true;
        $this->hiddenTop = array_map('strtolower', $options['hidden_top'] ?? []);
        $this->url = rtrim($options['url'] ?? '', '/');
    }

    /** @return array<string, string> */
    public static function defaultTypes(): array
    {
        $types = [];
        foreach (['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'svg', 'bmp', 'ico', 'tif', 'tiff', 'heic'] as $e) {
            $types[$e] = 'image';
        }
        foreach (['mp4', 'm4v', 'webm', 'ogv', 'mov', 'mkv', 'avi'] as $e) {
            $types[$e] = 'video';
        }
        foreach (['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac'] as $e) {
            $types[$e] = 'audio';
        }
        foreach (['pdf', 'txt', 'md', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'csv', 'json', 'zip', 'gz', 'rtf', 'epub'] as $e) {
            $types[$e] = 'document';
        }
        return $types + self::fontTypes();
    }

    /** Font files: their own kind, so a picker can ask for fonts and the browser can show them in their own face. */
    public const FONT_MIME = ['ttf' => 'font/ttf', 'otf' => 'font/otf', 'woff' => 'font/woff', 'woff2' => 'font/woff2'];

    /** @return array<string, string> */
    public static function fontTypes(): array
    {
        return array_fill_keys(array_keys(self::FONT_MIME), 'font');
    }

    public function root(): string
    {
        return $this->root;
    }

    public function allowsFolders(): bool
    {
        return $this->folders;
    }

    // ------------------------------------------------------------------
    // Paths
    // ------------------------------------------------------------------

    /**
     * Normalize a root-relative path: forward slashes, no leading or trailing
     * slash, every segment checked. '' is the root itself.
     */
    public static function clean(string $path): string
    {
        $path = trim(str_replace('\\', '/', $path), '/');
        if ($path === '') {
            return '';
        }
        $parts = explode('/', $path);
        foreach ($parts as $part) {
            self::assertSegment($part);
        }
        return implode('/', $parts);
    }

    public static function assertSegment(string $name): void
    {
        if ($name === '' || $name === '.' || $name === '..' || $name[0] === '.'
            || strlen($name) > 255 || preg_match('/[\x00-\x1f\x7f\/\\\\]/', $name)) {
            throw new MediaException("'{$name}' is not an allowed file or folder name.", 422);
        }
    }

    public static function parent(string $path): string
    {
        $pos = strrpos($path, '/');
        return $pos === false ? '' : substr($path, 0, $pos);
    }

    public static function join(string $dir, string $name): string
    {
        return $dir === '' ? $name : $dir . '/' . $name;
    }

    /** Whether $path is $ancestor or lies inside it. */
    public static function within(string $path, string $ancestor): bool
    {
        return $ancestor === '' || $path === $ancestor || str_starts_with($path, $ancestor . '/');
    }

    /**
     * Absolute path for a root-relative one. The deepest part that exists is
     * resolved with realpath and must still be inside the root.
     */
    public function abs(string $path): string
    {
        $path = self::clean($path);
        $abs = $path === '' ? $this->root : $this->root . '/' . $path;
        $probe = $abs;
        while (!file_exists($probe) && !is_link($probe) && $probe !== $this->root) {
            $probe = dirname($probe);
        }
        // Follow links all the way: a symlink, wherever it is in the path,
        // must still land inside the root.
        $real = realpath($probe);
        if ($real === false) {
            throw new MediaException('The path could not be resolved.', 422);
        }
        $real = str_replace('\\', '/', $real);
        if ($real !== $this->root && !str_starts_with($real . '/', $this->root . '/')) {
            throw new MediaException('The path leads outside the media folder.', 403);
        }
        if (!$this->folders && str_contains($path, '/')) {
            throw new MediaException('This media folder has no subfolders.', 422);
        }
        return $abs;
    }

    public function extension(string $name): string
    {
        $dot = strrpos($name, '.');
        return $dot === false ? '' : strtolower(substr($name, $dot + 1));
    }

    public function kind(string $name): ?string
    {
        return $this->types[$this->extension($name)] ?? null;
    }

    /** Whether $name may be a media file here: a known media type that isn't dangerous. */
    public function isMediaName(string $name): bool
    {
        $ext = $this->extension($name);
        if ($ext === '' || in_array($ext, $this->dangerous, true) || !isset($this->types[$ext])) {
            return false;
        }
        // A dangerous extension anywhere in the name (shell.php.jpg) is refused too.
        foreach (explode('.', strtolower($name)) as $i => $piece) {
            if ($i > 0 && in_array($piece, $this->dangerous, true)) {
                return false;
            }
        }
        return true;
    }

    private function isHidden(string $dir, string $name): bool
    {
        if ($name[0] === '.' || str_ends_with($name, self::SIDECAR) || $name === self::ORDER_FILE) {
            return true;
        }
        return $dir === '' && in_array(strtolower($name), $this->hiddenTop, true);
    }

    // ------------------------------------------------------------------
    // Reading
    // ------------------------------------------------------------------

    /**
     * Folders and media files in one folder, files in the folder's custom
     * order when it has one.
     *
     * @return array{path: string, folders: list<array<string, mixed>>, files: list<array<string, mixed>>, order: list<string>, base_url: string}
     */
    public function list(string $path = ''): array
    {
        $path = self::clean($path);
        $dir = $this->abs($path);
        if (!is_dir($dir)) {
            throw new MediaException('Folder not found.', 404);
        }
        $folders = [];
        $files = [];
        foreach (scandir($dir) ?: [] as $name) {
            if ($name === '.' || $name === '..' || $this->isHidden($path, $name)) {
                continue;
            }
            $abs = $dir . '/' . $name;
            if (is_link($abs)) {
                continue; // links are neither listed nor followed
            }
            if (is_dir($abs)) {
                if (!$this->folders) {
                    continue;
                }
                $folders[] = ['name' => $name, 'path' => self::join($path, $name), 'count' => $this->countMedia($abs)];
                continue;
            }
            if (!is_file($abs) || !$this->isMediaName($name)) {
                continue;
            }
            $files[] = $this->describe($path, $name);
        }
        $order = $this->readOrder($path);
        usort($folders, fn($a, $b) => strnatcasecmp($a['name'], $b['name']));
        $files = self::applyOrder($files, $order);

        return ['path' => $path, 'folders' => $folders, 'files' => $files, 'order' => $order, 'base_url' => $this->url];
    }

    /** @return array<string, mixed> */
    public function describe(string $dir, string $name): array
    {
        $rel = self::join($dir, $name);
        $abs = $this->root . '/' . $rel;
        $kind = $this->kind($name) ?? 'other';
        $item = [
            'name' => $name,
            'path' => $rel,
            'kind' => $kind,
            'ext' => $this->extension($name),
            'mime' => self::mime($abs, $name),
            'size' => (int) @filesize($abs),
            'modified' => (int) @filemtime($abs),
            'url' => $this->url === '' ? null : $this->url . '/' . implode('/', array_map('rawurlencode', explode('/', $rel))),
            'has_meta' => is_file($abs . self::SIDECAR),
        ];
        if ($kind === 'image' && $item['ext'] !== 'svg') {
            $dims = @getimagesize($abs);
            if (is_array($dims)) {
                $item['width'] = $dims[0];
                $item['height'] = $dims[1];
            }
        }
        return $item;
    }

    public static function mime(string $abs, string $name): string
    {
        // finfo names fonts several ways (font/sfnt, application/font-woff, application/vnd.ms-opentype); one per extension.
        $font = self::FONT_MIME[strtolower(pathinfo($name, PATHINFO_EXTENSION))] ?? null;
        if ($font !== null) {
            return $font;
        }
        static $finfo = null;
        if ($finfo === null && class_exists(\finfo::class)) {
            $finfo = new \finfo(FILEINFO_MIME_TYPE);
        }
        $mime = $finfo ? (string) @$finfo->file($abs) : '';
        if ($mime === '' || $mime === 'application/octet-stream' || $mime === 'text/plain') {
            $guess = [
                'mp4' => 'video/mp4', 'm4v' => 'video/mp4', 'webm' => 'video/webm', 'ogv' => 'video/ogg', 'mov' => 'video/quicktime',
                'mp3' => 'audio/mpeg', 'm4a' => 'audio/mp4', 'ogg' => 'audio/ogg', 'oga' => 'audio/ogg', 'opus' => 'audio/opus', 'wav' => 'audio/wav', 'flac' => 'audio/flac',
                'svg' => 'image/svg+xml', 'webp' => 'image/webp', 'avif' => 'image/avif', 'md' => 'text/markdown', 'csv' => 'text/csv', 'txt' => 'text/plain',
            ][strtolower(pathinfo($name, PATHINFO_EXTENSION))] ?? null;
            if ($guess !== null) {
                return $guess;
            }
        }
        return $mime !== '' ? $mime : 'application/octet-stream';
    }

    private function countMedia(string $absDir): int
    {
        $n = 0;
        foreach (scandir($absDir) ?: [] as $name) {
            if ($name !== '.' && $name !== '..' && $name[0] !== '.' && is_file($absDir . '/' . $name) && $this->isMediaName($name)) {
                $n++;
            }
        }
        return $n;
    }

    /**
     * Every folder below the root, nested. Symlinked folders aren't followed.
     *
     * @return array{name: string, path: string, children: list<array<string, mixed>>}
     */
    public function tree(): array
    {
        $seen = 0;
        $walk = function (string $rel, int $depth) use (&$walk, &$seen): array {
            $children = [];
            if (!$this->folders || $depth > self::MAX_DEPTH) {
                return $children;
            }
            $abs = $rel === '' ? $this->root : $this->root . '/' . $rel;
            $names = scandir($abs) ?: [];
            natcasesort($names);
            foreach ($names as $name) {
                if ($name === '.' || $name === '..' || $name[0] === '.' || ++$seen > self::MAX_ENTRIES) {
                    continue;
                }
                $child = $abs . '/' . $name;
                if (is_dir($child) && !is_link($child)) {
                    $p = self::join($rel, $name);
                    $children[] = ['name' => $name, 'path' => $p, 'children' => $walk($p, $depth + 1)];
                }
            }
            return $children;
        };
        return ['name' => '', 'path' => '', 'children' => $walk('', 0)];
    }

    // ------------------------------------------------------------------
    // Order
    // ------------------------------------------------------------------

    /** @return list<string> */
    public function readOrder(string $dir): array
    {
        $file = $this->abs($dir) . '/' . self::ORDER_FILE;
        if (!is_file($file)) {
            return [];
        }
        $data = Yaml::parse((string) file_get_contents($file));
        $list = is_array($data) ? ($data['media_order'] ?? $data) : [];
        if (is_string($list)) {
            $list = array_map('trim', explode(',', $list));
        }
        return array_values(array_filter(array_map('strval', is_array($list) ? $list : []), fn($n) => $n !== ''));
    }

    /** @param list<string> $names */
    public function writeOrder(string $dir, array $names): array
    {
        $dir = self::clean($dir);
        $abs = $this->abs($dir);
        if (!is_dir($abs)) {
            throw new MediaException('Folder not found.', 404);
        }
        $clean = [];
        foreach ($names as $name) {
            $name = (string) $name;
            self::assertSegment($name);
            if (is_file($abs . '/' . $name) && !in_array($name, $clean, true)) {
                $clean[] = $name;
            }
        }
        $file = $abs . '/' . self::ORDER_FILE;
        if ($clean === []) {
            @unlink($file);
        } else {
            self::atomicWrite($file, Yaml::dump(['media_order' => $clean]));
        }
        return $clean;
    }

    /**
     * @param list<array<string, mixed>> $files
     * @param list<string> $order
     * @return list<array<string, mixed>>
     */
    public static function applyOrder(array $files, array $order): array
    {
        $rank = array_flip($order);
        usort($files, function ($a, $b) use ($rank) {
            $ra = $rank[$a['name']] ?? PHP_INT_MAX;
            $rb = $rank[$b['name']] ?? PHP_INT_MAX;
            return $ra === $rb ? strnatcasecmp($a['name'], $b['name']) : $ra <=> $rb;
        });
        return $files;
    }

    /** Swap $old for $new in a folder's order, or drop $old when $new is null. */
    private function renameInOrder(string $dir, string $old, ?string $new): void
    {
        $order = $this->readOrder($dir);
        $i = array_search($old, $order, true);
        if ($i === false) {
            return;
        }
        if ($new === null) {
            array_splice($order, $i, 1);
        } else {
            $order[$i] = $new;
        }
        $file = $this->abs($dir) . '/' . self::ORDER_FILE;
        if ($order === []) {
            @unlink($file);
        } else {
            self::atomicWrite($file, Yaml::dump(['media_order' => array_values($order)]));
        }
    }

    private function appendToOrder(string $dir, string $name): void
    {
        $order = $this->readOrder($dir);
        if ($order === [] || in_array($name, $order, true)) {
            return;
        }
        $order[] = $name;
        self::atomicWrite($this->abs($dir) . '/' . self::ORDER_FILE, Yaml::dump(['media_order' => $order]));
    }

    // ------------------------------------------------------------------
    // Folders
    // ------------------------------------------------------------------

    public function makeFolder(string $parent, string $name): string
    {
        if (!$this->folders) {
            throw new MediaException('This media folder has no subfolders.', 422);
        }
        self::assertSegment($name);
        $parent = self::clean($parent);
        $rel = self::join($parent, $name);
        $abs = $this->abs($rel);
        if (file_exists($abs)) {
            throw new MediaException("'{$name}' already exists.", 409);
        }
        if (!is_dir($this->abs($parent))) {
            throw new MediaException('Folder not found.', 404);
        }
        if (!@mkdir($abs, 0775)) {
            throw new MediaException("Could not create '{$name}'.", 500);
        }
        return $rel;
    }

    /**
     * Whether everything under a folder is media, sidecars, order files or
     * folders of the same: a folder holding anything else (a theme's
     * templates, say) is not moved, renamed or deleted from here.
     */
    public function folderIsMediaOnly(string $absDir, int $depth = 0): bool
    {
        if ($depth > self::MAX_DEPTH) {
            return false;
        }
        foreach (scandir($absDir) ?: [] as $name) {
            if ($name === '.' || $name === '..') {
                continue;
            }
            $abs = $absDir . '/' . $name;
            if (is_link($abs)) {
                return false;
            }
            if (is_dir($abs)) {
                if (!$this->folderIsMediaOnly($abs, $depth + 1)) {
                    return false;
                }
                continue;
            }
            if ($name === self::ORDER_FILE || $name === '.DS_Store') {
                continue;
            }
            if (str_ends_with($name, self::SIDECAR)) {
                $name = substr($name, 0, -strlen(self::SIDECAR));
            }
            if (!$this->isMediaName($name)) {
                return false;
            }
        }
        return true;
    }

    // ------------------------------------------------------------------
    // Move
    // ------------------------------------------------------------------

    /**
     * Reduce a selection to the paths that really need moving: cleaned,
     * de-duplicated, and without anything inside a folder that is itself
     * selected (that folder carries it along).
     *
     * @param list<string> $items
     * @return list<string>
     */
    public static function topLevel(array $items): array
    {
        $clean = [];
        foreach ($items as $item) {
            $p = self::clean((string) $item);
            if ($p === '') {
                throw new MediaException('The media folder itself cannot be moved.', 422);
            }
            $clean[$p] = true;
        }
        $paths = array_keys($clean);
        sort($paths, SORT_STRING);
        $out = [];
        foreach ($paths as $p) {
            foreach ($out as $kept) {
                if (self::within($p, $kept)) {
                    continue 2;
                }
            }
            $out[] = $p;
        }
        return $out;
    }

    /**
     * Move files and folders into $to.
     *
     * A folder is never moved into itself or anything below it; such items
     * are reported and skipped while the rest of the selection moves. Sidecars
     * go along with their files, and both folders' media orders are updated.
     *
     * @param list<string> $items root-relative paths
     * @param string $conflict fail | skip | rename | overwrite
     * @param MediaFiles|null $target another root to move into (default: this one)
     * @return array{moved: list<array{from: string, to: string}>, skipped: list<array{path: string, reason: string}>}
     */
    public function move(array $items, string $to, string $conflict = 'fail', ?MediaFiles $target = null): array
    {
        $target ??= $this;
        $sameRoot = $target->root === $this->root;
        $to = self::clean($to);
        $toAbs = $target->abs($to);
        if (!is_dir($toAbs)) {
            throw new MediaException('The destination folder does not exist.', 404);
        }
        if (!in_array($conflict, ['fail', 'skip', 'rename', 'overwrite'], true)) {
            throw new MediaException('Unknown conflict rule.', 422);
        }
        $moved = [];
        $skipped = [];
        $plan = [];

        foreach (self::topLevel($items) as $item) {
            $abs = $this->abs($item);
            $name = basename($item);
            if (!file_exists($abs) && !is_link($abs)) {
                $skipped[] = ['path' => $item, 'reason' => 'not found'];
                continue;
            }
            $isDir = is_dir($abs) && !is_link($abs);
            if ($isDir) {
                if (!$target->folders) {
                    $skipped[] = ['path' => $item, 'reason' => 'the destination takes no folders'];
                    continue;
                }
                if ($sameRoot && self::within($to, $item)) {
                    // The recursion guard: a folder into itself or its own descendant.
                    $skipped[] = ['path' => $item, 'reason' => 'a folder cannot be moved into itself'];
                    continue;
                }
                if (!$this->folderIsMediaOnly($abs)) {
                    $skipped[] = ['path' => $item, 'reason' => 'the folder holds files that are not media'];
                    continue;
                }
            } elseif (!is_file($abs) || !$this->isMediaName($name) || !$target->isMediaName($name)) {
                $skipped[] = ['path' => $item, 'reason' => 'not a media file'];
                continue;
            }
            if ($sameRoot && self::parent($item) === $to) {
                $skipped[] = ['path' => $item, 'reason' => 'already in that folder'];
                continue;
            }
            $plan[] = [$item, $abs, $name, $isDir];
        }

        // Name clashes inside the selection itself (two "a.jpg" from different folders).
        $claimed = [];
        foreach ($plan as [$item, $abs, $name, $isDir]) {
            $dest = self::join($to, $name);
            $destAbs = $toAbs . '/' . $name;
            $exists = file_exists($destAbs) || is_link($destAbs) || isset($claimed[strtolower($name)]);
            if ($exists) {
                if ($conflict === 'fail') {
                    throw new MediaException("'{$name}' already exists in the destination.", 409, ['path' => $item, 'conflict' => $dest]);
                }
                if ($conflict === 'skip') {
                    $skipped[] = ['path' => $item, 'reason' => 'a file with that name is already there'];
                    continue;
                }
                if ($conflict === 'overwrite' && !isset($claimed[strtolower($name)])) {
                    if (is_dir($destAbs) !== $isDir) {
                        $skipped[] = ['path' => $item, 'reason' => 'a file and a folder share that name'];
                        continue;
                    }
                    if ($isDir) {
                        $skipped[] = ['path' => $item, 'reason' => 'folders are not overwritten'];
                        continue;
                    }
                    @unlink($destAbs);
                    @unlink($destAbs . self::SIDECAR);
                    $target->renameInOrder($to, $name, null);
                } else {
                    $name = $target->freeName($to, $name, $claimed);
                    $dest = self::join($to, $name);
                    $destAbs = $toAbs . '/' . $name;
                }
            }
            $claimed[strtolower($name)] = true;

            if (!@rename($abs, $destAbs)) {
                $skipped[] = ['path' => $item, 'reason' => 'the move failed'];
                continue;
            }
            if (!$isDir && is_file($abs . self::SIDECAR)) {
                @rename($abs . self::SIDECAR, $destAbs . self::SIDECAR);
            }
            if (!$isDir) {
                $this->renameInOrder(self::parent($item), basename($item), null);
                $target->appendToOrder($to, $name);
            }
            $moved[] = ['from' => $item, 'to' => $dest];
        }

        return ['moved' => $moved, 'skipped' => $skipped];
    }

    /**
     * A name like "photo-2.jpg" that is free in $dir and not in $claimed.
     *
     * @param array<string, bool> $claimed lowercase names already taken by this operation
     */
    public function freeName(string $dir, string $name, array $claimed = []): string
    {
        $abs = $this->abs($dir);
        $ext = $this->extension($name);
        $base = $ext === '' ? $name : substr($name, 0, -strlen($ext) - 1);
        $base = preg_replace('/-\d+$/', '', $base) ?? $base;
        for ($i = 1; $i < 10000; $i++) {
            $try = $base . '-' . $i . ($ext === '' ? '' : '.' . $ext);
            if (!file_exists($abs . '/' . $try) && !isset($claimed[strtolower($try)])) {
                return $try;
            }
        }
        throw new MediaException('No free name was found.', 409);
    }

    /**
     * Make a folder in $parent and move $items into it.
     *
     * @param list<string> $items
     * @return array{folder: string, moved: list<array{from: string, to: string}>, skipped: list<array{path: string, reason: string}>}
     */
    public function pack(string $parent, string $name, array $items, string $conflict = 'rename'): array
    {
        $folder = $this->makeFolder($parent, $name);
        $result = $items === [] ? ['moved' => [], 'skipped' => []] : $this->move($items, $folder, $conflict);
        return ['folder' => $folder] + $result;
    }

    // ------------------------------------------------------------------
    // Rename
    // ------------------------------------------------------------------

    /** Rename one file or folder within its folder. */
    public function rename(string $path, string $newName): string
    {
        $path = self::clean($path);
        self::assertSegment($newName);
        $abs = $this->abs($path);
        if (!file_exists($abs)) {
            throw new MediaException('Not found.', 404);
        }
        $dir = self::parent($path);
        $isDir = is_dir($abs);
        if ($isDir) {
            if (!$this->folderIsMediaOnly($abs)) {
                throw new MediaException('The folder holds files that are not media.', 422);
            }
        } elseif (!$this->isMediaName($newName)) {
            throw new MediaException("'{$newName}' does not have an allowed media extension.", 422);
        }
        $dest = self::join($dir, $newName);
        $destAbs = $this->abs($dest);
        if ($dest === $path) {
            return $path;
        }
        // A change of case only is allowed on case-insensitive disks.
        if (file_exists($destAbs) && strtolower($dest) !== strtolower($path)) {
            throw new MediaException("'{$newName}' already exists.", 409);
        }
        if (!@rename($abs, $destAbs)) {
            throw new MediaException('The rename failed.', 500);
        }
        if (!$isDir) {
            if (is_file($abs . self::SIDECAR)) {
                @rename($abs . self::SIDECAR, $destAbs . self::SIDECAR);
            }
            $this->renameInOrder($dir, basename($path), $newName);
        }
        return $dest;
    }

    /**
     * Work out what a bulk rename would do, without touching anything.
     *
     * $spec:
     *   mode: regex | affix
     *   pattern, replacement, ignore_case       (regex)
     *   prefix, suffix                          (affix)
     *   keep_extension: bool (default true) — rename only the part before the extension
     *   targets: list of paths (the selection), or empty for every file in `directory`
     *   filter: { regex?, extensions?: list<string>, directory?: string, recursive?: bool }
     *
     * @param array<string, mixed> $spec
     * @return list<array{from: string, to: string, status: string, reason?: string}>
     */
    public function renamePlan(array $spec): array
    {
        $mode = (string) ($spec['mode'] ?? 'regex');
        $keepExt = !array_key_exists('keep_extension', $spec) || !empty($spec['keep_extension']);
        $filter = is_array($spec['filter'] ?? null) ? $spec['filter'] : [];
        $recursive = !empty($filter['recursive']);
        $hasTargets = !empty($spec['targets']) && is_array($spec['targets']);
        // The directory filter applies when it is given, and always when the
        // targets are "every file" rather than a selection.
        $rawDir = $filter['directory'] ?? $spec['directory'] ?? null;
        $directory = $rawDir === null ? ($hasTargets ? null : '') : self::clean((string) $rawDir);

        $targets = [];
        if ($hasTargets) {
            foreach ($spec['targets'] as $t) {
                $p = self::clean((string) $t);
                $abs = $this->abs($p);
                if (is_file($abs) && $this->isMediaName(basename($p))) {
                    $targets[$p] = true;
                }
            }
            $targets = array_keys($targets);
        } else {
            $targets = $this->filesIn($directory ?? '', $recursive);
        }

        // Filters
        $filterRegex = isset($filter['regex']) && $filter['regex'] !== '' ? self::compile((string) $filter['regex'], !empty($filter['ignore_case'])) : null;
        $exts = array_values(array_filter(array_map(fn($e) => strtolower(ltrim(trim((string) $e), '.')), (array) ($filter['extensions'] ?? []))));
        $targets = array_values(array_filter($targets, function ($p) use ($filterRegex, $exts, $directory, $recursive) {
            if ($directory !== null) {
                $dir = self::parent($p);
                if ($recursive ? !self::within($dir, $directory) : $dir !== $directory) {
                    return false;
                }
            }
            if ($exts !== [] && !in_array($this->extension($p), $exts, true)) {
                return false;
            }
            return $filterRegex === null || preg_match($filterRegex, basename($p)) === 1;
        }));

        if ($mode === 'regex') {
            $pattern = (string) ($spec['pattern'] ?? '');
            if ($pattern === '') {
                throw new MediaException('A pattern is required.', 422);
            }
            $regex = self::compile($pattern, !empty($spec['ignore_case']));
            $replacement = (string) ($spec['replacement'] ?? '');
            // Only $1, ${1} and \1 style references; nothing that evaluates.
            $transform = function (string $stem) use ($regex, $replacement): string {
                $out = preg_replace($regex, $replacement, $stem);
                if ($out === null) {
                    throw new MediaException('The pattern failed on "' . $stem . '" (' . preg_last_error_msg() . ').', 422);
                }
                return $out;
            };
        } elseif ($mode === 'affix') {
            $prefix = (string) ($spec['prefix'] ?? '');
            $suffix = (string) ($spec['suffix'] ?? '');
            $transform = fn(string $stem): string => $prefix . $stem . $suffix;
        } else {
            throw new MediaException('Unknown rename mode.', 422);
        }

        $plan = [];
        foreach ($targets as $p) {
            $name = basename($p);
            $ext = $this->extension($name);
            if ($keepExt && $ext !== '') {
                $stem = substr($name, 0, -strlen($ext) - 1);
                $new = $transform($stem) . '.' . substr($name, -strlen($ext));
            } else {
                $new = $transform($name);
            }
            $entry = ['from' => $p, 'to' => self::join(self::parent($p), $new), 'status' => 'ok'];
            if ($new === $name) {
                $entry['status'] = 'unchanged';
            } else {
                try {
                    self::assertSegment($new);
                    if (!$this->isMediaName($new)) {
                        $entry['status'] = 'invalid';
                        $entry['reason'] = 'the new name has no allowed media extension';
                    }
                } catch (MediaException $e) {
                    $entry['status'] = 'invalid';
                    $entry['reason'] = 'not an allowed file name';
                }
            }
            $plan[] = $entry;
        }

        // Conflicts: two files getting one name, or a name already taken by a
        // file that isn't itself being renamed away.
        $leaving = [];
        foreach ($plan as $e) {
            if ($e['status'] === 'ok') {
                $leaving[strtolower($e['from'])] = true;
            }
        }
        $wanted = [];
        foreach ($plan as $i => $e) {
            if ($e['status'] !== 'ok') {
                continue;
            }
            $key = strtolower($e['to']);
            if (isset($wanted[$key])) {
                $plan[$i]['status'] = 'conflict';
                $plan[$i]['reason'] = 'another file gets the same name';
                $first = $wanted[$key];
                $plan[$first]['status'] = 'conflict';
                $plan[$first]['reason'] = 'another file gets the same name';
                continue;
            }
            $wanted[$key] = $i;
            $destAbs = $this->root . '/' . $e['to'];
            if ((file_exists($destAbs) || is_link($destAbs)) && !isset($leaving[$key]) && $key !== strtolower($e['from'])) {
                $plan[$i]['status'] = 'conflict';
                $plan[$i]['reason'] = 'a file with that name already exists';
            }
        }
        return $plan;
    }

    /**
     * Apply the entries of a bulk rename plan whose status is ok. Renames go
     * through temporary names first, so swaps and chains (a→b, b→c) work.
     *
     * @param array<string, mixed> $spec
     * @return array{renamed: list<array{from: string, to: string}>, plan: list<array<string, mixed>>}
     */
    public function renameApply(array $spec): array
    {
        $plan = $this->renamePlan($spec);
        $ok = array_values(array_filter($plan, fn($e) => $e['status'] === 'ok'));
        $tmp = [];
        $token = bin2hex(random_bytes(4));
        foreach ($ok as $i => $e) {
            $from = $this->root . '/' . $e['from'];
            $mid = dirname($from) . '/.mm-rename-' . $token . '-' . $i;
            if (@rename($from, $mid)) {
                $tmp[$i] = $mid;
                if (is_file($from . self::SIDECAR)) {
                    @rename($from . self::SIDECAR, $mid . self::SIDECAR);
                }
            }
        }
        $renamed = [];
        foreach ($ok as $i => $e) {
            if (!isset($tmp[$i])) {
                continue;
            }
            $to = $this->root . '/' . $e['to'];
            if (file_exists($to) || !@rename($tmp[$i], $to)) {
                // Put it back rather than lose it.
                @rename($tmp[$i], $this->root . '/' . $e['from']);
                if (is_file($tmp[$i] . self::SIDECAR)) {
                    @rename($tmp[$i] . self::SIDECAR, $this->root . '/' . $e['from'] . self::SIDECAR);
                }
                continue;
            }
            if (is_file($tmp[$i] . self::SIDECAR)) {
                @rename($tmp[$i] . self::SIDECAR, $to . self::SIDECAR);
            }
            $this->renameInOrder(self::parent($e['from']), basename($e['from']), basename($e['to']));
            $renamed[] = ['from' => $e['from'], 'to' => $e['to']];
        }
        return ['renamed' => $renamed, 'plan' => $plan];
    }

    /** @return list<string> media files in $dir (and below it when $recursive) */
    public function filesIn(string $dir, bool $recursive): array
    {
        $out = [];
        $count = 0;
        $walk = function (string $rel, int $depth) use (&$walk, &$out, &$count, $recursive): void {
            $abs = $this->abs($rel);
            if (!is_dir($abs)) {
                return;
            }
            foreach (scandir($abs) ?: [] as $name) {
                if ($name === '.' || $name === '..' || $this->isHidden($rel, $name) || ++$count > self::MAX_ENTRIES) {
                    continue;
                }
                $p = self::join($rel, $name);
                $child = $abs . '/' . $name;
                if (is_dir($child)) {
                    if ($recursive && $this->folders && !is_link($child) && $depth < self::MAX_DEPTH) {
                        $walk($p, $depth + 1);
                    }
                } elseif (is_file($child) && $this->isMediaName($name)) {
                    $out[] = $p;
                }
            }
        };
        $walk(self::clean($dir), 0);
        return $out;
    }

    /**
     * Turn a user's pattern into a PCRE with our own delimiter. Patterns
     * written with delimiters (/x/i) are accepted too.
     */
    public static function compile(string $pattern, bool $ignoreCase = false): string
    {
        if (preg_match('~^/(.*)/([imsxu]*)$~s', $pattern, $m)) {
            $pattern = $m[1];
            $ignoreCase = $ignoreCase || str_contains($m[2], 'i');
        }
        $regex = '~' . str_replace('~', '\~', $pattern) . '~u' . ($ignoreCase ? 'i' : '');
        set_error_handler(static fn() => true);
        try {
            $ok = preg_match($regex, '');
        } finally {
            restore_error_handler();
        }
        if ($ok === false) {
            throw new MediaException('The regular expression is not valid.', 422);
        }
        return $regex;
    }

    // ------------------------------------------------------------------
    // Delete
    // ------------------------------------------------------------------

    /**
     * @param list<string> $items
     * @return array{deleted: list<string>, skipped: list<array{path: string, reason: string}>}
     */
    public function delete(array $items): array
    {
        $deleted = [];
        $skipped = [];
        foreach (self::topLevel($items) as $item) {
            $abs = $this->abs($item);
            if (is_link($abs)) {
                $skipped[] = ['path' => $item, 'reason' => 'links are not managed here'];
                continue;
            }
            if (is_dir($abs)) {
                if (!$this->folderIsMediaOnly($abs)) {
                    $skipped[] = ['path' => $item, 'reason' => 'the folder holds files that are not media'];
                    continue;
                }
                self::removeTree($abs, 0);
                $deleted[] = $item;
                continue;
            }
            if (!is_file($abs) || !$this->isMediaName(basename($item))) {
                $skipped[] = ['path' => $item, 'reason' => 'not a media file'];
                continue;
            }
            @unlink($abs);
            @unlink($abs . self::SIDECAR);
            $this->renameInOrder(self::parent($item), basename($item), null);
            $deleted[] = $item;
        }
        return ['deleted' => $deleted, 'skipped' => $skipped];
    }

    private static function removeTree(string $abs, int $depth): void
    {
        if ($depth > self::MAX_DEPTH) {
            throw new MediaException('The folder is nested too deeply to delete here.', 422);
        }
        foreach (scandir($abs) ?: [] as $name) {
            if ($name === '.' || $name === '..') {
                continue;
            }
            $child = $abs . '/' . $name;
            if (is_dir($child) && !is_link($child)) {
                self::removeTree($child, $depth + 1);
            } else {
                @unlink($child);
            }
        }
        @rmdir($abs);
    }

    // ------------------------------------------------------------------
    // Sidecar metadata
    // ------------------------------------------------------------------

    /** Keys Grav fills in itself; a sidecar can't set them. */
    public const RESERVED_META = ['width', 'height', 'mime', 'size', 'filesize', 'modified', 'upload', 'type'];

    /** @return array<string, mixed> */
    public function readMeta(string $path): array
    {
        $abs = $this->fileAbs($path);
        $file = $abs . self::SIDECAR;
        if (!is_file($file)) {
            return [];
        }
        $data = Yaml::parse((string) file_get_contents($file));
        return is_array($data) ? $data : [];
    }

    /**
     * Merge $fields into the sidecar: null or '' removes a key.
     *
     * @param array<string, mixed> $fields
     * @return array<string, mixed>
     */
    public function writeMeta(string $path, array $fields): array
    {
        $abs = $this->fileAbs($path);
        $meta = $this->readMeta($path);
        foreach ($fields as $key => $value) {
            $key = (string) $key;
            if (!preg_match('/^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/', $key) || in_array(strtolower($key), self::RESERVED_META, true)) {
                throw new MediaException("'{$key}' cannot be set in metadata.", 422);
            }
            if ($value === null || $value === '') {
                unset($meta[$key]);
            } elseif (is_scalar($value) || is_array($value)) {
                $meta[$key] = $value;
            }
        }
        $file = $abs . self::SIDECAR;
        if ($meta === []) {
            @unlink($file);
        } else {
            self::atomicWrite($file, Yaml::dump($meta));
        }
        return $meta;
    }

    /** Absolute path of an existing media file, or an exception. */
    public function fileAbs(string $path): string
    {
        $path = self::clean($path);
        $abs = $this->abs($path);
        if (!is_file($abs) || !$this->isMediaName(basename($path))) {
            throw new MediaException('File not found.', 404);
        }
        return $abs;
    }

    // ------------------------------------------------------------------
    // Uploads
    // ------------------------------------------------------------------

    /**
     * Put an uploaded file (already on disk at $source) into $dir as $name.
     * With $replace the file at $dir/$name is replaced and must have the
     * same extension; otherwise a clash gets a free name.
     */
    public function store(string $source, string $dir, string $name, bool $replace = false): string
    {
        self::assertSegment($name);
        if (!$this->isMediaName($name)) {
            throw new MediaException("'{$name}' is not an allowed media type.", 422);
        }
        $dir = self::clean($dir);
        $dirAbs = $this->abs($dir);
        if (!is_dir($dirAbs)) {
            throw new MediaException('Folder not found.', 404);
        }
        $dest = $dirAbs . '/' . $name;
        if ($replace) {
            if (!is_file($dest)) {
                throw new MediaException('The file to replace is gone.', 404);
            }
        } elseif (file_exists($dest)) {
            $name = $this->freeName($dir, $name);
            $dest = $dirAbs . '/' . $name;
        }
        if (!@rename($source, $dest) && !(@copy($source, $dest) && @unlink($source))) {
            throw new MediaException('The upload could not be saved.', 500);
        }
        @chmod($dest, 0664);
        if (!$replace) {
            $this->appendToOrder($dir, $name);
        }
        return self::join($dir, $name);
    }

    public static function atomicWrite(string $file, string $contents): void
    {
        $tmp = $file . '.' . bin2hex(random_bytes(4)) . '.tmp';
        $ok = @file_put_contents($tmp, $contents) !== false;
        if ($ok && is_file($file)) {
            @chmod($tmp, fileperms($file) & 0777); // keep the file's mode
        }
        if (!$ok || !@rename($tmp, $file)) {
            @unlink($tmp);
            throw new MediaException('Could not write ' . basename($file) . '.', 500);
        }
    }
}
