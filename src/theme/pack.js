// Opening a downloaded pack.
//
// The server hands every client the CLEANED zip — the one it rebuilt after checking each
// file — but a client still opens it as though it might not be: every path is looked up in
// schema.js, every size is held to the limits, and anything unexpected is dropped rather
// than trusted. Pure apart from fflate, so the tests can open real zips with no browser.

import { unzipSync, strFromU8 } from 'fflate';
import { LIMITS, fileKind, mimeOf } from './schema.js';

export class PackError extends Error {}

/**
 * Bytes of a .weaveskin → { manifest, css, icons, scripts, assets, files }.
 *
 * `assets` are the images and fonts, as { path: { bytes, type } } — apply.js turns them
 * into blob: URLs. `files` is every accepted path, which the CSS check uses to refuse a
 * url() naming something the pack does not hold.
 */
export function openPack(bytes) {
    if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
    if (bytes.length > LIMITS.zipBytes) throw new PackError('The pack is larger than 5 MB.');

    let total = 0;
    let count = 0;
    let entries;
    try {
        entries = unzipSync(bytes, {
            // Decided from the zip's own directory BEFORE inflating anything, so a pack that
            // claims to unpack to a gigabyte is refused without a gigabyte being allocated.
            filter: (f) => {
                if (f.name.endsWith('/')) return false;
                count++;
                total += f.originalSize;
                if (count > LIMITS.files) throw new PackError(`The pack has more than ${LIMITS.files} files.`);
                if (f.originalSize > LIMITS.fileBytes) throw new PackError(`${f.name} is larger than 5 MB.`);
                if (total > LIMITS.unpackedBytes) throw new PackError('The pack unpacks to more than 15 MB.');
                return Boolean(fileKind(f.name));
            },
        });
    } catch (err) {
        if (err instanceof PackError) throw err;
        throw new PackError('The pack is not a readable zip file.');
    }

    const out = { manifest: null, css: '', icons: {}, scripts: {}, assets: {}, files: [] };
    for (const [path, data] of Object.entries(entries)) {
        const kind = fileKind(path);
        out.files.push(path);
        if (kind === 'manifest') {
            try { out.manifest = JSON.parse(strFromU8(data)); } catch { throw new PackError('skin.json is not valid JSON.'); }
        } else if (kind === 'css') {
            if (data.length > LIMITS.cssBytes) throw new PackError('skin.css is larger than 256 KB.');
            out.css = strFromU8(data);
        } else if (kind === 'icon') {
            if (data.length <= LIMITS.svgBytes) out.icons[path.slice(6, -4)] = strFromU8(data);
        } else if (kind === 'script') {
            if (data.length <= LIMITS.scriptBytes) out.scripts[path] = strFromU8(data);
        } else {
            out.assets[path] = { bytes: data, type: mimeOf(path) };
        }
    }
    if (!out.manifest) throw new PackError('The pack has no skin.json.');
    return out;
}
