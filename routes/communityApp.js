/** The installation manifest and icons use public branding only, outside session middleware. */
const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const { getMedia, mediaFile } = require('../utils/siteMedia');
const { getPublishedSite } = require('../utils/sitePages');
const { resolveServerName } = require('../utils/serverName');
const base = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/manifest.webmanifest'), 'utf8'));
const standard = path.join(__dirname, '../public/logo.svg');
const router = express.Router();
const images = new Map();

async function branding() {
    const page = await getPublishedSite();
    if (page.mode !== 'public') return null;
    const id = page.theme?.logoId || page.theme?.faviconId;
    if (!id || (await getMedia(id))?.visibility !== 'public') return null;
    return { id, revision: page.revision };
}

router.get('/manifest.webmanifest', async (_req, res) => {
    res.set('Cache-Control', 'no-cache').type('application/manifest+json');
    try {
        const [name, icon] = await Promise.all([resolveServerName(), branding()]);
        res.json({
            ...base, name, short_name: Array.from(name).slice(0, 20).join(''),
            icons: base.icons.map(row => ({ ...row, src: row.src + '?v=' + (icon?.revision || 0) }))
        });
    } catch { res.json(base); }
});

async function png(id, size) {
    const key = (id || 'standard') + '-' + size;
    if (images.has(key)) return images.get(key);
    const sharp = require('sharp');
    const custom = id && await mediaFile(id, false);
    const source = custom ? sharp(custom) : sharp(standard, { density: 1152 });
    const data = await source.resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    if (images.size >= 4) images.delete(images.keys().next().value);
    images.set(key, data);
    return data;
}

router.get('/app-icons/:size.png', async (req, res) => {
    if (!['192', '512'].includes(req.params.size)) return res.status(404).end();
    const size = Number(req.params.size);
    res.type('png').set('Cache-Control', 'no-cache');
    try {
        const icon = await branding().catch(() => null);
        const image = await png(icon?.id, size).catch(() => png(null, size));
        res.send(image);
    } catch { res.status(503).end(); }
});

module.exports = router;
