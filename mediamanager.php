<?php

namespace Grav\Plugin;

use Composer\Autoload\ClassLoader;
use Grav\Common\Plugin;
use Grav\Plugin\MediaManager\MediaManagerController;
use RocketTheme\Toolbox\Event\Event;

/**
 * Media Manager: an Admin2 page for site media (admin-next/pages/mediamanager.js),
 * its API under /mediamanager, and a picker field (admin-next/fields/mediamanager-picker.js)
 * that stands in for the blueprint picker types named in `replace_pickers`
 * (mediapicker and filepicker by default; a filepicker for non-media files is left alone).
 */
class MediaManagerPlugin extends Plugin
{
    public static function getSubscribedEvents(): array
    {
        return [
            'onApiRegisterRoutes' => ['onApiRegisterRoutes', 0],
            'onApiSidebarItems' => ['onApiSidebarItems', 0],
            'onApiPluginPageInfo' => ['onApiPluginPageInfo', 0],
            'onApiBlueprintResolved' => ['onApiBlueprintResolved', -10],
        ];
    }

    public function autoload(): ClassLoader
    {
        $loader = new ClassLoader();
        $loader->addPsr4('Grav\\Plugin\\MediaManager\\', __DIR__ . '/classes/');
        $loader->register();
        return $loader;
    }

    public function onApiRegisterRoutes(Event $event): void
    {
        $routes = $event['routes'];
        $c = MediaManagerController::class;
        $routes->get('/mediamanager/roots', [$c, 'roots']);
        $routes->get('/mediamanager/list', [$c, 'list']);
        $routes->get('/mediamanager/tree', [$c, 'tree']);
        $routes->get('/mediamanager/info', [$c, 'info']);
        $routes->get('/mediamanager/actions', [$c, 'actions']);
        $routes->post('/mediamanager/folder', [$c, 'folder']);
        $routes->post('/mediamanager/move', [$c, 'move']);
        $routes->post('/mediamanager/rename', [$c, 'rename']);
        $routes->post('/mediamanager/rename/preview', [$c, 'renamePreview']);
        $routes->post('/mediamanager/rename/apply', [$c, 'renameApply']);
        $routes->post('/mediamanager/delete', [$c, 'delete']);
        $routes->post('/mediamanager/order', [$c, 'order']);
        $routes->post('/mediamanager/meta', [$c, 'meta']);
        $routes->post('/mediamanager/exif', [$c, 'exif']);
        $routes->post('/mediamanager/exif/strip', [$c, 'exifStrip']);
        $routes->post('/mediamanager/upload', [$c, 'upload']);
        $routes->post('/mediamanager/action', [$c, 'action']);
    }

    public function onApiSidebarItems(Event $event): void
    {
        $items = $event['items'];
        $items[] = [
            'id' => 'mediamanager',
            'plugin' => 'mediamanager',
            'label' => 'PLUGIN_MEDIAMANAGER.MENU',
            'icon' => 'fa-photo-film',
            'route' => '/plugin/mediamanager',
            'priority' => 5,
            'authorize' => 'api.media.read',
        ];
        $event['items'] = $items;
    }

    public function onApiPluginPageInfo(Event $event): void
    {
        if ($event['plugin'] !== 'mediamanager') {
            return;
        }
        $event['definition'] = [
            'id' => 'mediamanager',
            'plugin' => 'mediamanager',
            'title' => 'Media Manager',
            'icon' => 'fa-photo-film',
            'page_type' => 'component',
        ];
    }

    /**
     * Swap the picker field types named in `replace_pickers` for the Media
     * Manager picker. The original type stays in `mm_type`, and `mm_scope`
     * says whose folder `self@:` means, the same scope the built-in picker
     * sends.
     */
    public function onApiBlueprintResolved(Event $event): void
    {
        $replace = array_values(array_filter(array_map('strval', (array) $this->config->get('plugins.mediamanager.replace_pickers', ['mediapicker', 'filepicker', 'media']))));
        if ($replace === [] || !is_array($event['fields'] ?? null)) {
            return;
        }
        $scope = match ($event['context'] ?? null) {
            'plugin' => 'plugins/' . ($event['plugin'] ?? ''),
            'theme' => 'themes/' . ($event['theme'] ?? ''),
            default => '',
        };
        $mediaExt = array_map('strtolower', array_keys((array) $this->config->get('media.types', [])));
        if ($mediaExt !== []) {
            $mediaExt = array_merge($mediaExt, array_keys(\Grav\Plugin\MediaManager\MediaFiles::FONT_MIME));
        }
        $event['fields'] = self::swapPickers($event['fields'], $replace, $scope, 0, $mediaExt);
    }

    /**
     * Whether a field's `accept` list asks for media only: nothing, a
     * wildcard, image/video/audio/font types or media and font extensions. A picker for
     * other files (`.yaml`, say) keeps the built-in field.
     *
     * @param list<string> $mediaExt
     */
    public static function acceptsMediaOnly(mixed $accept, array $mediaExt): bool
    {
        foreach ((array) $accept as $a) {
            $a = strtolower(trim((string) $a));
            if ($a === '' || $a === '*' || preg_match('#^(image|video|audio|font)/#', $a)) {
                continue;
            }
            if ($a[0] === '.' && ($mediaExt === [] || in_array(substr($a, 1), $mediaExt, true))) {
                continue;
            }
            return false;
        }
        return true;
    }

    /**
     * @param array<mixed> $fields
     * @param list<string> $types
     * @return array<mixed>
     */
    public static function swapPickers(array $fields, array $types, string $scope, int $depth = 0, array $mediaExt = []): array
    {
        if ($depth > 32) {
            return $fields;
        }
        foreach ($fields as $key => $field) {
            if (!is_array($field)) {
                continue;
            }
            if (isset($field['type']) && in_array($field['type'], $types, true) && self::acceptsMediaOnly($field['accept'] ?? [], $mediaExt)) {
                $field['mm_type'] = $field['type'];
                $field['mm_scope'] = $scope;
                $field['type'] = 'mediamanager-picker';
            }
            if (isset($field['fields']) && is_array($field['fields'])) {
                $field['fields'] = self::swapPickers($field['fields'], $types, $scope, $depth + 1, $mediaExt);
            }
            $fields[$key] = $field;
        }
        return $fields;
    }
}
