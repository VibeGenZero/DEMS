const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { loadFrontendApp, loadFrontendModules, REPO_ROOT } = require('./helpers');

// Web markup of the official plugin Spielersuche (plugins/spielesuche/assets/*.js)

const DIR = path.join(REPO_ROOT, 'plugins', 'spielesuche', 'assets');
const ENTRY = {
    id: 'spielesuche', name: 'Spielersuche', version: '1.7.0', official: true, permissions: [],
    client: '/plugins/spielesuche/client.js?v=1.7.0', css: '/plugins/spielesuche/client.css?v=1.7.0'
};
const NOW = Date.parse('2026-12-18T19:00:00Z');

async function load(file) {
    const harness = await loadFrontendApp({});
    const modules = await loadFrontendModules(path.join(DIR, file), harness.window);
    return { mod: modules.get(file), helpers: harness.app.createPluginUi(ENTRY).helpers };
}

const player = (userId, name, extra = {}) => ({ userId, name, avatar: '', ...extra });
const round = (extra = {}) => ({
    id: 'g1', game: 'Portal', subtitle: 'Koop · PC', facts: [{ name: 'Rang', value: 'Gold' }], comment: 'Mikro bitte',
    vacancy: '2 Plätze frei', size: 4, host: 'h', voice: true,
    start: new Date(NOW - 600000).toISOString(), end: new Date(NOW + 3600000).toISOString(),
    players: [player('h', 'Hana', { stats: { hosted: 3, joined: 5 } }), player('m', 'Mia', { tags: 'Steam: mia' })],
    ...extra
});

test('board filters intersect game, platform, language and style and exclude expired games', async () => {
    const { mod } = await load('board.js');
    const matches = g => mod.matchesRound(g, { term: 'portal', platform: 'pc', language: 'Deutsch', style: 'Casual' }, NOW);
    const game = round({ platform: 'PC', language: 'Deutsch', style: 'Casual' });
    assert.ok(matches(game));
    for (const change of [{ game: 'Dota' }, { platform: 'PS5' }, { language: 'Englisch' }, { style: 'Competitive' },
        { end: new Date(NOW).toISOString() }]) assert.equal(matches({ ...game, ...change }), false);
    assert.ok(mod.matchesRound(round(), {}, NOW));
});

test('approved artwork has an escaped alt, unsafe ids and old presets fall back to their icon', async () => {
    const { mod, helpers } = await load('board.js');
    const image = { id: '3579609c-20a0-4c8f-b293-27af2b9ec333', alt: '"<Titel>' };
    const card = properties => mod.gameCard(round(properties), { user: { id: 'x' }, helpers, now: NOW, preset: { icon: 'dice-1' } });
    assert.match(card({ cover: image, banner: image }), /src="\/api\/site\/media\/3579609c-20a0-4c8f-b293-27af2b9ec333/);
    assert.match(card({ cover: image }), /&lt;Titel&gt;/);
    assert.doesNotMatch(card({ cover: { id: 'https://evil.example' } }), /evil.example/);
    assert.match(card({}), /bi-dice-1/);
});

test('the game finder uses the common heading, back buttons and disclosure controls', async () => {
    const { mod, helpers } = await load('views.js');
    const markup = mod.layout({ ...mod.kit(helpers.escapeHtml), admin: true });
    assert.match(markup, /<header class="[^"]*page-heading/);
    assert.match(markup, /class="glass-card card-padded sg-box/);
    assert.doesNotMatch(markup, /class="card sg-box/);
    for (const action of ['back', 'backAdmin', 'backPreset']) {
        const back = markup.match(new RegExp('<button[^>]*data-action="' + action + '"[^>]*>[^]*?</button>'))?.[0];
        assert.match(back, /class="btn btn-back"/);
        assert.match(back, /bi-arrow-left[^>]+aria-hidden="true"/);
    }
    assert.match(markup, /class="[^"]*disclosure-toggle[^"]*"[^>]*data-action="more"/);
    assert.match(markup, /class="[^"]*disclosure-toggle[^"]*" id="sg-icon-toggle"/);
    for (const [summary] of markup.matchAll(/<summary>[^]*?<\/summary>/g)) {
        assert.doesNotMatch(summary, /bi-chevron|bi-caret/);
    }
});

test('a card offers one main action per role', async () => {
    const { mod, helpers } = await load('board.js');
    const card = (user, g = round()) => mod.gameCard(g, { user, helpers, now: NOW });
    const guest = card({ id: 'x' });
    assert.match(guest, /class="glass-card card-padded sg-box sg-game/);
    assert.match(guest, /data-action="join"[^>]*>Beitreten</);
    assert.doesNotMatch(guest, /data-action="(manage|leave)"/);
    assert.match(card({ id: 'x' }, round({ start: new Date(NOW + 3600000).toISOString() })), /data-action="join"[^>]*>Voranmelden</);
    const full = card({ id: 'x' }, round({ size: 2, vacancy: 'Voll' }));
    assert.doesNotMatch(full, /data-action="join"/);
    assert.match(full, /class="chip chip-sm">Voll</);
    assert.match(full, /capacity is-full/);
    const joined = card({ id: 'm' });
    assert.match(joined, /Dabei</);
    assert.match(joined, /data-action="leave"[^>]*>Verlassen</);
    const host = card({ id: 'h' });
    assert.match(host, /data-action="manage"[^>]*>[^<]*<i[^>]*><\/i> Verwalten</);
    assert.doesNotMatch(host, /data-action="(leave|join|report)"/);
    assert.match(card({ id: 'x', isAdmin: true }), /data-action="manage"[^>]*>[^<]*<i[^>]*><\/i> Moderieren</);
});

test('card details list facts, players with avatars and stay closed until opened', async () => {
    const { mod, helpers } = await load('board.js');
    const closed = mod.gameCard(round(), { user: { id: 'x' }, helpers, now: NOW });
    assert.match(closed, /class="sg-tools" hidden/);
    assert.match(closed, /aria-expanded="false"/);
    assert.match(closed, /class="[^"]*disclosure-toggle[^"]*"[^>]*data-action="details"[^>]*aria-controls="sg-tools-g1"/);
    assert.match(closed, /id="sg-tools-g1"/);
    assert.doesNotMatch(closed, /bi-chevron-down/);
    const open = mod.gameCard(round(), { user: { id: 'x' }, helpers, now: NOW, open: true });
    assert.doesNotMatch(open, /class="sg-tools" hidden/);
    assert.match(open, /Rang · Gold/);
    assert.match(open, /Mikro bitte/);
    assert.match(open, /Steam: mia/);
    assert.match(open, /Leitung/);
    assert.match(open, /avatar-initials/);
    assert.match(open, /data-action="report"/);
    assert.match(open, /Läuft bis/);
    assert.doesNotMatch(open.slice(open.indexOf('sg-tools')), /Läuft bis|Voll/);
    const hostile = mod.gameCard(round({ game: '<img src=x onerror=alert(1)>', comment: '<b>x</b>', players: [player('h', '<script>')] }),
        { user: { id: 'x' }, helpers, now: NOW, open: true });
    assert.doesNotMatch(hostile, /<img src=x|<script>|<b>x<\/b>/);
});

test('the manage dialog gives the host every control and asks before closing', async () => {
    const { mod, helpers } = await load('board.js');
    const host = { user: { id: 'h' }, rooms: true, helpers, now: NOW };
    const html = mod.manageDialog(round(), host);
    for (const action of ['extend10', 'extend30', 'extend', 'spotlight', 'endVoice', 'kick', 'close', 'closeDialog']) {
        assert.match(html, new RegExp('data-action="' + action + '"'), action);
    }
    assert.match(html, /data-id="g1:m"/);
    assert.doesNotMatch(html, /data-action="ban"/);
    const cooling = mod.manageDialog(round(), { ...host, spotlightReadyAt: new Date(NOW + 600000).toISOString() });
    assert.match(cooling, /Wieder verfügbar/);
    assert.doesNotMatch(cooling, /data-action="spotlight"/);
    assert.match(mod.manageDialog(round({ voice: false }), host), /data-action="voice"/);
    assert.doesNotMatch(mod.manageDialog(round(), { ...host, rooms: false }), /data-action="(voice|endVoice)"/);
    const confirm = mod.manageDialog(round(), { ...host, confirming: true });
    assert.match(confirm, /data-action="confirmClose"/);
    assert.match(confirm, /data-action="cancelClose"/);
    const moderator = mod.manageDialog(round(), { user: { id: 'x', isAdmin: true }, rooms: true, helpers, now: NOW });
    assert.doesNotMatch(moderator, /data-action="(extend|spotlight|endVoice)/);
    assert.match(moderator, /data-action="kick"/);
    assert.match(moderator, /data-action="ban"[^>]*data-id="h"/);
    assert.match(moderator, /moderieren/);
});

test('a rating card offers +1 and −1 per open player and marks rated ones', async () => {
    const { mod, helpers } = await load('board.js');
    const html = mod.ratingCard({
        gameId: 'g1', game: 'Portal', until: new Date(NOW + 3600000).toISOString(),
        players: [player('a', 'Alice', { vote: 1 }), player('b', 'Bob', { vote: -1 }), player('c', 'Cem', { vote: null })]
    }, { helpers, now: NOW });
    assert.match(html, /Positiv bewertet/);
    assert.match(html, /Negativ bewertet/);
    assert.equal((html.match(/data-action="up"/g) || []).length, 1);
    assert.equal((html.match(/data-action="down"/g) || []).length, 1);
    assert.match(html, /data-id="g1:c"/);
    assert.match(html, /aria-label="Cem positiv bewerten"/);
    assert.match(html, /bis heute/);
});

test('gamertags split into the five platforms and keep unknown parts', async () => {
    const { mod } = await load('profile.js');
    const platforms = ['Steam', 'Epic Games', 'Battle.net', 'Riot Games', 'Xbox'];
    // Values from the page's realm: compare as plain data
    const plain = (value) => JSON.parse(JSON.stringify(value));
    const split = mod.splitTags('Steam: alice · PSN: ali · xbox: AliX · Discord-Server', platforms);
    assert.deepEqual(plain(split), { values: ['alice', '', '', '', 'AliX'], rest: ['PSN: ali', 'Discord-Server'] });
    assert.equal(mod.joinTags(['bob', '', 'B#1', '', ''], platforms, split.rest), 'Steam: bob · Battle.net: B#1 · PSN: ali · Discord-Server');
    assert.equal(mod.joinTags(['', ' ', '', '', ''], platforms, []), '');
    assert.deepEqual(plain(mod.splitTags('', platforms)), { values: ['', '', '', '', ''], rest: [] });
});

test('statistics render as bars relative to the largest value, without inline styles', async () => {
    const { mod, helpers } = await load('admin.js');
    const html = mod.statisticsView({ total: 5, average: 3.2, maximum: 6, games: [['Portal', 4], ['<b>', 2]], platforms: [['PC', 5]], hours: [] }, helpers);
    assert.match(html, /data-style-width="100"/);
    assert.match(html, /data-style-width="50"/);
    assert.match(html, /&lt;b&gt;/);
    assert.match(html, /Noch keine Daten/);
    assert.doesNotMatch(html, /style="/);
});

test('reports and bans show names and avatars instead of Discord ids', async () => {
    const { mod, helpers } = await load('admin.js');
    const reports = mod.reportsView([{ id: 'r1', userId: '123456789012345678', name: 'Tom', avatar: '', kind: 'Fehler', text: 'Klemmt', created: new Date(NOW).toISOString() }], helpers);
    assert.match(reports, /Tom/);
    assert.doesNotMatch(reports, /123456789012345678/);
    assert.match(reports, /data-action="resolve"[^>]*data-id="r1"/);
    assert.match(mod.reportsView([], helpers), /Keine Meldungen/);
    const bans = mod.bansView([{ userId: '123456789012345678', name: 'Neo', avatar: '', reason: 'Spam' }], helpers);
    assert.match(bans, /Neo/);
    assert.match(bans, /Spam/);
    assert.match(bans, /data-action="unlock"[^>]*data-id="123456789012345678"/);
    assert.match(mod.bansView([], helpers), /Keine Sperren/);
});
