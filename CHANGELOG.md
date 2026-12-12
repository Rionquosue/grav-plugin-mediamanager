# v0.1.8
## 12/12/2026

1. [](#new)
    * Font files (`.ttf`, `.otf`, `.woff`, `.woff2`) are media, as a new **Fonts** type: they can be uploaded, moved, renamed and picked like other media, and are served with `font/*` types
    * Fonts preview in their own face: each tile and the field's chosen square show "Aa" in the font, and the preview pane a large "Aa", a pangram and the digits. A file that isn't a usable font shows a font icon
    * Picker fields that ask for fonts (`accept: ['font/*']` or font extensions) use the Media Manager picker

# v0.1.7
## 12/09/2026

1. [](#bugfix)
    * Chosen-media tiles no longer spill over the field's label or under the page sidebar when many files are chosen: they sit in a five-column grid that shrinks to fit (three or two columns in narrow fields)

# v0.1.6
## 12/09/2026

1. [](#improved)
    * Chosen-media tiles show at most five per row, then wrap to a new row, and the field no longer grows wider than the space it sits in
1. [](#bugfix)
    * Files added to a media field from a source it didn't already hold (for example library files added to a field with only page files) show their thumbnails instead of a file-type placeholder

# v0.1.5
## 12/09/2026

1. [](#improved)
    * Thumbnails in the Media Manager file grid and picker fit the whole picture inside the tile instead of cropping it

# v0.1.4
## 12/09/2026

1. [](#improved)
    * Chosen-media tiles fit the whole picture inside the square instead of cropping it
    * Clicking a tile's picture opens a large view; clicking or tapping again, or pressing Escape, closes it

# v0.1.3
## 12/09/2026

1. [](#improved)
    * Chosen media in picker fields and the **Select media** field show as square tiles in a grid, with the file name underneath, remove in the corner and ‹ › along the bottom for reordering

# v0.1.2
## 12/09/2026

1. [](#new)
    * Admin2's **Select media** window (the `media` field, used for things like a page background) now opens the full Media Manager, with **This page**, **Media library** and **URL** sources; values are saved in the same format as before
    * `media` added to the default `replace_pickers` list
1. [](#improved)
    * Media fields show a thumbnail for page files, library files and URLs, and fields that take several files can be reordered with ‹ ›

# v0.1.1
## 12/09/2026

1. [](#improved)
    * Search, **Types**, sort and the grid/list toggle have their own row at the top; the file actions run across the top of the file browser's frame, level with the preview pane
    * Folders in the path that hold more than one subfolder get a dropdown listing them
    * The file browser keeps room for at least four rows of tiles; on short windows the page scrolls
    * Drag items onto **Delete**, **New folder** or **Move** in the toolbar to delete them, pack them into a new folder or pick a folder to move them to, in place of the separate delete zone
    * The preview shows pictures and videos fitted into a square frame; clicking it opens a larger view where pictures zoom to full size and videos play

# v0.1.0
## 12/08/2026

1. [](#new)
    * **Media Manager** page in the Admin2 sidebar, beside the built-in Media page, for site media and the theme's `images` folder
    * Search box that shrinks beside the management bar on wide screens and stacks above it on narrow ones
    * **Types** dropdown with checkboxes for images, video, audio, documents and folders
    * Drag and drop to move into folders, the folder path or **Up one layer**, to reorder (saved to `media_order.yaml`), and to delete
    * Preview pane that is always shown, with video and audio players, metadata editing (`.meta.yaml`) and EXIF viewing, editing and stripping for JPEG files
    * Multi-select with the tile checkbox, adding clicks once two items are selected, Ctrl/Cmd and Shift clicks, Ctrl+A and Ctrl+D
    * **New folder** that moves the selection into it, **Move** with a folder tree, and **Bulk rename** by regular expression or prefix and suffix, filtered by name, extension or folder, with a preview
    * Right-click menu with the bar's actions, plus Open, Copy URL, Replace file and Strip EXIF
    * **Up one layer** tile that remembers what was dropped on it and selects those items in the parent folder
    * Media picker field for `mediapicker` and `filepicker` fields in page and theme forms: a compact Media Manager with uploads, including "Drop here to upload" anywhere over the window
    * Chunked uploads, an action registry for other plugins, and PHP, JavaScript and end-to-end tests
