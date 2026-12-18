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

function fixture(settings = {}, { avatar = '' } = {}) {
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
    require('../plugins/spielesuche/server').register({
        data,
        hooks: { on() {} },
        routes: { get: (k, fn, h) => (routes[k] = h), post: (k, fn, h) => (routes[k] = h) },
        settings: { get: async () => settings },
        members: { get: async id => ({ id, name: id, avatar }), search: async () => [] },
        audit: async () => {},
        discord: { groups: (fn) => (provider = fn), sendDM: async () => true },
        httpError: (_, msg) => new Error(msg)
    });
    const play = (action, body = {}, id = 'alice') =>
        routes['/play']({ user: { id, name: id }, body: { action, ...body } });
    return { snapshot: () => provider(), play, board: () => routes['/board']({ user: { id: 'alice' } }), provider };
}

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
    const discord = () => provider({ userId: 'alice', name: 'Alice', command: 'spotlight' });
    await play('create', { game: 'Portal', duration: '3h' });
    const [{ id }] = (await board()).games;
    await play('spotlight', { id });
    await assert.rejects(discord(), /bereits aktiv/);
    t.mock.timers.tick(60 * 60000);
    assert.equal((await board()).spotlightReadyAt, new Date(now + 90 * 60000).toISOString());
    await assert.rejects(discord(), /30 Min/);
    const management = await provider({ userId: 'alice', action: 'manage', id });
    assert.match(management.text, /Spotlight wieder verfügbar/);
    assert.equal(management.buttons.find(item => item[0] === 'spotlight')[3], true);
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
    await provider({ userId: 'alice', name: 'Alice', command: 'spotlight' });
    t.mock.timers.tick(5 * 60000);
    await play('close', { id });
    await play('create', { game: 'Minecraft' });
    const [next] = (await board()).games;
    await assert.rejects(play('spotlight', { id: next.id }), /60 Min/);
    await play('create', { game: 'Rocket League' }, 'bob');
    await provider({ userId: 'bob', name: 'Bob', command: 'spotlight' });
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
    const preview = await provider({ ...alice, command: 'spielersuche', options: { spiel: 'Portal', max: 2 } });
    assert.equal((await board()).games.length, 0);
    const confirm = { ...alice, id: preview.id, action: 'confirm' };
    await assert.rejects(provider({ ...confirm, userId: 'bob' }));
    await provider(confirm);
    await assert.rejects(provider(confirm));
    assert.equal((await board()).games.length, 1);
    await assert.rejects(provider({ ...alice, command: 'setup', options: { räume: true } }));
    await assert.rejects(provider({ ...alice, command: 'reset', options: { bestätigung: 'SPIELESUCHE' } }));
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
    assert.ok(menu.buttons.some(b => b[0] === 'close'));
    await assert.rejects(run('manage', 'bob'));
    await run('extend10');
    assert.equal(Date.parse((await board()).games[0].end), Date.parse(game.end) + 600000);
    const confirm = await run('close');
    assert.ok(confirm.buttons.some(b => b[0] === 'confirmClose'));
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
    const [game] = (await board()).games;
    assert.equal(game.subtitle, post.subtitle);
    assert.equal(game.comment, post.comment);
    assert.equal(game.vacancy, '1 Platz frei');
    assert.equal(game.players[0].avatar, avatar);
});
