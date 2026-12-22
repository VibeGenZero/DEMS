/** One MiniPage per installation. The draft revision serializes all editor writes. */
const { db, doc, collection, getDoc, getDocs, writeBatch } = require('../firebaseAdmin');
const { withSiteLock, SitePageError, validate } = require('./siteCommon');
const { resolvePageImages } = require('./siteMedia');
const { siteBlock } = require('./siteBlocks');
const { signalSite } = require('./siteSignals');
const { siteTheme, checkedTheme } = require('./siteDesign');

const draftRef = doc(db, 'sitePages', 'draft');
const publishedRef = doc(db, 'sitePages', 'published');
const history = collection(db, 'siteHistory');
const classic = () => ({ mode: 'classic', blocks: [], theme: {} });

/** A visitor receives only rendered content. Roles, editor ids and history stay private. */
function siteForViewer(page, user) {
    const isMember = Boolean(user?.id) && user.isMember === true;
    if (!Array.isArray(page?.blocks) || !(page.mode === 'public' || (page.mode === 'members' && isMember))) {
        return { mode: 'classic', blocks: [] };
    }
    const roles = new Set(isMember && Array.isArray(user.roles) ? user.roles : []);
    const blocks = [];
    for (const block of page.blocks) {
        const visible = block?.visibility === 'public' || (isMember && block?.visibility === 'members') ||
            (block?.visibility === 'roles' && Array.isArray(block.roleIds) && block.roleIds.some(id => roles.has(id)));
        if (!visible) continue;
        try {
            blocks.push(siteBlock(block));
        } catch (error) {
            // A disabled or unreadable block must not hide a working login page.
            if (!(error instanceof SitePageError)) throw error;
        }
    }
    const result = { mode: page.mode, blocks };
    try {
        const theme = siteTheme(page.theme || {});
        if (theme.logoId && typeof page.theme.logoAlt === 'string') theme.logoAlt = page.theme.logoAlt.slice(0, 300);
        if (Object.keys(theme).length) result.theme = theme;
    } catch (error) {
        if (!(error instanceof SitePageError)) throw error;
    }
    return result;
}

function pageContent({ mode, blocks, theme = {} }) {
    validate(['classic', 'public', 'members'].includes(mode), 'Ungültiger Seitenmodus.');
    const design = siteTheme(theme);

    validate(Array.isArray(blocks) && blocks.length <= 50, 'Eine Seite darf höchstens 50 Bausteine enthalten.');
    const ids = new Set();
    const content = blocks.map((block, index) => {
        const { id, visibility, roleIds, order = index } = block || {};
        validate(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id), 'Ungültige Baustein-ID.');
        validate(!ids.has(id), 'Jeder Baustein braucht eine eigene ID.');
        ids.add(id);
        const content = siteBlock(block);
        validate(Number.isSafeInteger(order) && order >= 0, 'Ungültige Reihenfolge der Bausteine.');
        validate(['public', 'members', 'roles', 'hidden'].includes(visibility), 'Ungültige Sichtbarkeit.');
        const item = { id, ...content, visibility, order };
        if (visibility === 'roles') {
            validate(Array.isArray(roleIds) && roleIds.length > 0 && roleIds.every(value =>
                typeof value === 'string' && /^\d{17,20}$/.test(value)), 'Bitte gültige Discord-Rollen auswählen.');
            item.roleIds = [...new Set(roleIds)];
        }
        return item;
    });
    content.sort((left, right) => left.order - right.order);
    content.forEach((block, index) => { block.order = index; });
    return { mode, blocks: content, theme: design };
}

async function readPage(ref) {
    return (await getDoc(ref)).data() ?? { revision: 0, ...classic() };
}

const getSiteDraft = () => readPage(draftRef);
const getPublishedSite = () => readPage(publishedRef);

async function listSiteHistory() {
    const snapshots = await getDocs(history);
    return snapshots.docs.map(snapshot => {
        const { revision, mode, updatedAt, updatedBy } = snapshot.data();
        return { revision, mode, updatedAt, updatedBy };
    }).sort((a, b) => b.revision - a.revision);
}

async function getSiteSnapshot(revision) {
    validate(Number.isSafeInteger(revision) && revision > 0, 'Ungültige Versionsnummer.');
    const snapshot = await getDoc(doc(history, revision));
    if (!snapshot.exists()) throw new SitePageError(404, 'Diese Version wurde nicht gefunden.');
    return snapshot.data();
}

// Keep the revision check and the atomic write together in the single DEMS process.
function writeRevision(revision, by, apply, publicChange = false) {
    return withSiteLock('page', async () => {
        validate(Number.isSafeInteger(revision) && revision >= 0, 'Ungültige Versionsnummer.');
        const current = await getSiteDraft();
        if (current.revision !== revision) {
            throw new SitePageError(409, 'Die Seite wurde inzwischen geändert. Bitte lade den aktuellen Stand.');
        }
        const draft = { ...current, revision: revision + 1, updatedAt: new Date().toISOString(), updatedBy: by };
        const batch = writeBatch(db);
        const result = await apply(draft, batch);
        batch.set(draftRef, draft);
        await batch.commit();
        if (publicChange) signalSite();
        return result;
    });
}

async function applyContent(draft, input, canDesign) {
    const next = pageContent(input);
    next.theme = canDesign ? await checkedTheme(next.theme) : draft.theme;
    Object.assign(draft, next);
    await resolvePageImages(draft, false);
    return draft;
}

function saveSiteDraft(input, by, canDesign = true) {
    return writeRevision(input.revision, by, draft => applyContent(draft, input, canDesign));
}

function saveSiteDesign(revision, theme, by) {
    return writeRevision(revision, by, async draft => {
        draft.theme = await checkedTheme(theme);
        return { revision: draft.revision, theme: draft.theme };
    });
}

function publishSite(revision, by) {
    return writeRevision(revision, by, async (draft, batch) => {
        draft.theme = await checkedTheme(draft.theme || {});
        await resolvePageImages(draft, true);
        const snapshotRef = doc(history, draft.revision);
        if ((await getDoc(snapshotRef)).exists()) {
            throw new SitePageError(409, 'Diese Version ist bereits in der Historie vorhanden.');
        }
        batch.set(snapshotRef, draft);
        batch.set(publishedRef, draft);
        return draft;
    }, true);
}

function withdrawSite(revision, by) {
    return writeRevision(revision, by, (draft, batch) => {
        const page = { ...draft, ...classic() };
        batch.set(publishedRef, page);
        return page;
    }, true);
}

function restoreSiteDraft(revision, sourceRevision, by, canDesign = true) {
    return writeRevision(revision, by, async draft => {
        const snapshot = await getSiteSnapshot(sourceRevision);
        return applyContent(draft, snapshot, canDesign);
    });
}

module.exports = {
    SitePageError, getSiteDraft, getPublishedSite, siteForViewer, listSiteHistory, getSiteSnapshot,
    saveSiteDraft, saveSiteDesign, publishSite, withdrawSite, restoreSiteDraft
};
