// The Media Manager page in Admin2 (sidebar: Media Manager).

import { defineBrowser, gravApi } from './browser.js';

defineBrowser();

const PAGE_TAG = window.__GRAV_PAGE_TAG || 'grav-mediamanager--page';

class MediaManagerPage extends HTMLElement {
    connectedCallback() {
        if (this._browser) return;
        this.style.display = 'block';
        const b = document.createElement('mm-browser');
        b.setAttribute('mode', 'page');
        b.style.height = 'max(560px, calc(100vh - 190px))';
        b.api = gravApi();
        this._browser = b;
        this.appendChild(b);
    }
}

if (!customElements.get(PAGE_TAG)) customElements.define(PAGE_TAG, MediaManagerPage);
