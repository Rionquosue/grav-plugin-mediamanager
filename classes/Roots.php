<?php

declare(strict_types=1);

namespace Grav\Plugin\MediaManager;

use Grav\Common\Grav;
use Grav\Common\Page\Interfaces\PageInterface;

/**
 * Turns the root string the browser sends into a MediaFiles on the right
 * folder.
 *
 *   media                     site media, user://media
 *   page:<route>              one page's own media (files only, no folders)
 *   folder:<scope>|<folder>   a blueprint field's folder, e.g.
 *                             folder:themes/wingspread|theme://images
 *                             or folder:plugins/x|self@:assets
 *
 * Folder roots must end up inside user/ and outside the folders that hold
 * accounts, configuration, data, plugins and pages.
 */
final class Roots
{
    /** user/ subfolders a folder root may never point into. */
    private const DENIED = ['accounts', 'config', 'data', 'env', 'plugins', 'pages', 'blueprints', 'languages'];

    public function __construct(private Grav $grav)
    {
    }

    /**
     * @return array{files: MediaFiles, kind: string, page: ?PageInterface, label: string}
     */
    public function open(string $root, ?\Grav\Common\User\Interfaces\UserInterface $user = null, bool $mayWriteUsers = false): array
    {
        $types = $this->types();
        $dangerous = (array) $this->grav['config']->get('security.uploads_dangerous_extensions', []);
        $dangerous = array_merge($dangerous, ['php', 'php3', 'php4', 'php5', 'phtml', 'phar', 'pht', 'htaccess', 'exe', 'sh', 'js', 'html', 'htm']);

        if ($root === '' || $root === 'media') {
            $abs = $this->locator()->findResource('user://media', true, true);
            return [
                'files' => new MediaFiles((string) $abs, ['types' => $types, 'dangerous' => $dangerous, 'url' => $this->url((string) $abs), 'create' => true]),
                'kind' => 'media',
                'page' => null,
                'label' => 'Site media',
            ];
        }

        if (str_starts_with($root, 'page:')) {
            $route = '/' . trim(substr($root, 5), '/');
            $page = $this->findPage($route);
            if (!$page || !$page->path() || !is_dir((string) $page->path())) {
                throw new MediaException('That page was not found, or it has no folder yet.', 404);
            }
            unset($types['md']);
            return [
                'files' => new MediaFiles((string) $page->path(), [
                    'types' => $types,
                    'dangerous' => $dangerous,
                    'folders' => false,
                    'hidden_top' => ['frontmatter.yaml', 'media.json'],
                    'url' => $this->url((string) $page->path()),
                ]),
                'kind' => 'page',
                'page' => $page,
                'label' => 'Page: ' . ($page->title() ?: $route),
            ];
        }

        if (str_starts_with($root, 'folder:')) {
            [$scope, $folder] = array_pad(explode('|', substr($root, 7), 2), 2, '');
            if ($folder === '' || str_contains($folder, '..') || str_contains($folder, "\0")) {
                throw new MediaException('That folder is not allowed.', 422);
            }
            $abs = $this->resolveFolder($folder, $scope, $user, $mayWriteUsers);
            $this->assertAllowedFolder($abs);
            return [
                'files' => new MediaFiles($abs, ['types' => $types, 'dangerous' => $dangerous, 'url' => $this->url($abs), 'create' => true]),
                'kind' => 'folder',
                'page' => null,
                'label' => $folder,
            ];
        }

        throw new MediaException('Unknown media root.', 422);
    }

    /** @return list<array{root: string, label: string}> roots the root menu offers */
    public function available(): array
    {
        $roots = [['root' => 'media', 'label' => 'Site media']];
        $theme = (string) $this->grav['config']->get('system.pages.theme', '');
        $images = $this->locator()->findResource('theme://images', true);
        if ($theme !== '' && is_string($images) && is_dir($images)) {
            $roots[] = ['root' => 'folder:themes/' . $theme . '|theme://images', 'label' => 'Theme images'];
        }
        return $roots;
    }

    /** @return array<string, string> extension => image|video|audio|document */
    public function types(): array
    {
        $types = [];
        foreach ((array) $this->grav['config']->get('media.types', []) as $ext => $info) {
            $ext = strtolower((string) $ext);
            if ($ext === 'defaults' || $ext === '' || !is_array($info)) {
                continue;
            }
            $type = (string) ($info['type'] ?? 'file');
            $types[$ext] = in_array($type, ['image', 'video', 'audio'], true) ? $type : ($type === 'vector' || $type === 'animated' ? 'image' : 'document');
        }
        // Grav's media types have no fonts; they are always added, as the font kind.
        return $types === [] ? MediaFiles::defaultTypes() : $types + MediaFiles::fontTypes();
    }

    private function resolveFolder(string $folder, string $scope, $user, bool $mayWriteUsers): string
    {
        $resolver = \Grav\Plugin\Api\Services\BlueprintPathResolver::class;
        if (class_exists($resolver)) {
            $r = new $resolver($this->grav);
            $r->assertSafe($folder);
            if ($r->isSelfLiteral($folder)) {
                throw new MediaException('Use a page root for @self folders.', 422);
            }
            return (string) $r->resolve($folder, $scope, $user, $mayWriteUsers);
        }
        $abs = $this->locator()->isStream($folder) ? $this->locator()->findResource($folder, true, true) : false;
        if (!is_string($abs)) {
            throw new MediaException('That folder could not be resolved.', 422);
        }
        return $abs;
    }

    private function assertAllowedFolder(string $abs): void
    {
        $user = realpath((string) $this->locator()->findResource('user://', true));
        if ($user === false) {
            throw new MediaException('The user folder is missing.', 500);
        }
        if (!is_dir($abs)) {
            @mkdir($abs, 0775, true);
        }
        $real = realpath($abs);
        if ($real === false || !str_starts_with($real . '/', $user . '/') || $real === $user) {
            throw new MediaException('That folder is outside the user folder.', 403);
        }
        $first = explode('/', substr($real, strlen($user) + 1))[0];
        if (in_array($first, self::DENIED, true)) {
            throw new MediaException('Files in user/' . $first . ' are not managed here.', 403);
        }
    }

    private function findPage(string $route): ?PageInterface
    {
        $pages = $this->grav['pages'];
        if (method_exists($pages, 'enablePages')) {
            $pages->enablePages();
        }
        $page = $pages->find($route);
        if ($page) {
            return $page;
        }
        foreach ($pages->instances() as $candidate) {
            if ($candidate instanceof PageInterface && $candidate->rawRoute() === $route) {
                return $candidate;
            }
        }
        return null;
    }

    /** Public URL of a folder under the Grav root. */
    private function url(string $abs): string
    {
        $root = rtrim(str_replace('\\', '/', (string) (realpath(GRAV_ROOT) ?: GRAV_ROOT)), '/');
        $real = str_replace('\\', '/', (string) (realpath($abs) ?: $abs));
        if (!str_starts_with($real, $root . '/')) {
            // A folder reached through a symlink: use the logical path instead.
            $real = str_replace('\\', '/', $abs);
            $logical = rtrim(str_replace('\\', '/', GRAV_ROOT), '/');
            if (!str_starts_with($real, $logical . '/')) {
                return '';
            }
            $root = $logical;
        }
        $rel = substr($real, strlen($root) + 1);
        $base = rtrim((string) $this->grav['uri']->rootUrl(false), '/');
        return $base . '/' . implode('/', array_map('rawurlencode', explode('/', $rel)));
    }

    private function locator()
    {
        return $this->grav['locator'];
    }
}
