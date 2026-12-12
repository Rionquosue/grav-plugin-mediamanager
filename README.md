# Media Manager Plugin

The **Media Manager** Plugin is an extension for [Grav CMS](https://github.com/getgrav/grav) and its Admin2 panel. It adds a **Media Manager** page to the Admin2 sidebar, a full file browser for your site media, and swaps the media picker fields in page and theme forms for a compact version of the same browser.

It sits beside Admin2's own **Media** page rather than replacing it.

## Requirements

- Grav with **Admin2** and the **API** plugin (Admin2 talks to the site through it)
- PHP 8.1 or later, with the `exif` extension for reading EXIF (editing and stripping work without it)

## Installation

Download the zip of this repository, unzip it into `user/plugins`, and rename the folder to `mediamanager`. You should then have the plugin's files under

```bash
/your/site/grav/user/plugins/mediamanager
```

To change the settings, copy `user/plugins/mediamanager/mediamanager.yaml` to `user/config/plugins/mediamanager.yaml` and edit the copy, or use the plugin's settings page in Admin2.

## Features

**Media Manager page.** Open **Media Manager** in the sidebar. A menu beside the folder path switches between **Site media** (`user://media`) and the active theme's `images` folder, when it has one.

**Layout.** From the top:

1. Search, **Types**, sort order, sort direction and the grid/list toggle. On narrow screens the search box gets its own full-width row above the rest.
2. The folder path (**Site media / folder / folder**). A folder in the path that holds more than one subfolder has a ▾ beside it that lists them; click its name to open it.
3. The file browser and the preview pane side by side. The file actions (**Upload**, **New folder**, **Move**, **Rename**, **Bulk rename**, **Delete**, select all and deselect all) run across the top of the browser's frame, level with the top of the preview pane.

The browser always has room for at least four rows of tiles. On a short window the page scrolls instead of squeezing it.

**Type filter.** **Types** opens a list of checkboxes: Images, Video, Audio, Fonts, Documents and Folders, plus **All types**. Tick any mix of them.

**Fonts.** `.ttf`, `.otf`, `.woff` and `.woff2` files are media too, as the **Fonts** type, even though Grav's `media.types` doesn't list them. Each tile shows "Aa" set in that font, loaded by the browser from the file; a file that isn't a usable font shows a font icon instead. They're served as `font/ttf`, `font/otf`, `font/woff` and `font/woff2`, so a picker field for fonts can ask for them with `accept: ['font/*']` or the extensions (`accept: ['.woff2', '.ttf']`).

**Drag and drop.** Click anywhere on a tile and drag it:

- onto a folder, a folder name in the path, or **Up one layer** to move it;
- between two tiles to change the order, which is saved to the folder's `media_order.yaml` (Grav's own media order);
- onto **Delete** to delete it after a confirmation;
- onto **New folder** to create a folder and move it in;
- onto **Move** to choose a folder to move it to.

When several items are selected, dragging any of them moves them all. A folder can't be dropped onto itself or into anything inside it.

**Preview pane.** The pane on the right is always there. It shows:

- the picture or video fitted into a square frame (click it to open a larger view: click a picture there to zoom to full size, and videos play there), or a player for audio;
- for a font, a large "Aa", a pangram and the digits, set in the font itself;
- the file's details;
- its metadata (title, alt text, caption, description and any extra fields), saved to the file's `.meta.yaml`;
- for images, every EXIF tag.

On JPEG files you can edit the Image Description, Artist, Copyright, Date, Make, Model and Software tags, or strip the EXIF block altogether. Stripping keeps the orientation so the picture doesn't turn on its side. Neither changes the picture itself. When a picture has a GPS position, the pane links it to OpenStreetMap.

**Selection.**

| Action | What it does |
|---|---|
| Click | Selects one item. Once two or more are selected, a click adds to them instead. |
| Click the checkbox at a tile's top left | Adds or removes that item and turns multi-select on, so later clicks add too. |
| Ctrl+click (Cmd+click on a Mac) | Adds or removes one item. |
| Shift+click | Selects the range from the last item clicked. Ctrl+Shift+click adds the range to the selection. |
| Ctrl+A | Selects everything in the folder. |
| Ctrl+D | Deselects everything. |
| Delete, F2, Enter, Escape | Delete, rename, open, clear the selection. |
| Double-click | Opens a folder, or opens a file in a new tab. |

**New folder, Move and Bulk rename.**

- **New folder** offers to move the selected items into the new folder.
- **Move** shows the folder tree, with the folders an item can't go into greyed out. It asks what to do when a name is taken: keep both, skip, or replace.
- **Bulk rename** has two modes:
  - a regular expression with a replacement (`$1` and so on), optionally ignoring case;
  - a prefix and a suffix.

  It renames either the selection or every file in a folder, optionally including its subfolders. You can narrow the files with a regular expression on the name or a list of extensions. A preview lists every new name and marks clashes before anything changes. Renames that swap or chain names (`1.jpg` → `11.jpg` while `11.jpg` → `111.jpg`) work.

**Context menu.** Right-clicking a tile offers the same actions as the bar, plus:

- **Open**;
- **Copy URL**;
- **Replace file**: upload a new version under the same name, with the same extension;
- **Strip EXIF**;
- any actions other plugins add.

Right-clicking empty space offers **Upload**, **New folder**, **Bulk rename**, **Select all** and **Deselect all**.

**Up one layer.** Inside a folder, the first tile is **Up one layer**. Click it to open the parent folder, or drop items on it to move them there. The Media Manager remembers what you moved this way. If you then open the parent folder before any other move, those items are selected for you. Any other move in between makes it forget.

**Uploads.** Use **Upload**, or drag files from your computer anywhere over the window. A **Drop here to upload** overlay appears, and the files go to the open folder. Large files are sent in chunks, up to the size set in **Largest upload**.

**Media picker.** In page and theme forms, `mediapicker` and `filepicker` fields open a compact Media Manager instead of Admin2's plain list. The compact version can:

- browse, search and filter;
- upload, including by dropping files anywhere over the window;
- move, rename and delete;
- preview and play files.

Double-click a file, or select files and press **Select**. The field stores the same value as Admin2's own picker:

- the file name;
- the path relative to the field's folder, for a file in a subfolder;
- a list of either, for a `multiple` field.

So existing pages and templates keep working. A `filepicker` whose `accept` asks for files that aren't media (`.yaml`, say) keeps Admin2's own field.

**Select media.** Admin2's own `media` field (a file from the page, the site library or a URL, such as Wingspread's **Background Override**) gets the same treatment: its **Select media** window is the full Media Manager, with filters, the folder path, file actions and the preview. Switches at the top choose the source the field's `sources` allow:

- **This page**: the page's own files, saved as the file name;
- **Media library**: the site library, starting in the field's `folder`, saved as `media://folder/file.jpg`;
- **URL**: an address on another site, with a preview, saved as typed.

The field shows a thumbnail for each value, whichever source it came from; a font shows "Aa" in its own face. A `multiple` field keeps its order, and **‹** and **›** move a file earlier or later.

## Configuration

```yaml
enabled: true
# Blueprint field types the Media Manager picker stands in for.
replace_pickers:
  - mediapicker
  - filepicker
  - media
# Largest file one upload may send, in megabytes.
max_upload_mb: 256
```

## What it will and won't touch

- Every path stays inside its media folder. Paths with `..`, empty parts or hidden (dot) names are refused. A symlink that leads outside the media folder is refused too, and symlinks are never listed or followed.
- A folder root (`theme://images`, a blueprint's `self@:` folder) must be inside `user/`, and never in `accounts`, `config`, `data`, `env`, `plugins`, `pages`, `blueprints` or `languages`.
- Only files with a media extension from Grav's `media.types`, or a font extension, are listed, moved, renamed or deleted. Dangerous extensions are refused anywhere in a name, so `shell.php.jpg` is refused too. A folder that holds anything else (a theme's templates, say) can't be moved, renamed or deleted from here.
- A folder is never moved into itself or into anything below it. If a selection holds a folder and something inside that folder, only the folder moves.
- A file's `.meta.yaml` moves, renames and deletes with it. Both folders' `media_order.yaml` follow a move.
- Uploaded images must be readable images. SVG files with scripts are refused.
- Reading needs `api.media.read` and changes need `api.media.write`. A page's own media also follows that page's permissions, as Admin2's media routes do.

## Extending: extra actions

Other plugins can add actions to the right-click menu. This is adapted from the action registry in [grav-admin-media-actions](https://github.com/Flamenco/grav-admin-media-actions):

```php
public static function getSubscribedEvents(): array
{
    return [
        'onMediaManagerActions' => ['onMediaManagerActions', 0],
        'onMediaManagerAction' => ['onMediaManagerAction', 0],
    ];
}

public function onMediaManagerActions(Event $event): void
{
    $actions = $event['actions'];
    $actions[] = ['id' => 'optimize', 'label' => 'Optimize', 'icon' => 'fa-bolt', 'kinds' => ['image'], 'multiple' => true];
    $event['actions'] = $actions;
}

public function onMediaManagerAction(Event $event): void
{
    if ($event['id'] !== 'optimize') {
        return;
    }
    foreach ($event['items'] as $absolutePath) {
        // ...
    }
    $event['result'] = 'Optimized ' . count($event['items']) . ' files.';
}
```

## API

All routes are under the API plugin's base (normally `/api/v1`). Every route takes a `root`:

- `media` for site media;
- `page:/route` for one page's own media;
- `folder:<scope>|<folder>`, for example `folder:themes/wingspread|theme://images`.

| Route | Does |
|---|---|
| `GET /mediamanager/roots` | The roots the root menu offers |
| `GET /mediamanager/list?root=&path=` | Folders and files in one folder, in its media order |
| `GET /mediamanager/tree?root=` | Every folder, nested |
| `GET /mediamanager/info?root=&path=` | One file with its metadata and EXIF |
| `POST /mediamanager/folder` | `{root, parent, name, items?}`: new folder, moving `items` into it |
| `POST /mediamanager/move` | `{root, items, to, conflict, to_root?}`: `conflict` is `fail`, `skip`, `rename` or `overwrite` |
| `POST /mediamanager/rename` | `{root, path, name}` |
| `POST /mediamanager/rename/preview` | `{root, spec}`: the bulk rename plan, without changing anything |
| `POST /mediamanager/rename/apply` | `{root, spec}` |
| `POST /mediamanager/delete` | `{root, items}` |
| `POST /mediamanager/order` | `{root, path, order}` |
| `POST /mediamanager/meta` | `{root, path, fields}`: an empty value removes a field |
| `POST /mediamanager/exif` | `{root, path, tags}` |
| `POST /mediamanager/exif/strip` | `{root, items}` |
| `POST /mediamanager/upload` | `{root, path, name, upload_id, offset, total, data, replace?}`: one base64 chunk |
| `GET /mediamanager/actions`, `POST /mediamanager/action` | The action registry above |

## Development

The browser code is in `src/`:

| File | Holds |
|---|---|
| `core.js` | The logic that needs no page: selection rules, filters, the up-one-layer memory, reordering |
| `browser.js` | The `<mm-browser>` element |
| `page.js` | The Admin2 page |
| `picker.js` | The picker field |

Admin2 loads one file per component, so `node build.mjs` writes the two it serves, `admin-next/pages/mediamanager.js` and `admin-next/fields/mediamanager-picker.js`. Edit `src/`, then rebuild.

Tests:

```bash
# File operations, EXIF, the recursion guard, load and memory (needs Grav's vendor/ for YAML)
docker exec <container> php /var/www/html/user/plugins/mediamanager/tests/php/run.php

# Selection rules, filters, the up-one-layer memory
node --test tests/js/

# Everything in a real Admin2: all features, uploads, leaks, API guards
MM_BASE=http://127.0.0.1:8080 node tests/e2e/run.cjs
```

The end-to-end tests log in as `admin`/`admin` by default and work in `user/media/mediamanager-e2e`, a temporary page and a temporary page blueprint, all removed at the end. See the top of `tests/e2e/run.cjs` for the settings.

## Credits

Ideas and designs in this plugin come from these MIT-licensed Grav plugins. No code was copied from them verbatim; the parts named here were rewritten for Admin2.

- [grav-admin-media-actions](https://github.com/Flamenco/grav-admin-media-actions) by Flamenco, Copyright (c) 2018 TwelveTone LLC, MIT License. The action registry: plugins add media actions with an id, label and icon, and handle them in an event.
- [grav-admin-media-replace](https://github.com/Flamenco/grav-admin-media-replace) by Flamenco, Copyright (c) 2018 TwelveTone LLC, MIT License. **Replace file**: upload a new version that keeps the file's name, and refuse one with a different extension.
- [grav-plugin-mediaembed](https://github.com/sommerregen/grav-plugin-mediaembed) by Benjamin Regler, MIT/GPL dual licence. The idea of playing media in place; the preview pane uses the browser's own video and audio players.

## License

MIT. See [LICENSE](LICENSE).
