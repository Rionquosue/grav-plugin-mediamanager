// Builds the two files Admin2 loads from src/: admin-next/pages/mediamanager.js
// and admin-next/fields/mediamanager-picker.js. Each is one ES module with the
// shared sources inlined (Admin2 serves a single file per component).
//
//   node build.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`./src/${f}`, import.meta.url), 'utf8');

/** Inline a module: drop its relative imports and its `export` keywords. */
function inline(src) {
    return src
        .replace(/^import\s+[\s\S]*?from\s+'\.\/[^']+';\s*$/gm, '')
        .replace(/^export\s+(?=(class|function|const|let|async)\b)/gm, '');
}

function bundle(entry) {
    const parts = ['core.js', 'browser.js', entry].map((f) => `// ---- src/${f} ----\n${inline(read(f)).trim()}\n`);
    return `// Media Manager for Admin2. Built from src/ by build.mjs; edit the sources, then run \`node build.mjs\`.\n(() => {\n${parts.join('\n')}})();\n`;
}

writeFileSync(new URL('./admin-next/pages/mediamanager.js', import.meta.url), bundle('page.js'));
writeFileSync(new URL('./admin-next/fields/mediamanager-picker.js', import.meta.url), bundle('picker.js'));
console.log('built admin-next/pages/mediamanager.js and admin-next/fields/mediamanager-picker.js');
