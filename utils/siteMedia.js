/** Keep the catalogue lightweight. Binary payloads are separate documents in the same transaction. */
const { randomUUID } = require('node:crypto');
const { db, doc, getDoc, getDocs, collection, writeBatch, updateDoc, query, where } = require('../firebaseAdmin');
const { detectImageType, MAX_BANNER_BYTES } = require('./bannerStore');
const { buildSiteUrl } = require('./eventUrl');
const { SitePageError, validate, withSiteLock } = require('./siteCommon');

const isMediaId = id => typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
const fileRef = (id, preview) => doc(db, 'siteMediaFiles', preview ? id + '-preview' : id);
const mediaRef = id => doc(db, 'siteMedia', id);

/** Match only the exact local image URL a game draft can carry into an event. */
function eventMediaId(url) {
    if (typeof url !== 'string') return null;
    const id = url.slice(-36);
    if (!isMediaId(id)) return null;
    const path = '/api/site/media/' + id;
    return url === path || url === new URL(path.slice(1), buildSiteUrl('')).href ? id : null;
}

/** Decode one bounded frame, apply orientation and discard EXIF and other source metadata. */
async function prepareImage(input) {
    validate(Buffer.isBuffer(input) && input.length, 'Keine Bilddatei empfangen.');
    if (input.length > MAX_BANNER_BYTES) throw new SitePageError(413, 'Das Bild darf höchstens 5 MB groß sein.');
    const type = detectImageType(input);
    validate(type, 'Nur PNG-, JPEG-, WebP- oder GIF-Bilder sind erlaubt.');
    const sharp = require('sharp');
    try {
        const image = sharp(input, { limitInputPixels: 24000000, failOn: 'warning', pages: 1 });
        const meta = await image.metadata();
        validate(meta.format === (type === 'jpg' ? 'jpeg' : type), 'Das Bildformat ist ungültig.');
        validate(meta.width && meta.height && Math.max(meta.width, meta.height) <= 8192,
            'Die längste Bildseite darf höchstens 8192 Pixel haben.');
        const { data, info } = await image.rotate().webp({ quality: 86 }).toBuffer({ resolveWithObject: true });
        if (data.length > MAX_BANNER_BYTES) throw new SitePageError(413, 'Bitte wähle ein kleineres Bild.');
        const preview = await sharp(data).resize(360, 360, { fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 78 }).toBuffer();
        return { data, preview, width: info.width, height: info.height };
    } catch (error) {
        if (error instanceof SitePageError) throw error;
        throw new SitePageError(400, 'Das Bild ist beschädigt oder hat mehr als 24 Millionen Pixel.');
    }
}

function checkVisibility(value) {
    validate(['public', 'private'].includes(value), 'Bitte wähle die Sichtbarkeit des Bildes.');
}

async function storeMedia(bytes, { alt, kind, visibility }, ownerId) {
    validate(typeof alt === 'string' && alt.trim() && alt.length <= 300,
        'Bitte gib einen Alternativtext mit höchstens 300 Zeichen ein.');
    validate(['banner', 'logo', 'favicon', 'gallery'].includes(kind), 'Unbekannte Bildkategorie.');
    checkVisibility(visibility);
    const { data, preview, width, height } = await prepareImage(bytes);
    const id = randomUUID();
    const item = { ownerId, kind, alt: alt.trim(), visibility, width, height, bytes: data.length,
        format: 'webp', createdAt: new Date().toISOString() };
    const batch = writeBatch(db);
    batch.set(mediaRef(id), item);
    batch.set(fileRef(id, false), { data: data.toString('base64') });
    batch.set(fileRef(id, true), { data: preview.toString('base64') });
    await batch.commit();
    return { ...item, id, usage: [] };
}

async function getMedia(id) {
    if (!isMediaId(id)) return null;
    return (await getDoc(mediaRef(id))).data() || null;
}

async function mediaFile(id, preview) {
    if (!isMediaId(id)) return null;
    const file = (await getDoc(fileRef(id, preview))).data();
    return file ? Buffer.from(file.data, 'base64') : null;
}

// Avoid exposing a member's name or a private post title in the library.
const consumers = [
    ['memberProfiles', 'bannerId', 'Mitgliederprofil'],
    ['communityPosts', 'imageId', 'Community-Beitrag'],
    ['communityGroups', 'bannerId', 'Gruppe']
];

function pageAssets(page) {
    const result = [];
    for (const { settings } of page.blocks || []) {
        if (settings?.mediaId) result.push(settings);
        for (const entry of settings?.items || []) if (entry?.mediaId) result.push(entry);
    }
    return result;
}

async function mediaUsage(id, onlyActive = false) {
    const usage = new Map();
    function add(assetId, label) {
        if (!assetId || (id && assetId !== id)) return;
        if (!usage.has(assetId)) usage.set(assetId, new Set());
        usage.get(assetId).add(label);
    }
    function note(page, label) {
        for (const entry of pageAssets(page)) add(entry.mediaId, label);
        for (const key of ['backgroundId', 'logoId', 'faviconId']) add(page.theme?.[key], label);
    }
    const pages = await getDocs(collection(db, 'sitePages'));
    for (const entry of pages.docs) {
        if (entry.id === 'published') note(entry.data(), 'MiniPage · Veröffentlichung');
        else if (!onlyActive) note(entry.data(), 'MiniPage · Entwurf');
    }
    if (!onlyActive) {
        const history = await getDocs(collection(db, 'siteHistory'));
        for (const entry of history.docs) note(entry.data(), 'MiniPage · Version ' + entry.id);
        const templates = await getDocs(collection(db, 'eventTemplates'));
        for (const entry of templates.docs) add(eventMediaId(entry.data().settings?.bannerUrl), 'Eventvorlage');
    }
    const events = collection(db, 'events');
    const linked = await getDocs(onlyActive ? query(events, where('status', '==', 'active')) : events);
    for (const entry of linked.docs) {
        const { bannerUrl, sitePreview } = entry.data();
        if (!onlyActive || (sitePreview?.enabled === true && sitePreview.includeBanner === true)) {
            add(eventMediaId(bannerUrl), 'Eventbanner');
        }
    }
    const presets = (await getDoc(doc(db, 'plugin:spielesuche:catalog', 'games'))).data()?.items || [];
    for (const preset of presets) {
        add(preset.coverId, 'Spielvorlage');
        add(preset.bannerId, 'Spielvorlage');
    }
    const games = await getDocs(collection(db, 'plugin:spielesuche:games'));
    for (const row of games.docs) {
        const game = row.data();
        if (Date.parse(game.end) <= Date.now()) continue;
        add(game.coverId, 'Spielrunde');
        add(game.bannerId, 'Spielrunde');
    }
    const reports = await getDocs(collection(db, 'eventReports'));
    for (const entry of reports.docs) {
        const { published, draft } = entry.data();
        for (const image of published?.gallery || []) add(image, 'Eventrückblick');
        if (!onlyActive) for (const image of draft?.gallery || []) add(image, 'Eventrückblick · Entwurf');
    }
    await Promise.all(consumers.map(async ([name, key, label]) => {
        const ref = collection(db, name);
        const entries = await getDocs(id ? query(ref, where(key, '==', id)) : ref);
        for (const entry of entries.docs) add(entry.data()[key], label);
    }));
    return usage;
}

/** Public plugin projection without authors, filenames, usage details or private assets. */
async function publicArtwork() {
    const items = await getDocs(query(collection(db, 'siteMedia'), where('visibility', '==', 'public')));
    return items.docs.filter(row => isMediaId(row.id) && ['banner', 'gallery'].includes(row.data().kind))
        .map(row => ({ id: row.id, alt: row.data().alt })).sort((a, b) => a.alt.localeCompare(b.alt, 'de'));
}

/** Resolve the approved local subset in one read. Keep URLs, owners and usage out of the card. */
async function eventArtwork(events) {
    const links = new Map();
    for (const { bannerUrl, sitePreview } of events) {
        if (sitePreview?.enabled !== true || sitePreview.includeBanner !== true) continue;
        const id = eventMediaId(bannerUrl);
        if (id) links.set(bannerUrl, id);
    }
    if (!links.size) return new Map();
    const images = new Map((await publicArtwork()).map(image => [image.id, image]));
    return new Map([...links].filter(([, id]) => images.has(id)).map(([url, id]) => [url, images.get(id)]));
}

async function listMedia() {
    const [items, usage] = await Promise.all([getDocs(collection(db, 'siteMedia')), mediaUsage()]);
    return items.docs.map(row => ({ ...row.data(), id: row.id, usage: [...(usage.get(row.id) || [])] }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

async function deleteMedia(id) {
    return withSiteLock('page', async () => {
        if (!await getMedia(id)) throw new SitePageError(404, 'Bild nicht gefunden.');
        const usage = (await mediaUsage(id)).get(id);
        if (usage?.size) throw new SitePageError(409, 'Das Bild wird verwendet in ' + [...usage].join(', ') + '.');
        const batch = writeBatch(db);
        batch.delete(mediaRef(id));
        batch.delete(fileRef(id, true));
        batch.delete(fileRef(id, false));
        await batch.commit();
        return { deleted: true };
    });
}

async function setMediaVisibility(id, visibility) {
    checkVisibility(visibility);
    return withSiteLock('page', async () => {
        if (!await getMedia(id)) throw new SitePageError(404, 'Bild nicht gefunden.');
        if (visibility === 'private') {
            const usage = (await mediaUsage(id, true)).get(id);
            if (usage?.size) throw new SitePageError(409, 'Entferne das Bild zuerst aus ' + [...usage].join(', ') + '.');
        }
        await updateDoc(mediaRef(id), { visibility });
        return { id, visibility };
    });
}

/** Resolve every reference while holding the page lock. Private assets stay in the editor. */
async function resolvePageImages(page, publishing) {
    const images = new Map();
    for (const entry of pageAssets(page)) {
        const id = entry.mediaId;
        if (!images.has(id)) images.set(id, await getMedia(id));
        const item = images.get(id);
        validate(item, 'Ein ausgewähltes Bild fehlt in der Medienbibliothek.');
        validate(!publishing || item.visibility === 'public', 'Gib alle verwendeten Bilder in der Medienbibliothek frei.');
        Object.assign(entry, { alt: item.alt, kind: item.kind });
    }
}

module.exports = { isMediaId, prepareImage, storeMedia, getMedia, listMedia, publicArtwork, eventArtwork, mediaFile, deleteMedia, setMediaVisibility, resolvePageImages };
