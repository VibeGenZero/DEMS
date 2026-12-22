const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createTempDir, loadFrontendApp } = require('./helpers');
process.env.SQLITE_PATH = path.join(createTempDir('site-design'), 'test.sqlite');
delete process.env.DATABASE_URL;
delete process.env.PGHOST;
const { saveSiteDraft, getSiteDraft, publishSite, saveSiteDesign, siteForViewer } = require('../utils/sitePages');
const { siteTheme } = require('../utils/siteDesign');
const { storeMedia } = require('../utils/siteMedia');
const original = { mode: 'public', theme: {}, revision: 0, blocks: [
    { type: 'title', settings: { text: 'Interner Entwurf' }, id: 'a', visibility: 'members', order: 0 }
] };

test('six versioned MiniPage templates are independent and preserve the original for undo', async () => {
    const { app } = await loadFrontendApp({});
    assert.deepEqual(Object.keys(app.siteTemplates), ['gaming','minimal','community','esports','roleplay','classic']);
    const edit = app.createSiteHistory(original);
    for (const id of Object.keys(app.siteTemplates)) {
        const copy = app.siteTemplateCopy(id);
        const first = JSON.stringify(copy);
        assert.equal(copy.theme.templateVersion, 1);
        assert.equal(copy.theme.template, id);
        const before = await getSiteDraft();
        const draft = await saveSiteDraft({ ...copy, revision: before.revision }, 'admin');
        assert.equal(draft.mode, id === 'classic' ? 'classic' : 'public');
        edit.useTemplate(copy);
        copy.theme.font = 'arbitrary';
        assert.equal(JSON.stringify(app.siteTemplateCopy(id)), first);
        assert.equal(JSON.stringify(edit.content()), first);
        edit.undo();
        assert.equal(edit.selected().id, 'a');
        assert.equal(edit.dirty(), false);
    }
});

test('theme contrast, supported fonts, scoped writes and published projection are enforced', async () => {
    const colors = { background: '#101010', foreground: '#fafafa', accent: '#97aaff' };
    assert.deepEqual(siteTheme({ colors, font: 'display', css: 'bad' }), { colors, font: 'display' });
    assert.throws(() => siteTheme({ colors: { ...colors, foreground:'#141414' } }), /Textfarbe/);
    assert.throws(() => siteTheme({ colors: { ...colors, accent:'#141414' } }), /Akzentfarbe/);
    for (const invalid of [{ font:'url(attack)' }, { radius:'90px' }, { spacing:99 }, { colors: [] }, { template:'other' }]) {
        assert.throws(() => siteTheme(invalid), { status: 400 });
    }
    const before = await getSiteDraft();
    const draft = await saveSiteDraft({ ...original, revision: before.revision }, 'a');
    await assert.rejects(saveSiteDesign(draft.revision, { logoId:'00000000-0000-4000-8000-000000000001' }, 'b'), { status: 400 });
    const theme = { colors, font:'display' };
    const changed = await saveSiteDesign(draft.revision, theme, 'b');
    assert.deepEqual(changed, { revision: draft.revision + 1, theme });
    assert.deepEqual((await getSiteDraft()).blocks, draft.blocks);
    await assert.rejects(saveSiteDesign(draft.revision, theme, 'a'), { status: 409 });
    const live = await publishSite(changed.revision, 'a');
    assert.deepEqual(siteForViewer(live, null), { blocks: [], mode:'public', theme });
});

test('both old and new templates inherit active theme tokens while manual choices and assets survive', async () => {
    const { app } = await loadFrontendApp({});
    for (const id of Object.keys(app.siteTemplates)) {
        const { theme } = app.siteTemplateCopy(id);
        const before = JSON.stringify(theme);
        const inherited = app.resolveSiteTheme(theme, true);
        for (const field of ['colors', 'font', 'radius', 'spacing']) assert.equal(inherited[field], undefined, id + ' ' + field);
        assert.equal(JSON.stringify(app.resolveSiteTheme(theme, false)), before);
        assert.equal(JSON.stringify(theme), before);
    }
    const { theme } = app.siteTemplateCopy('gaming');
    const changed = { ...theme, radius: 'small', scheme: 'light', logoId: 'asset' };
    const partial = app.resolveSiteTheme(changed, true);
    assert.equal(partial.radius, 'small');
    assert.equal(partial.scheme, 'light');
    assert.equal(partial.logoId, 'asset');
    assert.equal(partial.colors, undefined);
    const choice = { ...theme, colors: { ...theme.colors, foreground: '#fafafa' } };
    assert.deepEqual(app.resolveSiteTheme(choice, true).colors, choice.colors);
    for (const active of [false, true]) {
        const appStyle = app.resolveSiteTheme({ ...changed, appearance: 'app' }, active);
        assert.equal(appStyle.logoId, 'asset');
        for (const field of ['colors', 'scheme', 'font', 'radius', 'spacing']) assert.equal(appStyle[field], undefined);
        assert.deepEqual(app.resolveSiteTheme({ ...theme, appearance: 'page' }, active).colors, theme.colors);
    }
});

test('a deliberate template default keeps its own value in automatic mode, including after saving', async () => {
    const { app } = await loadFrontendApp({});
    const { theme } = app.siteTemplateCopy('community');
    let updated = app.setSiteChoice(theme, 'spacing', 'wide');
    updated = app.setSiteChoice(updated, 'colors', theme.colors);
    const saved = siteTheme(JSON.parse(JSON.stringify(updated)));
    assert.deepEqual(saved.overrides, ['spacing', 'colors']);
    const resolved = app.resolveSiteTheme(saved, true);
    assert.deepEqual(resolved.colors, saved.colors);
    assert.equal(resolved.spacing, 'wide');
    assert.equal(resolved.font, undefined);
    assert.equal(resolved.radius, undefined);
    assert.equal(app.resolveSiteTheme({ ...saved, appearance: 'app' }, true).spacing, undefined);
    const inherited = app.setSiteChoice(app.setSiteChoice(saved, 'spacing', ''), 'colors', null);
    assert.equal(inherited.overrides, undefined);
    assert.equal(app.resolveSiteTheme(inherited, true).colors, undefined);
    for (const overrides of [true, ['css'], ['font','font'], {}, ['scheme'], [null]]) {
        assert.throws(() => siteTheme({ ...theme, overrides }), { status: 400 });
    }
});

test('design controls group each explanation with its field and keep inactive color values out of the way', async () => {
    const { app } = await loadFrontendApp({});
    const html = app.siteDesignControls(original, [], false, 'gaming');
    assert.ok(html.includes('aria-describedby="site-comparison"'));
    assert.ok(html.indexOf('id="site-comparison"') < html.indexOf('id="site-theme-source"'));
    assert.ok(html.includes('aria-describedby="site-source-info"'));
    assert.ok(!html.includes('class="site-color-sample"'));
    const page = app.siteTemplateCopy('community');
    const own = app.siteDesignControls(page, [], false, 'community');
    assert.ok(own.includes('class="site-color-sample"'));
    page.theme.appearance = 'app';
    const appStyle = app.siteDesignControls(page, [], false, 'community');
    assert.ok(!appStyle.includes('class="site-color-sample"'));
    assert.ok(appStyle.includes('data-field="logoId"'));
});

test('MiniPage design source is an optional validated field, no page CSS or plugin code is stored', async () => {
    for (const appearance of ['app', 'page']) {
        const draft = await getSiteDraft();
        const saved = await saveSiteDraft({ ...original, revision: draft.revision,
            theme: { appearance, css: '.minipage {}', plugin: 'custom-design' } }, 'editor');
        assert.deepEqual(saved.theme, { appearance });
        const published = await publishSite(saved.revision, 'editor');
        assert.deepEqual(siteForViewer(published).theme, { appearance });
    }
    for (const appearance of ['unknown', true, null, {}, 'url(file)']) assert.throws(() => siteTheme({ appearance }), { status: 400 });
});

test('the design logo uses the public library label on save, publication and display', async () => {
    const png = await require('sharp')({ create: { width: 10, height: 10, channels: 3, background: '#456' } }).png().toBuffer();
    const alt = 'Stern über dem See <Team>';
    const image = await storeMedia(png, { alt, kind: 'logo', visibility: 'public' }, 'owner');
    const { revision } = await getSiteDraft();
    const page = await saveSiteDraft({ ...original, revision }, 'editor');
    const design = await saveSiteDesign(page.revision, { logoId: image.id, logoAlt: 'forged' }, 'designer');
    assert.deepEqual(design.theme, { logoId: image.id, logoAlt: alt });
    const live = siteForViewer(await publishSite(design.revision, 'editor'));
    assert.deepEqual(live.theme, design.theme);
    const { app, element } = await loadFrontendApp({ '/api/site': live });
    await app.loadMiniPage();
    assert.match(element('login-minipage').innerHTML, /alt="Stern über dem See &lt;Team&gt;"/);
});
