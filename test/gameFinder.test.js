const test = require('node:test');
const assert = require('node:assert/strict');

test('only one member takes the final seat and only the host closes', async () => {
    const tables = {};
    const table = (key) => (tables[key] ||= new Map());
    let provider;
    const data = {
        list: async (key) => [...table(key).values()],
        get: async (key, id) => table(key).get(id),
        set: async (key, id, value) => table(key).set(id, { ...value, id }),
        delete: async (key, id) => table(key).delete(id)
    };
    require('../plugins/spielesuche/server').register({
        data,
        surfaces: { dashboard() {} },
        media: { list: async () => [] },
        hooks: { on() {} },
        routes: { get() {}, post() {} },
        settings: { get: async () => ({}) },
        discord: { sendDM: async () => true, groups: (fn) => (provider = fn) },
        httpError: (_, msg) => new Error(msg)
    });
    const act = (userId, action, id) => provider({ userId, name: userId, action, id, game: 'Portal', size: 2 });
    await act('a', 'create');
    const [{ id }] = await provider();
    const results = await Promise.allSettled(['b', 'c'].map((user) => act(user, 'join', id)));
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    await assert.rejects(act('b', 'close', id));
    await act('a', 'close', id);
    await act('a', 'confirmClose', id);
    assert.deepEqual(await provider(), []);
});

test('only fellow players can rate once per round', async () => {
    const { rate } = require('../plugins/spielesuche/community');
    const records = new Map();
    const db = { get: async (_, id) => records.get(id), set: async (_, id, v) => records.set(id, v) };
    const group = { id: 'round', start: new Date(0).toISOString(), players: [{ userId: 'a' }, { userId: 'b' }] };
    const vote = (user) => rate(db, group, user, 'b', 1);
    await assert.rejects(vote('c'));
    await assert.rejects(vote('b'));
    await vote('a');
    await assert.rejects(vote('a'));
});

function fixture(settings = {}, { avatar = '', notifications, media, discord, log } = {}) {
    const tables = {};
    const table = (key) => (tables[key] ||= new Map());
    const data = {
        list: async (key) => [...table(key).values()],
        get: async (key, id) => table(key).get(id),
        set: async (key, id, value) => table(key).set(id, { ...value, id }),
        update: async (key, id, patch) => Object.assign(table(key).get(id), patch),
        delete: async (key, id) => table(key).delete(id)
    };
    let provider;
    const routes = {};
    const dms = [];
    const widgets = {};
    require('../plugins/spielesuche/server').register({
        data, notifications, media: media || { list: async () => [] }, surfaces: { dashboard: row => { widgets[row.id] = row.provide; } },
        hooks: { on() {} },
        routes: { get: (k, fn, h) => (routes[k] = h), post: (k, fn, h) => (routes[k] = h) },
        settings: { get: async () => settings },
        members: { get: async id => ({ id, name: id, avatar }), search: async () => [] },
        audit: async () => {},
        log,
        discord: { groups: (fn) => (provider = fn), sendDM: async (to, message) => dms.push([to, message]) > 0, ...discord },
        httpError: (_, msg) => new Error(msg)
    });
    const play = (action, body = {}, id = 'alice') =>
        routes['/play']({ user: { id, name: id }, body: { action, ...body } });
    const board = (id = 'alice', isAdmin = false) => routes['/board']({ user: { id, isAdmin } });
    return { snapshot: () => provider(), play, board, provider, dms, routes, widgets };
}

test('a failed reputation alert can be sent on the next vote, a delivered one starts the cooldown', async () => {
    const calls = [];
    const discord = { sendChannelMessage: async (key, payload) => calls.push({ key, payload }) > 1 };
    const { play, board } = fixture({ threshold: -1, log: 'moderation' }, { discord });
    await play('create', { game: 'Portal', size: 4 });
    const [{ id }] = (await board()).games;
    for (const player of ['bob', 'carol', 'dave']) {
        await play('join', { id }, player);
        await play('down', { id, target: 'alice' }, player);
    }
    assert.equal(calls.length, 2);
    assert.equal(calls[1].key, 'log');
    assert.deepEqual(calls[1].payload.group, { kind: 'alert', id: 'alice' });
    assert.match(calls[1].payload.text, /-2 Punkte/);
});

test('a rejected background DM does not interrupt closing a game or the next board refresh', async () => {
    const warnings = [];
    const { play, board } = fixture({}, {
        discord: { sendDM: async () => { throw new Error('Offline'); } },
        log: { warn: message => warnings.push(message) }
    });
    await play('create', { game: 'Portal', size: 2 });
    const [{ id }] = (await board()).games;
    await play('join', { id }, 'bob');
    await play('close', { id });
    await new Promise(setImmediate);
    assert.equal(warnings.length, 2);
    assert.deepEqual((await board()).games, []);
});

test('the official game board accepts only approved images and scoped moderation closes an open dashboard round', async () => {
    const cover = { id: '3579609c-20a0-4c8f-b293-27af2b9ec333', alt: 'Titel' };
    let images = [cover];
    const { play, board, routes, widgets } = fixture({}, { media: { list: async () => images } });
    const draft = { game: 'Portal', size: 2, platform: 'PC', style: 'Casual', language: 'Deutsch', coverId: cover.id };
    await assert.rejects(play('create', { ...draft, coverId: 'private' }), /Bild/);
    await assert.rejects(play('create', { ...draft, style: 'beliebig' }), /Spielstil/);
    await play('save', { ...draft, title: 'Freitag' });
    await play('create', draft);
    const report = await board();
    assert.equal(report.templates[0].coverId, cover.id);
    assert.deepEqual(report.games[0].cover, cover);
    assert.equal(report.games[0].style, 'Casual');
    const { id } = report.games[0];
    const widget = () => widgets.rounds({ userId: 'carol' });
    assert.match((await widget()).items[0], /Portal.*PC.*Deutsch.*Casual.*1\/2/);
    images = [];
    assert.equal((await board()).games[0].cover, undefined);
    await play('join', { id }, 'bob');
    assert.equal(await widget(), null);
    await play('leave', { id }, 'bob');
    assert.ok(await widget());
    await assert.rejects(play('close', { id, canModerateGames: true }, 'bob'));
    const moderate = action => routes['/play']({ user: { id: 'bob', canModerateGames: true }, body: { action, id } });
    await assert.rejects(moderate('presetDelete'), /Admin/);
    await moderate('close');
    assert.equal(await widget(), null);
});

test('a watched game notifies the intended recipient without bypassing a deferred Discord delivery', async () => {
    const sent = [];
    const notifications = { send: async notice => { sent.push(notice); return { immediate: false }; } };
    const { play, dms, snapshot } = fixture({}, { notifications });
    await play('watch', { game: 'Portal' }, 'bob');
    await play('create', { game: 'Portal', size: 2 });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].userId, 'bob');
    assert.deepEqual(sent[0].target, { type: 'game', id: (await snapshot())[0].id });
    assert.equal(dms.length, 0);
});

test('everyone gets all template slots, 20 watches, color, unlimited server searches and Spotlight', async () => {
    const { snapshot, play, board } = fixture({ rooms: true });
    const game = { game: 'Portal', size: 2, platform: 'PC', duration: '30m', voice: false };
    for (const title of ['A', 'B', 'C']) await play('save', { ...game, title });
    assert.equal((await board()).templates.length, 3);
    await play('watch', { game: Array.from({ length: 20 }, (_, i) => 'Game ' + i).join(',') });
    await play('color', { color: '#123ABC' });
    await play('launch', { title: 'B' });
    const [{ id, color, voice }] = await snapshot();
    assert.equal(color, 0x123abc);
    assert.equal(voice, false);
    await assert.rejects(play('spotlight', { id }, 'bob'));
    await play('spotlight', { id });
    await play('voice', { id });
    assert.equal((await snapshot())[0].spotlight, true);
    assert.equal((await snapshot())[0].voice, true);
    for (let i = 0; i < 20; i++) await play('create', game, 'other' + i);
    assert.equal((await snapshot()).length, 21);
});

test('Spotlight cooldown starts after the hour and is shared by the website and Discord', async (t) => {
    const now = Date.parse('2026-12-17T14:00:00Z');
    t.mock.timers.enable({ apis: ['Date'], now });
    const { play, board, provider } = fixture({ spotlightCooldown: '30' });
    const discord = () => provider({ userId: 'alice', name: 'Alice', command: 'runde', options: { sub: 'spotlight' } });
    await play('create', { game: 'Portal', duration: '3h' });
    const [{ id }] = (await board()).games;
    await play('spotlight', { id });
    await assert.rejects(discord(), /bereits aktiv/);
    t.mock.timers.tick(60 * 60000);
    assert.equal((await board()).spotlightReadyAt, new Date(now + 90 * 60000).toISOString());
    await assert.rejects(discord(), /30 Min/);
    const management = await provider({ userId: 'alice', action: 'manage', id });
    assert.match(management.text, /Spotlight wieder verfügbar/);
    assert.equal(management.rows.flat().find(item => item[0] === 'spotlight')[3], true);
    t.mock.timers.tick(30 * 60000 - 1);
    await assert.rejects(play('spotlight', { id }), /1 Min/);
    t.mock.timers.tick(1);
    assert.equal((await board()).spotlightReadyAt, null);
    await discord();
    assert.equal((await board()).games[0].spotlight, true);
});

test('closing a round early starts the host cooldown without blocking anyone else', async (t) => {
    const now = Date.parse('2026-12-17T14:00:00Z');
    t.mock.timers.enable({ apis: ['Date'], now });
    const settings = { spotlightCooldown: '60' };
    const { play, board, provider } = fixture(settings);
    await play('create', { game: 'Portal' });
    const [{ id }] = (await board()).games;
    await provider({ userId: 'alice', name: 'Alice', command: 'runde', options: { sub: 'spotlight' } });
    t.mock.timers.tick(5 * 60000);
    await play('close', { id });
    await play('create', { game: 'Minecraft' });
    const [next] = (await board()).games;
    await assert.rejects(play('spotlight', { id: next.id }), /60 Min/);
    await play('create', { game: 'Rocket League' }, 'bob');
    await provider({ userId: 'bob', name: 'Bob', command: 'runde', options: { sub: 'spotlight' } });
    delete settings.spotlightCooldown;
    assert.equal((await board()).spotlightReadyAt, null);
    await play('spotlight', { id: next.id });
});

test('late cleanup of a short game counts from its scheduled end', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-17T14:00:00Z') });
    const { play, board } = fixture({ spotlightCooldown: '15' });
    await play('create', { game: 'Portal', duration: '10m' });
    const [{ id }] = (await board()).games;
    await play('spotlight', { id });
    t.mock.timers.tick(20 * 60000);
    await play('create', { game: 'Portal 2' });
    const [next] = (await board()).games;
    await assert.rejects(play('spotlight', { id: next.id }), /5 Min/);
    t.mock.timers.tick(5 * 60000);
    await play('spotlight', { id: next.id });
});

test('planned games use preregistration, validate links and protect profile settings', async () => {
    const { play, snapshot, board } = fixture({ rooms: true });
    const game = { game: 'Portal', size: 2, start: '+2h' };
    await assert.rejects(play('create', { ...game, shop: 'https://store.steampowered.com.fake.test' }));
    await play('profile', { tags: 'Private', showTags: false });
    await play('create', game);
    const [post] = await snapshot();
    assert.equal(post.rooms, false);
    await play('join', { id: post.id }, 'bob');
    await play('kick', { id: post.id, target: 'bob' });
    assert.equal((await board()).games[0].players.length, 1);
    assert.ok(!JSON.stringify(await snapshot()).includes('Private'));
    await assert.rejects(play('close', { id: post.id, admin: true }, 'bob'));
});

test('Discord drafts are private and consumed once, with server-side permissions', async () => {
    const { provider, board } = fixture();
    const alice = { userId: 'alice', name: 'Alice' };
    const preview = await provider({ ...alice, command: 'spielersuche', options: { sub: 'starten', spiel: 'Portal', max: 2 } });
    assert.equal((await board()).games.length, 0);
    const confirm = { ...alice, id: preview.id, action: 'confirm' };
    await assert.rejects(provider({ ...confirm, userId: 'bob' }));
    await provider(confirm);
    await assert.rejects(provider(confirm));
    assert.equal((await board()).games.length, 1);
    await assert.rejects(provider({ ...alice, command: 'spielersuche-admin', options: { sub: 'setup', räume: true } }));
    await assert.rejects(provider({ ...alice, command: 'spielersuche-admin', options: { sub: 'zurücksetzen', bestätigung: 'SPIELERSUCHE' } }));
    assert.equal((await board()).games.length, 1);
});

test('Discord button ratings remain available after consecutive games', async () => {
    const { play, provider, board } = fixture();
    const create = async (user) => {
        await play('create', { game: 'Portal', size: 2 }, user);
        const [{ id }] = (await board()).games;
        await play('join', { id }, 'bob');
        await play('close', { id }, user);
        return id;
    };
    const first = await create('alice');
    await create('eve');
    const vote = { userId: 'bob', name: 'Bob', action: 'up', id: first, target: 'alice' };
    await provider(vote);
    await assert.rejects(provider(vote));
    assert.equal((await board()).summary.score, 1);
});

test('preset catalog and slash command parameters are valid', () => {
    const { defaults, validate } = require('../plugins/spielesuche/game');
    const { commands } = require('../plugins/spielesuche/commands');
    assert.equal(defaults.length, 20);
    for (const preset of defaults) validate(preset, (ok, message) => assert.ok(ok, message));
    const verify = (options) => {
        assert.equal(new Set(options.map((o) => o.name)).size, options.length);
        let optional = false;
        for (const o of options) {
            assert.ok(o.name.length <= 32 && o.description.length <= 100);
            if (!o.required) optional = true;
            else assert.equal(optional, false);
            if (o.options) verify(o.options);
        }
    };
    verify(commands);
});

test('autocomplete matches a seeded game and the user’s previous searches', async () => {
    const { provider, play } = fixture();
    const search = (term) => provider({ action: 'autocomplete', userId: 'alice', value: term });
    assert.ok((await search('mine')).includes('Minecraft'));
    await play('create', { game: 'Eigene Runde', size: 3 });
    assert.deepEqual(await search('eigene'), ['Eigene Runde']);
});

test('management works before a room exists and rechecks ownership at confirmation', async () => {
    const { provider, play, board } = fixture({ modRole: 'mod' });
    await play('create', { game: 'Portal', start: '+2h' });
    const [game] = (await board()).games;
    const run = (action, userId = 'alice', extra = {}) => provider({ userId, id: game.id, action, ...extra });
    const menu = await provider({ command: 'runde', options: { sub: 'verwalten' }, userId: 'alice' });
    assert.ok(menu.rows.flat().some(b => b[0] === 'close'));
    await assert.rejects(run('manage', 'bob'));
    await run('extend10');
    assert.equal(Date.parse((await board()).games[0].end), Date.parse(game.end) + 600000);
    const confirm = await run('close');
    assert.ok(confirm.rows.flat().some(b => b[0] === 'confirmClose'));
    await assert.rejects(run('confirmClose', 'bob'));
    assert.equal((await board()).games.length, 1);
    await run('confirmClose', 'bob', { roles: ['mod'] });
    assert.equal((await board()).games.length, 0);
});

test('shared labels split options from the note and describe vacancy', () => {
    const { describe, vacancy } = require('../plugins/spielesuche/labels');
    assert.deepEqual(describe({ platform: 'PC', note: 'Battle Royale – Squad bis zu 4 Spieler. · Modus: Battle Royale · Rolle: Support' }), {
        subtitle: 'Battle Royale · PC',
        facts: [{ name: 'Rolle', value: 'Support' }],
        comment: 'Squad bis zu 4 Spieler.'
    });
    assert.deepEqual(describe({}), { subtitle: 'Alle Plattformen', facts: [], comment: '' });
    const many = describe({ note: 'A: 1 · B: 2 · C: 3 · D: 4 · frei' });
    assert.deepEqual(many.facts.map(f => f.name), ['A', 'B', 'C']);
    assert.equal(many.comment, 'D: 4 · frei');
    assert.equal(describe({ note: 'Infos unter https://example.test/a' }).comment, 'Infos unter https://example.test/a');
    assert.equal(vacancy(1, 4), '3 Plätze frei');
    assert.equal(vacancy(3, 4), '1 Platz frei');
    assert.equal(vacancy(4, 4), 'Voll');
});

test('the Discord post and the board share the wording, the seat count and avatars', async () => {
    const avatar = 'https://cdn.discordapp.com/avatars/1/a.png';
    const { snapshot, play, board } = fixture({ board: 'board' }, { avatar });
    await play('create', { game: 'Portal', size: 2, platform: 'PC', note: 'Modus: Koop · Mikro bitte' });
    const [post] = await snapshot();
    assert.equal(post.subtitle, 'Koop · PC');
    assert.deepEqual(post.facts, []);
    assert.equal(post.comment, 'Mikro bitte');
    assert.equal(post.hostAvatar, avatar);
    assert.equal(post.count, 1);
    assert.equal(post.vacancy, '1 Platz frei');
    const [game] = (await board()).games;
    assert.equal(game.subtitle, post.subtitle);
    assert.equal(game.comment, post.comment);
    assert.equal(game.vacancy, '1 Platz frei');
    assert.equal(game.players[0].avatar, avatar);
});

test('five bundled commands keep every function and hide the admin command', () => {
    const { commands } = require('../plugins/spielesuche/commands');
    assert.deepEqual(commands.map(c => c.name), ['spielersuche', 'runde', 'spielprofil', 'spielersuche-mod', 'spielersuche-admin']);
    const names = command => command.options.flatMap(o => o.type === 2 ? o.options.map(s => o.name + ' ' + s.name) : [o.name]);
    for (const command of commands) {
        assert.ok(command.options.every(o => o.type === 1 || o.type === 2));
        assert.ok(command.options.length <= 25 && command.options.every(o => (o.options || []).length <= 25));
        assert.ok(command.description.length <= 100);
    }
    const tree = Object.fromEntries(commands.map(c => [c.name, names(c)]));
    assert.deepEqual(tree.spielersuche, ['starten', 'liste', 'wiederholen', 'vorlage speichern', 'vorlage starten', 'vorlage löschen', 'vorlage liste', 'melden']);
    assert.deepEqual(tree.runde, ['verwalten', 'verlängern', 'spotlight']);
    assert.deepEqual(tree.spielprofil, ['anzeigen', 'gamertags', 'farbe', 'alarm hinzufügen', 'alarm entfernen', 'alarm liste',
        'squad hinzufügen', 'squad entfernen', 'squad liste', 'rangliste', 'rolle']);
    assert.deepEqual(tree['spielersuche-mod'], ['sperren', 'entsperren', 'sperrliste']);
    assert.deepEqual(tree['spielersuche-admin'], ['setup', 'moderation', 'ki status', 'ki an', 'ki aus', 'ki anweisungen', 'neu-laden', 'zurücksetzen']);
    // ManageGuild: hidden for members, server owners can allow it for the DEMS admin role
    assert.deepEqual(commands.map(c => c.default_member_permissions), [undefined, undefined, undefined, undefined, '32']);
});

test('bundled subcommands reach the same actions with server-side rights', async () => {
    const { provider } = fixture({ modRole: 'mod', role: 'player' });
    const run = (command, options, extra = {}) => provider({ userId: 'alice', name: 'Alice', command, options, ...extra });
    assert.equal((await run('spielersuche', { sub: 'starten', spiel: 'Portal' })).round.game, 'Portal');
    const list = await run('spielersuche', { sub: 'liste' });
    assert.equal(list.title, 'Offene Runden');
    assert.match(list.text, /Keine passenden Runden/);
    assert.equal(await run('spielprofil', { group: 'alarm', sub: 'hinzufügen', spiel: 'Portal' }), 'Spielalarm gespeichert.');
    assert.deepEqual(await run('spielprofil', { group: 'alarm', sub: 'liste' }), { title: 'Dein Spielalarm', text: '- Portal' });
    assert.deepEqual(await run('spielprofil', { sub: 'rangliste' }), { title: 'Rangliste · Suchen', text: 'Noch keine Einträge.' });
    const profile = await run('spielprofil', { sub: 'anzeigen' });
    assert.equal(profile.title, 'Spielprofil');
    assert.match(profile.text, /<@alice> · Ruf 0/);
    await assert.rejects(run('spielersuche-mod', { sub: 'sperrliste' }), /Moderationsrechte/);
    assert.deepEqual(await run('spielersuche-mod', { sub: 'sperrliste' }, { roles: ['mod'] }), { title: 'Sperrliste', text: 'Keine Sperren.' });
    await run('spielersuche-mod', { sub: 'sperren', user: '123456789012345678', grund: 'Spam' }, { roles: ['mod'] });
    assert.equal((await run('spielersuche-mod', { sub: 'sperrliste' }, { roles: ['mod'] })).text, '- <@123456789012345678> · Spam');
    await assert.rejects(run('spielersuche-admin', { sub: 'moderation', modrolle: 'mod2' }), /Administratoren/);
    const admin = (options) => run('spielersuche-admin', options, { admin: true });
    assert.deepEqual(await admin({ sub: 'moderation', modrolle: 'mod2', rufschwelle: -3 }), { settings: { modRole: 'mod2', threshold: -3 } });
    assert.deepEqual(await admin({ sub: 'moderation', 'warnung-aus': true }), { settings: { threshold: null } });
    assert.deepEqual(await admin({ group: 'ki', sub: 'an' }), { settings: { funAi: true } });
    assert.deepEqual(await admin({ group: 'ki', sub: 'anweisungen', zuruecksetzen: true }), { settings: { prompt: null } });
    const status = await admin({ group: 'ki', sub: 'status' });
    assert.equal(status.title, 'Fun-KI');
    assert.match(status.text, /aus/);
    assert.deepEqual(await admin({ sub: 'setup', räume: true }), { settings: { rooms: true }, setup: true });
    assert.equal((await admin({ sub: 'neu-laden' })).refresh, true);
    await assert.rejects(admin({ sub: 'zurücksetzen', bestätigung: 'nein' }), /Bestätigung/);
    assert.equal((await admin({ sub: 'zurücksetzen', bestätigung: 'SPIELERSUCHE' })).reset, true);
});

test('the Discord preview sets start, duration, seats and details before publishing', async t => {
    const now = Date.parse('2026-12-17T19:30:00Z'); // 20:30 in Berlin
    t.mock.timers.enable({ apis: ['Date'], now });
    const { provider, board } = fixture();
    const alice = { userId: 'alice', name: 'Alice', timezone: 'Europe/Berlin' };
    const preview = await provider({ ...alice, command: 'spielersuche', options: { sub: 'starten', spiel: 'Portal', max: 4 } });
    assert.equal(preview.start, 'now');
    assert.equal(preview.round.scheduled, false);
    assert.deepEqual(preview.starts.map(s => s.label), ['Sofort', 'in 15 Min.', 'in 30 Min.', 'in 1 Std.', 'in 2 Std.',
        'morgen 18:00 Uhr', 'morgen 19:00 Uhr', 'morgen 20:00 Uhr', 'heute 21:00 Uhr']);
    const step = (action, extra) => provider({ ...alice, action, id: preview.id, ...extra });
    await assert.rejects(provider({ userId: 'bob', action: 'startAt', id: preview.id, value: '21:00' }), /abgelaufen/);
    let next = await step('startAt', { value: '21:00' });
    assert.equal(next.round.scheduled, true);
    assert.equal(next.round.start, '2026-12-17T20:00:00.000Z');
    next = await step('length', { value: '1h' });
    assert.equal(next.round.length, '1 Std.');
    assert.equal(next.duration, '1h');
    next = await step('capacity', { value: '6' });
    assert.equal(next.round.vacancy, '5 Plätze frei');
    await assert.rejects(step('detailsSave', { fields: { start: 'irgendwann' } }), /Startzeit/);
    assert.deepEqual(await step('detailsForm'), { platform: '', note: '', shop: '', start: '21:00' });
    next = await step('detailsSave', { fields: { platform: 'PC', note: 'Mikro', shop: '', start: 'Sa 20:00' } }).catch(e => e);
    assert.match(next.message, /Startzeit/);
    next = await step('detailsSave', { fields: { platform: 'PC', note: 'Mikro', shop: '', start: '2026-12-19T19:00:00.000Z' } });
    assert.equal(next.round.subtitle, 'PC');
    assert.equal(next.round.comment, 'Mikro');
    assert.equal(next.starts.at(-1).value, '2026-12-19T19:00:00.000Z');
    assert.match(next.starts.at(-1).label, /19\.12\., 20:00 Uhr/);
    const done = await step('confirm');
    const [game] = (await board()).games;
    assert.deepEqual(done, { published: game.id, scheduled: true });
    assert.equal(game.size, 6);
    assert.equal(game.duration, '1h');
    assert.equal(game.platform, 'PC');
    assert.equal(game.start, '2026-12-19T19:00:00.000Z');
    await assert.rejects(step('confirm'), /abgelaufen/);
});

test('a preset keeps its options and an own game from the interface opens a validated preview', async () => {
    const { provider } = fixture();
    const alice = { userId: 'alice', name: 'Alice', timezone: 'Europe/Berlin' };
    const preset = await provider({ ...alice, action: 'preset', value: '0' });
    assert.equal(preset.round.game, 'Minecraft');
    assert.equal(preset.options[0].name, 'Modus');
    const chosen = await provider({ ...alice, action: 'choice', id: preset.id, target: '0', value: 'Creative' });
    assert.equal(chosen.options[0].value, 'Creative');
    assert.match(chosen.round.subtitle, /^Creative · /);
    const own = await provider({ ...alice, action: 'customSave', fields: { game: 'Portal', platform: 'PC', size: '3', note: '' } });
    assert.equal(own.round.game, 'Portal');
    assert.equal(own.seats, 3);
    await assert.rejects(provider({ ...alice, action: 'customSave', fields: { game: 'Portal', size: 'viele' } }), /Plätze/);
    await assert.rejects(provider({ ...alice, action: 'customSave', fields: { game: '', size: '4' } }), /Spiel/);
});

test('the manage menu is flat for the host, limited for moderators and refused to others', async () => {
    const { provider, play, board } = fixture({ modRole: 'mod', rooms: true });
    await play('create', { game: 'Portal', size: 3 });
    const [game] = (await board()).games;
    await play('join', { id: game.id }, 'bob');
    const menu = (userId, extra = {}) => provider({ userId, action: 'manage', id: game.id, ...extra });
    const host = await menu('alice');
    assert.match(host.title, /Portal verwalten/);
    assert.deepEqual(host.rows.map(r => r.map(b => b[0])), [['extend10', 'extend30', 'extend', 'spotlight'], ['endVoice', 'close']]);
    assert.deepEqual(host.guests, [{ id: 'bob', name: 'bob' }]);
    const mod = await menu('carol', { roles: ['mod'] });
    assert.deepEqual(mod.rows.flat().map(b => b[0]), ['close']);
    await assert.rejects(menu('dave'), /Nur die Spielleitung oder die Moderation kann diese Runde verwalten/);
    const extended = await provider({ userId: 'alice', action: 'extend30', id: game.id });
    assert.match(extended.text, /Runde verlängert/);
    assert.equal(Date.parse((await board()).games[0].end), Date.parse(game.end) + 30 * 60000);
    // The kick menu sends the page index as target and the chosen member as value
    const kicked = await provider({ userId: 'carol', roles: ['mod'], action: 'kick', id: game.id, target: '0', value: 'bob' });
    assert.deepEqual(kicked.guests, []);
    assert.equal((await board()).games[0].players.length, 1);
    const ask = await provider({ userId: 'alice', action: 'close', id: game.id });
    assert.deepEqual(ask.rows.flat().map(b => b[0]), ['cancelClose', 'confirmClose']);
    assert.match((await provider({ userId: 'alice', action: 'cancelClose', id: game.id })).title, /verwalten/);
    assert.equal(await provider({ userId: 'alice', action: 'reportSave', id: game.id, reason: 'Spam' }), 'Meldung gespeichert.');
});

test('one DM rating saves several players and the board shows each vote', async () => {
    const { play, provider, board, dms } = fixture();
    await play('create', { game: 'Portal', size: 4 });
    const [{ id }] = (await board()).games;
    for (const user of ['bob', 'carol', 'dave']) await play('join', { id }, user);
    await play('close', { id });
    await new Promise(setImmediate);
    const dm = dms.find(([to]) => to === 'bob')[1];
    assert.equal(dm.group.kind, 'rating');
    assert.deepEqual(dm.group.players.map(p => p.userId), ['alice', 'carol', 'dave']);
    assert.match(dm.text, /^### Runde beendet: Portal\nBewerte deine Mitspieler bis <t:\d+:R>/);
    const bob = action => values => provider({ userId: 'bob', name: 'bob', action, id, values });
    const first = await bob('rateUp')(['alice', 'carol']);
    assert.deepEqual(first.rating, { id, players: [{ userId: 'dave', name: 'dave' }] });
    assert.match(first.text, /2 positiv bewertet/);
    await assert.rejects(bob('rateDown')(['mallory']), /Ungültiges Mitglied/);
    await assert.rejects(bob('rateDown')([]), /Ungültiges Mitglied/);
    await assert.rejects(provider({ userId: 'mallory', action: 'rateUp', id, values: ['alice'] }), /Bewertungsfrist/);
    // alice was rated already: only dave counts
    const done = await bob('rateDown')(['dave', 'alice']);
    assert.deepEqual(done.rating.players, []);
    assert.match(done.text, /1 negativ bewertet/);
    assert.match(done.text, /alle Mitspieler bewertet/);
    const [round] = (await board('bob')).history;
    assert.deepEqual(round.players.map(p => [p.userId, p.vote]), [['alice', 1], ['carol', 1], ['dave', -1]]);
    assert.equal((await board()).summary.score, 1);
    const [fresh] = (await board('carol')).history;
    assert.deepEqual(fresh.players.map(p => p.vote), [null, null, null]);
});

test('one profile save checks everything first, then stores tags, visibility, color, alarm and squad', async () => {
    const { play, board } = fixture();
    const base = { tags: 'Steam: alice', showStats: false, showTags: true, color: '#5865f2', watch: 'Portal', squad: '' };
    await assert.rejects(play('saveProfile', { ...base, color: 'grün' }), /Hex-Code/);
    await assert.rejects(play('saveProfile', { ...base, watch: Array.from({ length: 21 }, (_, i) => 'G' + i).join(',') }), /20 Spiele/);
    await assert.rejects(play('saveProfile', { ...base, squad: 'bob' }), /Discord-IDs/);
    let data = await board();
    assert.equal(data.profile.tags || '', '');
    assert.equal(data.watch, '');
    assert.equal(await play('saveProfile', { ...base, tags: 'Steam: alice · Notiz', watch: 'Portal, Minecraft', squad: '123456789012345678' }), 'Profil gespeichert.');
    data = await board();
    assert.deepEqual([data.profile.tags, data.profile.showStats, data.profile.showTags, data.profile.color], ['Steam: alice · Notiz', false, true, '#5865F2']);
    assert.equal(data.watch, 'Portal, Minecraft');
    assert.deepEqual(data.squad, ['123456789012345678']);
    assert.equal(data.colors.length, 10);
    assert.deepEqual(data.colors[0], { name: 'Aqua', hex: '#1ABC9C' });
    assert.deepEqual(data.platforms, ['Steam', 'Epic Games', 'Battle.net', 'Riot Games', 'Xbox']);
    // Leaving the color out keeps the stored one
    await play('saveProfile', { ...base, color: '' });
    assert.equal((await board()).profile.color, '#5865F2');
});

test('the admin board names reporters and banned members with avatars', async () => {
    const avatar = 'https://cdn.discordapp.com/avatars/1/a.png';
    const { play, board, routes } = fixture({}, { avatar });
    await play('feedback', { kind: 'Fehler', reason: 'Etwas klemmt' }, 'bob');
    await routes['/ban']({ body: { target: '123456789012345678', reason: 'Spam' }, user: { id: 'alice', isAdmin: true } });
    const data = await board('alice', true);
    assert.deepEqual([data.inbox[0].name, data.inbox[0].avatar, data.inbox[0].text], ['bob', avatar, 'Etwas klemmt']);
    assert.deepEqual([data.bans[0].name, data.bans[0].avatar, data.bans[0].reason], ['123456789012345678', avatar, 'Spam']);
    assert.deepEqual((await board('bob')).bans, []);
});

test('only admins can add, rename and delete shared presets without changing personal templates', async () => {
    const { board, routes, play, snapshot, provider } = fixture({ panel: 'channel' });
    const admin = body => routes['/play']({ user: { id: 'admin', isAdmin: true }, body });
    const options = [{ name: 'Modus', choices: ['Solo', 'Koop'] }];
    const game = { game: 'Portal', size: 2, platform: 'PC', duration: '30m', voice: false, options };
    await play('save', { ...game, title: 'Privat' });
    const before = await board();
    await assert.rejects(play('presetSave', { ...game, admin: true }), /Administratoren/);
    await assert.rejects(play('presetDelete', { game: 'Minecraft', admin: true }), /Administratoren/);
    await admin({ action: 'presetSave', ...game, original: null });
    const added = (await board()).presets;
    assert.equal(added.length, before.presets.length + 1);
    assert.deepEqual(added.at(-1), { ...game, shop: '', note: '' });
    const original = added[0];
    await admin({ action: 'presetSave', original, ...original, game: 'Minecraft Classic' });
    const edited = (await board()).presets;
    assert.equal(edited[0].game, 'Minecraft Classic');
    assert.deepEqual(edited[0].options, original.options);
    assert.deepEqual(edited.slice(1), added.slice(1));
    assert.deepEqual((await snapshot())[0].panel, edited.map(p => p.game));
    const preview = await provider({ userId: 'player', action: 'preset', value: String(edited.length - 1) });
    assert.deepEqual(preview.options, [{ ...options[0], value: undefined }]);
    await admin({ action: 'presetDelete', game: game.game, original: edited.at(-1) });
    const after = await board();
    assert.deepEqual(after.presets, edited.slice(0, -1));
    assert.deepEqual(after.templates, before.templates);
    assert.equal(after.template, before.template);
});

test('catalog rejects name collisions, stale edits and invalid option fields without losing data', async () => {
    const { board, routes } = fixture();
    const admin = body => routes['/play']({ user: { id: 'admin', isAdmin: true }, body: { action: 'presetSave', ...body } });
    const { presets } = await board();
    const original = presets[0];
    await assert.rejects(admin({ game: '  MINECRAFT ', original: null }), /bereits/);
    await assert.rejects(admin({ game: 'fortnite', original }), /bereits/);
    for (const options of [[{ name: 'Modus', choices: [] }], [null], Array(4).fill(original.options[0])]) {
        await assert.rejects(admin({ game: 'Portal', options }), /Auswahl/);
    }
    assert.deepEqual((await board()).presets, presets);
    await admin({ ...original, original, size: 9 });
    await assert.rejects(admin({ ...original, original, size: 8 }), /geändert/);
    await assert.rejects(admin({ action: 'presetDelete', original, game: original.game }), /geändert/);
    assert.equal((await board()).presets[0].size, 9);
});

test('the admin board advertises accepted shop hosts and the server still rejects unrelated links', async () => {
    const { board, routes } = fixture();
    const user = { id: 'admin', isAdmin: true };
    const { shopHosts } = await board(user.id, true);
    assert.ok(shopHosts.includes('store.steampowered.com'));
    assert.ok(shopHosts.includes('www.minecraft.net'));
    const save = shop => routes['/play']({ user, body: { action: 'presetSave', game: 'EoD', original: null, shop } });
    await assert.rejects(save('http://localhost:3000/#p/spielesuche'), /HTTPS/);
    await assert.rejects(save('https://store.steampowered.com.fake.test'), /Spieleshop/);
    await save('');
    assert.equal((await board()).presets.at(-1).shop, '');
});

test('admins can pick every installed Bootstrap icon and save only known icons and hex colours', async () => {
    const { readFileSync } = require('node:fs');
    const { join } = require('node:path');
    const { routes, board, play } = fixture();
    const css = readFileSync(join(__dirname, '../public/vendor/bootstrap-icons/bootstrap-icons.css'), 'utf8');
    const installed = [...css.matchAll(/\.bi-([\w-]+)::before/g)].map(m => m[1]).sort();
    const user = { id: 'admin', isAdmin: true };
    const icons = await routes['/icons']({ user });
    assert.ok(icons.length > 2000);
    assert.deepEqual(icons, installed);
    const save = body => routes['/play']({ user, body: { action: 'presetSave', game: 'EoD', original: null, ...body } });
    for (const icon of ['unknown-dems-icon', 'rocket" onclick="x', 123]) await assert.rejects(save({ icon }), /Symbol/);
    for (const iconColor of ['red', '#zzz', '#ffffff00', 42]) await assert.rejects(save({ iconColor }), /Farbe/);
    await assert.rejects(play('presetSave', { game: 'EoD', icon: 'rocket' }), /Administratoren/);
    await save({ icon: 'rocket', iconColor: '#13aBcD' });
    const saved = (await board()).presets.at(-1);
    assert.equal(saved.icon, 'rocket');
    assert.equal(saved.iconColor, '#13ABCD');
    await save({ original: saved, game: 'EoD II' });
    const renamed = (await board()).presets.at(-1);
    assert.equal(renamed.icon, 'rocket');
    assert.equal(renamed.iconColor, '#13ABCD');
    await save({ original: renamed, icon: '', iconColor: '' });
    const reset = (await board()).presets.at(-1);
    assert.equal(reset.icon, undefined);
    assert.equal(reset.iconColor, undefined);
});
