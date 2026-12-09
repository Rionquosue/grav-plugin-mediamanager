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
