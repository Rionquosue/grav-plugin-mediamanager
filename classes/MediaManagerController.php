<?php

declare(strict_types=1);

namespace Grav\Plugin\MediaManager;

use Grav\Plugin\Api\Controllers\AbstractApiController;
use Grav\Plugin\Api\Exceptions\ApiException;
use Grav\Plugin\Api\Response\ApiResponse;
use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use RocketTheme\Toolbox\Event\Event;

/**
 * The Media Manager API, under /mediamanager. Reads need api.media.read and
 * changes api.media.write; a page's media also follows that page's own
 * permissions, as the built-in media routes do.
 */
final class MediaManagerController extends AbstractApiController
{
    /** Largest chunk one upload request may carry, in bytes (before base64). */
    private const CHUNK_MAX = 8 * 1024 * 1024;

    // ------------------------------------------------------------------
    // Reading
    // ------------------------------------------------------------------

    public function roots(ServerRequestInterface $request): ResponseInterface
    {
        $this->requirePermission($request, 'api.media.read');
        return ApiResponse::create((new Roots($this->grav))->available());
    }

    public function list(ServerRequestInterface $request): ResponseInterface
    {
        return $this->run(function () use ($request) {
            $q = $request->getQueryParams();
            $root = $this->open($request, (string) ($q['root'] ?? 'media'), false);
            $data = $root['files']->list((string) ($q['path'] ?? ''));
            $data['root'] = (string) ($q['root'] ?? 'media');
            $data['label'] = $root['label'];
            $data['folders_allowed'] = $root['files']->allowsFolders();
            $data['writable'] = $this->mayWrite($request, $root);
            return $data;
        });
    }

    public function tree(ServerRequestInterface $request): ResponseInterface
    {
        return $this->run(function () use ($request) {
            $q = $request->getQueryParams();
            return $this->open($request, (string) ($q['root'] ?? 'media'), false)['files']->tree();
        });
    }

    public function info(ServerRequestInterface $request): ResponseInterface
    {
        return $this->run(function () use ($request) {
            $q = $request->getQueryParams();
            $files = $this->open($request, (string) ($q['root'] ?? 'media'), false)['files'];
            $path = MediaFiles::clean((string) ($q['path'] ?? ''));
            $abs = $files->fileAbs($path);
            $item = $files->describe(MediaFiles::parent($path), basename($path));
            $item['meta'] = $files->readMeta($path);
            $item['exif'] = $item['kind'] === 'image' ? Exif::read($abs) : null;
            return $item;
        });
    }

    // ------------------------------------------------------------------
    // Changes
    // ------------------------------------------------------------------

    public function folder(ServerRequestInterface $request): ResponseInterface
    {
        return $this->run(function () use ($request) {
            $b = $this->getRequestBody($request);
            $files = $this->open($request, (string) ($b['root'] ?? 'media'), true)['files'];
            $items = array_values(array_map('strval', (array) ($b['items'] ?? [])));
            return $files->pack((string) ($b['parent'] ?? ''), (string) ($b['name'] ?? ''), $items, (string) ($b['conflict'] ?? 'rename'));
        });
    }

    public function move(ServerRequestInterface $request): ResponseInterface
    {
        return $this->run(function () use ($request) {
            $b = $this->getRequestBody($request);
            $rootName = (string) ($b['root'] ?? 'media');
            $files = $this->open($request, $rootName, true)['files'];
            $target = null;
            if (isset($b['to_root']) && (string) $b['to_root'] !== $rootName) {
                $target = $this->open($request, (string) $b['to_root'], true)['files'];
            }
            $items = array_values(array_map('strval', (array) ($b['items'] ?? [])));
            if ($items === []) {
                throw new MediaException('Nothing to move.', 422);
            }
            if (count($items) > 5000) {
                throw new MediaException('Move at most 5000 items at a time.', 422);
            }
            return $files->move($items, (string) ($b['to'] ?? ''), (string) ($b['conflict'] ?? 'fail'), $target);
        });
    }

    public function rename(ServerRequestInterface $request): ResponseInterface
    {
        return $this->run(function () use ($request) {
            $b = $this->getRequestBody($request);
            $files = $this->open($request, (string) ($b['root'] ?? 'media'), true)['files'];
            return ['path' => $files->rename((string) ($b['path'] ?? ''), (string) ($b['name'] ?? ''))];
        });
    }

    public function renamePreview(ServerRequestInterface $request): ResponseInterface
    {
        return $this->run(function () use ($request) {
            $b = $this->getRequestBody($request);
            $files = $this->open($request, (string) ($b['root'] ?? 'media'), false)['files'];
            return ['plan' => $files->renamePlan((array) ($b['spec'] ?? []))];
        });
    }

    public function renameApply(ServerRequestInterface $request): ResponseInterface
    {
        return $this->run(function () use ($request) {
            $b = $this->getRequestBody($request);
            $files = $this->open($request, (string) ($b['root'] ?? 'media'), true)['files'];
            return $files->renameApply((array) ($b['spec'] ?? []));
        });
    }

    public function delete(ServerRequestInterface $request): ResponseInterface
    {
        return $this->run(function () use ($request) {
            $b = $this->getRequestBody($request);
            $files = $this->open($request, (string) ($b['root'] ?? 'media'), true)['files'];
            $items = array_values(array_map('strval', (array) ($b['items'] ?? [])));
            if ($items === []) {
                throw new MediaException('Nothing to delete.', 422);
            }
            return $files->delete($items);
        });
    }

    public function order(ServerRequestInterface $request): ResponseInterface
    {
        return $this->run(function () use ($request) {
            $b = $this->getRequestBody($request);
            $files = $this->open($request, (string) ($b['root'] ?? 'media'), true)['files'];
            return ['order' => $files->writeOrder((string) ($b['path'] ?? ''), array_values((array) ($b['order'] ?? [])))];
        });
    }

    public function meta(ServerRequestInterface $request): ResponseInterface
    {
        return $this->run(function () use ($request) {
            $b = $this->getRequestBody($request);
            $files = $this->open($request, (string) ($b['root'] ?? 'media'), true)['files'];
            return ['meta' => $files->writeMeta((string) ($b['path'] ?? ''), (array) ($b['fields'] ?? []))];
        });
    }

    public function exif(ServerRequestInterface $request): ResponseInterface
    {
        return $this->run(function () use ($request) {
            $b = $this->getRequestBody($request);
            $files = $this->open($request, (string) ($b['root'] ?? 'media'), true)['files'];
            $abs = $files->fileAbs((string) ($b['path'] ?? ''));
            if (!Exif::isJpeg($abs)) {
                throw new MediaException('EXIF can be edited on JPEG files only.', 422);
            }
            Exif::write($abs, (array) ($b['tags'] ?? []));
            return ['exif' => Exif::read($abs)];
        });
    }

    public function exifStrip(ServerRequestInterface $request): ResponseInterface
    {
        return $this->run(function () use ($request) {
            $b = $this->getRequestBody($request);
            $files = $this->open($request, (string) ($b['root'] ?? 'media'), true)['files'];
            $done = [];
            $skipped = [];
            foreach ((array) ($b['items'] ?? []) as $path) {
                $path = (string) $path;
                try {
                    $abs = $files->fileAbs($path);
                    if (!Exif::isJpeg($abs)) {
                        $skipped[] = ['path' => $path, 'reason' => 'not a JPEG'];
                        continue;
                    }
                    Exif::strip($abs);
                    $done[] = $path;
                } catch (MediaException $e) {
                    $skipped[] = ['path' => $path, 'reason' => $e->getMessage()];
                }
            }
            return ['stripped' => $done, 'skipped' => $skipped];
        });
    }

    /**
     * Chunked upload as JSON: { root, path, name, upload_id, offset, total,
     * data (base64), replace? }. Chunks append to a temporary file; the last
     * one moves it into place. JSON keeps the upload on Admin2's own API
     * client, so the token refreshes as it does for every other call.
     */
    public function upload(ServerRequestInterface $request): ResponseInterface
    {
        return $this->run(function () use ($request) {
            $b = $this->getRequestBody($request);
            $root = $this->open($request, (string) ($b['root'] ?? 'media'), true);
            $files = $root['files'];
            $name = (string) ($b['name'] ?? '');
            $replace = isset($b['replace']) && $b['replace'] !== '' && $b['replace'] !== null ? MediaFiles::clean((string) $b['replace']) : null;
            $dir = $replace !== null ? MediaFiles::parent($replace) : MediaFiles::clean((string) ($b['path'] ?? ''));
            if ($replace !== null) {
                $files->fileAbs($replace);
                // From media-replace: a replacement keeps the name, so it must keep the type too.
                if ($files->extension($name) !== $files->extension(basename($replace))) {
                    throw new MediaException('The replacement must have the same extension as ' . basename($replace) . '.', 422);
                }
                $name = basename($replace);
            }
            MediaFiles::assertSegment($name);
            if (!$files->isMediaName($name)) {
                throw new MediaException("'{$name}' is not an allowed media type.", 422);
            }
            $id = (string) ($b['upload_id'] ?? '');
            if (!preg_match('/^[a-f0-9]{16,64}$/', $id)) {
                throw new MediaException('Bad upload id.', 422);
            }
            $offset = (int) ($b['offset'] ?? 0);
            $total = (int) ($b['total'] ?? 0);
            $max = max(1, (int) $this->config->get('plugins.mediamanager.max_upload_mb', 256)) * 1024 * 1024;
            if ($total < 0 || $total > $max) {
                throw new MediaException('The file is larger than the upload limit.', 413);
            }
            $chunk = base64_decode((string) ($b['data'] ?? ''), true);
            if ($chunk === false || strlen($chunk) > self::CHUNK_MAX) {
                throw new MediaException('Bad upload chunk.', 422);
            }
            $tmpDir = $this->tmpDir();
            $part = $tmpDir . '/' . $id . '.part';
            if ($offset === 0) {
                $this->sweep($tmpDir);
                @unlink($part);
            }
            $have = is_file($part) ? (int) filesize($part) : 0;
            if ($have !== $offset) {
                throw new MediaException('Upload chunks arrived out of order.', 409, ['expected' => $have]);
            }
            if ($offset + strlen($chunk) > $total) {
                @unlink($part);
                throw new MediaException('The upload is longer than it said.', 422);
            }
            if (file_put_contents($part, $chunk, FILE_APPEND | LOCK_EX) === false) {
                throw new MediaException('Could not write the upload.', 500);
            }
            $have += strlen($chunk);
            if ($have < $total) {
                return ['received' => $have, 'done' => false];
            }
            if ($files->kind($name) === 'image' && $files->extension($name) !== 'svg' && @getimagesize($part) === false && !in_array($files->extension($name), ['heic', 'avif', 'ico'], true)) {
                @unlink($part);
                throw new MediaException("'{$name}' is not a readable image.", 422);
            }
            if ($files->extension($name) === 'svg' && preg_match('/<script|on[a-z]+\s*=|javascript:/i', (string) file_get_contents($part))) {
                @unlink($part);
                throw new MediaException('SVG files with scripts are not accepted.', 422);
            }
            $saved = $files->store($part, $dir, $name, $replace !== null);
            @unlink($part);
            return ['received' => $have, 'done' => true, 'file' => $files->describe(MediaFiles::parent($saved), basename($saved))];
        });
    }

    // ------------------------------------------------------------------
    // Action registry (after Flamenco's grav-admin-media-actions)
    // ------------------------------------------------------------------

    /**
     * Extra actions other plugins add to the toolbar and context menu.
     * Listen for onMediaManagerActions and append
     *   ['id' => 'x', 'label' => 'Do X', 'icon' => 'fa-bolt', 'kinds' => ['image'], 'multiple' => true]
     * then handle onMediaManagerAction (id, root, items, files) and set $event['result'].
     */
    public function actions(ServerRequestInterface $request): ResponseInterface
    {
        $this->requirePermission($request, 'api.media.read');
        $event = new Event(['actions' => [], 'user' => $this->getUser($request)]);
        $this->grav->fireEvent('onMediaManagerActions', $event);
        $out = [];
        foreach ((array) $event['actions'] as $a) {
            if (is_array($a) && isset($a['id'], $a['label']) && preg_match('/^[a-z0-9][a-z0-9_.-]{0,63}$/i', (string) $a['id'])) {
                $out[] = [
                    'id' => (string) $a['id'],
                    'label' => (string) $a['label'],
                    'icon' => (string) ($a['icon'] ?? 'fa-bolt'),
                    'kinds' => array_values(array_map('strval', (array) ($a['kinds'] ?? []))),
                    'multiple' => !empty($a['multiple']),
                ];
            }
        }
        return ApiResponse::create($out);
    }

    public function action(ServerRequestInterface $request): ResponseInterface
    {
        return $this->run(function () use ($request) {
            $b = $this->getRequestBody($request);
            $root = $this->open($request, (string) ($b['root'] ?? 'media'), true);
            $items = [];
            foreach ((array) ($b['items'] ?? []) as $p) {
                $items[] = $root['files']->fileAbs((string) $p);
            }
            $event = new Event([
                'id' => (string) ($b['id'] ?? ''),
                'root' => (string) ($b['root'] ?? 'media'),
                'items' => $items,
                'files' => $root['files'],
                'user' => $this->getUser($request),
                'result' => null,
            ]);
            $this->grav->fireEvent('onMediaManagerAction', $event);
            if ($event['result'] === null) {
                throw new MediaException('No plugin handled that action.', 404);
            }
            return ['result' => $event['result']];
        });
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    /**
     * @return array{files: MediaFiles, kind: string, page: ?\Grav\Common\Page\Interfaces\PageInterface, label: string}
     */
    private function open(ServerRequestInterface $request, string $root, bool $write): array
    {
        $this->requirePermission($request, $write ? 'api.media.write' : 'api.media.read');
        $opened = (new Roots($this->grav))->open($root, $this->getUser($request), $this->mayWriteUsersScope($request));
        if ($opened['page'] !== null) {
            $this->assertPageNotDenied($request, $opened['page'], 'read');
            if ($write) {
                $this->assertPageMediaChangeable($request, $opened['page']);
            }
        }
        return $opened;
    }

    private function mayWrite(ServerRequestInterface $request, array $root): bool
    {
        try {
            $this->requirePermission($request, 'api.media.write');
        } catch (ApiException) {
            return false;
        }
        return $root['page'] === null || $this->canChangePageMedia($request, $root['page']);
    }

    private function tmpDir(): string
    {
        $base = $this->grav['locator']->findResource('tmp://', true, true);
        $dir = rtrim((string) $base, '/') . '/mediamanager-uploads';
        if (!is_dir($dir) && !@mkdir($dir, 0775, true) && !is_dir($dir)) {
            throw new MediaException('No temporary folder for uploads.', 500);
        }
        return $dir;
    }

    /** Remove upload parts nobody finished in a day. */
    private function sweep(string $dir): void
    {
        foreach (glob($dir . '/*.part') ?: [] as $f) {
            if (@filemtime($f) < time() - 86400) {
                @unlink($f);
            }
        }
    }

    private function run(callable $fn): ResponseInterface
    {
        try {
            return ApiResponse::create($fn());
        } catch (MediaException $e) {
            throw new ApiException($e->status(), self::title($e->status()), $e->getMessage());
        }
    }

    private static function title(int $status): string
    {
        return [403 => 'Forbidden', 404 => 'Not Found', 409 => 'Conflict', 413 => 'Payload Too Large', 500 => 'Internal Server Error'][$status] ?? 'Unprocessable Entity';
    }
}
