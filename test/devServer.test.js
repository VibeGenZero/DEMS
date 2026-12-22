const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createTempDir, startServer, createClient } = require('./helpers');
const { PERSONAS, ROLE_ID, LOAD_USER_MAX } = require('../dev/mockGuild');
const { EVENT_ID, SERIES_EVENT_IDS, CHECKIN_CODE, RAID_SLOT_ID } = require('../dev/seedData');

let server;
let uploadDir;
let devDbPath;

before(async () => {
    const tmpDir = createTempDir('dev-server');
    uploadDir = path.join(tmpDir, 'uploads');
    devDbPath = path.join(tmpDir, 'dev.sqlite');
    server = await startServer('dev/start.js', {
        DEV_SQLITE_PATH: devDbPath,
        DEV_UPLOAD_DIR: uploadDir
    });
});

after(() => server.stop());

const personaById = (id) => PERSONAS.find(persona => persona.id === id);

async function loginAs(personaId, client = createClient(server.baseUrl)) {
    const res = await client.request(`/auth/dev-login/${personaId}`);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/#events');
    return client;
}

async function currentUser(client) {
    return (await client.request('/auth/me')).json();
}

test('the login button leads to the persona page', async () => {
    const client = createClient(server.baseUrl);

    const redirect = await client.request('/auth/discord');
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get('location'), '/auth/dev-login');

    const page = await client.request('/auth/dev-login');
    assert.equal(page.status, 200);
    const html = await page.text();
    for (const persona of PERSONAS) {
        assert.ok(html.includes(`/auth/dev-login/${persona.id}`), persona.id);
    }
});

test('the persona page takes its look from a stylesheet, as the policy allows no style element', async () => {
    const client = createClient(server.baseUrl);
    const html = await (await client.request('/auth/dev-login')).text();
    assert.doesNotMatch(html, /<style|\sstyle=/);
    assert.match(html, /<link rel="stylesheet" href="\/auth\/dev-login\.css">/);

    const css = await client.request('/auth/dev-login.css');
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type'), /text\/css/);
    assert.match(await css.text(), /\.persona\s*\{/);
});

test('the Discord callback does not reach Discord in mock mode', async () => {
    const res = await createClient(server.baseUrl).request('/auth/discord/callback?code=abc');
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/auth/dev-login');
});

test('the admin persona gets into the admin area', async () => {
    const client = await loginAs('admin');
    const me = await currentUser(client);
    assert.equal(me.id, personaById('admin').userId);
    assert.equal(me.isAdmin, true);
    assert.equal((await client.request('/api/admin/stats')).status, 200);
});

test('the member persona is refused by the admin area', async () => {
    const client = await loginAs('member');
    assert.equal((await currentUser(client)).isAdmin, false);
    assert.equal((await client.request('/api/admin/stats')).status, 403);
});

test('/auth/me exposes only the current member’s effective permissions and never promotes them', async () => {
    const client = await loginAs('member');
    assert.deepEqual((await currentUser(client)).permissions, []);

    const { db, doc, setDoc, deleteDoc } = serverStore();
    const config = doc(db, 'permissionRoles', 'config');
    await setDoc(config, { roles: [
        { name: 'Redaktion', discordRoleIds: [ROLE_ID.MEMBER], permissions: ['news.edit', 'unknown'] },
        { name: 'Webteam', discordRoleIds: [ROLE_ID.RAID_TEAM], permissions: ['news.edit', 'site.edit'] }
    ] });
    try {
        const me = await currentUser(client);
        assert.deepEqual(me.permissions, ['news.edit']);
        assert.equal(me.isAdmin, false);
        assert.doesNotMatch(JSON.stringify(me), /Webteam|Redaktion|discordRoleIds/);
        for (const path of ['/roles', '/system/settings', '/plugins']) {
            assert.equal((await client.request('/api/admin' + path)).status, 403, path);
        }
        const raider = await currentUser(await loginAs('raider'));
        assert.deepEqual(raider.permissions, ['news.edit', 'site.edit']);
    } finally {
        await deleteDoc(config);
    }
    assert.deepEqual((await currentUser(client)).permissions, []);
});

test('/auth/me keeps anonymous sessions empty and gives admins every supported permission without configuration', async () => {
    const anonymous = createClient(server.baseUrl);
    assert.equal(await currentUser(anonymous), null);
    assert.equal((await anonymous.request('/api/admin/roles')).status, 401);
    const admin = await currentUser(await loginAs('admin'));
    assert.equal(admin.isAdmin, true);
    assert.deepEqual(admin.permissions, [
        'events.manage', 'registrations.manage', 'comments.moderate', 'news.edit',
        'site.edit', 'site.design', 'games.manage', 'insights.read'
    ]);
});

test('permission roles combine grants, protect the admin area and revoke only the removed contribution', async t => {
    const url = '/api/admin/permission-roles';
    const guest = createClient(server.baseUrl);
    const member = await loginAs('member');
    const raider = await loginAs('raider');
    const admin = await loginAs('admin');
    const { db, doc, deleteDoc, getDoc } = serverStore();
    const ref = doc(db, 'permissionRoles', 'config');
    t.after(() => deleteDoc(ref));
    const roles = [
        { name: 'Redaktion', discordRoleIds: [ROLE_ID.MEMBER], permissions: ['news.edit'] },
        { name: 'Webteam', discordRoleIds: [ROLE_ID.RAID_TEAM], permissions: ['news.edit', 'site.edit'] }
    ];
    const save = (client, version, roles) => client.send('PUT', url, { version, roles });
    const created = await save(admin, 0, roles);
    assert.equal(created.status, 200);
    const data = await created.json();
    assert.equal(data.version, 1);
    assert.equal(new Set(data.roles.map(role => role.id)).size, 2);
    assert.equal(data.adminRoleId, ROLE_ID.ADMIN);
    assert.ok(data.discordRoles.some(role => role.id === ROLE_ID.RAID_TEAM));
    assert.deepEqual((await currentUser(raider)).permissions, ['news.edit', 'site.edit']);
    assert.deepEqual((await currentUser(member)).permissions, ['news.edit']);

    const stored = async () => (await getDoc(ref)).data();
    const snapshot = await stored();
    for (const [client, status] of [[guest, 401], [member, 403], [raider, 403]]) {
        assert.equal((await client.request(url)).status, status);
        assert.equal((await save(client, 1, [])).status, status);
    }
    assert.equal((await admin.request(url, { method: 'PUT' })).status, 403);
    assert.equal((await save(admin, 0, [])).status, 409);
    for (const invalid of [{ permissions: ['system.manage'] }, { discordRoleIds: [ROLE_ID.ADMIN] },
        { discordRoleIds: ['999999999999999999'] }, { name: '  ' }]) {
        assert.equal((await save(admin, 1, [{ ...roles[0], ...invalid }])).status, 400);
    }
    assert.deepEqual(await stored(), snapshot);
    const keep = [data.roles[0]];
    const concurrent = await Promise.all([save(admin, 1, keep), save(admin, 1, keep)]);
    assert.deepEqual(concurrent.map(response => response.status).sort(), [200, 409]);
    assert.deepEqual((await currentUser(raider)).permissions, ['news.edit']);
    assert.equal((await currentUser(raider)).isAdmin, false);
    const after = await (await admin.request(url)).json();
    assert.equal(after.version, 2);
    assert.deepEqual(after.roles, keep);
    const logs = (await (await admin.request('/api/admin/audit-log?limit=100')).json()).data
        .filter(row => row.action === 'UPDATE_PERMISSION_ROLES');
    assert.equal(logs.length, 2);
    assert.deepEqual(logs.find(row => row.details.version === 2).details.removed, [data.roles[1].id]);
    assert.ok(logs.every(row => row.adminId === personaById('admin').userId));
});

test('the raider persona carries the Raid-Team role', async () => {
    const me = await currentUser(await loginAs('raider'));
    assert.ok(me.roles.includes(ROLE_ID.RAID_TEAM));
    assert.equal(me.isAdmin, false);
});

test('the newbie persona is a new user on the first login only', async () => {
    const first = await loginAs('newbie');
    assert.equal((await currentUser(first)).isNewUser, true);
    assert.equal((await currentUser(first)).isNewUser, false);

    const second = await loginAs('newbie');
    assert.equal((await currentUser(second)).isNewUser, false);
});

test('a second login in the same browser replaces the persona', async () => {
    const client = await loginAs('admin');
    await loginAs('member', client);

    const me = await currentUser(client);
    assert.equal(me.id, personaById('member').userId);
    assert.equal(me.isAdmin, false);
    assert.equal((await client.request('/api/admin/stats')).status, 403);
});

test('the persona login starts a new session like the Discord login', async () => {
    const client = createClient(server.baseUrl);
    await client.request('/api/csrf-token');
    const sessionBeforeLogin = client.cookie('connect.sid');
    assert.ok(sessionBeforeLogin);

    await loginAs('member', client);
    assert.notEqual(client.cookie('connect.sid'), sessionBeforeLogin);
    assert.equal((await currentUser(client)).username, 'tom');
});

test('the server info names the Discord server and its icon without a login', async () => {
    const res = await fetch(`${server.baseUrl}/api/server-info`);
    assert.equal(res.status, 200);
    const info = await res.json();
    assert.equal(info.serverName, 'DEMS Dev Server');
    // The mock server has no icon -> the login card shows its initials
    assert.ok('iconUrl' in info);
    assert.equal(info.iconUrl, null);
});

test('requests without a session cookie store no session until the CSRF token is fetched', async () => {
    // Sessions live in the database -> pages, assets and crawlers must not create one each
    for (const url of ['/', '/css/style.css', '/irgendein/pfad', '/api/server-info', '/auth/me']) {
        const res = await fetch(server.baseUrl + url, { redirect: 'manual' });
        assert.equal(res.headers.getSetCookie().find(cookie => cookie.startsWith('connect.sid=')), undefined, url);
    }

    const tokenRes = await fetch(`${server.baseUrl}/api/csrf-token`);
    assert.ok(tokenRes.headers.getSetCookie().some(cookie => cookie.startsWith('connect.sid=')));
    assert.match((await tokenRes.json()).token, /^[0-9a-f]{64}$/);
});

test('parallel first changes after a login all pass the CSRF check', async () => {
    // Each send() fetches the token, then writes. Without a token minted by the login,
    // parallel requests each mint their own and all but the last stored one get 403.
    // Timing-dependent, hence several logins.
    for (let round = 0; round < 5; round++) {
        const raider = await loginAs('raider');
        const responses = await Promise.all([1, 2, 3].map(() => raider.send('PUT', '/api/user/settings', { acceptInvitations: true })));
        assert.deepEqual(responses.map(res => res.status), [200, 200, 200], `round ${round}`);
    }
});

test('an unknown persona is rejected', async () => {
    const client = createClient(server.baseUrl);
    assert.equal((await client.request('/auth/dev-login/nobody')).status, 404);
    assert.equal(await currentUser(client), null);
});

test('load-test accounts log in by number, each as an own plain member (load tests)', async () => {
    const first = await currentUser(await loginAs('load-1'));
    const last = await currentUser(await loginAs(`load-${LOAD_USER_MAX}`));

    assert.equal(first.id, '300000000000000001');
    assert.equal(first.displayName, 'Lasttest 1');
    assert.equal(first.isAdmin, false);
    assert.deepEqual(first.roles, [ROLE_ID.MEMBER, ROLE_ID.RAID_TEAM]);
    assert.equal(last.id, `3${String(LOAD_USER_MAX).padStart(17, '0')}`);
    assert.notEqual(first.id, last.id);
});

test('load-test account numbers outside 1..max or with leading zeros are rejected', async () => {
    for (const id of ['load-0', `load-${LOAD_USER_MAX + 1}`, 'load-01', 'load-x', 'load-']) {
        const client = createClient(server.baseUrl);
        assert.equal((await client.request(`/auth/dev-login/${id}`)).status, 404, id);
        assert.equal(await currentUser(client), null, id);
    }
});

test('the persona page does not list the load-test accounts', async () => {
    const html = await (await createClient(server.baseUrl).request('/auth/dev-login')).text();
    assert.ok(!html.includes('/auth/dev-login/load-'));
});

test('load-test accounts register like members, also for the role-only raid', async () => {
    const tester = await loginAs('load-17');
    const open = await tester.send('POST', `/api/events/${EVENT_ID.OPEN}/register`, {});
    assert.equal(open.status, 200, await open.clone().text());
    const raid = await tester.send('POST', `/api/events/${EVENT_ID.ROLE}/register`, { slotId: RAID_SLOT_ID.DPS });
    assert.equal(raid.status, 200, await raid.clone().text());

    // Later tests count the places of the seed events
    for (const id of [EVENT_ID.OPEN, EVENT_ID.ROLE]) {
        assert.equal((await tester.send('DELETE', `/api/events/${id}/register`)).status, 200, id);
    }
});

test('the content security policy allows only own scripts, styles and fonts, no eval and nothing inline', async () => {
    const res = await createClient(server.baseUrl).request('/');
    assert.equal(res.status, 200);
    const directives = Object.fromEntries(res.headers.get('content-security-policy').split(';')
        .map(part => part.trim().split(/\s+/))
        .map(([name, ...sources]) => [name, sources.join(' ')]));

    assert.equal(directives['script-src'], "'self'");
    assert.equal(directives['script-src-attr'], "'none'");
    assert.equal(directives['style-src'], "'self'");
    assert.equal(directives['style-src-attr'], "'none'");
    assert.equal(directives['font-src'], "'self'");
    assert.ok(!directives['connect-src'].includes('cdn.jsdelivr.net'), directives['connect-src']);
});

test('seeded events are served', async () => {
    const member = await loginAs('member');
    const res = await member.request('/api/events');
    assert.equal(res.status, 200);
    const { data } = await res.json();
    assert.ok(data.some(event => event.id === EVENT_ID.OPEN));
    assert.ok(!data.some(event => event.id === EVENT_ID.DRAFT));
});

test('the dummy banners are served in mock mode', async () => {
    const member = await loginAs('member');
    const event = await (await member.request(`/api/events/${EVENT_ID.ROLE}`)).json();
    const { pathname } = new URL(event.bannerUrl);
    assert.equal(pathname, '/dev-banners/raid.svg');
    const res = await createClient(server.baseUrl).request(pathname);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^image\/svg\+xml/);
});

test('the routes read the mock Discord server', async () => {
    const admin = await loginAs('admin');
    const roles = await (await admin.request('/api/admin/roles')).json();
    assert.ok(roles.some(role => role.name === 'Raid-Team'));
    const channels = await (await admin.request('/api/admin/channels')).json();
    assert.ok(channels.some(channel => channel.name === 'mod-intern'));
    assert.equal((await (await admin.request('/api/admin/bot/status')).json()).online, true);

    const member = await loginAs('member');
    const options = await (await member.request('/api/events/form-options')).json();
    assert.ok(options.roles.some(role => role.name === 'Raid-Team'));
    assert.ok(!options.roles.some(role => role.name === 'DEMS Bot'));
    assert.ok(!options.channels.some(channel => channel.name === 'mod-intern'));
});

test('community posts require news.edit, isolate drafts, confirm by version and hide withdrawn interactions', async t => {
    const base = '/api/community';
    const editor = base + '/editor';
    const guest = createClient(server.baseUrl);
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const raider = await loginAs('raider');
    const { db, doc, getDoc, getDocs, setDoc, deleteDoc, collection } = serverStore();
    const permissions = doc(db, 'permissionRoles', 'config');
    const grant = async keys => setDoc(permissions, { roles: [{ discordRoleIds: [ROLE_ID.RAID_TEAM], permissions: keys }] });
    const newsBefore = await (await guest.request('/api/updates')).json();
    const title = 'Spielabend in zwei Wochen';
    const draft = { title, markdown: 'Intern', category: 'Spielabend', scope: 'roles', roleIds: [ROLE_ID.MEMBER],
        status: 'draft', requiresConfirmation: true };
    const all = async () => (await getDocs(collection(db, 'communityPosts'))).size;
    const before = await all();
    t.after(() => deleteDoc(permissions));
    for (const [client, status] of [[guest, 401], [member, 403]]) {
        assert.equal((await client.request(editor)).status, status);
        assert.equal((await client.send('POST', editor, draft)).status, status);
    }
    assert.equal((await guest.request(base)).status, 401);
    assert.equal((await admin.send('POST', editor, { ...draft, scope: 'unknown' })).status, 400);
    assert.equal(await all(), before);
    await grant(['news.edit']);
    const created = await raider.send('POST', editor, draft);
    assert.equal(created.status, 201);
    const first = await created.json();
    const { id } = first;
    const uri = base + '/' + id;
    const ref = doc(db, 'communityPosts', id);
    t.after(async () => {
        for (const name of ['communityReactions', 'communityConfirmations', 'communityComments']) {
            for (const row of (await getDocs(collection(db, name))).docs) {
                if (row.data().postId === id) await deleteDoc(row.ref);
            }
        }
        await deleteDoc(ref);
    });
    const get = async (client, path) => (await client.request(path)).json();
    assert.equal((await member.request(uri)).status, 404);
    assert.equal((await guest.request(uri)).status, 401);
    assert.equal((await get(member, base)).items.length, before);
    assert.equal((await get(admin, editor)).posts.find(post => post.id === id).version, 1);
    const change = (client, version, fields = {}) => client.send('PUT', editor + '/' + id, { ...draft, status: 'published', version, ...fields });
    const concurrent = await Promise.all([change(admin, 1), change(raider, 1)]);
    assert.deepEqual(concurrent.map(res => res.status).sort(), [200, 409]);
    const snapshot = (await getDoc(ref)).data();
    const visible = await get(member, uri);
    assert.equal(visible.confirmed, false);
    assert.equal(visible.version, 2);
    assert.equal(visible.markdown, 'Intern');
    assert.equal((await get(member, base + '?category=Anderes')).items.length, 0);
    assert.doesNotMatch(JSON.stringify(visible), /createdBy|updatedBy|roleIds|confirmationCount/);
    const confirm = () => member.send('POST', uri + '/confirm', { version: 2 });
    assert.deepEqual((await Promise.all([confirm(), confirm()])).map(res => res.status), [200, 200]);
    assert.equal((await get(member, uri)).confirmed, true);
    assert.equal((await get(raider, editor)).posts.find(post => post.id === id).confirmationCount, 1);
    const react = active => member.send('PUT', uri + '/reactions/like', { version: 2, active });
    await react(true);
    await react(true);
    assert.equal((await get(raider, uri)).reactions.like.count, 1);
    assert.equal((await get(member, uri)).reactions.like.mine, true);
    await react(false);
    assert.equal((await get(raider, uri)).reactions.like.count, 0);
    assert.equal((await member.send('POST', uri + '/comments', { version: 2, text: 'Bin dabei!' })).status, 201);
    const comments = (await get(raider, uri)).comments;
    assert.equal(comments[0].text, 'Bin dabei!');
    const comment = uri + '/comments/' + comments[0].id;
    assert.equal((await raider.send('DELETE', comment, {})).status, 403);
    assert.deepEqual((await get(raider, uri)).comments, comments);
    await grant(['comments.moderate']);
    assert.equal((await raider.send('DELETE', comment, {})).status, 200);
    assert.deepEqual((await get(member, uri)).comments, []);
    assert.equal((await change(raider, 2)).status, 403);
    assert.equal((await change(admin, 1)).status, 409);
    assert.deepEqual((await getDoc(ref)).data(), snapshot);
    assert.equal((await change(admin, 2, { roleIds: [ROLE_ID.RAID_TEAM] })).status, 200);
    assert.equal((await member.request(uri)).status, 404);
    assert.ok(!(await get(member, base)).items.some(item => item.id === id));
    assert.equal((await confirm()).status, 404);
    assert.equal((await react(true)).status, 404);
    assert.equal((await member.send('POST', uri + '/comments', { version: 3, text: 'Verboten' })).status, 404);
    await change(admin, 3);
    assert.equal((await get(member, uri)).confirmed, false);
    assert.equal((await confirm()).status, 409);
    assert.equal((await admin.send('POST', editor + '/' + id + '/withdraw', { version: 4 })).status, 200);
    assert.equal((await member.request(uri)).status, 404);
    assert.equal((await react(true)).status, 404);
    assert.deepEqual(await get(guest, '/api/updates'), newsBefore);
});

async function connectionMembers(t) {
    const { db, doc, setDoc, deleteDoc, collection, getDocs } = serverStore();
    const settings = doc(db, 'directorySettings', 'config');
    await setDoc(settings, { enabled: true });
    t.after(() => deleteDoc(settings));
    const persons = {};
    for (const name of ['member', 'raider', 'admin']) {
        const client = await loginAs(name);
        const id = personaById(name).userId;
        const body = { directory: true, acceptContacts: true, playTimes: 'Geheime Abendrunde', visibility: { playTimes: 'contacts' } };
        const response = await client.send('PUT', '/api/user/profile', body);
        assert.equal(response.status, 200);
        const { publicId } = await response.json();
        persons[name] = { client, id, publicId };
        t.after(() => deleteDoc(doc(db, 'memberProfiles', id)));
    }
    t.after(async () => {
        for (const name of ['communityContacts', 'communityGroups', 'communityGroupEvents', 'notifications']) {
            const rows = await getDocs(collection(db, name));
            for (const row of rows.docs) {
                if (name !== 'notifications' || row.data().type === 'community') await deleteDoc(row.ref);
            }
        }
    });
    return persons;
}

test('private contacts require mutual consent, serialize concurrent requests and lose access on removal', async t => {
    const { member, raider, admin } = await connectionMembers(t);
    const guest = createClient(server.baseUrl);
    const url = '/api/user/contacts';
    const connect = (sender, target) => sender.client.send('POST', url, { publicId: target.publicId });
    const details = async () => (await member.client.request('/api/user/directory/' + raider.publicId)).json();
    const relationships = async person => (await person.client.request(url)).json();
    assert.equal((await guest.request(url)).status, 401);
    assert.equal((await guest.send('POST', url, { publicId: member.publicId })).status, 401);
    assert.equal((await connect(member, member)).status, 400);
    assert.equal((await details()).playTimes, undefined);
    const both = await Promise.all([connect(member, raider), connect(member, raider)]);
    assert.deepEqual(both.map(response => response.status).sort(), [201, 409]);
    const links = await relationships(raider);
    assert.equal(links.length, 1);
    assert.equal(links[0].state, 'incoming');
    const change = (person, action) => person.client.send('PUT', url + '/' + links[0].id, { action });
    assert.equal((await change(admin, 'accept')).status, 404);
    assert.equal((await change(member, 'accept')).status, 403);
    assert.deepEqual(await relationships(raider), links);
    assert.deepEqual(await relationships(admin), []);
    assert.equal((await change(raider, 'accept')).status, 200);
    assert.equal((await details()).playTimes, 'Geheime Abendrunde');
    assert.equal((await relationships(member))[0].state, 'confirmed');
    assert.equal((await change(member, 'remove')).status, 200);
    assert.equal((await details()).playTimes, undefined);
    assert.deepEqual(await relationships(raider), []);
    assert.equal((await connect(member, raider)).status, 429);
    const pending = await (await connect(member, admin)).json();
    assert.equal((await admin.client.send('PUT', url + '/' + pending.id, { action: 'accept' })).status, 200);
    assert.equal((await admin.client.send('PUT', '/api/user/profile', { acceptContacts: false })).status, 200);
    assert.deepEqual(await relationships(member), []);
    const adminView = await (await member.client.request('/api/user/directory/' + admin.publicId)).json();
    assert.equal(adminView.playTimes, undefined);
    assert.equal((await connect(member, admin)).status, 404);
});

test('groups serialize invitations and handover, preserve individual registration and never confer admin rights', async t => {
    const { member, raider, admin } = await connectionMembers(t);
    const guest = createClient(server.baseUrl);
    const url = '/api/user/groups';
    const group = { name: 'Rote Füchse', description: 'Interne Beschreibung', bannerId: '' };
    const { db, doc, setDoc, getDocs, deleteDoc, collection } = serverStore();
    const eventId = 'individual-invite';
    const event = doc(db, 'events', eventId);
    t.after(() => deleteDoc(event));
    const registrations = async () => (await getDocs(collection(db, 'registrations'))).docs.filter(row => row.data().eventId === eventId);
    assert.equal((await guest.request(url)).status, 401);
    assert.equal((await guest.send('POST', url, group)).status, 401);
    const create = await member.client.send('POST', url, group);
    assert.equal(create.status, 201);
    const { id } = await create.json();
    const path = url + '/' + id;
    const get = async person => (await person.client.request(path)).json();
    const act = (person, action, input = {}) => person.client.send('POST', path + '/membership', { action, ...input });
    const invite = () => act(member, 'invite', { publicId: raider.publicId });
    assert.equal((await invite()).status, 403);
    const request = await (await member.client.send('POST', '/api/user/contacts', { publicId: raider.publicId })).json();
    assert.equal((await raider.client.send('PUT', '/api/user/contacts/' + request.id, { action: 'accept' })).status, 200);
    assert.equal((await invite()).status, 200);
    assert.equal((await invite()).status, 409);
    assert.equal((await admin.client.request(path)).status, 404);
    assert.equal((await act(admin, 'accept')).status, 404);
    assert.equal((await raider.client.request(path)).status, 404);
    const pending = await (await raider.client.request(url)).json();
    assert.equal(pending.invites.length, 1);
    assert.doesNotMatch(JSON.stringify(pending), /Interne Beschreibung|userId/);
    const answers = await Promise.all([act(raider, 'accept'), act(raider, 'accept')]);
    assert.deepEqual(answers.map(res => res.status).sort(), [200, 409]);
    const saved = await get(member);
    assert.equal(saved.members.length, 2);
    assert.equal((await get(raider)).description, group.description);
    assert.equal((await act(member, 'leave')).status, 409);
    assert.equal((await raider.client.send('PUT', path, { ...group, name: 'Nein' })).status, 403);
    assert.equal((await admin.client.send('PUT', path, group)).status, 404);
    assert.deepEqual(await get(member), saved);
    const info = { title: 'Rollenrunde', startDate: new Date(Date.now() + 86400000).toISOString(),
        status: 'active', accessMode: 'role-required', requiredRoles: [ROLE_ID.ADMIN] };
    const ask = () => member.client.send('POST', path + '/events', { eventId });
    await setDoc(event, info);
    assert.equal((await ask()).status, 400);
    const allowed = { ...info, accessMode: 'open', requiredRoles: [] };
    await setDoc(event, { ...allowed, registrationDeadline: new Date(0).toISOString() });
    assert.equal((await ask()).status, 400);
    await setDoc(event, { ...allowed, requirements: { allRoles: [ROLE_ID.ADMIN] } });
    assert.ok(!(await get(member)).eventOptions.some(option => option.id === eventId));
    assert.equal((await ask()).status, 400);
    await setDoc(event, { ...allowed, requirements: { attended: ['missing-event'] } });
    assert.equal((await ask()).status, 400);
    await setDoc(event, allowed);
    assert.equal((await ask()).status, 200);
    assert.equal((await ask()).status, 409);
    assert.deepEqual(await registrations(), []);
    assert.deepEqual((await get(raider)).events.map(item => item.id), [eventId]);
    await setDoc(event, { ...allowed, requirements: { anyRoles: [ROLE_ID.ADMIN] } });
    assert.deepEqual((await get(raider)).events, []);
    await setDoc(event, info);
    assert.deepEqual((await get(raider)).events, []);
    const leader = saved.members.find(item => !item.leader);
    assert.equal((await act(member, 'transfer', { memberId: leader.id })).status, 200);
    assert.equal((await act(member, 'leave')).status, 200);
    assert.equal((await member.client.request(path)).status, 404);
    assert.equal((await raider.client.request('/api/admin/stats')).status, 403);
    assert.equal((await act(raider, 'dissolve')).status, 200);
    assert.equal((await raider.client.request(path)).status, 404);
});

test('member directory requires consent and only matches visible interests and shared registrations', async t => {
    const url = '/api/user/directory';
    const switchUrl = '/api/admin/directory';
    const admin = await loginAs('admin');
    const raider = await loginAs('raider');
    const member = await loginAs('member');
    const guest = createClient(server.baseUrl);
    const uid = personaById('member').userId;
    const rid = personaById('raider').userId;
    const { db, doc, setDoc, getDoc, deleteDoc } = serverStore();
    const eventId = 'common-calendar';
    const event = doc(db, 'events', eventId);
    const settings = doc(db, 'directorySettings', 'config');
    const a = doc(db, 'registrations', 'common-a');
    const b = doc(db, 'registrations', 'common-b');
    const me = doc(db, 'memberProfiles', uid);
    const other = doc(db, 'memberProfiles', rid);
    for (const ref of [event, settings, a, b, me, other]) t.after(() => deleteDoc(ref));
    assert.equal((await guest.request(url)).status, 401);
    for (const [client, status] of [[guest, 401], [member, 403]]) {
        assert.equal((await client.send('PUT', switchUrl, { enabled: true })).status, status);
    }
    assert.equal((await admin.send('PUT', switchUrl, { enabled: 'yes' })).status, 400);
    assert.equal((await getDoc(settings)).exists(), false);
    const opt = (client, body) => client.send('PUT', '/api/user/profile', body);
    assert.equal((await opt(member, { directory: true })).status, 403);
    assert.equal((await getDoc(me)).exists(), false);
    assert.equal((await admin.send('PUT', switchUrl, { enabled: true })).status, 200);
    const list = async query => (await (await admin.request(url + query)).json()).members;
    assert.deepEqual(await list(''), []);
    assert.equal((await admin.request(url + '/' + uid)).status, 404);
    const data = await (await opt(member, { directory: true, interests: ['Taktik'], games: ['Secret'],
        platforms: ['PC'], visibility: { interests: 'members', platforms: 'members', commonEvents: 'members' } })).json();
    assert.equal((await list('?q=secret')).length, 0);
    assert.equal((await list('?interest=taktik&platform=xbox')).length, 0);
    const result = await list('?interest=taktik&platform=pc');
    assert.equal(result.length, 1);
    assert.equal(result[0].publicId, data.publicId);
    assert.doesNotMatch(JSON.stringify(result), /secret|noShows|username|userId|stats/i);
    const direct = url + '/' + data.publicId;
    const details = async () => (await raider.request(direct)).json();
    const shared = async () => ((await details()).commonEvents || []).map(event => event.id);
    await setDoc(event, { title: 'Gemeinsam', status: 'active', startDate: new Date().toISOString(), checkinCode: 'hidden' });
    await setDoc(a, { eventId, userId: uid, status: 'accepted' });
    await setDoc(b, { eventId, userId: rid, status: 'accepted' });
    assert.deepEqual(await shared(), []);
    assert.equal((await opt(raider, { directory: true, visibility: { commonEvents: 'members' } })).status, 200);
    assert.ok((await shared()).includes(eventId));
    assert.doesNotMatch(JSON.stringify(await details()), /checkinCode|noShows|private/i);
    await setDoc(a, { eventId, userId: uid, status: 'accepted', visibility: 'private' });
    assert.ok(!(await shared()).includes(eventId));
    await setDoc(a, { eventId, userId: uid, status: 'accepted' });
    const active = { title: 'Gemeinsam', status: 'active', startDate: new Date().toISOString() };
    for (const restriction of [
        { accessMode: 'role-required', requiredRoles: [ROLE_ID.RAID_TEAM] },
        { requirements: { allRoles: [ROLE_ID.ADMIN] } },
        { requirements: { attended: ['missing-event'] } },
        { isPrivate: true }
    ]) {
        await setDoc(event, { ...active, ...restriction });
        assert.ok(!(await shared()).includes(eventId));
    }
    await setDoc(event, { ...active, requirements: { anyRoles: [ROLE_ID.MEMBER] } });
    assert.ok((await shared()).includes(eventId));
    await setDoc(event, { title: 'Entwurf', status: 'draft' });
    assert.ok(!(await shared()).includes(eventId));
    await admin.send('PUT', switchUrl, { enabled: false });
    assert.equal((await admin.request(direct)).status, 404);
    assert.deepEqual(await list(''), []);
    await opt(member, { directory: false });
    await admin.send('PUT', switchUrl, { enabled: true });
    assert.equal((await admin.request(direct)).status, 404);
    assert.deepEqual(await list('?q=taktik'), []);
    const fresh = await (await opt(member, { directory: true })).json();
    assert.notEqual(fresh.publicId, data.publicId);
});

test('community profiles expose only consented fields and preserve independent account preferences', async t => {
    const url = '/api/user/profile';
    const member = await loginAs('member');
    const admin = await loginAs('admin');
    const guest = createClient(server.baseUrl);
    const id = personaById('member').userId;
    const { db, doc, setDoc, getDoc, deleteDoc } = serverStore();
    const profile = doc(db, 'memberProfiles', id);
    const settings = doc(db, 'directorySettings', 'config');
    const feed = doc(db, 'calendarFeeds', id);
    const tags = doc(db, 'plugin:spielesuche:profiles', id);
    const bannerId = 'c0c4d6ce-f26b-48ca-9953-34891fef6748';
    const banner = doc(db, 'siteMedia', bannerId);
    const refs = [profile, settings, feed, tags, banner, doc(db, 'users', id)];
    for (const ref of refs) {
        const old = await getDoc(ref);
        t.after(() => old.exists() ? setDoc(ref, old.data()) : deleteDoc(ref));
    }
    await setDoc(settings, { enabled: true });
    await setDoc(feed, { userId: id, token: 'private-calendar', createdAt: new Date().toISOString() });
    await member.send('PUT', '/api/user/settings', { notifications: { changes: false } });
    await setDoc(tags, { userId: id, tags: 'private-game-id', showTags: false });
    await setDoc(banner, { kind: 'banner', visibility: 'private', alt: 'Privat', ownerId: id });
    const options = { description: 'Abends online', interests: ['Taktik', ' Taktik '], games: ['Geheim'],
        playTimes: 'ab 20 Uhr', directory: true, badgeIds: ['newcomer'],
        visibility: { description: 'members', interests: 'members', badges: 'members', gamertags: 'members' } };
    const res = await member.send('PUT', url, options);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.visibility.games, 'private');
    assert.deepEqual(data.interests, ['Taktik']);
    const direct = '/api/user/directory/' + data.publicId;
    for (const path of [direct, url + '/banners']) assert.equal((await guest.request(path)).status, 401);
    assert.equal((await guest.send('PUT', url, options)).status, 401);
    assert.equal((await member.request(url, { method: 'PUT' })).status, 403);
    assert.equal((await admin.send('PUT', url, { ...options, userId: id })).status, 400);
    const locked = (await getDoc(profile)).data();
    for (const invalid of [{ badgeIds: ['legend'] }, { bannerId }, { visibility: { games: 'public' } },
        { games: [''] }, { description: 'x'.repeat(601) }, { gamertags: 'forged' }]) {
        assert.equal((await member.send('PUT', url, invalid)).status, 400);
    }
    assert.deepEqual((await getDoc(profile)).data(), locked);
    assert.ok(!(await (await member.request(url + '/banners')).json()).some(item => item.id === bannerId));
    const read = async () => {
        const response = await admin.request(direct);
        assert.equal(response.status, 200);
        assert.match(response.headers.get('cache-control'), /no-store/);
        return response.json();
    };
    const shared = await read();
    assert.equal(shared.description, options.description);
    assert.deepEqual(shared.badges.map(badge => badge.name), ['Newcomer']);
    assert.doesNotMatch(JSON.stringify(shared), /private-|Geheim|ab 20|stats|checkedIn|history|username|visibility|userId|progress|unlocked/);
    await setDoc(tags, { userId: id, tags: 'shared-game-id', showTags: true });
    assert.equal((await read()).gamertags, 'shared-game-id');
    await setDoc(banner, { kind: 'banner', visibility: 'public', alt: 'Sterne', ownerId: id });
    assert.ok((await (await member.request(url + '/banners')).json()).some(item => item.id === bannerId && !item.ownerId));
    const changes = { bannerId, description: 'Auszeit', visibility: { description: 'private', banner: 'members', gamertags: 'private' } };
    const preview = await (await member.send('POST', url + '/preview', changes)).json();
    assert.deepEqual(preview.banner, { id: bannerId, alt: 'Sterne' });
    assert.equal(preview.description, undefined);
    assert.deepEqual((await getDoc(profile)).data(), locked);
    assert.equal((await member.send('PUT', url, changes)).status, 200);
    assert.deepEqual(await read(), preview);
    assert.equal((await getDoc(feed)).data().token, 'private-calendar');
    assert.equal((await (await member.request('/api/user/settings')).json()).notifications.changes, false);
    const own = await (await member.request(url)).json();
    assert.equal(own.community.description, 'Auszeit');
    assert.equal(own.stats.total > 0, true);
    assert.equal((await member.send('PUT', url, { directory: false })).status, 200);
    assert.equal((await admin.request(direct)).status, 404);
});

// The profile tests read the seed as it is, so they run before the tests below register, check in and duplicate
test('the profile lists upcoming events by start and the history newest first', async () => {
    await server.waitForOutput('Archived 1 ended event(s)');
    const res = await (await loginAs('member')).request('/api/user/profile');
    assert.equal(res.status, 200);
    const profile = await res.json();
    assert.equal('registrations' in profile, false);

    assert.deepEqual(profile.upcoming.map(entry => [entry.event.id, entry.status]), [
        [EVENT_ID.RUNNING, 'accepted'],
        [EVENT_ID.FULL, 'waitlisted'],
        [EVENT_ID.FORM, 'pending'],
        [EVENT_ID.BIG_FORM, 'rejected']
    ]);
    // Tom can still check in to the running event; the full event offers no check-in
    assert.deepEqual([profile.upcoming[0].checkedIn, profile.upcoming[0].event.checkinEnabled], [false, true]);
    assert.equal(profile.upcoming[1].event.checkinEnabled, false);

    assert.deepEqual(profile.history.map(entry => [entry.event.id, entry.event.status, entry.checkedIn]), [
        [EVENT_ID.PAST, 'archived', true],
        [EVENT_ID.CANCELLED, 'cancelled', false],
        [EVENT_ID.ARCHIVED, 'archived', false]
    ]);
});

test('a profile entry carries only what the page shows', async () => {
    await server.waitForOutput('Archived 1 ended event(s)');
    const profile = await (await (await loginAs('raider')).request('/api/user/profile')).json();
    const entries = [...profile.upcoming, ...profile.history];
    assert.equal(entries.length, profile.stats.total);
    for (const entry of entries) {
        assert.deepEqual(Object.keys(entry).sort(), ['asGuest', 'checkedIn', 'createdAt', 'event', 'id', 'offerExpiresAt', 'slot', 'status', 'waitlistPosition']);
        assert.deepEqual(Object.keys(entry.event).sort(), ['category', 'checkinEnabled', 'endDate', 'id', 'location', 'startDate', 'status', 'title']);
    }
    assert.equal(profile.upcoming.find(entry => entry.event.id === EVENT_ID.OPEN).event.location, 'Lobby');
    // Both dates of the series are listed, each with its own start
    const series = profile.upcoming.filter(entry => SERIES_EVENT_IDS.includes(entry.event.id));
    assert.equal(series.length, 2);
    assert.notEqual(series[0].event.startDate, series[1].event.startDate);
});

test('the profile tells the slot of a registration, a new member sees only their guest place', async () => {
    const admin = await (await (await loginAs('admin')).request('/api/user/profile')).json();
    const raid = admin.upcoming.find(entry => entry.event.id === EVENT_ID.ROLE);
    assert.deepEqual([raid.slot.name, raid.slot.wish], ['Schaden', false]);
    assert.notEqual(raid.slot.emoji, '');

    const newbie = await (await (await loginAs('newbie')).request('/api/user/profile')).json();
    // Neo has no registration of their own; the guest place on Chiara's request is listed, marked as guest (#110)
    assert.deepEqual([newbie.history, newbie.stats.total, newbie.stats.accepted], [[], 0, 0]);
    assert.deepEqual(newbie.upcoming.map(entry => [entry.event.id, entry.status, entry.asGuest]), [[EVENT_ID.BIG_FORM, 'pending', true]]);
});

test('dashboard settings follow a member across sessions and leave all other preferences alone', async () => {
    const url = '/api/user/dashboard/settings';
    const guest = createClient(server.baseUrl);
    assert.equal((await guest.request(url)).status, 401);
    assert.equal((await guest.send('PUT', url, { startPage: 'home' })).status, 401);
    const member = await loginAs('member');
    const admin = await loginAs('admin');
    const initial = await (await member.request(url)).json();
    assert.equal(initial.startPage, 'events');
    assert.deepEqual(initial.widgetOrder.slice(0, 4), ['next', 'tasks', 'week', 'badges']);
    assert.deepEqual(initial.hiddenWidgets, []);
    const account = await (await member.request('/api/user/settings')).json();
    const proposal = { startPage: 'home', widgetOrder: ['week', 'week', 'tasks'], hiddenWidgets: ['badges', 'badges'] };
    const saved = await member.send('PUT', url, proposal);
    assert.equal(saved.status, 200);
    const settings = await saved.json();
    assert.deepEqual(settings.widgetOrder, ['week', 'tasks', ...initial.widgetOrder.filter(id => id !== 'week' && id !== 'tasks')]);
    assert.deepEqual(settings.hiddenWidgets, ['badges']);
    const second = await loginAs('member');
    assert.deepEqual(await (await second.request(url)).json(), settings);
    const me = await currentUser(second);
    assert.equal(me.startPage, 'home');
    assert.deepEqual(me.widgetOrder, settings.widgetOrder);
    assert.deepEqual(me.hiddenWidgets, settings.hiddenWidgets);
    assert.deepEqual(await (await admin.request(url)).json(), initial);
    assert.equal((await admin.send('PUT', url, { startPage: 'events' })).status, 200);
    for (const body of [{ startPage: 'https://example.net' }, { widgetOrder: 'week' }, { hiddenWidgets: ['<html>'] },
        { userId: personaById('admin').userId, startPage: 'events' }, { acceptInvitations: false }]) {
        assert.equal((await member.send('PUT', url, body)).status, 400);
        assert.deepEqual(await (await member.request(url)).json(), settings);
    }
    assert.deepEqual(await (await member.request('/api/user/settings')).json(), account);
    assert.deepEqual(await (await member.send('PUT', url, { reset: true })).json(), initial);
});

test('the dashboard uses only the signed-in member’s places, even for admins, and cannot be changed', async () => {
    const url = '/api/user/dashboard';
    assert.equal((await createClient(server.baseUrl).request(url)).status, 401);
    for (const [persona, eventId, other] of [
        ['member', EVENT_ID.RUNNING, 'admin'],
        ['admin', EVENT_ID.ROLE, 'member']
    ]) {
        const client = await loginAs(persona);
        const res = await client.request(url + '?userId=' + personaById(other).userId);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('cache-control'), 'private, no-store');
        const dashboard = await res.json();
        assert.equal(dashboard.nextEvent.id, eventId);
        assert.deepEqual(dashboard.week, [dashboard.nextEvent]);
        assert.deepEqual(dashboard.tasks, []);
        assert.deepEqual(Object.keys(dashboard.nextEvent).sort(), ['endDate', 'id', 'startDate', 'title', 'type']);

        assert.equal((await client.send('PUT', url, { week: [] })).status, 404);
        assert.deepEqual(await (await client.request(url)).json(), dashboard);
    }
});

test('empty dashboard sections stay separate from the open games widget and restrict polls to eligible members', async () => {
    const url = '/api/user/dashboard';
    const empty = await (await loginAs('newbie')).request(url);
    assert.equal(empty.status, 200);
    const { extensions, ...core } = await empty.json();
    assert.deepEqual(core, { nextEvent: null, week: [], tasks: [] });
    const games = extensions.items.find(row => row.key === 'plugin:spielesuche:rounds');
    assert.equal(games.page, 'open');
    assert.ok(games.items.some(label => label.includes('Minecraft')));
    assert.equal(extensions.items.some(row => row.key === 'plugin:spielesuche:squad'), false);
    const raider = await loginAs('raider');
    const { tasks } = await (await raider.request(url)).json();
    assert.deepEqual(tasks.map(task => [task.id, task.type]), [[POLL_ID.OPEN, 'poll']]);
});

test('announcing an event is logged instead of sent to Discord', async () => {
    const admin = await loginAs('admin');
    const res = await admin.send('POST', `/api/admin/events/${EVENT_ID.OPEN}/announce`, { text: 'Heute Abend geht es los!' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).success, true);
    await server.waitForOutput('Heute Abend geht es los!');
    assert.ok(server.output().includes('[MOCK-DISCORD]'));
});

test('announcing stores the message for live updates', async () => {
    const admin = await loginAs('admin');
    const res = await admin.send('POST', `/api/admin/events/${EVENT_ID.OPEN}/announce`, { text: 'Live!' });
    assert.equal(res.status, 200);

    const events = await (await admin.request('/api/admin/all-events')).json();
    const announcements = events.find(event => event.id === EVENT_ID.OPEN).announcements;
    assert.ok(announcements.length >= 1);
    assert.match(announcements[announcements.length - 1].messageId, /^\d+$/);
});

test('starting a draft event works on SQLite', async () => {
    const admin = await loginAs('admin');
    const res = await admin.send('POST', `/api/admin/events/${EVENT_ID.DRAFT}/start`);
    assert.equal(res.status, 200);

    const events = await (await admin.request('/api/admin/all-events')).json();
    assert.equal(events.find(event => event.id === EVENT_ID.DRAFT).status, 'active');
});

test('the member persona can check in to the running event', async () => {
    const member = await loginAs('member');
    const wrong = await member.send('POST', `/api/events/${EVENT_ID.RUNNING}/checkin`, { code: '000000' });
    assert.equal(wrong.status, 400);

    const right = await member.send('POST', `/api/events/${EVENT_ID.RUNNING}/checkin`, { code: CHECKIN_CODE });
    assert.equal(right.status, 200);
    assert.equal((await right.json()).success, true);
});

test('the code check-in keeps its answers (B-07 shares its rules with Discord)', async () => {
    const newbie = await loginAs('newbie');
    const wrong = await newbie.send('POST', `/api/events/${EVENT_ID.RUNNING}/checkin`, { code: '000000' });
    assert.deepEqual([wrong.status, (await wrong.json()).error], [400, 'Ungültiger Check-in Code.']);

    const unregistered = await newbie.send('POST', `/api/events/${EVENT_ID.RUNNING}/checkin`, { code: CHECKIN_CODE });
    assert.deepEqual([unregistered.status, (await unregistered.json()).error], [400, 'Keine akzeptierte Anmeldung gefunden.']);

    const noCheckin = await newbie.send('POST', `/api/events/${EVENT_ID.FULL}/checkin`, { code: CHECKIN_CODE });
    assert.equal(noCheckin.status, 400);

    // Lena is checked in by the seed data: a repeat says so and keeps the message
    const raider = await loginAs('raider');
    const again = await raider.send('POST', `/api/events/${EVENT_ID.RUNNING}/checkin`, { code: CHECKIN_CODE });
    const body = await again.json();
    assert.equal(again.status, 200);
    assert.deepEqual([body.success, body.alreadyCheckedIn, body.checkinMessage], [true, true, 'Schön, dass du da bist! Viel Spaß beim Marathon.']);
});

test('no event answer outside the admin area contains a check-in code', async () => {
    const admin = await loginAs('admin');
    assert.equal((await admin.send('POST', `/api/admin/events/${SERIES_EVENT_IDS[0]}/generate-checkin`)).status, 200);
    const member = await loginAs('member');
    const { seriesId } = await (await member.request(`/api/events/${SERIES_EVENT_IDS[0]}`)).json();

    const answers = {
        list: '/api/events',
        series: `/api/events/series/${seriesId}`,
        single: `/api/events/${EVENT_ID.RUNNING}`,
        registrations: '/api/user/registrations',
        profile: '/api/user/profile'
    };
    for (const [name, url] of Object.entries(answers)) {
        const res = await member.request(url);
        assert.equal(res.status, 200, name);
        const body = await res.text();
        assert.match(body, new RegExp(`"id":"(${EVENT_ID.RUNNING}|${SERIES_EVENT_IDS[0]})"`), `${name} lists an event with a code`);
        assert.doesNotMatch(body, /checkinCode/, name);
    }
});

test('a guest sees only status, id and their own check-in of the registration that invited them', async () => {
    const newbie = await loginAs('newbie');
    const res = await newbie.request(`/api/events/${EVENT_ID.BIG_FORM}/my-registration`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { registered: true, asGuest: true, id: 'dev-reg-bigform-chiara', status: 'pending', checkedIn: false, checkedInAt: null });
});

test('the overview gets only events that are not over, each with the own status', async () => {
    const upcomingFor = async (personaId) => {
        const res = await (await loginAs(personaId)).request('/api/events?upcoming=1&limit=100');
        assert.equal(res.status, 200);
        return (await res.json()).data;
    };
    const statusById = (events) => Object.fromEntries(events.map(event => [event.id, event.myStatus]));

    const raiderEvents = await upcomingFor('raider');
    const raider = statusById(raiderEvents);
    assert.ok(!(EVENT_ID.PAST in raider), 'the past event is left out');
    assert.equal(raider[EVENT_ID.RUNNING], 'accepted', 'the running event stays');
    assert.equal(raider[EVENT_ID.OPEN], 'accepted');
    assert.equal(raider[EVENT_ID.ROLE], null);
    assert.equal(raider[SERIES_EVENT_IDS[0]], 'accepted', 'a series carries the status of its next date');
    const series = raiderEvents.find(event => event.id === SERIES_EVENT_IDS[0]);
    assert.deepEqual(series.seriesDates.map(date => date.id), SERIES_EVENT_IDS);

    const member = statusById(await upcomingFor('member'));
    assert.equal(member[EVENT_ID.FULL], 'waitlisted');
    assert.equal(member[EVENT_ID.FORM], 'pending');
    assert.equal(member[EVENT_ID.OPEN], null);

    assert.equal(statusById(await upcomingFor('newbie'))[EVENT_ID.BIG_FORM], 'guest');

    // Without the parameter the list stays as before, past events included
    const { data: all } = await (await (await loginAs('member')).request('/api/events?limit=500')).json();
    assert.ok(all.some(event => event.id === EVENT_ID.ENDED));
    assert.ok(all.every(event => !('checkinCode' in event)));
});

test('list and event page tell the places of an event with the same sentence', async () => {
    const member = await loginAs('member');
    const { data } = await (await member.request('/api/events?upcoming=1&limit=100')).json();
    const expected = {
        // Jonas brought a guest, Aylin's invitation is still open: both reserve a place
        [EVENT_ID.OPEN]: { taken: 6, capacity: 20, guests: 2, pending: 0, waitlist: 0, bench: 0, text: '6 von 20 Plätzen belegt (inkl. 2 Gäste)', waitlistText: '', benchText: '' },
        [EVENT_ID.FORM]: { taken: 3, capacity: 16, guests: 0, pending: 2, waitlist: 0, bench: 0, text: '3 von 16 Plätzen belegt (2 Anfragen offen)', waitlistText: '', benchText: '' },
        [EVENT_ID.FULL]: { taken: 5, capacity: 5, guests: 0, pending: 0, waitlist: 3, bench: 0, text: '5 von 5 Plätzen belegt', waitlistText: '3 auf der Warteliste', benchText: '' },
        [EVENT_ID.BIG_FORM]: { taken: 2, capacity: 0, guests: 1, pending: 1, waitlist: 0, bench: 0, text: '2 Plätze belegt (inkl. 1 Gast, 1 Anfrage offen)', waitlistText: '', benchText: '' }
    };
    for (const [id, places] of Object.entries(expected)) {
        const listed = data.find(event => event.id === id);
        assert.deepEqual(listed.places, places, `list: ${id}`);
        assert.equal(listed.currentParticipants, places.taken, `list count: ${id}`);

        const single = await (await member.request(`/api/events/${id}`)).json();
        assert.deepEqual(single.places, places, `event page: ${id}`);
        assert.equal(single.currentParticipants, places.taken, `event page count: ${id}`);
        assert.equal(single.waitlistCount, places.waitlist, `waitlist: ${id}`);
    }
});

test('the admin list tells the places of every event like the event page', async () => {
    const admin = await loginAs('admin');
    const events = await (await admin.request('/api/admin/all-events')).json();
    assert.ok(events.length >= 10);
    for (const event of events) {
        assert.equal(typeof event.places.text, 'string', event.title);
        assert.equal(typeof event.places.waitlistText, 'string', event.title);
        for (const key of ['taken', 'capacity', 'guests', 'pending', 'waitlist']) {
            assert.equal(typeof event.places[key], 'number', `${event.title}: ${key}`);
        }
    }
    for (const id of [EVENT_ID.OPEN, EVENT_ID.FORM, EVENT_ID.FULL, EVENT_ID.BIG_FORM]) {
        const single = await (await admin.request(`/api/events/${id}`)).json();
        assert.deepEqual(events.find(event => event.id === id).places, single.places, id);
    }
    // Members never see the archive; the admin list counts it all the same
    assert.equal(events.find(event => event.id === EVENT_ID.ARCHIVED).places.text, '3 von 50 Plätzen belegt');
});

test('the event API answers only logged-in users', async () => {
    const admin = await loginAs('admin');
    const { seriesId } = await (await admin.request(`/api/events/${SERIES_EVENT_IDS[0]}`)).json();
    const anonymous = createClient(server.baseUrl);

    for (const url of ['/api/events', `/api/events/series/${seriesId}`, `/api/events/${EVENT_ID.OPEN}`]) {
        const res = await anonymous.request(url);
        assert.equal(res.status, 401, url);
    }
});

test('a path in other letter case does not skip the CSRF check', async () => {
    const member = await loginAs('member');
    for (const pathname of ['/API/user/calendar', '/Api/user/calendar', '/AUTH/logout', '/Auth/logout']) {
        const res = await member.request(pathname, { method: 'POST' });
        assert.equal(res.status, 403, pathname);
        assert.equal((await res.json()).error, 'Ungültiges CSRF-Token. Bitte Seite neu laden.', pathname);
    }
    // The refused logouts left the session alone
    assert.equal((await currentUser(member)).id, personaById('member').userId);
});

test('API routes answer only under their lower-case path', async () => {
    const member = await loginAs('member');
    assert.equal((await member.send('POST', '/API/user/calendar')).status, 404);
    assert.equal((await member.send('POST', '/api/user/calendar')).status, 200);
});

test('the category list of all events is gone', async () => {
    // It also showed the categories of drafts and archived events to members
    const res = await (await loginAs('member')).request('/api/events/categories');
    assert.equal(res.status, 404);
});

test('draft and archived events exist only for admins', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const draftId = SERIES_EVENT_IDS[2];
    assert.equal((await admin.send('PUT', `/api/admin/events/${draftId}/status`, { status: 'draft' })).status, 200);
    try {
        for (const id of [draftId, EVENT_ID.ARCHIVED]) {
            const res = await member.request(`/api/events/${id}`);
            assert.equal(res.status, 404, id);
            assert.equal((await res.json()).error, 'Event nicht gefunden');
            assert.equal((await member.request(`/api/events/${id}/comments`)).status, 404, `${id}/comments`);
            assert.equal((await admin.request(`/api/events/${id}`)).status, 200, `${id} as admin`);
        }

        const { seriesId } = await (await admin.request(`/api/events/${draftId}`)).json();
        const seriesEventIds = async (client) => (await (await client.request(`/api/events/series/${seriesId}`)).json()).map(event => event.id);
        assert.ok(!(await seriesEventIds(member)).includes(draftId));
        assert.ok((await seriesEventIds(admin)).includes(draftId));
    } finally {
        await admin.send('PUT', `/api/admin/events/${draftId}/status`, { status: 'active' });
    }
});

test('wrong check-in codes are limited per member', async () => {
    const raider = await loginAs('raider');
    const tryCode = (client) => client.send('POST', `/api/events/${EVENT_ID.RUNNING}/checkin`, { code: '000000' });
    for (let attempt = 1; attempt <= 10; attempt++) {
        assert.equal((await tryCode(raider)).status, 400, `attempt ${attempt}`);
    }
    const blocked = await tryCode(raider);
    assert.equal(blocked.status, 429);
    assert.equal((await blocked.json()).error, 'Zu viele Check-in-Versuche. Bitte warte ein paar Minuten.');

    // Counted per member, not for everyone behind the same address
    assert.equal((await tryCode(await loginAs('member'))).status, 400);
});

test('a generated check-in code has six digits', async () => {
    const admin = await loginAs('admin');
    const res = await admin.send('POST', `/api/admin/events/${EVENT_ID.FULL}/generate-checkin`);
    assert.match((await res.json()).code, /^[1-9]\d{5}$/);
});

test('the CSV export defuses formulas in cells', async () => {
    const raider = await loginAs('raider');
    const formAnswers = { 'Ingame-Name': '=HYPERLINK("http://evil.example","Klick")', 'Bevorzugte Rolle': 'Tank', 'Regeln gelesen': true };
    const registration = await raider.send('POST', `/api/events/${EVENT_ID.FORM}/register`, { formAnswers });
    assert.equal(registration.status, 200, await registration.clone().text());

    const admin = await loginAs('admin');
    const csv = await (await admin.request(`/api/admin/events/${EVENT_ID.FORM}/registrations/export`)).text();
    assert.ok(csv.includes('"\'=HYPERLINK(""http://evil.example"",""Klick"")"'), csv);
    assert.doesNotMatch(csv, /(^|,)"?=/m);
});

test('events with an unsafe banner URL or colour are refused', async () => {
    const admin = await loginAs('admin');
    const create = (fields) => admin.send('POST', '/api/admin/events', { title: 'Härtungstest', status: 'draft', ...fields });

    for (const [fields, message] of [
        [{ bannerUrl: 'javascript:alert(1)' }, 'Banner muss eine http(s)-URL oder ein hochgeladenes Bild sein.'],
        [{ accentColor: 'red;background:url(https://evil.example)' }, 'Akzentfarbe muss ein Hex-Farbwert wie #8b5cf6 sein.']
    ]) {
        const res = await create(fields);
        assert.equal(res.status, 400, JSON.stringify(fields));
        assert.equal((await res.json()).error, message);
    }
    assert.equal((await create({ bannerUrl: 'https://example.com/banner.png', accentColor: '#8b5cf6' })).status, 200);
    assert.equal((await create({ bannerUrl: '', accentColor: '' })).status, 200);
});

test('an event takes an uploaded banner path, but no made-up or foreign path', async () => {
    const admin = await loginAs('admin');
    const { bannerUrl } = await (await uploadBanner(admin, PNG_BYTES)).json();
    const created = await admin.send('POST', '/api/admin/events', { title: 'Upload-Banner', status: 'draft', bannerUrl });
    assert.equal(created.status, 200);
    const { id } = await created.json();
    const stored = await (await admin.request(`/api/admin/all-events`)).json();
    assert.equal(stored.find(event => event.id === id).bannerUrl, bannerUrl);

    for (const value of ['/uploads/banners/0f8fad5b-d9cb-469f-a165-70867728950e.png', '/api/admin/reset', 'javascript:alert(1)', 'banner.png']) {
        const res = await admin.send('PUT', `/api/admin/events/${id}`, { title: 'Upload-Banner', status: 'draft', bannerUrl: value });
        assert.equal(res.status, 400, value);
        assert.equal((await res.json()).error, 'Banner muss eine http(s)-URL oder ein hochgeladenes Bild sein.');
    }
    const after = await (await admin.request(`/api/admin/all-events`)).json();
    assert.equal(after.find(event => event.id === id).bannerUrl, bannerUrl, 'refused edits change nothing');
});

test('an active event needs a start date, a draft does not', async () => {
    const admin = await loginAs('admin');
    const active = await admin.send('POST', '/api/admin/events', { title: 'Ohne Datum', status: 'active' });
    assert.equal(active.status, 400);
    assert.equal((await active.json()).error, 'Aktive Events brauchen ein Startdatum.');
    // Without a status the event becomes active, so it needs a date as well
    assert.equal((await admin.send('POST', '/api/admin/events', { title: 'Ohne Status' })).status, 400);

    const draft = await admin.send('POST', '/api/admin/events', { title: 'Entwurf ohne Datum', status: 'draft' });
    assert.equal(draft.status, 200);
    const { id } = await draft.json();

    const edited = await admin.send('PUT', `/api/admin/events/${id}`, { title: 'Entwurf ohne Datum', status: 'active' });
    assert.equal(edited.status, 400);
    assert.equal((await edited.json()).error, 'Aktive Events brauchen ein Startdatum.');

    const published = await admin.send('PUT', `/api/admin/events/${id}/status`, { status: 'active' });
    assert.equal(published.status, 400);
    assert.equal((await published.json()).error, 'Aktive Events brauchen ein Startdatum.');

    const dated = await admin.send('PUT', `/api/admin/events/${id}`, { title: 'Entwurf ohne Datum', status: 'draft', startDate: futureDate(30) });
    assert.equal(dated.status, 200);
    assert.equal((await admin.send('PUT', `/api/admin/events/${id}/status`, { status: 'active' })).status, 200);
});

/** Container of the V2 message in a wizard preview answer. */
const previewContainer = (preview) => preview.message.components.find(component => component.type === 17);
/** Contents of the container's text displays: heading + description, facts, line-up. */
const previewTexts = (preview) => previewContainer(preview).components.filter(component => component.type === 10).map(component => component.content);

test('the wizard preview builds the Discord announcement of an unsaved event and stores nothing', async () => {
    const admin = await loginAs('admin');
    const countEvents = async () => (await (await admin.request('/api/admin/all-events')).json()).length;
    const before = await countEvents();
    const res = await admin.send('POST', '/api/admin/events/preview', {
        title: 'Vorschau-Raid', description: 'Bringt Tränke mit.', status: 'active', startDate: futureDate(30),
        accessMode: 'open', slots: [{ name: 'Tank', emoji: '🛡️', capacity: 2 }, { name: 'Heiler', emoji: '💚', capacity: 3 }]
    });
    assert.equal(res.status, 200);
    const preview = await res.json();
    const container = previewContainer(preview);
    const [head, facts] = previewTexts(preview);
    assert.equal(head, '## 🎉 Vorschau-Raid\nBringt Tränke mit.');
    assert.match(facts, /^🗓️ \*\*Datum:\*\* /);
    assert.ok(facts.includes('👥 **Plätze:** 0 von 5 Plätzen belegt'), facts);
    // Slot buttons beside their line-up blocks, „Frage stellen“ (mock AI on) and the link in the last row (B-05)
    const buttons = container.components.flatMap(part => {
        if (part.type === 9) return [part.accessory];
        return part.type === 1 ? part.components : [];
    });
    assert.deepEqual(buttons.map(button => button.label), ['Tank', 'Heiler', 'Frage stellen', 'Zum Event']);
    assert.equal(preview.places.text, '0 von 5 Plätzen belegt');
    assert.deepEqual(preview.bot, { name: 'DEMS Bot (Mock)', avatarUrl: 'https://cdn.discordapp.com/embed/avatars/0.png' });
    assert.equal(await countEvents(), before);
});

test('the preview shows „Vielleicht“ when the wizard allows it (B-17)', async () => {
    const admin = await loginAs('admin');
    const preview = await (await admin.send('POST', '/api/admin/events/preview', { title: 'Bank', status: 'active', allowTentative: true })).json();
    const row = previewContainer(preview).components.find(part => part.type === 1);
    assert.deepEqual(row.components.map(button => button.label), ['Anmelden', 'Vielleicht', 'Frage stellen', 'Zum Event']);
});

test('a half-done draft can be previewed; members and requests without a token cannot', async () => {
    const admin = await loginAs('admin');
    const draft = await admin.send('POST', '/api/admin/events/preview', { bannerUrl: 'https://' });
    assert.equal(draft.status, 200);
    const body = await draft.json();
    assert.ok(!previewContainer(body).components.some(component => component.type === 12), 'no banner image');
    assert.equal(body.places.text, '0 Plätze belegt');

    const member = await loginAs('member');
    assert.equal((await member.send('POST', '/api/admin/events/preview', { title: 'x' })).status, 403);
    const noToken = await admin.request('/api/admin/events/preview', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'x' })
    });
    assert.equal(noToken.status, 403);
});

test('a description longer than Discord allows is cut in the announcement instead of breaking it', async () => {
    const admin = await loginAs('admin');
    const res = await admin.send('POST', '/api/admin/events/preview', { title: 'Lange Beschreibung', status: 'draft', description: `${'x'.repeat(4094)}🎉${'y'.repeat(400)}` });
    assert.equal(res.status, 200);
    const preview = await res.json();
    const texts = previewTexts(preview);
    // 4000 characters of text per message at most; a cut emoji leaves no half character behind
    const total = texts.reduce((sum, text) => sum + text.length, 0);
    assert.ok(total <= 4000, String(total));
    assert.ok(texts[0].endsWith('…'));
    assert.doesNotMatch(texts[0], /[\uD800-\uDBFF]…$/);
});

test('the preview of a saved event counts its registrations, also after a slot was removed', async () => {
    const admin = await loginAs('admin');
    const full = await (await admin.request(`/api/events/${EVENT_ID.FULL}`)).json();
    const res = await admin.send('POST', '/api/admin/events/preview', { ...full, id: EVENT_ID.FULL });
    assert.equal(res.status, 200);
    const preview = await res.json();
    assert.equal(preview.places.taken, 5);
    assert.match(preview.places.text, /^5 von 5 Plätzen belegt/);

    const raid = await (await admin.request(`/api/events/${EVENT_ID.ROLE}`)).json();
    const fewer = await admin.send('POST', '/api/admin/events/preview', { ...raid, id: EVENT_ID.ROLE, slots: raid.slots.slice(1) });
    assert.equal(fewer.status, 200);
    assert.ok((await fewer.json()).places.taken >= 1);
});

test('the scheduler archives an event a day after its end and logs it', async () => {
    await server.waitForOutput('Archived 1 ended event(s)');
    const admin = await loginAs('admin');
    const status = Object.fromEntries((await (await admin.request('/api/admin/all-events')).json()).map(event => [event.id, event.status]));
    assert.deepEqual([status[EVENT_ID.PAST], status[EVENT_ID.ENDED]], ['archived', 'active']);
    const { data: logs } = await (await admin.request('/api/admin/audit-log?limit=100')).json();
    assert.ok(logs.some(log => log.action === 'AUTO_ARCHIVE_EVENT' && log.adminId === 'system' && log.targetId === EVENT_ID.PAST));
    assert.equal((await (await loginAs('member')).request(`/api/events/${EVENT_ID.PAST}`)).status, 404);
});

test('an ended event takes no registration', async () => {
    const member = await loginAs('member');
    const res = await member.send('POST', `/api/events/${EVENT_ID.ENDED}/register`, {});
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'Das Event ist schon vorbei.');
});

test('the running events of the bot control center leave ended events out', async () => {
    await server.waitForOutput('Archived 1 ended event(s)');
    const admin = await loginAs('admin');
    const ids = (await (await admin.request('/api/admin/bot/running-events')).json()).map(event => event.id);
    assert.ok(ids.includes(EVENT_ID.RUNNING));
    assert.ok(!ids.includes(EVENT_ID.PAST) && !ids.includes(EVENT_ID.ENDED));
});

test('an event cannot end before it starts', async () => {
    const admin = await loginAs('admin');
    const res = await admin.send('POST', '/api/admin/events', {
        title: 'Rückwärts', status: 'draft', startDate: futureDate(30), endDate: futureDate(30, 17)
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'Das Ende liegt vor dem Start.');
});

test('the rate limiters do not get in the way during development', async () => {
    const client = createClient(server.baseUrl);
    for (let i = 0; i < 40; i++) {
        assert.equal((await client.request('/auth/me')).status, 200, `request ${i + 1}`);
    }
});

test('members are locked out while login is disabled, admins are not', async () => {
    const admin = await loginAs('admin');
    const enable = await admin.send('PUT', '/api/admin/maintenance', { loginDisabled: true });
    assert.equal(enable.status, 200);

    try {
        const member = createClient(server.baseUrl);
        const res = await member.request('/auth/dev-login/member');
        assert.equal(res.status, 302);
        assert.equal(res.headers.get('location'), '/?error=maintenance_login_disabled');
        assert.equal(await currentUser(member), null);
        await loginAs('admin');
    } finally {
        await admin.send('PUT', '/api/admin/maintenance', { loginDisabled: false });
    }
});

test('a planned maintenance keeps its window as ISO dates and refuses an end before the start', async () => {
    const admin = await loginAs('admin');
    try {
        const saved = await admin.send('PUT', '/api/admin/maintenance', {
            plannedMaintenance: true,
            plannedMaintenanceStart: '2026-12-20T18:00:00+01:00',
            plannedMaintenanceEnd: '2026-12-20T20:30:00+01:00'
        });
        assert.equal(saved.status, 200);
        const status = await (await createClient(server.baseUrl).request('/api/maintenance/status')).json();
        assert.equal(status.plannedMaintenanceStart, '2026-12-20T17:00:00.000Z');
        assert.equal(status.plannedMaintenanceEnd, '2026-12-20T19:30:00.000Z');

        const refused = await admin.send('PUT', '/api/admin/maintenance', {
            plannedMaintenance: true,
            plannedMaintenanceStart: '2026-12-20T20:30:00.000Z',
            plannedMaintenanceEnd: '2026-12-20T18:00:00.000Z'
        });
        assert.equal(refused.status, 400);
        assert.equal((await refused.json()).error, 'Das Ende der Wartung muss nach dem Start liegen.');
    } finally {
        await admin.send('PUT', '/api/admin/maintenance', { plannedMaintenance: false });
    }
});

test('members are locked out in panic mode, admins are not', async () => {
    const admin = await loginAs('admin');
    const activate = await admin.send('POST', '/api/admin/maintenance/panic');
    assert.equal(activate.status, 200);

    try {
        const member = createClient(server.baseUrl);
        const res = await member.request('/auth/dev-login/member');
        assert.equal(res.status, 302);
        assert.equal(res.headers.get('location'), '/?error=panic_mode');
        assert.equal(await currentUser(member), null);
        await loginAs('admin');
    } finally {
        const deactivate = await admin.send('POST', '/api/admin/maintenance/panic/deactivate', { password: 'dev' });
        assert.equal(deactivate.status, 200);
    }
});

// ── Role slots ──────────────────────────────────────────────────────────

const RAID_SLOTS = [
    { name: 'Tank', emoji: '🛡️', capacity: 1 },
    { name: 'Heiler', emoji: '💚', capacity: 1 }
];

/** Create an active instant-approval event with role slots; returns the API response. */
async function createSlotEvent(admin, title, slots, fields = {}) {
    const res = await admin.send('POST', '/api/admin/events', {
        title, status: 'active', accessMode: 'open', approvalMode: 'instant', startDate: futureDate(30), slots, ...fields
    });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    return body;
}

test('a comment shows the avatar of its author', async () => {
    const member = await loginAs('member');
    const { avatar } = await currentUser(member);

    const res = await member.send('POST', `/api/events/${EVENT_ID.OPEN}/comments`, { text: 'Avatar-Test' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).userAvatar, avatar);

    const comments = await (await member.request(`/api/events/${EVENT_ID.OPEN}/comments`)).json();
    assert.equal(comments.find(comment => comment.text === 'Avatar-Test').userAvatar, avatar);
});

test('comments exist only on an existing event', async () => {
    const member = await loginAs('member');
    const missing = 'dev-event-doesnotexist';
    const post = await member.send('POST', `/api/events/${missing}/comments`, { text: 'Verwaist' });
    assert.equal(post.status, 404);
    assert.equal((await post.json()).error, 'Event nicht gefunden');

    const list = await member.request(`/api/events/${missing}/comments`);
    assert.equal(list.status, 404);
    assert.equal((await list.json()).error, 'Event nicht gefunden');

    const { db, collection, getDocs, query, where } = serverStore();
    assert.equal((await getDocs(query(collection(db, 'comments'), where('eventId', '==', missing)))).size, 0);
});

test('an event that is over takes no new comments (#169)', async () => {
    for (const persona of ['member', 'admin']) {
        const client = await loginAs(persona);
        const res = await client.send('POST', `/api/events/${EVENT_ID.ENDED}/comments`, { text: 'Zu spät' });
        assert.equal(res.status, 403, persona);
        assert.equal((await res.json()).error, 'Das Event ist beendet, Kommentare sind geschlossen.');
    }
    const { db, collection, getDocs, query, where } = serverStore();
    const stored = await getDocs(query(collection(db, 'comments'), where('eventId', '==', EVENT_ID.ENDED)));
    assert.ok(!stored.docs.some(snap => snap.data().text === 'Zu spät'));
});

test('a comment is deleted only through the event it belongs to', async () => {
    const member = await loginAs('member');
    const posted = await member.send('POST', `/api/events/${EVENT_ID.OPEN}/comments`, { text: 'Falscher Pfad' });
    const { id } = await posted.json();

    const wrongEvent = await member.send('DELETE', `/api/events/${EVENT_ID.FORM}/comments/${id}`);
    assert.equal(wrongEvent.status, 404);
    assert.equal((await wrongEvent.json()).error, 'Kommentar nicht gefunden.');
    assert.equal((await member.send('DELETE', `/api/events/${EVENT_ID.OPEN}/comments/${id}`)).status, 200);
});

test('deleting an event deletes its comments', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const created = await createSlotEvent(admin, 'Kommentar-Löschtest', []);
    assert.equal((await member.send('POST', `/api/events/${created.id}/comments`, { text: 'Geht mit dem Event' })).status, 200);

    assert.equal((await admin.send('DELETE', `/api/admin/events/${created.id}`)).status, 200);

    assert.equal((await member.request(`/api/events/${created.id}/comments`)).status, 404);
    const { db, collection, getDocs, query, where } = serverStore();
    assert.equal((await getDocs(query(collection(db, 'comments'), where('eventId', '==', created.id)))).size, 0);
});

test('deleting a series deletes the comments of its events', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const res = await admin.send('POST', '/api/admin/events', {
        title: 'Serien-Kommentartest', status: 'active', accessMode: 'open', approvalMode: 'instant',
        recurring: true, recurringInterval: 'weekly', startDate: futureDate(7), recurringUntil: futureDate(15).slice(0, 10)
    });
    const { events } = await res.json();
    assert.equal(events.length, 2);
    for (const event of events) {
        assert.equal((await member.send('POST', `/api/events/${event.id}/comments`, { text: 'Serienkommentar' })).status, 200);
    }

    assert.equal((await admin.send('DELETE', `/api/admin/events/series/${events[0].seriesId}`)).status, 200);

    const { db, collection, getDocs, query, where } = serverStore();
    for (const event of events) {
        assert.equal((await getDocs(query(collection(db, 'comments'), where('eventId', '==', event.id)))).size, 0, event.id);
    }
});

test('deleting an event deletes its Discord channels', async () => {
    const admin = await loginAs('admin');
    const created = await createSlotEvent(admin, 'Channel-Löschtest', [], { autoCreateChannels: true, channelConfig: { type: 'both' } });
    await server.waitForOutput('Event-Channels für "Channel-Löschtest" erstellt');

    assert.equal((await admin.send('DELETE', `/api/admin/events/${created.id}`)).status, 200);
    await server.waitForOutput('Event-Channels für "Channel-Löschtest" gelöscht');
});

test('deleting a series deletes the Discord channels of its events', async () => {
    const admin = await loginAs('admin');
    const res = await admin.send('POST', '/api/admin/events', {
        title: 'Serien-Löschtest', status: 'draft', accessMode: 'open', approvalMode: 'instant',
        autoCreateChannels: true, channelConfig: { type: 'voice' },
        recurring: true, recurringInterval: 'weekly', startDate: futureDate(14), recurringUntil: futureDate(22).slice(0, 10)
    });
    const { events } = await res.json();
    assert.equal(events.length, 2);
    // Channels appear when an instance becomes active
    assert.equal((await admin.send('PUT', `/api/admin/events/${events[0].id}/status`, { status: 'active' })).status, 200);
    await server.waitForOutput('Event-Channels für "Serien-Löschtest" erstellt');

    assert.equal((await admin.send('DELETE', `/api/admin/events/series/${events[0].seriesId}`)).status, 200);
    await server.waitForOutput('Event-Channels für "Serien-Löschtest" gelöscht');
});

test('a duplicated event gets its reminders and start notification again', async () => {
    const admin = await loginAs('admin');
    // Seed: the past event already sent its 24 h reminder and its start notification
    const res = await admin.send('POST', `/api/admin/events/${EVENT_ID.PAST}/duplicate`);
    assert.equal(res.status, 200);
    const copy = await res.json();
    assert.deepEqual(copy.reminderHours, [{ hours: 24, sent: false }]);
    assert.equal(copy.eventStartNotificationSent, false);
});

test('saving an event keeps sent reminders sent until the start moves', async () => {
    const admin = await loginAs('admin');
    const storedReminders = async () => (await (await admin.request('/api/admin/all-events')).json())
        .find(event => event.id === EVENT_ID.PAST).reminderHours;
    const event = await (await admin.request(`/api/events/${EVENT_ID.PAST}`)).json();

    // The event form sends the reminder as a plain number
    assert.equal((await admin.send('PUT', `/api/admin/events/${EVENT_ID.PAST}`, { ...event, reminderHours: 24 })).status, 200);
    assert.deepEqual(await storedReminders(), [{ hours: 24, sent: true }]);

    // The end moves along: an end before the start is refused
    const week = 7 * 24 * 60 * 60 * 1000;
    const movedStart = new Date(new Date(event.startDate).getTime() + week).toISOString();
    const movedEnd = event.endDate ? new Date(new Date(event.endDate).getTime() + week).toISOString() : '';
    assert.equal((await admin.send('PUT', `/api/admin/events/${EVENT_ID.PAST}`, { ...event, startDate: movedStart, endDate: movedEnd, reminderHours: 24 })).status, 200);
    assert.deepEqual(await storedReminders(), [{ hours: 24, sent: false }]);
});

test('the event form saves several reminders and an empty field removes them', async () => {
    const admin = await loginAs('admin');
    const storedReminders = async () => (await (await admin.request('/api/admin/all-events')).json())
        .find(event => event.id === EVENT_ID.FULL).reminderHours;
    const event = await (await admin.request(`/api/events/${EVENT_ID.FULL}`)).json();

    assert.equal((await admin.send('PUT', `/api/admin/events/${EVENT_ID.FULL}`, { ...event, reminderHours: '24, 1' })).status, 200);
    assert.deepEqual(await storedReminders(), [{ hours: 24, sent: false }, { hours: 1, sent: false }]);

    assert.equal((await admin.send('PUT', `/api/admin/events/${EVENT_ID.FULL}`, { ...event, reminderHours: '' })).status, 200);
    assert.deepEqual(await storedReminders(), []);
});

test('admins create events with role slots', async () => {
    const admin = await loginAs('admin');
    const created = await createSlotEvent(admin, 'Slot-Anlage', [
        { name: 'Tank', emoji: '🛡️', capacity: 2 },
        { name: 'Heiler', emoji: '💚', capacity: 3 }
    ], { maxParticipants: 99, allowGuests: true });

    assert.equal(created.maxParticipants, 5);
    assert.equal(created.allowGuests, false);
    assert.deepEqual(created.slots.map(slot => slot.name), ['Tank', 'Heiler']);
    assert.ok(created.slots.every(slot => /^[0-9a-f]{8}$/.test(slot.id)));

    const detail = await (await admin.request(`/api/events/${created.id}`)).json();
    assert.deepEqual(detail.slots, created.slots);
});

test('invalid slots are rejected with a German message', async () => {
    const admin = await loginAs('admin');
    const res = await admin.send('POST', '/api/admin/events', {
        title: 'Kaputte Slots', status: 'active', startDate: futureDate(30), slots: [{ name: 'Tank', emoji: ':shield:', capacity: 1 }]
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'Das Emoji von Slot „Tank“ muss ein einzelnes Emoji sein.');
});

test('slots cannot be switched on while people are registered', async () => {
    const admin = await loginAs('admin');
    const event = await (await admin.request(`/api/events/${EVENT_ID.OPEN}`)).json();
    const res = await admin.send('PUT', `/api/admin/events/${EVENT_ID.OPEN}`, { ...event, slots: [{ name: 'Tank', capacity: 2 }] });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'Slots können nur aktiviert werden, solange es keine Anmeldungen gibt.');
});

test('duplicating keeps the slots but not the announcements', async () => {
    const admin = await loginAs('admin');
    const created = await createSlotEvent(admin, 'Slot-Kopie', RAID_SLOTS);
    assert.equal((await admin.send('POST', `/api/admin/events/${created.id}/announce`, {})).status, 200);

    const copy = await (await admin.send('POST', `/api/admin/events/${created.id}/duplicate`)).json();
    assert.deepEqual(copy.slots, created.slots);
    assert.deepEqual(copy.announcements, []);
});

test('a full main role falls back to the alternative, then to the waitlist', async () => {
    const admin = await loginAs('admin');
    const event = await createSlotEvent(admin, 'Raid-Ausweich', RAID_SLOTS);
    const [tank, heal] = event.slots;
    const raider = await loginAs('raider');
    const member = await loginAs('member');
    const newbie = await loginAs('newbie');

    const first = await (await raider.send('POST', `/api/events/${event.id}/register`, { slotId: tank.id })).json();
    assert.deepEqual([first.status, first.slotId, first.isAlt], ['accepted', tank.id, false]);

    const second = await (await member.send('POST', `/api/events/${event.id}/register`, { slotId: tank.id, altSlotIds: [heal.id] })).json();
    assert.deepEqual([second.slotId, second.isAlt], [heal.id, true]);
    assert.ok(second.message.includes('🛡️ Tank war voll'));

    const third = await (await newbie.send('POST', `/api/events/${event.id}/register`, { slotId: tank.id, altSlotIds: [heal.id] })).json();
    assert.equal(third.status, 'waitlisted');

    const detail = await (await raider.request(`/api/events/${event.id}`)).json();
    assert.deepEqual(detail.slotSummary.map(slot => slot.taken), [1, 1]);

    assert.equal((await member.send('DELETE', `/api/events/${event.id}/register`)).status, 200);
    const promoted = await (await newbie.request(`/api/events/${event.id}/my-registration`)).json();
    // The freed place is offered and holds its slot until confirmed (B-15)
    assert.deepEqual([promoted.status, promoted.slotId], ['offered', heal.id]);
});

test('registering for a slot event needs a valid slot', async () => {
    const admin = await loginAs('admin');
    const event = await createSlotEvent(admin, 'Raid-Pflichtslot', RAID_SLOTS);
    const member = await loginAs('member');
    const res = await member.send('POST', `/api/events/${event.id}/register`, {});
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'Bitte wähle einen gültigen Slot.');
});

test('members switch into free slots only and the line-up follows', async () => {
    const admin = await loginAs('admin');
    const event = await createSlotEvent(admin, 'Raid-Wechsel', [
        { name: 'Alpha', capacity: 1 }, { name: 'Beta', capacity: 1 }, { name: 'Gamma', capacity: 1 }
    ]);
    const [alpha, beta, gamma] = event.slots;
    const raider = await loginAs('raider');
    const member = await loginAs('member');
    await raider.send('POST', `/api/events/${event.id}/register`, { slotId: alpha.id });
    await member.send('POST', `/api/events/${event.id}/register`, { slotId: beta.id });

    const full = await raider.send('PUT', `/api/events/${event.id}/register/slot`, { slotId: beta.id });
    assert.equal(full.status, 409);
    assert.equal((await full.json()).error, 'Dieser Slot ist bereits voll.');

    const moved = await raider.send('PUT', `/api/events/${event.id}/register/slot`, { slotId: gamma.id });
    assert.equal(moved.status, 200);
    assert.equal((await moved.json()).slotId, gamma.id);

    const participants = await (await raider.request(`/api/events/${event.id}/participants`)).json();
    assert.deepEqual(participants.slots.map(slot => slot.taken), [0, 1, 1]);
    assert.equal(participants.slots[2].members[0].displayName, personaById('raider').displayName);
    assert.deepEqual(participants.waitlist, []);
});

test('a slot that still has registrations cannot be removed', async () => {
    const admin = await loginAs('admin');
    const event = await createSlotEvent(admin, 'Raid-Umbau', RAID_SLOTS);
    const raider = await loginAs('raider');
    await raider.send('POST', `/api/events/${event.id}/register`, { slotId: event.slots[0].id });

    const removed = await admin.send('PUT', `/api/admin/events/${event.id}`, { ...event, slots: event.slots.slice(1) });
    assert.equal(removed.status, 400);
    assert.equal((await removed.json()).error, 'Slot „Tank“ hat noch 1 Anmeldung – bitte zuerst verschieben.');

    const grown = await admin.send('PUT', `/api/admin/events/${event.id}`, {
        ...event, slots: event.slots.map(slot => ({ ...slot, capacity: 3 }))
    });
    assert.equal(grown.status, 200);
    assert.equal((await grown.json()).maxParticipants, 6);
});

test('a new registration refreshes the live announcement', async () => {
    const admin = await loginAs('admin');
    const event = await createSlotEvent(admin, 'Live-Embed-Test', RAID_SLOTS);
    assert.equal((await admin.send('POST', `/api/admin/events/${event.id}/announce`, {})).status, 200);

    const raider = await loginAs('raider');
    await raider.send('POST', `/api/events/${event.id}/register`, { slotId: event.slots[0].id });
    await server.waitForOutput('Ankündigung von "Live-Embed-Test" aktualisiert', 6000);
});

/** Registration of a persona in the admin list of an event. */
async function adminRegistrationOf(admin, eventId, personaId) {
    const result = await (await admin.request(`/api/admin/events/${eventId}/registrations`)).json();
    return { registration: result.data.find(entry => entry.userId === personaById(personaId).userId), slots: result.slots };
}

test('admins move a registration into a full slot with a warning', async () => {
    const admin = await loginAs('admin');
    const event = await createSlotEvent(admin, 'Raid-Verschieben', RAID_SLOTS);
    const [tank, heal] = event.slots;
    await (await loginAs('raider')).send('POST', `/api/events/${event.id}/register`, { slotId: tank.id });
    await (await loginAs('member')).send('POST', `/api/events/${event.id}/register`, { slotId: heal.id });

    const { registration, slots } = await adminRegistrationOf(admin, event.id, 'member');
    assert.deepEqual(slots, event.slots);
    const res = await admin.send('PUT', `/api/admin/registrations/${registration.id}/slot`, { slotId: tank.id });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).warning, 'Slot „Tank“ ist jetzt überbucht.');

    const detail = await (await admin.request(`/api/events/${event.id}`)).json();
    assert.deepEqual(detail.slotSummary.map(slot => slot.taken), [2, 0]);
});

test('accepting a waitlisted registration gives it a slot', async () => {
    const admin = await loginAs('admin');
    const event = await createSlotEvent(admin, 'Raid-Annehmen', RAID_SLOTS);
    const [tank] = event.slots;
    await (await loginAs('raider')).send('POST', `/api/events/${event.id}/register`, { slotId: tank.id });
    await (await loginAs('member')).send('POST', `/api/events/${event.id}/register`, { slotId: tank.id });

    const { registration } = await adminRegistrationOf(admin, event.id, 'member');
    assert.equal(registration.status, 'waitlisted');
    const res = await admin.send('PUT', `/api/admin/registrations/${registration.id}/status`, { status: 'accepted' });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.slotId, tank.id);
    assert.equal(body.warning, 'Slot „Tank“ ist jetzt überbucht.');
});

test('the export lists slot and wish of every registration', async () => {
    const admin = await loginAs('admin');
    const event = await createSlotEvent(admin, 'Raid-Export', RAID_SLOTS);
    await (await loginAs('raider')).send('POST', `/api/events/${event.id}/register`, { slotId: event.slots[0].id });

    const csv = await (await admin.request(`/api/admin/events/${event.id}/registrations/export`)).text();
    // Every cell is quoted, headers included (form field labels are admin input)
    assert.ok(csv.split('\n')[0].includes('"Slot","Wunschrolle"'));
    assert.ok(csv.includes('"🛡️ Tank","🛡️ Tank"'));
});

test('re-accepting a rejected registration does not silently overbook its old slot', async () => {
    const admin = await loginAs('admin');
    const event = await createSlotEvent(admin, 'Raid-Wiederaufnahme', [{ name: 'Tank', emoji: '🛡️', capacity: 1 }]);
    const [tank] = event.slots;
    await (await loginAs('raider')).send('POST', `/api/events/${event.id}/register`, { slotId: tank.id });
    const { registration } = await adminRegistrationOf(admin, event.id, 'raider');

    assert.equal((await admin.send('PUT', `/api/admin/registrations/${registration.id}/status`, { status: 'rejected' })).status, 200);
    await (await loginAs('member')).send('POST', `/api/events/${event.id}/register`, { slotId: tank.id });

    const res = await admin.send('PUT', `/api/admin/registrations/${registration.id}/status`, { status: 'accepted' });
    const body = await res.json();
    assert.equal(body.slotId, tank.id);
    assert.equal(body.warning, 'Slot „Tank“ ist jetzt überbucht.');
});

// ── Date polls ──────────────────────────────────────────────────────────

/** ISO date `days` from now at `hour` UTC. */
function futureDate(days, hour = 18) {
    const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    date.setUTCHours(hour, 0, 0, 0);
    return date.toISOString();
}

/** Create a date poll with two dates; returns the API response. */
async function createPollViaApi(admin, title, fields = {}) {
    const res = await admin.send('POST', '/api/admin/polls', {
        title, description: 'Wann passt es euch?',
        options: [{ startDate: futureDate(8) }, { startDate: futureDate(9) }],
        ...fields
    });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    return body;
}

test('admins create date polls', async () => {
    const admin = await loginAs('admin');
    const poll = await createPollViaApi(admin, 'Neue Abstimmung');
    assert.equal(poll.status, 'open');
    assert.equal(poll.options.length, 2);
    assert.ok(poll.options.every(option => /^[0-9a-f]{8}$/.test(option.id)));
    assert.equal(poll.createdBy, personaById('admin').userId);
});

test('admins choose their own answers for a poll', async () => {
    const admin = await loginAs('admin');
    const labels = { yes: 'Bin dabei', maybe: 'Vielleicht', no: 'Kann nicht' };
    const poll = await createPollViaApi(admin, 'Antwort-Abstimmung', { labels });
    assert.deepEqual(poll.labels, labels);

    const raider = await loginAs('raider');
    assert.deepEqual((await (await raider.request(`/api/polls/${poll.id}`)).json()).labels, labels);
    const entry = (await (await raider.request('/api/polls')).json()).find(item => item.id === poll.id);
    assert.deepEqual(entry.labels, labels);

    const renamed = await admin.send('PUT', `/api/admin/polls/${poll.id}`, {
        title: poll.title, options: poll.options, labels: { ...labels, no: 'Bin raus' }
    });
    assert.equal(renamed.status, 200);
    assert.equal((await renamed.json()).labels.no, 'Bin raus');
});

test('invalid date polls are refused with a German message', async () => {
    const admin = await loginAs('admin');
    const res = await admin.send('POST', '/api/admin/polls', { title: 'Zu wenig', options: [{ startDate: futureDate(8) }] });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'Eine Abstimmung braucht 2–10 Termine.');
});

test('posting a poll to Discord is logged', async () => {
    const admin = await loginAs('admin');
    const poll = await createPollViaApi(admin, 'Poster-Abstimmung');
    const res = await admin.send('POST', `/api/admin/polls/${poll.id}/announce`, { text: 'Stimmt ab, Leute!' });
    assert.equal(res.status, 200);
    await server.waitForOutput('Stimmt ab, Leute!');
});

test('a poll can only be turned into an event once', async () => {
    const admin = await loginAs('admin');
    const poll = await createPollViaApi(admin, 'Event-Abstimmung');
    const [first] = poll.options;
    const body = { title: 'Aus der Abstimmung', status: 'active', startDate: first.startDate, fromPoll: { pollId: poll.id, optionId: first.id } };

    const created = await admin.send('POST', '/api/admin/events', body);
    assert.equal(created.status, 200);
    assert.equal((await created.json()).sourcePollId, poll.id);

    const again = await admin.send('POST', '/api/admin/events', body);
    assert.equal(again.status, 400);
    assert.equal((await again.json()).error, 'Diese Abstimmung ist bereits entschieden.');

    const other = await createPollViaApi(admin, 'Falscher Termin');
    const wrong = await admin.send('POST', '/api/admin/events', { ...body, fromPoll: { pollId: other.id, optionId: 'nope' } });
    assert.equal(wrong.status, 400);
    assert.equal((await wrong.json()).error, 'Termin nicht gefunden');
});

test('a poll can only become an active event', async () => {
    const admin = await loginAs('admin');
    const poll = await createPollViaApi(admin, 'Entwurf-Abstimmung');
    const [first] = poll.options;

    const res = await admin.send('POST', '/api/admin/events', {
        title: 'Entwurf aus Abstimmung', status: 'draft', startDate: first.startDate,
        fromPoll: { pollId: poll.id, optionId: first.id }
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'Ein Event aus einer Abstimmung muss aktiv sein.');
    assert.equal((await (await admin.request(`/api/polls/${poll.id}`)).json()).status, 'open');
    const events = await (await admin.request('/api/admin/all-events')).json();
    assert.equal(events.some(event => event.title === 'Entwurf aus Abstimmung'), false);
});

test('admins close and delete polls', async () => {

    const admin = await loginAs('admin');
    const poll = await createPollViaApi(admin, 'Weg damit');
    assert.equal((await admin.send('POST', `/api/admin/polls/${poll.id}/close`)).status, 200);
    assert.equal((await admin.send('DELETE', `/api/admin/polls/${poll.id}`)).status, 200);
    assert.equal((await admin.send('DELETE', `/api/admin/polls/${poll.id}`)).status, 404);
});

test('members vote on the web and see the tally', async () => {
    const admin = await loginAs('admin');
    const poll = await createPollViaApi(admin, 'Web-Abstimmung');
    const [first, second] = poll.options;
    const raider = await loginAs('raider');
    const member = await loginAs('member');

    const res = await raider.send('PUT', `/api/polls/${poll.id}/vote`, { yes: [first.id], maybe: [second.id] });
    assert.equal(res.status, 200);
    const voted = await res.json();
    assert.deepEqual(voted.myVote, { yes: [first.id], maybe: [second.id] });
    assert.deepEqual(voted.tally.options.map(o => [o.yes, o.maybe]), [[1, 0], [0, 1]]);
    assert.equal(voted.tally.options[0].yesVoters[0].displayName, personaById('raider').displayName);
    assert.equal(voted.favoriteOptionId, first.id);
    assert.equal(voted.announcements, undefined);

    const memberList = await (await member.request('/api/polls')).json();
    const entry = memberList.find(item => item.id === poll.id);
    assert.deepEqual([entry.myVoteStatus, entry.canVote, entry.voterCount, entry.status], ['open', true, 1, 'open']);
    const raiderList = await (await raider.request('/api/polls')).json();
    assert.equal(raiderList.find(item => item.id === poll.id).myVoteStatus, 'voted');
});

test('fast per-date clicks on the web keep every change', async () => {
    const admin = await loginAs('admin');
    const poll = await createPollViaApi(admin, 'Klick-Abstimmung');
    const [first, second] = poll.options;
    const raider = await loginAs('raider');
    const url = `/api/polls/${poll.id}/vote`;

    const responses = await Promise.all([
        raider.send('PUT', url, { optionId: first.id, state: 'yes' }),
        raider.send('PUT', url, { optionId: second.id, state: 'maybe' })
    ]);
    assert.deepEqual(responses.map(res => res.status), [200, 200]);
    const stored = await (await raider.request(`/api/polls/${poll.id}`)).json();
    assert.deepEqual(stored.myVote, { yes: [first.id], maybe: [second.id] });

    const invalid = await raider.send('PUT', url, { optionId: first.id, state: 'egal' });
    assert.equal(invalid.status, 400);
    assert.equal((await invalid.json()).error, 'Ungültige Auswahl');
});

test('role-restricted polls refuse other members', async () => {

    const admin = await loginAs('admin');
    const poll = await createPollViaApi(admin, 'Raid-Abstimmung', { accessMode: 'role-required', requiredRoles: [ROLE_ID.RAID_TEAM] });
    const member = await loginAs('member');
    const refused = await member.send('PUT', `/api/polls/${poll.id}/vote`, { yes: [poll.options[0].id] });
    assert.equal(refused.status, 403);
    assert.equal((await refused.json()).error, 'Du hast nicht die erforderliche Rolle für diese Abstimmung.');
    assert.equal((await (await member.request(`/api/polls/${poll.id}`)).json()).canVote, false);

    const raider = await loginAs('raider');
    assert.equal((await raider.send('PUT', `/api/polls/${poll.id}/vote`, { yes: [poll.options[0].id] })).status, 200);
});

test('closed polls refuse votes', async () => {
    const admin = await loginAs('admin');
    const poll = await createPollViaApi(admin, 'Geschlossene Abstimmung');
    await admin.send('POST', `/api/admin/polls/${poll.id}/close`);
    const raider = await loginAs('raider');
    const res = await raider.send('PUT', `/api/polls/${poll.id}/vote`, { yes: [poll.options[0].id] });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'Die Abstimmung ist beendet.');
    assert.equal((await raider.request('/api/polls/does-not-exist')).status, 404);
});

test('a date with votes cannot be removed', async () => {
    const admin = await loginAs('admin');
    const poll = await createPollViaApi(admin, 'Bearbeiten-Abstimmung');
    const raider = await loginAs('raider');
    await raider.send('PUT', `/api/polls/${poll.id}/vote`, { yes: [poll.options[0].id] });

    const res = await admin.send('PUT', `/api/admin/polls/${poll.id}`, {
        title: poll.title, options: [poll.options[1], { startDate: futureDate(10) }]
    });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /hat bereits Stimmen/);
});

test('a vote refreshes the posted poll message', async () => {
    const admin = await loginAs('admin');
    const poll = await createPollViaApi(admin, 'Live-Abstimmung');
    await admin.send('POST', `/api/admin/polls/${poll.id}/announce`, {});
    const raider = await loginAs('raider');
    await raider.send('PUT', `/api/polls/${poll.id}/vote`, { yes: [poll.options[0].id] });
    await server.waitForOutput('Abstimmung "Live-Abstimmung" aktualisiert', 6000);
});

test('deciding a poll tells the voters by DM', async () => {
    const admin = await loginAs('admin');
    const poll = await createPollViaApi(admin, 'DM-Abstimmung');
    const raider = await loginAs('raider');
    await raider.send('PUT', `/api/polls/${poll.id}/vote`, { yes: [poll.options[0].id] });

    const res = await admin.send('POST', '/api/admin/events', {
        title: 'DM-Event', status: 'active', startDate: poll.options[0].startDate,
        fromPoll: { pollId: poll.id, optionId: poll.options[0].id }
    });
    const event = await res.json();
    await server.waitForOutput('Der Termin für **DM-Abstimmung** steht');

    const decided = await (await raider.request(`/api/polls/${poll.id}`)).json();
    assert.deepEqual([decided.status, decided.eventId, decided.winnerOptionId], ['decided', event.id, poll.options[0].id]);
});

test('deleting an account removes the own poll votes', async () => {
    const admin = await loginAs('admin');
    const poll = await createPollViaApi(admin, 'Konto-Abstimmung');
    const newbie = await loginAs('newbie');
    await newbie.send('PUT', `/api/polls/${poll.id}/vote`, { yes: [poll.options[0].id] });
    assert.equal((await (await admin.request(`/api/polls/${poll.id}`)).json()).tally.voterCount, 1);

    assert.equal((await newbie.send('DELETE', '/api/user/account')).status, 200);
    assert.equal((await (await admin.request(`/api/polls/${poll.id}`)).json()).tally.voterCount, 0);
});

// Keep this test last -> it deletes the newbie persona's account
test('deleting an account lets the waitlist move up', async () => {
    const admin = await loginAs('admin');
    const event = await createSlotEvent(admin, 'Raid-Konto', [{ name: 'Tank', emoji: '🛡️', capacity: 1 }]);
    const slotId = event.slots[0].id;
    const newbie = await loginAs('newbie');
    const member = await loginAs('member');
    await newbie.send('POST', `/api/events/${event.id}/register`, { slotId });
    await member.send('POST', `/api/events/${event.id}/register`, { slotId });

    assert.equal((await newbie.send('DELETE', '/api/user/account')).status, 200);
    const promoted = await (await member.request(`/api/events/${event.id}/my-registration`)).json();
    // Offered for confirmation (B-15)
    assert.deepEqual([promoted.status, promoted.slotId], ['offered', slotId]);
});

// ── Registration and unregister deadlines (W-03) ────────────────────────

test('admins set, change and clear both deadlines', async () => {
    const admin = await loginAs('admin');
    const base = { title: 'Mit Fristen', status: 'active', startDate: futureDate(5), endDate: futureDate(5, 21) };
    const created = await admin.send('POST', '/api/admin/events', {
        ...base, registrationDeadline: futureDate(4), unregisterDeadline: futureDate(3)
    });
    assert.equal(created.status, 200);
    const { id } = await created.json();
    const read = async () => (await admin.request(`/api/events/${id}`)).json();
    let event = await read();
    assert.equal(event.registrationDeadline, futureDate(4));
    assert.equal(event.unregisterDeadline, futureDate(3));

    const changed = await admin.send('PUT', `/api/admin/events/${id}`, { ...base, registrationDeadline: futureDate(2), unregisterDeadline: '' });
    assert.equal(changed.status, 200);
    event = await read();
    assert.equal(event.registrationDeadline, futureDate(2));
    assert.equal(event.unregisterDeadline, '');

    // Fields left out of an edit are cleared like every other whitelisted field
    await admin.send('PUT', `/api/admin/events/${id}`, base);
    assert.equal((await read()).registrationDeadline, '');
});

test('a deadline must be a date before the end of the event', async () => {
    const admin = await loginAs('admin');
    const base = { title: 'Falsche Frist', status: 'draft', startDate: futureDate(5), endDate: futureDate(5, 21) };
    const late = await admin.send('POST', '/api/admin/events', { ...base, unregisterDeadline: futureDate(6) });
    assert.equal(late.status, 400);
    assert.equal((await late.json()).error, 'Der Abmeldeschluss liegt nach dem Ende des Events.');

    const broken = await admin.send('POST', '/api/admin/events', { ...base, registrationDeadline: 'morgen' });
    assert.equal(broken.status, 400);
    assert.equal((await broken.json()).error, 'Der Anmeldeschluss ist kein gültiges Datum.');

    // Without an end date the event lasts two hours
    const noEnd = await admin.send('POST', '/api/admin/events', { title: 'Ohne Ende', status: 'draft', startDate: futureDate(5), registrationDeadline: futureDate(5, 21) });
    assert.equal(noEnd.status, 400);
    assert.equal((await noEnd.json()).error, 'Der Anmeldeschluss liegt nach dem Ende des Events.');
});

test('every date of a series keeps the distance between deadline and start', async () => {
    const admin = await loginAs('admin');
    const start = futureDate(3, 20);
    const res = await admin.send('POST', '/api/admin/events', {
        title: 'Wöchentliche Frist', status: 'draft', startDate: start,
        registrationDeadline: futureDate(2, 20), unregisterDeadline: '',
        recurring: true, recurringInterval: 'weekly', recurringUntil: futureDate(17).substring(0, 10)
    });
    assert.equal(res.status, 200);
    const { events } = await res.json();
    assert.ok(events.length >= 2);
    for (const instance of events) {
        assert.equal(new Date(instance.startDate) - new Date(instance.registrationDeadline), 24 * 60 * 60 * 1000, instance.startDate);
        assert.equal(instance.unregisterDeadline, '');
    }
});

test('a new event starts with an announcement that was not refreshed for its deadline', async () => {
    const admin = await loginAs('admin');
    const base = { title: 'Frist neu', status: 'draft', startDate: futureDate(5), registrationDeadline: futureDate(4) };
    const { id } = await (await admin.send('POST', '/api/admin/events', base)).json();
    assert.equal((await (await admin.request(`/api/events/${id}`)).json()).registrationClosedRefreshed, false);
});

test('members can neither register after the deadline nor unregister after theirs', async () => {
    const admin = await loginAs('admin');
    const passed = new Date(Date.now() - 60 * 1000).toISOString();
    const closed = await (await admin.send('POST', '/api/admin/events', {
        title: 'Anmeldung zu', status: 'active', approvalMode: 'instant', startDate: futureDate(5)
    })).json();
    // The API refuses a deadline in the past only after the end; set it directly like a deadline that passed
    await admin.send('PUT', `/api/admin/events/${closed.id}`, {
        title: 'Anmeldung zu', status: 'active', approvalMode: 'instant', startDate: futureDate(5), registrationDeadline: passed
    });
    const member = await loginAs('member');
    const refused = await member.send('POST', `/api/events/${closed.id}/register`, { formAnswers: {} });
    assert.equal(refused.status, 400);
    assert.equal((await refused.json()).error, 'Die Anmeldung für dieses Event ist geschlossen.');

    const fixed = await (await admin.send('POST', '/api/admin/events', {
        title: 'Abmeldung zu', status: 'active', approvalMode: 'instant', startDate: futureDate(5)
    })).json();
    const raider = await loginAs('raider');
    assert.equal((await raider.send('POST', `/api/events/${fixed.id}/register`, { formAnswers: {} })).status, 200);
    await admin.send('PUT', `/api/admin/events/${fixed.id}`, {
        title: 'Abmeldung zu', status: 'active', approvalMode: 'instant', startDate: futureDate(5), unregisterDeadline: passed
    });
    const stay = await raider.send('DELETE', `/api/events/${fixed.id}/register`);
    assert.equal(stay.status, 400);
    assert.equal((await stay.json()).error, 'Abmelden ist nicht mehr möglich. Wende dich an einen Admin.');
    assert.equal((await (await raider.request(`/api/events/${fixed.id}/my-registration`)).json()).registered, true);
});

// ── Admin check-in (W-07) ───────────────────────────────────────────────

const setCheckin = (admin, registrationId, checkedIn) =>
    admin.send('PUT', `/api/admin/registrations/${registrationId}/checkin`, { checkedIn });

async function storedRegistration(admin, eventId, registrationId) {
    const result = await (await admin.request(`/api/admin/events/${eventId}/registrations`)).json();
    return result.data.find(entry => entry.id === registrationId);
}

test('admins check an accepted registration in and out without a code', async () => {
    const admin = await loginAs('admin');
    const id = 'dev-reg-running-jonas';

    const first = await setCheckin(admin, id, true);
    assert.equal(first.status, 200, await first.clone().text());
    const body = await first.json();
    assert.equal(body.checkedIn, true);
    assert.ok(body.checkedInAt);
    assert.equal((await storedRegistration(admin, EVENT_ID.RUNNING, id)).checkedIn, true);

    // A repeat keeps the state and the time
    const again = await (await setCheckin(admin, id, true)).json();
    assert.deepEqual([again.checkedIn, again.checkedInAt], [true, body.checkedInAt]);

    const back = await setCheckin(admin, id, false);
    assert.equal(back.status, 200);
    const stored = await storedRegistration(admin, EVENT_ID.RUNNING, id);
    assert.deepEqual([stored.checkedIn, stored.checkedInAt], [false, null]);

    const { data: logs } = await (await admin.request('/api/admin/audit-log?limit=100')).json();
    const adminId = personaById('admin').userId;
    for (const action of ['CHECKIN_REGISTRATION', 'UNDO_CHECKIN_REGISTRATION']) {
        assert.ok(logs.some(log => log.action === action && log.adminId === adminId && log.targetId === id), action);
    }
});

test('admins can check in to an archived event', async () => {
    const admin = await loginAs('admin');
    const res = await setCheckin(admin, 'dev-reg-archived-kira', true);
    assert.equal(res.status, 200);
    assert.equal((await storedRegistration(admin, EVENT_ID.ARCHIVED, 'dev-reg-archived-kira')).checkedIn, true);
});

test('the admin check-in refuses open requests, unknown ids and missing values', async () => {
    const admin = await loginAs('admin');

    const pending = await setCheckin(admin, 'dev-reg-form-tom', true);
    assert.equal(pending.status, 400);
    assert.equal((await pending.json()).error, 'Nur angenommene Anmeldungen können eingecheckt werden.');
    assert.notEqual((await storedRegistration(admin, EVENT_ID.FORM, 'dev-reg-form-tom')).checkedIn, true);

    const unknown = await setCheckin(admin, 'dev-reg-does-not-exist', true);
    assert.equal(unknown.status, 404);
    assert.equal((await unknown.json()).error, 'Anmeldung nicht gefunden');

    for (const value of [undefined, 'true', 1]) {
        const res = await admin.send('PUT', '/api/admin/registrations/dev-reg-running-jonas/checkin', value === undefined ? {} : { checkedIn: value });
        assert.equal(res.status, 400, String(value));
        assert.equal((await res.json()).error, 'Bitte gib an, ob eingecheckt werden soll.');
    }
});

test('members cannot use the admin check-in', async () => {
    const member = await loginAs('member');
    assert.equal((await setCheckin(member, 'dev-reg-running-jonas', true)).status, 403);
    const admin = await loginAs('admin');
    assert.notEqual((await storedRegistration(admin, EVENT_ID.RUNNING, 'dev-reg-running-jonas')).checkedIn, true);
});

test('an admin check-in counts like a code check-in and can be redone with the code', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const checkins = async () => (await (await member.request('/api/user/profile')).json()).stats.checkedIn;

    const before = await checkins();
    assert.equal((await setCheckin(admin, 'dev-reg-archived-tom', true)).status, 200);
    assert.equal(await checkins(), before + 1);
    assert.equal((await setCheckin(admin, 'dev-reg-archived-tom', false)).status, 200);
    assert.equal(await checkins(), before);

    assert.equal((await setCheckin(admin, 'dev-reg-running-tom', true)).status, 200);
    const mine = await (await member.request(`/api/events/${EVENT_ID.RUNNING}/my-registration`)).json();
    assert.equal(mine.checkedIn, true);

    assert.equal((await setCheckin(admin, 'dev-reg-running-tom', false)).status, 200);
    const code = await member.send('POST', `/api/events/${EVENT_ID.RUNNING}/checkin`, { code: CHECKIN_CODE });
    assert.equal(code.status, 200);
    assert.equal((await code.json()).alreadyCheckedIn, undefined);
});

test('leaving the accepted status clears the check-in', async () => {
    const admin = await loginAs('admin');
    for (const [id, eventId, status] of [['dev-reg-series1-lena', SERIES_EVENT_IDS[0], 'waitlisted'], ['dev-reg-series1-ben', SERIES_EVENT_IDS[0], 'rejected']]) {
        assert.equal((await setCheckin(admin, id, true)).status, 200);
        assert.equal((await admin.send('PUT', `/api/admin/registrations/${id}/status`, { status })).status, 200);
        const stored = await storedRegistration(admin, eventId, id);
        assert.deepEqual([stored.status, stored.checkedIn, stored.checkedInAt], [status, false, null], status);
    }
});

test('the export says who is checked in', async () => {
    const admin = await loginAs('admin');
    assert.equal((await setCheckin(admin, 'dev-reg-archived-lena', true)).status, 200);
    assert.equal((await setCheckin(admin, 'dev-reg-archived-tom', false)).status, 200);
    const lines = (await (await admin.request(`/api/admin/events/${EVENT_ID.ARCHIVED}/registrations/export`)).text()).split('\n');
    assert.ok(lines[0].includes('"Status","Eingecheckt","Quelle"'), lines[0]);
    const rowOf = async (id) => {
        const { userName } = await storedRegistration(admin, EVENT_ID.ARCHIVED, id);
        return lines.find(line => line.replace('﻿', '').startsWith(`"${userName}",`));
    };
    assert.match(await rowOf('dev-reg-archived-lena'), /,"accepted","Ja",/);
    assert.match(await rowOf('dev-reg-archived-tom'), /,"accepted","Nein",/);
});

// ── Admin adds members (W-06) ───────────────────────────────────────────

const MEMBER_ID = { KIRA: '200000000000000011', DENNIS: '200000000000000016', ELIF: '200000000000000017', GRETA: '200000000000000019' };
const memberSearch = async (client, eventId, q) => client.request(`/api/admin/events/${eventId}/member-search?q=${encodeURIComponent(q)}`);
const addMember = (admin, eventId, body) => admin.send('POST', `/api/admin/events/${eventId}/registrations`, body);
const dmCount = (name) => server.output().split(`DM an ${name}`).length - 1;

async function createEventAs(admin, fields) {
    const res = await admin.send('POST', '/api/admin/events', {
        title: 'Nachtrag', status: 'active', accessMode: 'open', approvalMode: 'instant', startDate: futureDate(5), ...fields
    });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    return body;
}

test('admins search server members, also those who never logged in, and see who is on the list', async () => {
    const admin = await loginAs('admin');
    const fresh = await createEventAs(admin, { title: 'Suche' });

    const hits = await (await memberSearch(admin, fresh.id, 'gre')).json();
    assert.deepEqual(hits, [{ id: MEMBER_ID.GRETA, username: 'greta', displayName: 'Greta', avatar: '', alreadyRegistered: false }]);

    const running = await (await memberSearch(admin, EVENT_ID.RUNNING, 'jon')).json();
    assert.equal(running.find(hit => hit.username === 'jonas').alreadyRegistered, true);
    // Greta is Jonas' guest at the open event
    const guest = await (await memberSearch(admin, EVENT_ID.OPEN, 'gre')).json();
    assert.equal(guest[0].alreadyRegistered, true);

    assert.deepEqual(await (await memberSearch(admin, fresh.id, 'g')).json(), []);
    assert.equal((await memberSearch(await loginAs('member'), fresh.id, 'gre')).status, 403);
});

test('an admin entry is accepted at once, with source admin, a DM and an audit entry', async () => {
    const admin = await loginAs('admin');
    const event = await createEventAs(admin, { title: 'Freigabe nötig', approvalMode: 'manual' });
    const before = dmCount('Elif');

    const res = await addMember(admin, event.id, { userId: MEMBER_ID.ELIF });
    const body = await res.json();
    assert.equal(res.status, 201, JSON.stringify(body));
    assert.equal(body.status, 'accepted');
    assert.equal(body.warning, undefined);
    const stored = await storedRegistration(admin, event.id, body.id);
    assert.deepEqual([stored.userId, stored.userName, stored.status, stored.source], [MEMBER_ID.ELIF, 'Elif', 'accepted', 'admin']);
    assert.deepEqual([stored.formAnswers, stored.guests], [{}, []]);
    assert.equal(dmCount('Elif'), before + 1);

    const { data: logs } = await (await admin.request('/api/admin/audit-log?limit=100')).json();
    assert.ok(logs.some(log => log.action === 'ADD_REGISTRATION' && log.adminId === personaById('admin').userId
        && log.targetId === event.id && log.details.includes('Elif')));

    const again = await addMember(admin, event.id, { userId: MEMBER_ID.ELIF });
    assert.equal(again.status, 400);
    assert.equal((await again.json()).error, 'Dieses Mitglied ist schon angemeldet.');
});

test('an admin entry overrides role, required fields, deadline, end and archive', async () => {
    const admin = await loginAs('admin');
    const fields = {
        title: 'Nur VIP', accessMode: 'role-required', requiredRoles: [ROLE_ID.VIP],
        formFields: [{ label: 'Ingame-Name', type: 'text', required: true }]
    };
    const event = await createEventAs(admin, fields);
    const deadline = await admin.send('PUT', `/api/admin/events/${event.id}`, {
        status: 'active', approvalMode: 'instant', startDate: futureDate(5), ...fields,
        registrationDeadline: new Date(Date.now() - 60 * 1000).toISOString()
    });
    assert.equal(deadline.status, 200, await deadline.clone().text());
    const closed = await addMember(admin, event.id, { userId: MEMBER_ID.DENNIS });
    assert.equal(closed.status, 201, await closed.clone().text());

    const archived = await addMember(admin, EVENT_ID.ARCHIVED, { userId: MEMBER_ID.DENNIS });
    assert.equal(archived.status, 201, await archived.clone().text());

    // After the end only the entry is written, no DM
    const before = dmCount('Greta');
    const ended = await addMember(admin, EVENT_ID.ENDED, { userId: MEMBER_ID.GRETA });
    assert.equal(ended.status, 201, await ended.clone().text());
    assert.equal(dmCount('Greta'), before);
});

test('drafts, cancelled events, unknown users and missing ids take no admin entry', async () => {
    const admin = await loginAs('admin');
    const draft = await createEventAs(admin, { title: 'Entwurf', status: 'draft' });
    for (const eventId of [draft.id, EVENT_ID.CANCELLED]) {
        const res = await addMember(admin, eventId, { userId: MEMBER_ID.DENNIS });
        assert.equal(res.status, 400, eventId);
        assert.equal((await res.json()).error, 'Für Entwürfe und abgesagte Events kann niemand eingetragen werden.');
    }
    const fresh = await createEventAs(admin, { title: 'Fremde' });
    const unknown = await addMember(admin, fresh.id, { userId: '1' });
    assert.equal(unknown.status, 404);
    assert.equal((await unknown.json()).error, 'Mitglied nicht gefunden.');
    for (const body of [{}, { userId: '' }, { userId: 'abc' }]) {
        const res = await addMember(admin, fresh.id, body);
        assert.equal(res.status, 400, JSON.stringify(body));
        assert.equal((await res.json()).error, 'Bitte wähle ein Mitglied aus.');
    }
    assert.equal((await addMember(await loginAs('member'), fresh.id, { userId: MEMBER_ID.DENNIS })).status, 403);
    const { data } = await (await admin.request(`/api/admin/events/${fresh.id}/registrations`)).json();
    assert.deepEqual(data, []);
});

test('a full event or slot is overbooked with a warning', async () => {
    const admin = await loginAs('admin');
    const full = await createEventAs(admin, { title: 'Ein Platz', maxParticipants: 1 });
    assert.equal((await (await loginAs('raider')).send('POST', `/api/events/${full.id}/register`, { formAnswers: {} })).status, 200);
    const over = await (await addMember(admin, full.id, { userId: MEMBER_ID.DENNIS })).json();
    assert.equal(over.status, 'accepted');
    assert.equal(over.warning, 'Das Event ist jetzt überbucht (2 von 1 Plätzen).');

    const raid = await createSlotEvent(admin, 'Raid-Nachtrag', RAID_SLOTS);
    const [tank] = raid.slots;
    await (await loginAs('raider')).send('POST', `/api/events/${raid.id}/register`, { slotId: tank.id });
    const noSlot = await addMember(admin, raid.id, { userId: MEMBER_ID.DENNIS });
    assert.equal(noSlot.status, 400);
    assert.equal((await noSlot.json()).error, 'Bitte wähle einen gültigen Slot.');
    const slotted = await (await addMember(admin, raid.id, { userId: MEMBER_ID.DENNIS, slotId: tank.id })).json();
    assert.deepEqual([slotted.status, slotted.slotId, slotted.warning], ['accepted', tank.id, 'Slot „Tank“ ist jetzt überbucht.']);
});

test('the registrations list tells the event status and the export names admin entries', async () => {
    const admin = await loginAs('admin');
    const event = await createEventAs(admin, { title: 'Quelle' });
    await addMember(admin, event.id, { userId: MEMBER_ID.GRETA });
    const list = await (await admin.request(`/api/admin/events/${event.id}/registrations`)).json();
    assert.equal(list.eventStatus, 'active');
    const csv = await (await admin.request(`/api/admin/events/${event.id}/registrations/export`)).text();
    assert.match(csv, /"Greta","200000000000000019","accepted","Nein","Admin"/);
});

// ── Waitlist position (W-05) ────────────────────────────────────────────

test('a waitlisted member learns their own place, everyone else none', async () => {
    // Seed: Elif, Greta and Tom wait for the full event, Tom registered last
    const member = await loginAs('member');
    const mine = await (await member.request(`/api/events/${EVENT_ID.FULL}/my-registration`)).json();
    assert.equal(mine.status, 'waitlisted');
    assert.deepEqual(mine.waitlistPosition, { position: 3, total: 3 });

    const accepted = await (await (await loginAs('raider')).request(`/api/events/${EVENT_ID.RUNNING}/my-registration`)).json();
    assert.equal(accepted.status, 'accepted');
    assert.equal('waitlistPosition' in accepted, false);

    const profile = await (await member.request('/api/user/profile')).json();
    const full = profile.upcoming.find(entry => entry.event.id === EVENT_ID.FULL);
    assert.deepEqual(full.waitlistPosition, { position: 3, total: 3 });
    assert.ok([...profile.upcoming, ...profile.history]
        .filter(entry => entry.event.id !== EVENT_ID.FULL)
        .every(entry => entry.waitlistPosition === null));
});

test('admins see the waitlist order, and it moves up when someone ahead is accepted', async () => {
    const admin = await loginAs('admin');
    const list = async () => (await (await admin.request(`/api/admin/events/${EVENT_ID.FULL}/registrations`)).json()).data;
    const waiting = (await list())
        .filter(entry => entry.status === 'waitlisted')
        .sort((a, b) => a.waitlistPosition.position - b.waitlistPosition.position);
    assert.deepEqual(waiting.map(entry => [entry.userName, entry.waitlistPosition.position, entry.waitlistPosition.total]),
        [['Elif', 1, 3], ['Greta', 2, 3], ['Tom', 3, 3]]);
    assert.ok((await list()).filter(entry => entry.status !== 'waitlisted').every(entry => !('waitlistPosition' in entry)));

    assert.equal((await admin.send('PUT', `/api/admin/registrations/${waiting[0].id}/status`, { status: 'accepted' })).status, 200);
    const mine = await (await (await loginAs('member')).request(`/api/events/${EVENT_ID.FULL}/my-registration`)).json();
    assert.deepEqual(mine.waitlistPosition, { position: 2, total: 2 });
});

// ── Change DMs (W-04) ───────────────────────────────────────────────────

const botDmsSent = async (admin) => (await (await admin.request('/api/admin/bot/status')).json()).dmsSent;
const changeNotices = async (admin, eventId) => {
    const { data: logs } = await (await admin.request('/api/admin/audit-log?limit=500')).json();
    return logs.filter(log => log.action === 'NOTIFY_EVENT_CHANGE' && log.targetId === eventId);
};

/**
 * Own event with one accepted (Dennis), one pending (Tom) and one waitlisted registration (Neo).
 *
 * @param {Object} admin -> Admin client.
 * @returns {Promise<Object>} -> `{ id, fields }`: event id and the fields a PUT must repeat.
 */
async function createChangeEvent(admin) {
    const fields = { title: 'Termin wackelt', status: 'active', accessMode: 'open', approvalMode: 'manual', maxParticipants: 2, startDate: futureDate(5) };
    const event = await createEventAs(admin, fields);
    assert.equal((await addMember(admin, event.id, { userId: MEMBER_ID.DENNIS })).status, 201);
    const pending = await (await (await loginAs('member')).send('POST', `/api/events/${event.id}/register`, {})).json();
    assert.equal(pending.status, 'pending', JSON.stringify(pending));
    const waiting = await (await (await loginAs('newbie')).send('POST', `/api/events/${event.id}/register`, {})).json();
    assert.equal(waiting.status, 'waitlisted', JSON.stringify(waiting));
    return { id: event.id, fields };
}

test('a flagged new start reaches only accepted members, is counted and logged', async () => {
    const admin = await loginAs('admin');
    const { id, fields } = await createChangeEvent(admin);
    const before = { dennis: dmCount('Dennis'), tom: dmCount('Tom'), neo: dmCount('Neo'), total: await botDmsSent(admin) };

    const res = await admin.send('PUT', `/api/admin/events/${id}`, { ...fields, startDate: futureDate(6), notifyParticipants: true });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.notifiedCount, 1);
    assert.equal(dmCount('Dennis'), before.dennis + 1);
    assert.equal(dmCount('Tom'), before.tom);
    assert.equal(dmCount('Neo'), before.neo);
    assert.equal(await botDmsSent(admin), before.total + 1);
    assert.match(server.output(), /Das Event \*\*Termin wackelt\*\* wurde geändert/);
    assert.match(server.output(), new RegExp(`Alle Infos: http://[^\\s"]+/#event/${id}`));

    const notices = await changeNotices(admin, id);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].adminId, personaById('admin').userId);
    assert.match(notices[0].details, /1 of 1 participants/);
    assert.match(notices[0].details, /Beginn/);
});

test('without the flag, with false or a string nothing is sent', async () => {
    const admin = await loginAs('admin');
    const { id, fields } = await createChangeEvent(admin);
    const before = dmCount('Dennis');

    const variants = [{}, { notifyParticipants: false }, { notifyParticipants: 'true' }];
    for (const [index, flag] of variants.entries()) {
        const res = await admin.send('PUT', `/api/admin/events/${id}`, { ...fields, startDate: futureDate(6 + index), ...flag });
        const body = await res.json();
        assert.equal(res.status, 200, JSON.stringify(body));
        assert.equal(body.notifiedCount, 0, JSON.stringify(flag));
    }
    assert.equal(dmCount('Dennis'), before);
    assert.equal((await changeNotices(admin, id)).length, 0);
});

test('a flagged edit of other fields or into a draft sends nothing, and the flag is never stored', async () => {
    const admin = await loginAs('admin');
    const { id, fields } = await createChangeEvent(admin);
    const before = dmCount('Dennis');

    const titleOnly = await admin.send('PUT', `/api/admin/events/${id}`, { ...fields, title: 'Neuer Titel', maxParticipants: 3, notifyParticipants: true });
    assert.equal((await titleOnly.json()).notifiedCount, 0);
    const draft = await admin.send('PUT', `/api/admin/events/${id}`, { ...fields, status: 'draft', startDate: futureDate(7), notifyParticipants: true });
    assert.equal((await draft.json()).notifiedCount, 0);
    assert.equal(dmCount('Dennis'), before);
    assert.equal((await changeNotices(admin, id)).length, 0);

    const stored = await (await admin.request(`/api/events/${id}?status=all`)).json();
    assert.equal('notifyParticipants' in stored, false);
});

test('a flagged change of an event without participants writes no audit entry', async () => {
    const admin = await loginAs('admin');
    const fields = { title: 'Noch leer', status: 'active', accessMode: 'open', approvalMode: 'instant', startDate: futureDate(5) };
    const event = await createEventAs(admin, fields);
    const res = await admin.send('PUT', `/api/admin/events/${event.id}`, { ...fields, startDate: futureDate(6), notifyParticipants: true });
    assert.equal((await res.json()).notifiedCount, 0);
    assert.equal((await changeNotices(admin, event.id)).length, 0);
});

test('a new location of the seeded open event reaches the accepted guest but not the open invitation', async () => {
    const admin = await loginAs('admin');
    const event = await (await admin.request(`/api/events/${EVENT_ID.OPEN}?status=all`)).json();
    const { data: registrations } = await (await admin.request(`/api/admin/events/${EVENT_ID.OPEN}/registrations`)).json();
    const expected = new Set(registrations.filter(entry => entry.status === 'accepted').flatMap(entry => [entry.userId, ...(entry.guests || [])]));
    assert.ok(expected.has(MEMBER_ID.GRETA));
    assert.equal(expected.has(MEMBER_ID.ELIF), false);
    // Kira switched change DMs off in the seed data (W-16)
    assert.ok(expected.delete(MEMBER_ID.KIRA));
    const before = { greta: dmCount('Greta'), elif: dmCount('Elif'), kira: dmCount('Kira') };

    const moved = await admin.send('PUT', `/api/admin/events/${EVENT_ID.OPEN}`, { ...event, location: { text: 'Garten', channelId: '', channelType: '' }, notifyParticipants: true });
    const body = await moved.json();
    assert.equal(moved.status, 200, JSON.stringify(body));
    assert.equal(body.notifiedCount, expected.size);
    assert.equal(dmCount('Greta'), before.greta + 1);
    assert.equal(dmCount('Elif'), before.elif);
    assert.equal(dmCount('Kira'), before.kira);
    assert.match(server.output(), /\*\*Ort:\*\* ~~Lobby~~ → \*\*Garten\*\*/);

    // Back to the seeded place, silently
    const restored = await admin.send('PUT', `/api/admin/events/${EVENT_ID.OPEN}`, event);
    assert.equal((await restored.json()).notifiedCount, 0);
});

const inboxUrl = '/api/user/notifications';

test('private legacy events stay out of member lists, links and session-specific refreshes', async () => {
    const member = await loginAs('member');
    const admin = await loginAs('admin');
    const userId = personaById('member').userId;
    const { db, doc, setDoc, deleteDoc } = serverStore();
    const { storeNotification } = require('../utils/inbox');
    const id = 'legacy-hidden-fixture';
    const sibling = 'legacy-public-fixture';
    const seriesId = 'privacy-series';
    const row = { status: 'active', title: 'Nicht auflisten', seriesId,
        startDate: new Date(Date.now() + 86400000).toISOString(), sitePreview: { enabled: true } };
    const source = doc(db, 'events', id);
    const visible = doc(db, 'events', sibling);
    const signup = doc(db, 'registrations', id);
    const notification = await storeNotification({ userId, type: 'change', sourceId: id,
        message: 'Ein Termin wurde geändert.', eventKey: 'privacy', target: { type: 'event', id } });
    try {
        await setDoc(source, row);
        await setDoc(visible, { ...row, title: 'Sichtbarer Termin' });
        await setDoc(signup, { userId, eventId: id, status: 'accepted', createdAt: new Date().toISOString() });
        const target = inboxUrl + '/' + notification + '/target';
        assert.equal((await member.request(target)).status, 200);
        const live = '/api/events/live?id=' + id;
        const before = await member.request(live);
        assert.equal(before.status, 200);
        const etag = before.headers.get('etag');
        assert.ok(etag);
        for (const flag of [{ hidden: true }, { private: true }, { isPrivate: true }, { visibility: 'private' }]) {
            await setDoc(source, { ...row, ...flag });
            assert.equal((await member.request('/api/events/' + id)).status, 404, JSON.stringify(flag));
        }
        await setDoc(source, { ...row, status: 'draft' });
        assert.doesNotMatch(await (await member.request('/api/user/profile')).text(), /legacy-hidden-fixture|Nicht auflisten/);
        await setDoc(source, { ...row, visibility: 'private' });
        assert.equal((await admin.request('/api/events/' + id)).status, 200);
        assert.equal((await admin.send('POST', '/api/admin/events/' + id + '/sync-discord', {})).status, 409);
        assert.equal((await admin.send('POST', '/api/admin/events/' + id + '/announce', {})).status, 409);
        assert.equal((await member.request(target)).status, 404);
        assert.equal((await member.request(live, { headers: { 'If-None-Match': etag } })).status, 404);
        assert.equal((await member.send('POST', '/api/events/' + id + '/register', {})).status, 404);
        for (const url of ['/api/events?status=active&limit=1000', '/api/events/series/' + seriesId,
            '/api/events/live', '/api/events/live?id=' + sibling, '/api/events/' + sibling + '/conflicts',
            '/api/user/profile', '/api/user/dashboard', '/api/user/event-library', '/api/user/offline-events']) {
            const response = await member.request(url);
            assert.equal(response.status, 200, url);
            const body = await response.text();
            assert.doesNotMatch(body, /legacy-hidden-fixture|Nicht auflisten/, url);
            if (url.includes('series/') || url.includes('live')) assert.ok(body.includes(sibling), url);
        }
    } finally {
        for (const ref of [doc(db, 'notifications', notification), signup, source, visible]) await deleteDoc(ref);
    }
});

test('a notification target rechecks ownership, event visibility and the existence of a comment reply', async () => {
    const member = await loginAs('member');
    const admin = await loginAs('admin');
    const guest = createClient(server.baseUrl);
    serverStore();
    const { storeNotification } = require('../utils/inbox');
    // The start-event scenario publishes the seeded draft. Keep this notification independent.
    const { id: draftId } = await (await admin.send('POST', '/api/admin/events', { title: 'Verborgener Hinweis', status: 'draft' })).json();
    const hidden = await storeNotification({
        userId: personaById('member').userId, type: 'change', sourceId: draftId, eventKey: 'draft',
        message: 'Änderung', target: { type: 'event', id: draftId }
    });
    const url = id => inboxUrl + '/' + id + '/target';
    assert.equal((await guest.request(url(hidden))).status, 401);
    assert.equal((await admin.request(url(hidden))).status, 404);
    assert.equal((await member.request(url(hidden))).status, 404);
    const comments = '/api/events/' + EVENT_ID.OPEN + '/comments';
    const question = await (await member.send('POST', comments, { text: 'Wann?' })).json();
    const reply = await (await admin.send('POST', comments, { text: 'Heute.', replyTo: question.id })).json();
    const read = async () => (await (await member.request(inboxUrl + '?category=comment')).json()).items;
    const row = (await read()).find(item => item.target?.id === reply.id);
    assert.ok(row);
    assert.equal((await admin.request(url(row.id))).status, 404);
    assert.deepEqual(await (await member.request(url(row.id))).json(), { type: 'event', id: EVENT_ID.OPEN });
    assert.equal((await admin.send('DELETE', comments + '/' + reply.id)).status, 200);
    assert.equal((await member.request(url(row.id))).status, 404);
    assert.deepEqual((await read()).find(item => item.id === row.id), row);
    await member.send('DELETE', comments + '/' + question.id);
    await member.send('DELETE', inboxUrl, { ids: [hidden, row.id] });
});

test('notification delivery preferences are private, validated and compatible with existing DM switches', async () => {
    const url = inboxUrl + '/settings';
    const guest = createClient(server.baseUrl);
    const member = await loginAs('member');
    const admin = await loginAs('admin');
    const body = { frequency: 'daily', quiet: { start: '22:00', end: '07:00' }, channels: { change: { web: true, discord: false } } };
    assert.equal((await guest.request(url)).status, 401);
    assert.equal((await guest.send('PUT', url, body)).status, 401);
    const read = async client => (await client.request(url)).json();
    const before = await read(member);
    const other = await read(admin);
    assert.equal((await member.request(url, { method: 'PUT', body: JSON.stringify(body) })).status, 403);
    const saved = await member.send('PUT', url, body);
    assert.equal(saved.status, 200);
    const current = await saved.json();
    assert.deepEqual(current.channels.change, body.channels.change);
    assert.equal(current.frequency, 'daily');
    assert.ok(Date.parse(current.nextDeliveryAt));
    assert.equal((await (await member.request('/api/user/settings')).json()).notifications.changes, false);
    for (const invalid of [{ frequency: 'never' }, { userId: 'foreign' }, { quiet: { start: '25:30', end: '06:00' } },
        { channels: { unknown: { web: true } } }, { channels: { reminder: { discord: 'yes' } } }]) {
        assert.equal((await member.send('PUT', url, invalid)).status, 400);
        assert.deepEqual(await read(member), current);
    }
    assert.deepEqual(await read(admin), other);
    assert.equal((await admin.send('PUT', url, { frequency: other.frequency })).status, 200);
    await member.send('PUT', url, { channels: before.channels, quiet: before.quiet, frequency: before.frequency });
});

test('the inbox is scoped to the logged-in recipient, even for admins', async () => {
    const guest = createClient(server.baseUrl);
    assert.equal((await guest.request(inboxUrl)).status, 401);
    assert.equal((await guest.send('DELETE', inboxUrl, { ids: ['x'] })).status, 401);
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    serverStore();
    const { storeNotification, changeNotifications, listNotifications } = require('../utils/inbox');
    // Earlier registration, reminder and event-change tests can now deliver real notices.
    for (const persona of ['member', 'admin']) {
        const id = personaById(persona).userId;
        for (;;) {
            const { items } = await listNotifications(id);
            if (!items.length) break;
            await changeNotifications(id, items.map(row => row.id), 'delete');
        }
    }
    const deliver = (persona, eventKey) => storeNotification({
        userId: personaById(persona).userId, type: 'reminder', sourceId: EVENT_ID.OPEN, eventKey,
        message: 'Dein Event beginnt bald.', target: { type: 'event', id: EVENT_ID.OPEN }
    });
    const mine = await deliver('member', 'first');
    const other = await deliver('admin', 'first');
    const read = client => client.request(inboxUrl).then(res => res.json());
    const shown = await read(member);
    assert.deepEqual(shown.items.map(row => row.id), [mine]);
    assert.equal(shown.unread, 1);
    assert.equal((await member.request(inboxUrl + '?category=reminder&limit=1')).status, 200);
    for (const query of ['category=invalid', 'limit=0', 'limit=2x', 'before=bad', 'before=2026-02-31T12:00:00.000Z.' + mine]) {
        assert.equal((await member.request(inboxUrl + '?' + query)).status, 400, query);
    }
    assert.equal((await member.request(inboxUrl + '/' + mine, { method: 'DELETE' })).status, 403);
    assert.equal((await member.send('DELETE', inboxUrl, {})).status, 400);
    assert.equal((await member.send('PUT', inboxUrl + '/read', { ids: [mine, other] })).status, 404);
    const foreign = await admin.send('DELETE', inboxUrl + '/' + mine);
    const unknown = await admin.send('DELETE', inboxUrl + '/' + '0'.repeat(64));
    assert.equal(foreign.status, 404);
    assert.equal(unknown.status, foreign.status);
    assert.deepEqual(await unknown.json(), await foreign.json());
    assert.deepEqual(await read(member), shown);
    assert.equal((await member.send('PUT', inboxUrl + '/' + mine + '/read')).status, 200);
    assert.equal((await read(member)).unread, 0);
    assert.equal((await read(admin)).unread, 1);
    const late = await deliver('member', 'second');
    assert.equal((await member.send('DELETE', inboxUrl, { ids: shown.items.map(row => row.id) })).status, 200);
    assert.deepEqual((await read(member)).items.map(row => row.id), [late]);
    assert.equal((await member.send('PUT', inboxUrl + '/read', { ids: [late] })).status, 200);
    assert.equal((await read(member)).unread, 0);
    assert.equal((await member.send('DELETE', inboxUrl + '/' + late)).status, 200);
    assert.equal((await admin.send('DELETE', inboxUrl + '/' + other)).status, 200);
});

test('deleting an account removes inbox items and delivery markers', async () => {
    const client = await loginAs('load-17');
    const userId = (await currentUser(client)).id;
    const { db, doc, getDoc } = serverStore();
    const { storeNotification } = require('../utils/inbox');
    const ids = await Promise.all(['a', 'b'].map(eventKey => storeNotification({
        userId, type: 'badge', sourceId: 'streak', eventKey, message: 'Neue Auszeichnung'
    })));
    await serverStore().setDoc(doc(db, 'notificationOutbox', ids[0]), { userId, status: 'pending', message: 'Ausstehend' });
    assert.equal((await client.send('DELETE', inboxUrl + '/' + ids[0])).status, 200);
    assert.equal((await client.send('DELETE', '/api/user/account')).status, 200);
    for (const id of ids) assert.equal((await getDoc(doc(db, 'notifications', id))).exists(), false);
    assert.equal((await getDoc(doc(db, 'notificationOutbox', ids[0]))).exists(), false);
});

// ── DM choices (W-16) ───────────────────────────────────────────────────

const ALL_DMS = { reminders: true, changes: true, waitlist: true };
const settingsOf = async (client) => (await client.request('/api/user/settings')).json();
const saveSettings = (client, body) => client.send('PUT', '/api/user/settings', body);

test('settings report every DM kind as on until the member chooses', async () => {
    const newbie = await loginAs('newbie');
    assert.deepEqual(await settingsOf(newbie), { acceptInvitations: true, notifications: ALL_DMS });
});

test('saving one DM kind keeps invitations and the other kinds', async () => {
    const newbie = await loginAs('newbie');
    const off = await saveSettings(newbie, { notifications: { waitlist: false } });
    assert.equal(off.status, 200);
    const expected = { acceptInvitations: true, notifications: { ...ALL_DMS, waitlist: false } };
    assert.deepEqual(await off.json(), expected);
    assert.deepEqual(await settingsOf(newbie), expected);

    // The first-login dialog sends only acceptInvitations
    await saveSettings(newbie, { acceptInvitations: false });
    assert.deepEqual(await settingsOf(newbie), { acceptInvitations: false, notifications: { ...ALL_DMS, waitlist: false } });

    // Saving a kind no longer turns invitations back on
    await saveSettings(newbie, { notifications: { changes: false } });
    assert.deepEqual(await settingsOf(newbie), { acceptInvitations: false, notifications: { reminders: true, changes: false, waitlist: false } });

    // Text values and unknown kinds change nothing
    const ignored = await saveSettings(newbie, { acceptInvitations: 'true', notifications: { changes: 'true', waitlist: 1, polls: false } });
    assert.equal(ignored.status, 200);
    assert.deepEqual(await settingsOf(newbie), { acceptInvitations: false, notifications: { reminders: true, changes: false, waitlist: false } });

    // Back to the defaults for the tests that follow
    await saveSettings(newbie, { acceptInvitations: true, notifications: ALL_DMS });
    assert.deepEqual(await settingsOf(newbie), { acceptInvitations: true, notifications: ALL_DMS });
});

test('saving DM choices needs the CSRF token', async () => {
    const newbie = await loginAs('newbie');
    const res = await newbie.request('/api/user/settings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ notifications: { changes: false } })
    });
    assert.equal(res.status, 403);
    assert.equal((await settingsOf(newbie)).notifications.changes, true);
});

const RAIDER_ID = personaById('raider').userId;
const MEMBER_PERSONA_ID = personaById('member').userId;

test('a member with change DMs off gets neither the change DM nor the cancellation (W-16)', async () => {
    const admin = await loginAs('admin');
    const raider = await loginAs('raider');
    await saveSettings(raider, { notifications: { changes: false } });
    try {
        const fields = { title: 'Wackelkandidat', status: 'active', accessMode: 'open', approvalMode: 'instant', startDate: futureDate(5) };
        const event = await createEventAs(admin, fields);
        assert.equal((await addMember(admin, event.id, { userId: MEMBER_ID.DENNIS })).status, 201);
        assert.equal((await addMember(admin, event.id, { userId: RAIDER_ID })).status, 201);
        const before = { dennis: dmCount('Dennis'), lena: dmCount('Lena') };

        const moved = await admin.send('PUT', `/api/admin/events/${event.id}`, { ...fields, startDate: futureDate(6), notifyParticipants: true });
        assert.equal((await moved.json()).notifiedCount, 1);
        assert.deepEqual([dmCount('Dennis'), dmCount('Lena')], [before.dennis + 1, before.lena]);
        const [notice] = await changeNotices(admin, event.id);
        assert.match(notice.details, /^Notified 1 of 1 participants about changed Beginn; 1 opted out$/);

        const cancelled = await admin.send('PUT', `/api/admin/events/${event.id}/cancel`);
        assert.equal((await cancelled.json()).notifiedCount, 1);
        assert.deepEqual([dmCount('Dennis'), dmCount('Lena')], [before.dennis + 2, before.lena]);
        assert.equal((await (await admin.request(`/api/events/${event.id}?status=all`)).json()).status, 'cancelled');
        const { data: logs } = await (await admin.request('/api/admin/audit-log?limit=500')).json();
        assert.ok(logs.some(log => log.action === 'CANCEL_EVENT' && log.targetId === event.id && /notified 1 users; 1 opted out$/.test(log.details)));
    } finally {
        await saveSettings(raider, { notifications: ALL_DMS });
    }
});

test('waitlist DMs off: no DM for the waitlist, but the move-up DM still comes (W-16)', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    await saveSettings(member, { notifications: { waitlist: false } });
    // The instant move-up of this test needs the waitlist offers off (B-15)
    const botBefore = await changeBotSettings(admin, { waitlistConfirmation: false });
    try {
        const event = await createEventAs(admin, { title: 'Ein Platz', maxParticipants: 1 });
        const taken = await (await addMember(admin, event.id, { userId: MEMBER_ID.DENNIS })).json();
        const before = dmCount('Tom');

        const waiting = await (await member.send('POST', `/api/events/${event.id}/register`, {})).json();
        assert.equal(waiting.status, 'waitlisted', JSON.stringify(waiting));
        assert.equal(dmCount('Tom'), before);

        assert.equal((await admin.send('PUT', `/api/admin/registrations/${taken.id}/status`, { status: 'rejected' })).status, 200);
        const mine = await (await member.request(`/api/events/${event.id}/my-registration`)).json();
        assert.equal(mine.status, 'accepted');
        assert.equal(dmCount('Tom'), before + 1);
        assert.match(server.output().split(`DM an Tom (${MEMBER_PERSONA_ID})`).at(-1), /Ein Platz wurde frei/);
    } finally {
        await admin.send('PUT', '/api/admin/bot/settings', botBefore);
        await saveSettings(member, { notifications: ALL_DMS });
    }
});

test('status DMs still come with every DM kind switched off (W-16)', async () => {
    const admin = await loginAs('admin');
    const newbie = await loginAs('newbie');
    await saveSettings(newbie, { notifications: { reminders: false, changes: false, waitlist: false } });
    try {
        const event = await createEventAs(admin, { title: 'Mit Freigabe', approvalMode: 'manual' });
        const before = dmCount('Neo');
        const pending = await (await newbie.send('POST', `/api/events/${event.id}/register`, {})).json();
        assert.equal(pending.status, 'pending', JSON.stringify(pending));
        assert.equal(dmCount('Neo'), before + 1);

        assert.equal((await admin.send('PUT', `/api/admin/registrations/${pending.id}/status`, { status: 'accepted' })).status, 200);
        assert.equal(dmCount('Neo'), before + 2);
        assert.match(server.output().split('DM an Neo').at(-1), /du bist bei \*\*Mit Freigabe\*\* dabei/);
    } finally {
        await saveSettings(newbie, { notifications: ALL_DMS });
    }
});

// ── Member overview for admins (W-15) ─────────────────────────

const KIRA_ID = '200000000000000011';

test('the member list is for admins only', async () => {
    const visitor = createClient(server.baseUrl);
    assert.equal((await visitor.request('/api/admin/members')).status, 401);
    assert.equal((await visitor.request(`/api/admin/members/${KIRA_ID}`)).status, 401);
    const member = await loginAs('member');
    assert.equal((await member.request('/api/admin/members')).status, 403);
    assert.equal((await member.request(`/api/admin/members/${KIRA_ID}`)).status, 403);
});

test('admins get every stored member with numbers and last activity', async () => {
    const admin = await loginAs('admin');
    const res = await admin.request('/api/admin/members');
    assert.equal(res.status, 200);
    const text = await res.text();
    const { members } = JSON.parse(text);
    for (const id of [personaById('admin').userId, personaById('raider').userId, KIRA_ID]) {
        assert.ok(members.some(m => m.id === id), `missing ${id}`);
    }
    const kira = members.find(m => m.id === KIRA_ID);
    assert.equal(kira.displayName, 'Kira');
    assert.equal(kira.username, 'kira');
    assert.ok(kira.stats.registrations >= 2, 'Kira has seeded registrations');
    assert.deepEqual(Object.keys(kira.stats).sort(), ['attended', 'checkedIn', 'noShows', 'registrations']);
    assert.ok(kira.lastActiveAt, 'last activity is set');
    assert.ok(!text.includes(CHECKIN_CODE), 'no check-in code');
    assert.ok(!text.includes('notifications'), 'no DM choices in the list');
});

test('a member page shows account info and the full history without secrets', async () => {
    const admin = await loginAs('admin');
    const res = await admin.request(`/api/admin/members/${KIRA_ID}`);
    assert.equal(res.status, 200);
    const text = await res.text();
    const detail = JSON.parse(text);
    assert.equal(detail.member.id, KIRA_ID);
    assert.equal(detail.member.acceptInvitations, true);
    assert.deepEqual(detail.member.notifications, { reminders: true, changes: false, waitlist: true });
    assert.ok(detail.member.createdAt);
    assert.equal(detail.stats.registrations, detail.history.length);
    assert.ok(detail.history.some(row => row.source === 'discord'), 'Kira registered through Discord');
    for (const row of detail.history) {
        assert.equal(typeof row.noShow, 'boolean');
        assert.ok(['web', 'discord', 'admin'].includes(row.source));
    }
    for (const secret of [CHECKIN_CODE, '481516', 'formAnswers', 'KiraX', 'checkinCode']) {
        assert.ok(!text.includes(secret), `detail leaks ${secret}`);
    }
});

test('an unknown member is answered with 404', async () => {
    const admin = await loginAs('admin');
    const res = await admin.request('/api/admin/members/123');
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: 'Mitglied nicht gefunden.' });
});

// ── Evaluations for admins (W-14) ─────────────────────────────

test('automation rules stay admin only and simulation cannot send, write or enable a forbidden role', async t => {
    const url = '/api/admin/rules';
    const guest = createClient(server.baseUrl);
    const [admin, member] = await Promise.all([loginAs('admin'), loginAs('member')]);
    const { db, doc, collection, getDocs, getDoc, deleteDoc } = serverStore();
    const counts = async () => Promise.all(['automationRules', 'automationRuns', 'auditLogs'].map(async name =>
        (await getDocs(collection(db, name))).size));
    assert.equal((await guest.request(url)).status, 401);
    assert.equal((await member.request(url)).status, 403);
    const data = await (await admin.request(url)).json();
    assert.equal(data.templates.length, 3);
    const before = await counts();
    assert.equal((await member.send('POST', url, data.templates[0])).status, 403);
    const output = server.output().length;
    for (const template of data.templates) {
        const result = await admin.send('POST', url + '/test', template);
        assert.equal(result.status, 200, await result.clone().text());
        assert.ok((await result.json()).steps.length);
    }
    const illegal = { ...data.templates[1].rule, actions: [{ kind: 'role', roleId: ROLE_ID.ADMIN }] };
    assert.equal((await admin.send('POST', url, { rule: illegal })).status, 400);
    assert.doesNotMatch(server.output().slice(output), /Plugin-Nachricht|Rolle .* vergeben/);
    assert.deepEqual(await counts(), before);
    const created = await admin.send('POST', url, { rule: { ...data.templates[0].rule, eventId: EVENT_ID.OPEN } });
    assert.equal(created.status, 201);
    const rule = await created.json();
    const ref = doc(db, 'automationRules', rule.id);
    t.after(() => deleteDoc(ref));
    assert.equal(rule.active, false);
    const change = (user, fields) => user.send('POST', url + '/' + rule.id + '/state', fields);
    const body = { version: 1, active: true, confirmed: true };
    assert.equal((await change(admin, { ...body, confirmed: false })).status, 400);
    assert.equal((await change(member, body)).status, 403);
    assert.equal((await getDoc(ref)).data().active, false);
    assert.equal((await change(admin, body)).status, 200);
    assert.equal((await change(admin, body)).status, 409);
    assert.equal((await change(admin, { active: false, version: 2 })).status, 200);
    assert.equal((await getDoc(ref)).data().active, false);
});

test('audit search, export and storage diagnostics require admin and never serialize secrets', async t => {
    const guest = createClient(server.baseUrl);
    const [admin, member] = await Promise.all([loginAs('admin'), loginAs('member')]);
    const api = '/api/admin/audit-log';
    const metrics = '/api/admin/system/diagnostics';
    const { db, doc, setDoc, deleteDoc, getDoc } = serverStore();
    const ref = doc(db, 'auditLogs', 'audit-filter-test');
    const entry = { action: 'UPDATE_SYSTEM_SETTINGS', adminId: '4142', targetId: 'settings', timestamp: '2026-01-03T19:00:00Z',
        details: { keys: ['SERVER_NAME'], config: { token: 'private-value' }, formAnswers: { Name: 'private-value' } } };
    t.after(() => deleteDoc(ref));
    await setDoc(ref, entry);
    for (const path of [api, api + '/export', metrics]) {
        assert.equal((await guest.request(path)).status, 401);
        assert.equal((await member.request(path)).status, 403);
    }
    const query = '?actor=4142&from=2026-01-03&to=2026-01-03&action=UPDATE_SYSTEM_SETTINGS';
    const found = await (await admin.request(api + query)).json();
    assert.equal(found.data.length, 1);
    assert.deepEqual(found.data[0].details, { keys: ['SERVER_NAME'] });
    assert.equal((await (await admin.request(api + '?q=private-value')).json()).meta.total, 0);
    const exportResponse = await admin.request(api + '/export' + query);
    assert.match(exportResponse.headers.get('content-type'), /text\/csv/);
    const csv = await exportResponse.text();
    assert.doesNotMatch(csv, /private-value/);
    assert.match(csv, /SERVER_NAME/);
    const data = await (await admin.request(metrics)).json();
    assert.ok(data.storage.updatedAt && data.storage.dataBytes > 0);
    assert.ok(data.services.some(row => row.id === 'database' && row.lastSuccessAt));
    assert.deepEqual((await getDoc(ref)).data(), entry);
});

test('delegated insights grant comparisons without member rankings or write access', async t => {
    const guest = createClient(server.baseUrl);
    const [admin, member] = await Promise.all([loginAs('admin'), loginAs('member')]);
    const url = '/api/management/insights?range=90';
    const { db, doc, setDoc, deleteDoc, getDoc } = serverStore();
    const ref = doc(db, 'permissionRoles', 'config');
    const before = (await getDoc(ref)).data();
    t.after(() => before ? setDoc(ref, before) : deleteDoc(ref));
    await setDoc(ref, { roles: [] });
    assert.equal((await guest.request(url)).status, 401);
    assert.equal((await member.request(url)).status, 403);
    const full = await (await admin.request(url)).json();
    assert.ok(full.comparison && full.series.length && full.members);
    await setDoc(ref, { roles: [{ discordRoleIds: [ROLE_ID.MEMBER], permissions: ['insights.read'] }] });
    const answer = await member.request(url);
    assert.equal(answer.status, 200);
    assert.match(answer.headers.get('cache-control'), /no-store/);
    const data = await answer.json();
    assert.equal(data.members, undefined);
    assert.ok(data.period.from && data.comparison.from);
    assert.equal((await member.request('/api/admin/insights')).status, 403);
    const target = doc(db, 'events', EVENT_ID.OPEN);
    const event = (await getDoc(target)).data();
    assert.equal((await member.send('PUT', '/api/event-management/' + EVENT_ID.OPEN, { title: 'Auswertung' })).status, 403);
    assert.deepEqual((await getDoc(target)).data(), event);
});

test('the evaluations are for admins only', async () => {
    assert.equal((await createClient(server.baseUrl).request('/api/admin/insights')).status, 401);
    const member = await loginAs('member');
    assert.equal((await member.request('/api/admin/insights')).status, 403);
});

test('admins get the evaluations of 90 days by default and of every past event with range all', async () => {
    const admin = await loginAs('admin');
    const res = await admin.request('/api/admin/insights');
    assert.equal(res.status, 200);
    const recent = await res.json();
    assert.equal(recent.range, '90');
    assert.deepEqual(Object.keys(recent).sort(), ['categories', 'events', 'members', 'range', 'totals']);
    assert.equal(recent.totals.events, recent.events.length);

    const allRes = await admin.request('/api/admin/insights?range=all');
    const text = await allRes.text();
    const all = JSON.parse(text);
    assert.equal(all.range, 'all');
    assert.ok(all.events.some(row => row.title === 'Sommerfest'), 'the archived summer party is evaluated');
    assert.ok(all.totals.events >= recent.totals.events);
    assert.ok(all.categories.length >= 1);
    for (const secret of [CHECKIN_CODE, '481516', 'KiraX', 'formAnswers', 'checkinCode', 'notifications']) {
        assert.ok(!text.includes(secret), `evaluations leak ${secret}`);
    }
});

test('an unknown range is refused', async () => {
    const admin = await loginAs('admin');
    const res = await admin.request('/api/admin/insights?range=7');
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'Ungültiger Zeitraum.' });
});

// ── Message to all participants (W-09) ────────────────────────

test('the recipient counts are for admins and contain only numbers', async () => {
    const member = await loginAs('member');
    assert.equal((await member.request(`/api/admin/events/${EVENT_ID.OPEN}/message-recipients`)).status, 403);
    const admin = await loginAs('admin');
    const res = await admin.request(`/api/admin/events/${EVENT_ID.OPEN}/message-recipients`);
    assert.equal(res.status, 200);
    const counts = await res.json();
    assert.deepEqual(Object.keys(counts).sort(), ['accepted', 'all']);
    assert.ok(Number.isInteger(counts.accepted) && counts.accepted > 0);
    assert.ok(counts.all >= counts.accepted);
    assert.equal((await admin.request('/api/admin/events/gibt-es-nicht/message-recipients')).status, 404);
});

test('sending a message is refused without CSRF token, for members and for bad input', async () => {
    const url = `/api/admin/events/${EVENT_ID.OPEN}/message`;
    const member = await loginAs('member');
    assert.equal((await member.send('POST', url, { text: 'Hi', group: 'accepted' })).status, 403);
    const admin = await loginAs('admin');
    const noToken = await admin.request(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Hi', group: 'accepted' })
    });
    assert.equal(noToken.status, 403);

    const badGroup = await admin.send('POST', url, { text: 'Hi', group: 'x' });
    assert.equal(badGroup.status, 400);
    assert.deepEqual(await badGroup.json(), { error: 'Ungültige Empfängerauswahl.' });
    const blank = await admin.send('POST', url, { text: '   ', group: 'accepted' });
    assert.equal(blank.status, 400);
    assert.deepEqual(await blank.json(), { error: 'Bitte gib eine Nachricht ein.' });
    const missing = await admin.send('POST', '/api/admin/events/gibt-es-nicht/message', { text: 'Hi', group: 'accepted' });
    assert.equal(missing.status, 404);
});

test('a message to an event without accepted participants is refused and not logged', async () => {
    const admin = await loginAs('admin');
    const before = (await (await admin.request('/api/admin/audit-log?limit=100')).json()).data
        .filter(entry => entry.action === 'MESSAGE_PARTICIPANTS').length;
    const res = await admin.send('POST', `/api/admin/events/${EVENT_ID.DRAFT}/message`, { text: 'Niemand da?', group: 'accepted' });
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'Niemand in dieser Auswahl.' });
    const after = (await (await admin.request('/api/admin/audit-log?limit=100')).json()).data
        .filter(entry => entry.action === 'MESSAGE_PARTICIPANTS').length;
    assert.equal(after, before);
});

test('a message reaches every accepted participant, also with DM choices off, and is logged (W-09)', async () => {
    const admin = await loginAs('admin');
    const counts = await (await admin.request(`/api/admin/events/${EVENT_ID.OPEN}/message-recipients`)).json();
    const text = `Treffpunkt ist heute Tor 2 (${Date.now()}).`;
    const outputBefore = server.output().length;

    const res = await admin.send('POST', `/api/admin/events/${EVENT_ID.OPEN}/message`, { text, group: 'accepted' });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { recipients: counts.accepted, delivered: counts.accepted });

    const log = server.output().slice(outputBefore);
    assert.equal(log.split('DM an ').length - 1, counts.accepted);
    assert.match(log, /DM an Kira/, 'Kira switched change DMs off and still gets the message');
    assert.ok(log.includes(text));
    assert.match(log, /Nachricht zum Event/);
    assert.match(log, /Mori \(Admin\)/);

    const { data: logs } = await (await admin.request('/api/admin/audit-log?limit=100')).json();
    const entry = logs.find(item => item.action === 'MESSAGE_PARTICIPANTS' && item.details.includes(text.slice(0, 20)));
    assert.ok(entry, 'audit entry written');
    assert.equal(entry.targetId, EVENT_ID.OPEN);
    assert.match(entry.details, new RegExp(`${counts.accepted}/${counts.accepted} zugestellt`));
});

// ── Banner upload (W-12) ────────────────────────────────────────────────

const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46]);
const UPLOAD_TYPE_ERROR = 'Nur PNG-, JPEG-, WebP- oder GIF-Bilder sind erlaubt.';

const bannerFiles = () => (fs.existsSync(path.join(uploadDir, 'banners')) ? fs.readdirSync(path.join(uploadDir, 'banners')).sort() : []);

/** POST raw bytes to the banner upload with the CSRF token of the session. */
async function uploadBanner(client, body, contentType = 'image/png', { csrf = true } = {}) {
    const { token } = await (await client.request('/api/csrf-token')).json();
    const headers = { 'Content-Type': contentType };
    if (csrf) headers['X-CSRF-TOKEN'] = token;
    return client.request('/api/admin/uploads/banner', { method: 'POST', headers, body });
}

test('an admin uploads a PNG banner that everyone can fetch', async () => {
    const admin = await loginAs('admin');
    const res = await uploadBanner(admin, PNG_BYTES);
    assert.equal(res.status, 200);
    const { bannerUrl } = await res.json();
    assert.match(bannerUrl, /^\/uploads\/banners\/[0-9a-f-]{36}\.png$/);

    const image = await createClient(server.baseUrl).request(bannerUrl);
    assert.equal(image.status, 200);
    assert.match(image.headers.get('content-type'), /^image\/png/);
    assert.equal(image.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(image.headers.get('set-cookie'), null, 'fetching a banner creates no session');
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), PNG_BYTES);

    const { data: logs } = await (await admin.request('/api/admin/audit-log?limit=100')).json();
    assert.ok(logs.some(item => item.action === 'UPLOAD_BANNER' && item.details.includes(path.basename(bannerUrl))), 'audit entry');
});

test('the stored type follows the content, not the declared type', async () => {
    const admin = await loginAs('admin');
    const res = await uploadBanner(admin, JPEG_BYTES, 'image/png');
    assert.equal(res.status, 200);
    assert.match((await res.json()).bannerUrl, /\.jpg$/);
});

test('uploads that are no allowed image, too large or empty are refused and leave no file', async () => {
    const admin = await loginAs('admin');
    const before = bannerFiles();
    const cases = [
        [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'image/png', 400, UPLOAD_TYPE_ERROR],
        [Buffer.from('<!doctype html><p>hi</p>'), 'text/html', 400, UPLOAD_TYPE_ERROR],
        [Buffer.concat([PNG_BYTES, Buffer.alloc(5 * 1024 * 1024)]), 'image/png', 413, 'Das Bild darf höchstens 5 MB groß sein.'],
        [Buffer.alloc(0), 'image/png', 400, 'Keine Bilddatei empfangen.']
    ];
    for (const [body, type, status, error] of cases) {
        const res = await uploadBanner(admin, body, type);
        assert.equal(res.status, status, error);
        assert.deepEqual(await res.json(), { error });
    }
    assert.deepEqual(bannerFiles(), before);
});

test('only admins with a CSRF token can upload a banner', async () => {
    const before = bannerFiles();
    const member = await loginAs('member');
    assert.equal((await uploadBanner(member, PNG_BYTES)).status, 403);
    const admin = await loginAs('admin');
    const noToken = await uploadBanner(admin, PNG_BYTES, 'image/png', { csrf: false });
    assert.equal(noToken.status, 403);
    assert.match((await noToken.json()).error, /CSRF/);
    assert.deepEqual(bannerFiles(), before);
});

test('the banner folder serves nothing but uploaded banners', async () => {
    fs.mkdirSync(path.join(uploadDir, 'banners'), { recursive: true });
    fs.writeFileSync(path.join(uploadDir, 'banners', 'notes.txt'), 'secret');
    const client = createClient(server.baseUrl);
    for (const pathname of ['/uploads/banners/notes.txt', '/uploads/banners/', '/uploads/banners/..%2Fdems.sqlite',
        '/uploads/banners/x%2F..%2F..%2Fpackage.json', '/uploads/banners/0f8fad5b-d9cb-469f-a165-70867728950e.png']) {
        assert.equal((await client.request(pathname)).status, 404, pathname);
    }
});

// ── Banner clean-up (W-12) ──────────────────────────────────────────────

const bannerExists = (bannerUrl) => fs.existsSync(path.join(uploadDir, 'banners', path.basename(bannerUrl)));

async function eventWithUpload(admin, fields = {}) {
    const { bannerUrl } = await (await uploadBanner(admin, PNG_BYTES)).json();
    const res = await admin.send('POST', '/api/admin/events', { title: 'Aufräumtest', status: 'draft', bannerUrl, ...fields });
    assert.equal(res.status, 200);
    return { bannerUrl, body: await res.json() };
}

test('replacing or clearing an uploaded banner deletes the old file', async () => {
    const admin = await loginAs('admin');
    const { bannerUrl: first, body } = await eventWithUpload(admin);
    const { bannerUrl: second } = await (await uploadBanner(admin, PNG_BYTES)).json();

    const replaced = await admin.send('PUT', `/api/admin/events/${body.id}`, { title: 'Aufräumtest', status: 'draft', bannerUrl: second });
    assert.equal(replaced.status, 200);
    assert.equal(bannerExists(first), false, 'old banner deleted');
    assert.equal(bannerExists(second), true);

    const unchanged = await admin.send('PUT', `/api/admin/events/${body.id}`, { title: 'Aufräumtest 2', status: 'draft', bannerUrl: second });
    assert.equal(unchanged.status, 200);
    assert.equal(bannerExists(second), true, 'saving the same banner keeps it');

    const cleared = await admin.send('PUT', `/api/admin/events/${body.id}`, { title: 'Aufräumtest', status: 'draft', bannerUrl: '' });
    assert.equal(cleared.status, 200);
    assert.equal(bannerExists(second), false);
});

test('deleting an event deletes its banner unless a duplicate still uses it', async () => {
    const admin = await loginAs('admin');
    const { bannerUrl, body } = await eventWithUpload(admin);
    const copy = await (await admin.send('POST', `/api/admin/events/${body.id}/duplicate`)).json();
    assert.equal(copy.bannerUrl, bannerUrl);

    assert.equal((await admin.send('DELETE', `/api/admin/events/${body.id}`)).status, 200);
    assert.equal(bannerExists(bannerUrl), true, 'the copy still uses it');
    assert.equal((await admin.send('DELETE', `/api/admin/events/${copy.id}`)).status, 200);
    assert.equal(bannerExists(bannerUrl), false);
});

test('deleting a series deletes the banner its dates share', async () => {
    const admin = await loginAs('admin');
    const start = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const until = new Date(start.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const { bannerUrl, body } = await eventWithUpload(admin, {
        status: 'active', startDate: start.toISOString(), recurring: true, recurringInterval: 'weekly', recurringUntil: until
    });
    assert.equal(body.count, 3);
    const seriesId = body.events[0].seriesId;
    assert.equal((await admin.send('DELETE', `/api/admin/events/series/${seriesId}`)).status, 200);
    assert.equal(bannerExists(bannerUrl), false);
});

test('an external banner URL never touches the banner folder', async () => {
    const admin = await loginAs('admin');
    const before = bannerFiles();
    const res = await admin.send('POST', '/api/admin/events', { title: 'Extern', status: 'draft', bannerUrl: 'https://example.com/a.png' });
    const { id } = await res.json();
    await admin.send('PUT', `/api/admin/events/${id}`, { title: 'Extern', status: 'draft', bannerUrl: '' });
    await admin.send('DELETE', `/api/admin/events/${id}`);
    assert.deepEqual(bannerFiles(), before);
});

test('the system reset of the events deletes their uploaded banners', async () => {
    // Own server: the reset wipes every event
    const tmpDir = createTempDir('reset-banners');
    const ownUploads = path.join(tmpDir, 'uploads');
    const own = await startServer('dev/start.js', { DEV_SQLITE_PATH: path.join(tmpDir, 'dev.sqlite'), DEV_UPLOAD_DIR: ownUploads });
    try {
        const admin = createClient(own.baseUrl);
        assert.equal((await admin.request('/auth/dev-login/admin')).status, 302);
        const { bannerUrl } = await (await uploadBanner(admin, PNG_BYTES)).json();
        assert.equal((await admin.send('POST', '/api/admin/events', { title: 'Reset', status: 'draft', bannerUrl })).status, 200);
        const file = path.join(ownUploads, 'banners', path.basename(bannerUrl));
        assert.equal(fs.existsSync(file), true);

        const res = await admin.send('DELETE', '/api/admin/reset', { password: 'dev', targets: ['events'] });
        assert.equal(res.status, 200);
        assert.equal(fs.existsSync(file), false);
    } finally {
        await own.stop();
    }
});

test('the startup sweep deletes old unused uploads and keeps young ones', async () => {
    const tmpDir = createTempDir('sweep-banners');
    const ownUploads = path.join(tmpDir, 'uploads');
    const dir = path.join(ownUploads, 'banners');
    fs.mkdirSync(dir, { recursive: true });
    const oldFile = path.join(dir, '0f8fad5b-d9cb-469f-a165-70867728950e.png');
    const youngFile = path.join(dir, '1f8fad5b-d9cb-469f-a165-70867728950e.png');
    fs.writeFileSync(oldFile, PNG_BYTES);
    fs.writeFileSync(youngFile, PNG_BYTES);
    const longAgo = new Date(Date.now() - 25 * 60 * 60 * 1000);
    fs.utimesSync(oldFile, longAgo, longAgo);

    const own = await startServer('dev/start.js', { DEV_SQLITE_PATH: path.join(tmpDir, 'dev.sqlite'), DEV_UPLOAD_DIR: ownUploads });
    try {
        await own.waitForOutput('verwaiste Banner', 10000);
        assert.equal(fs.existsSync(oldFile), false);
        assert.equal(fs.existsSync(youngFile), true);
    } finally {
        await own.stop();
    }
});

test('the wizard preview shows an uploaded banner with its absolute address', async () => {
    const admin = await loginAs('admin');
    const { bannerUrl } = await (await uploadBanner(admin, PNG_BYTES)).json();
    const res = await admin.send('POST', '/api/admin/events/preview', { title: 'Vorschau', bannerUrl });
    assert.equal(res.status, 200);
    const gallery = previewContainer(await res.json()).components.find(component => component.type === 12);
    const imageUrl = gallery.items[0].media.url;
    assert.ok(imageUrl.endsWith(bannerUrl), imageUrl);
    assert.match(imageUrl, /^http:\/\/localhost:\d+\/uploads\/banners\//);
});

// ── Bulk actions on registrations (W-08) ────────────────────────────────

const { MEMBERS } = require('../dev/mockGuild');

/** Firestore-style access to the database of the test server (SQLite, WAL). */
function serverStore() {
    // Match the test server's isolated environment even when the shell sets PostgreSQL.
    delete process.env.DATABASE_URL;
    delete process.env.PGHOST;
    process.env.SQLITE_PATH = devDbPath;
    return require('../firebaseAdmin');
}

let bulkMinute = 0;
/**
 * Event of the admin with registrations written straight into the database.
 *
 * @param {Object} admin -> Logged-in admin client.
 * @param {Object} fields -> Event fields.
 * @param {Array<Object>} regs -> `{ key, status, member, ...fields }` per registration.
 * @returns {Promise<{ eventId: string, ids: Object<string, string> }>} -> Registration id per key.
 */
async function eventWithRegistrations(admin, fields, regs) {
    const start = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const res = await admin.send('POST', '/api/admin/events', { title: 'Sammelaktion', status: 'active', startDate: start, approvalMode: 'manual', ...fields });
    assert.equal(res.status, 200, await res.clone().text());
    const { id: eventId } = await res.json();
    const { db, doc, setDoc } = serverStore();
    const ids = {};
    for (const { key, status, member, ...rest } of regs) {
        const id = `bulk-${eventId}-${key}`;
        ids[key] = id;
        await setDoc(doc(db, 'registrations', id), {
            eventId, userId: member.userId, userName: member.displayName, status, source: 'web', formAnswers: {},
            createdAt: new Date(Date.UTC(2026, 9, 1, 10, bulkMinute++)).toISOString(), ...rest
        });
    }
    return { eventId, ids };
}

async function registrationOf(id) {
    const { db, doc, getDoc } = serverStore();
    return (await getDoc(doc(db, 'registrations', id))).data();
}

const bulk = (client, eventId, body) => client.send('POST', `/api/admin/events/${eventId}/registrations/bulk`, body);
const [KIRA, JONAS, AYLIN, BEN, CHIARA, DENNIS, ELIF, FELIX, GRETA] = MEMBERS;

test('management tasks filter by event and reject stale single and bulk decisions', async t => {
    const [guest, member, admin] = [createClient(server.baseUrl), await loginAs('member'), await loginAs('admin')];
    const url = '/api/management/tasks';
    assert.equal((await guest.request(url)).status, 401);
    const { db, doc, updateDoc } = serverStore();
    const { eventId, ids } = await eventWithRegistrations(admin, { title: 'Mein Termin' }, [
        { key: 'a', member: KIRA, status: 'pending' }, { key: 'b', member: JONAS, status: 'pending' },
        { key: 'c', member: AYLIN, status: 'pending' }
    ]);
    const other = await eventWithRegistrations(admin, { title: 'Fremder Termin' }, [{ key: 'f', member: DENNIS, status: 'pending' }]);
    t.after(async () => {
        for (const id of [eventId, other.eventId]) await admin.send('DELETE', '/api/admin/events/' + id);
    });
    const read = async c => (await c.request(url)).json();
    const decide = (id, selected, action = 'accept') => member.send('POST', url + '/' + id, { action, ids: selected });
    assert.equal((await member.request(url)).status, 403);
    assert.equal((await decide(eventId, [ids.a])).status, 403);
    assert.equal((await registrationOf(ids.a)).status, 'pending');
    assert.ok((await read(admin)).counts.pending >= 4);
    await updateDoc(doc(db, 'events', eventId), { coOrganizers: [{ userId: personaById('member').userId, registrations: true }] });
    const pending = await read(member);
    assert.equal(pending.counts.pending, 3);
    assert.equal(pending.items.length, 1);
    assert.doesNotMatch(JSON.stringify(pending), /Fremder Termin|formAnswers/);
    assert.equal((await decide(other.eventId, [other.ids.f])).status, 403);
    assert.equal((await decide(eventId, [ids.a, other.ids.f])).status, 409);
    assert.equal((await registrationOf(other.ids.f)).status, 'pending');
    await updateDoc(doc(db, 'registrations', ids.a), { status: 'accepted' });
    assert.equal((await decide(eventId, [ids.a], 'reject')).status, 409);
    assert.equal((await decide(eventId, [ids.a, ids.b], 'reject')).status, 409);
    assert.equal((await registrationOf(ids.a)).status, 'accepted');
    assert.equal((await registrationOf(ids.b)).status, 'pending');
    assert.equal((await read(member)).counts.pending, 2);
    assert.equal((await decide(eventId, [ids.b, ids.c])).status, 200);
    assert.equal((await read(member)).counts.pending, 0);
    assert.equal((await registrationOf(ids.b)).status, 'accepted');
});

test('an admin accepts three pending registrations in one request', async () => {
    const admin = await loginAs('admin');
    const { eventId, ids } = await eventWithRegistrations(admin, {}, [
        { key: 'a', status: 'pending', member: KIRA },
        { key: 'b', status: 'pending', member: JONAS },
        { key: 'c', status: 'pending', member: AYLIN }
    ]);
    const outputBefore = server.output().length;
    const res = await bulk(admin, eventId, { action: 'accept', ids: Object.values(ids) });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual([body.accepted, body.waitlisted, body.rejected, body.full, body.skipped], [3, 0, 0, 0, 0]);
    for (const id of Object.values(ids)) assert.equal((await registrationOf(id)).status, 'accepted');

    const log = server.output().slice(outputBefore);
    for (const member of [KIRA, JONAS, AYLIN]) assert.match(log, new RegExp(`DM an ${member.displayName}`));
    // The seed has a global accepted template
    assert.match(log, /du bist bei \*\*Sammelaktion\*\* dabei/);

    const { data: logs } = await (await admin.request('/api/admin/audit-log?limit=100')).json();
    const entries = logs.filter(item => item.action === 'BULK_UPDATE_REGISTRATIONS' && item.targetId === eventId);
    assert.equal(entries.length, 1);
    assert.match(entries[0].details, /3 angenommen/);
});

test('an admin decides the bench one by one; leaving it counts as registered now (B-17)', async () => {
    const admin = await loginAs('admin');
    const { eventId, ids } = await eventWithRegistrations(admin, { maxParticipants: 1, allowTentative: true }, [
        { key: 'held', status: 'accepted', member: KIRA },
        { key: 'wait', status: 'waitlisted', member: JONAS },
        { key: 'up', status: 'tentative', member: AYLIN },
        { key: 'back', status: 'tentative', member: BEN },
        { key: 'out', status: 'tentative', member: CHIARA }
    ]);
    const before = await registrationOf(ids.up);
    const outputBefore = server.output().length;

    const accepted = await admin.send('PUT', `/api/admin/registrations/${ids.up}/status`, { status: 'accepted' });
    assert.equal(accepted.status, 200);
    const up = await registrationOf(ids.up);
    assert.equal(up.status, 'accepted');
    assert.ok(up.createdAt > before.createdAt);
    assert.match(server.output().slice(outputBefore), /DM an Aylin/);

    assert.equal((await admin.send('PUT', `/api/admin/registrations/${ids.back}/status`, { status: 'waitlisted' })).status, 200);
    const waiting = await (await admin.request(`/api/admin/events/${eventId}/registrations`)).json();
    const positionOf = (id) => waiting.data.find(reg => reg.id === id).waitlistPosition;
    // Behind Jonas, although Ben answered „Vielleicht“ earlier
    assert.deepEqual(positionOf(ids.wait), { position: 1, total: 2 });
    assert.deepEqual(positionOf(ids.back), { position: 2, total: 2 });

    assert.equal((await admin.send('PUT', `/api/admin/registrations/${ids.out}/status`, { status: 'rejected' })).status, 200);
    assert.equal((await registrationOf(ids.out)).status, 'rejected');

    const { data: logs } = await (await admin.request('/api/admin/audit-log?limit=100')).json();
    assert.ok(logs.some(item => item.action === 'UPDATE_REGISTRATION_STATUS' && item.targetId === ids.up));
});

test('a bulk action takes the bench along and counts it as registered now (B-17)', async () => {
    const admin = await loginAs('admin');
    const { eventId, ids } = await eventWithRegistrations(admin, { maxParticipants: 1, allowTentative: true }, [
        { key: 'first', status: 'tentative', member: DENNIS },
        { key: 'second', status: 'tentative', member: ELIF }
    ]);
    const before = await registrationOf(ids.second);
    const body = await (await bulk(admin, eventId, { action: 'accept', ids: [ids.first, ids.second] })).json();
    assert.deepEqual([body.accepted, body.waitlisted, body.full, body.skipped], [1, 1, 1, 0]);
    assert.equal((await registrationOf(ids.first)).status, 'accepted');
    const second = await registrationOf(ids.second);
    assert.equal(second.status, 'waitlisted');
    assert.ok(second.createdAt > before.createdAt);
});

test('admin, bot center and profile stats count the bench (B-17)', async () => {
    const admin = await loginAs('admin');
    const statsBefore = (await (await admin.request('/api/admin/stats')).json()).registrations;
    const raider = personaById('raider');
    const { eventId } = await eventWithRegistrations(admin, { allowTentative: true }, [
        { key: 'one', status: 'tentative', member: FELIX },
        { key: 'own', status: 'tentative', member: { userId: raider.userId, displayName: raider.displayName } }
    ]);
    const stats = (await (await admin.request('/api/admin/stats')).json()).registrations;
    assert.equal(stats.tentative, (statsBefore.tentative || 0) + 2);
    assert.equal(stats.pending, statsBefore.pending);

    const running = await (await admin.request('/api/admin/bot/running-events')).json();
    assert.equal(running.find(event => event.id === eventId).registrationStats.tentative, 2);

    const member = await loginAs('raider');
    const profile = await (await member.request('/api/user/profile')).json();
    assert.ok(profile.stats.tentative >= 1);
});

test('a bulk accept stops at the participant limit and reports the rest', async () => {
    const admin = await loginAs('admin');
    const { eventId, ids } = await eventWithRegistrations(admin, { maxParticipants: 3 }, [
        { key: 'held', status: 'accepted', member: KIRA },
        { key: 'old', status: 'pending', member: JONAS },
        { key: 'mid', status: 'pending', member: AYLIN },
        { key: 'new', status: 'pending', member: BEN }
    ]);
    const outputBefore = server.output().length;
    const body = await (await bulk(admin, eventId, { action: 'accept', ids: [ids.new, ids.old, ids.mid] })).json();
    assert.deepEqual([body.accepted, body.waitlisted, body.full], [2, 1, 1]);
    assert.equal((await registrationOf(ids.old)).status, 'accepted');
    assert.equal((await registrationOf(ids.mid)).status, 'accepted');
    assert.equal((await registrationOf(ids.new)).status, 'waitlisted');
    assert.match(server.output().slice(outputBefore), /DM an Ben[\s\S]*Warteliste/);
});

test('a bulk reject skips unfitting registrations and lets the waitlist move up', async () => {
    const admin = await loginAs('admin');
    const { eventId, ids } = await eventWithRegistrations(admin, { maxParticipants: 2, approvalMode: 'instant' }, [
        { key: 'a1', status: 'accepted', member: KIRA },
        { key: 'a2', status: 'accepted', member: JONAS },
        { key: 'gone', status: 'rejected', member: AYLIN },
        { key: 'wait', status: 'waitlisted', member: BEN }
    ]);
    const body = await (await bulk(admin, eventId, { action: 'reject', ids: [ids.a1, ids.gone] })).json();
    assert.deepEqual([body.rejected, body.skipped], [1, 1]);
    assert.equal((await registrationOf(ids.a1)).status, 'rejected');
    assert.equal((await registrationOf(ids.gone)).status, 'rejected');
    assert.notEqual((await registrationOf(ids.wait)).status, 'waitlisted', 'Ben moved up');
});

test('a bulk waitlist clears slot and check-in', async () => {
    const admin = await loginAs('admin');
    const slots = [{ name: 'Tank', emoji: '🛡️', capacity: 2 }];
    const create = await admin.send('POST', '/api/admin/events', { title: 'Slot-Sammelaktion', status: 'active', startDate: new Date(Date.now() + 86_400_000).toISOString(), slots });
    const event = await create.json();
    const slotId = event.slots[0].id;
    const { db, doc, setDoc } = serverStore();
    const id = `bulk-${event.id}-in`;
    await setDoc(doc(db, 'registrations', id), {
        eventId: event.id, userId: CHIARA.userId, userName: CHIARA.displayName, status: 'accepted', slotId, preferredSlotId: slotId,
        checkedIn: true, checkedInAt: new Date().toISOString(), createdAt: new Date().toISOString()
    });
    const body = await (await bulk(admin, event.id, { action: 'waitlist', ids: [id] })).json();
    assert.equal(body.waitlisted, 1);
    const stored = await registrationOf(id);
    assert.deepEqual([stored.status, stored.slotId, stored.checkedIn], ['waitlisted', null, false]);
});

test('a member who switched the waitlist DM off gets none from a bulk action', async () => {
    const admin = await loginAs('admin');
    const { db, doc, setDoc } = serverStore();
    await setDoc(doc(db, 'users', DENNIS.userId), { id: DENNIS.userId, username: DENNIS.username, notifications: { waitlist: false } }, { merge: true });
    const { eventId, ids } = await eventWithRegistrations(admin, {}, [
        { key: 'quiet', status: 'pending', member: DENNIS },
        { key: 'loud', status: 'pending', member: ELIF }
    ]);
    const outputBefore = server.output().length;
    const body = await (await bulk(admin, eventId, { action: 'waitlist', ids: Object.values(ids) })).json();
    assert.equal(body.waitlisted, 2);
    const log = server.output().slice(outputBefore);
    assert.match(log, /DM an Elif/);
    assert.doesNotMatch(log, /DM an Dennis/);
});

test('a bulk action refuses wrong input, unknown events, members and missing CSRF', async () => {
    const admin = await loginAs('admin');
    const { eventId, ids } = await eventWithRegistrations(admin, {}, [{ key: 'x', status: 'pending', member: FELIX }]);
    const tooMany = Array.from({ length: 201 }, (_, i) => `id-${i}`);
    for (const [body, error] of [
        [{ action: 'delete', ids: [ids.x] }, 'Ungültige Sammelaktion.'],
        [{ action: 'accept', ids: [] }, 'Bitte 1 bis 200 Anmeldungen auswählen.'],
        [{ action: 'accept', ids: tooMany }, 'Bitte 1 bis 200 Anmeldungen auswählen.'],
        [{ action: 'accept' }, 'Bitte 1 bis 200 Anmeldungen auswählen.']
    ]) {
        const res = await bulk(admin, eventId, body);
        assert.equal(res.status, 400, JSON.stringify(body).slice(0, 60));
        assert.equal((await res.json()).error, error);
    }
    assert.equal((await bulk(admin, 'no-such-event', { action: 'accept', ids: [ids.x] })).status, 404);

    const member = await loginAs('member');
    assert.equal((await bulk(member, eventId, { action: 'accept', ids: [ids.x] })).status, 403);
    const noToken = await admin.request(`/api/admin/events/${eventId}/registrations/bulk`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'accept', ids: [ids.x] })
    });
    assert.equal(noToken.status, 403);
    assert.equal((await registrationOf(ids.x)).status, 'pending', 'nothing changed');
    assert.ok(GRETA, 'mock guild has enough members');
});

// ── Series edited together (W-11) ───────────────────────────────────────

const { localDay } = require('../utils/eventSeries');
const SERIES_TZ = 'Europe/Berlin';
const localClock = (iso) => new Intl.DateTimeFormat('de-DE', { timeZone: SERIES_TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
const localDayMonth = (iso) => new Intl.DateTimeFormat('de-DE', { timeZone: SERIES_TZ, day: '2-digit', month: '2-digit' }).format(new Date(iso));

/**
 * Weekly series of four dates, three days from now on.
 *
 * @param {Object} admin -> Admin client.
 * @param {Object} [fields] -> Extra event fields.
 * @returns {Promise<Array<Object>>} -> Stored dates sorted by start, each with `id`.
 */
async function createSeries(admin, fields = {}) {
    const res = await admin.send('POST', '/api/admin/events', {
        title: 'Wochenraid', description: 'Alt', status: 'active', accessMode: 'open', approvalMode: 'instant', maxParticipants: 10,
        startDate: futureDate(3), endDate: futureDate(3, 20),
        recurring: true, recurringInterval: 'weekly', recurringUntil: localDay(futureDate(24), SERIES_TZ), ...fields
    });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.count, 4);
    return seriesDatesOf(body.events[0].seriesId);
}

/** Stored dates of a series, sorted by start. */
async function seriesDatesOf(seriesId) {
    const { db, collection, getDocs } = serverStore();
    const snap = await getDocs(collection(db, 'events'));
    return snap.docs.map(entry => ({ id: entry.id, ...entry.data() }))
        .filter(event => event.seriesId === seriesId)
        .sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/** Change stored fields of an event directly in the server's database. */
async function patchEvent(id, fields) {
    const { db, doc, updateDoc } = serverStore();
    await updateDoc(doc(db, 'events', id), fields);
}

/** Save a date through the wizard API with the stored values plus `changes`. */
function saveDate(admin, event, changes = {}) {
    const { id, ...stored } = event;
    return admin.send('PUT', `/api/admin/events/${id}`, { ...stored, ...changes });
}

const seriesAudit = async (admin, action) => {
    const { data: logs } = await (await admin.request('/api/admin/audit-log?limit=500')).json();
    return logs.filter(log => log.action === action);
};

test('a series date is saved alone without a scope or with "this"', async () => {
    const admin = await loginAs('admin');
    const dates = await createSeries(admin, { title: 'Nur-ein-Termin' });
    for (const applyTo of [undefined, 'this', 'irgendwas']) {
        const res = await saveDate(admin, dates[1], { description: `Nur hier ${applyTo}`, ...(applyTo ? { applyTo } : {}) });
        const body = await res.json();
        assert.equal(res.status, 200, JSON.stringify(body));
        assert.equal(body.updatedDates, 0);
        const after = await seriesDatesOf(dates[0].seriesId);
        assert.deepEqual(after.map(event => event.description), ['Alt', `Nur hier ${applyTo}`, 'Alt', 'Alt']);
    }
    const listing = await (await admin.request('/api/events?upcoming=1&search=Nur-ein-Termin')).json();
    const series = listing.data.find(row => row.id === dates[0].id);
    assert.equal(series.seriesDates[1].description, 'Nur hier irgendwas');
});

test('"this and all following dates" copies the settings and the start time, each date keeps its day', async () => {
    const admin = await loginAs('admin');
    const dates = await createSeries(admin, { title: 'Serie-Folgende' });
    // Date 2 starts 1.5 hours earlier on its own day and lasts three hours, deadline one day before
    const start = new Date(new Date(dates[1].startDate).getTime() - 90 * 60_000).toISOString();
    const end = new Date(new Date(start).getTime() + 3 * 3600_000).toISOString();
    const deadline = new Date(new Date(start).getTime() - 24 * 3600_000).toISOString();
    const res = await saveDate(admin, dates[1], {
        description: 'Neu', maxParticipants: 12, startDate: start, endDate: end, registrationDeadline: deadline, applyTo: 'following'
    });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.updatedDates, 2);
    assert.equal(body.createdDates, 0);

    const after = await seriesDatesOf(dates[0].seriesId);
    assert.deepEqual(after.map(event => event.description), ['Alt', 'Neu', 'Neu', 'Neu']);
    assert.deepEqual(after.map(event => event.maxParticipants), [10, 12, 12, 12]);
    assert.equal(after[0].startDate, dates[0].startDate);
    for (const index of [2, 3]) {
        assert.equal(localDay(after[index].startDate, SERIES_TZ), localDay(dates[index].startDate, SERIES_TZ), `day of date ${index + 1}`);
        assert.equal(localClock(after[index].startDate), localClock(start), `time of date ${index + 1}`);
        assert.equal(new Date(after[index].endDate) - new Date(after[index].startDate), 3 * 3600_000);
        assert.equal(new Date(after[index].startDate) - new Date(after[index].registrationDeadline), 24 * 3600_000);
        assert.equal(after[index].unregisterDeadline, '');
    }

    const entries = (await seriesAudit(admin, 'UPDATE_SERIES')).filter(log => log.targetId === dates[1].id);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].adminId, personaById('admin').userId);
    assert.match(entries[0].details, /"Serie-Folgende" to 2 following dates/);
});

test('cancelled later dates stay as they are, drafts are changed and stay drafts', async () => {
    const admin = await loginAs('admin');
    const dates = await createSeries(admin, { title: 'Serie-Status' });
    await patchEvent(dates[2].id, { status: 'cancelled' });
    await patchEvent(dates[3].id, { status: 'draft' });
    const res = await saveDate(admin, dates[0], { description: 'Neu', applyTo: 'following' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.updatedDates, 2);
    const after = await seriesDatesOf(dates[0].seriesId);
    assert.deepEqual(after.map(event => [event.description, event.status]), [['Neu', 'active'], ['Neu', 'active'], ['Alt', 'cancelled'], ['Neu', 'draft']]);
});

test('registrations and the check-in code of a following date stay', async () => {
    const admin = await loginAs('admin');
    const dates = await createSeries(admin, { title: 'Serie-Anmeldungen' });
    const added = await (await addMember(admin, dates[2].id, { userId: MEMBER_ID.DENNIS })).json();
    await patchEvent(dates[2].id, { checkinCode: '654321', checkinEnabled: true });
    const res = await saveDate(admin, dates[1], { title: 'Serie-Anmeldungen neu', applyTo: 'following' });
    assert.equal(res.status, 200);
    const [, , third] = await seriesDatesOf(dates[0].seriesId);
    assert.equal(third.title, 'Serie-Anmeldungen neu');
    assert.deepEqual([third.checkinCode, third.checkinEnabled], ['654321', true]);
    assert.equal((await registrationOf(added.id)).status, 'accepted');
});

test('a slot removed while a later date still uses it refuses the whole save and names the date', async () => {
    const admin = await loginAs('admin');
    const dates = await createSeries(admin, { title: 'Serie-Slots', slots: [{ name: 'Tank', capacity: 2 }, { name: 'Heiler', capacity: 2 }] });
    const healer = dates[3].slots.find(slot => slot.name === 'Heiler');
    const { db, doc, setDoc } = serverStore();
    await setDoc(doc(db, 'registrations', `series-slot-${dates[3].id}`), {
        eventId: dates[3].id, userId: ELIF.userId, userName: ELIF.displayName, status: 'accepted', slotId: healer.id, preferredSlotId: healer.id,
        createdAt: new Date().toISOString()
    });
    const res = await saveDate(admin, dates[1], { description: 'Ohne Heiler', slots: dates[1].slots.filter(slot => slot.name === 'Tank'), applyTo: 'following' });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, `Termin ${localDayMonth(dates[3].startDate)}: Slot „Heiler“ hat noch 1 Anmeldung – bitte zuerst verschieben.`);
    const after = await seriesDatesOf(dates[0].seriesId);
    assert.deepEqual(after.map(event => [event.description, event.slots.length]), [['Alt', 2], ['Alt', 2], ['Alt', 2], ['Alt', 2]]);
});

test('change DMs go out per changed date and are summed and logged per date', async () => {
    const admin = await loginAs('admin');
    const dates = await createSeries(admin, { title: 'Serie-DMs' });
    for (const [event, member] of [[dates[1], MEMBER_ID.DENNIS], [dates[2], MEMBER_ID.DENNIS], [dates[2], MEMBER_ID.ELIF]]) {
        assert.equal((await addMember(admin, event.id, { userId: member })).status, 201);
    }
    const before = { dennis: dmCount('Dennis'), elif: dmCount('Elif') };
    const start = new Date(new Date(dates[1].startDate).getTime() + 30 * 60_000).toISOString();
    const res = await saveDate(admin, dates[1], { startDate: start, endDate: '', applyTo: 'following', notifyParticipants: true });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.notifiedCount, 3);
    assert.equal(dmCount('Dennis'), before.dennis + 2);
    assert.equal(dmCount('Elif'), before.elif + 1);
    for (const event of [dates[1], dates[2]]) {
        assert.equal((await changeNotices(admin, event.id)).length, 1, event.id);
    }
    // Date 4 has nobody to tell -> no entry
    assert.equal((await changeNotices(admin, dates[3].id)).length, 0);
});

test('only the title for all following dates sends no change DM', async () => {
    const admin = await loginAs('admin');
    const dates = await createSeries(admin, { title: 'Serie-Titel' });
    assert.equal((await addMember(admin, dates[2].id, { userId: MEMBER_ID.GRETA })).status, 201);
    const before = dmCount('Greta');
    const body = await (await saveDate(admin, dates[1], { title: 'Serie-Titel neu', applyTo: 'following', notifyParticipants: true })).json();
    assert.equal(body.notifiedCount, 0);
    assert.equal(dmCount('Greta'), before);
});

test('a series date keeps its interval and stays part of the series', async () => {
    const admin = await loginAs('admin');
    const dates = await createSeries(admin, { title: 'Serie-Rhythmus' });
    const res = await saveDate(admin, dates[1], { recurring: false, recurringInterval: 'monthly', description: 'x' });
    assert.equal(res.status, 200);
    const after = await seriesDatesOf(dates[0].seriesId);
    assert.deepEqual([after[1].recurring, after[1].recurringInterval, after[1].seriesId], [true, 'weekly', dates[0].seriesId]);
});

test('members and requests without CSRF token cannot save a series', async () => {
    const admin = await loginAs('admin');
    const dates = await createSeries(admin, { title: 'Serie-Schutz' });
    const { id, ...stored } = dates[1];
    const member = await loginAs('member');
    assert.equal((await member.send('PUT', `/api/admin/events/${id}`, { ...stored, applyTo: 'following' })).status, 403);
    const noToken = await admin.request(`/api/admin/events/${id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...stored, description: 'Neu', applyTo: 'following' })
    });
    assert.equal(noToken.status, 403);
    assert.deepEqual((await seriesDatesOf(dates[0].seriesId)).map(event => event.description), ['Alt', 'Alt', 'Alt', 'Alt']);
});

async function registrationsOfEvent(eventId) {
    const { db, collection, getDocs, query, where } = serverStore();
    return (await getDocs(query(collection(db, 'registrations'), where('eventId', '==', eventId)))).docs;
}

test('a later "Wiederholen bis" adds the missing dates as copies of the last date', async () => {
    const admin = await loginAs('admin');
    const dates = await createSeries(admin, { title: 'Serie-Verlängern', reminderHours: '24' });
    await patchEvent(dates[3].id, { description: 'Letzter', checkinCode: '111222', checkinEnabled: true, reminderHours: [{ hours: 24, sent: true }], eventStartNotificationSent: true });
    assert.equal((await addMember(admin, dates[3].id, { userId: MEMBER_ID.KIRA })).status, 201);
    const newUntil = localDay(futureDate(38), SERIES_TZ);

    const res = await saveDate(admin, dates[1], { recurringUntil: newUntil });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.deepEqual([body.createdDates, body.updatedDates, body.recurringUntil], [2, 0, newUntil]);

    const after = await seriesDatesOf(dates[0].seriesId);
    assert.equal(after.length, 6);
    assert.ok(after.every(event => event.recurringUntil === newUntil), 'every date stores the new end');
    const created = after.slice(4);
    assert.deepEqual(created.map(event => localDay(event.startDate, SERIES_TZ)),
        [localDay(futureDate(31), SERIES_TZ), localDay(futureDate(38), SERIES_TZ)]);
    for (const event of created) {
        assert.equal(localClock(event.startDate), localClock(dates[3].startDate));
        assert.equal(new Date(event.endDate) - new Date(event.startDate), new Date(dates[3].endDate) - new Date(dates[3].startDate));
        assert.deepEqual([event.description, event.status, event.recurring, event.recurringInterval], ['Letzter', 'active', true, 'weekly']);
        assert.deepEqual([event.checkinCode, event.checkinEnabled, event.eventStartNotificationSent], ['', false, false]);
        assert.deepEqual(event.reminderHours, [{ hours: 24, sent: false }]);
        assert.deepEqual(event.announcements, []);
        assert.equal((await registrationsOfEvent(event.id)).length, 0);
    }

    const entries = (await seriesAudit(admin, 'EXTEND_SERIES')).filter(log => log.targetId === dates[1].id);
    assert.equal(entries.length, 1);
    assert.match(entries[0].details, new RegExp(`to ${newUntil}: 2 new dates`));
});

test('an extension together with "this and all following dates" copies the new settings', async () => {
    const admin = await loginAs('admin');
    const dates = await createSeries(admin, { title: 'Serie-Verlängern-Folgende' });
    const res = await saveDate(admin, dates[2], { description: 'Neu', recurringUntil: localDay(futureDate(31), SERIES_TZ), applyTo: 'following' });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.deepEqual([body.updatedDates, body.createdDates], [1, 1]);
    const after = await seriesDatesOf(dates[0].seriesId);
    assert.deepEqual(after.map(event => event.description), ['Alt', 'Alt', 'Neu', 'Neu', 'Neu']);
});

test('the copy for an extension comes from the last date that is not cancelled', async () => {
    const admin = await loginAs('admin');
    const dates = await createSeries(admin, { title: 'Serie-Vorlage' });
    await patchEvent(dates[2].id, { description: 'Aktiv' });
    await patchEvent(dates[3].id, { description: 'Abgesagt', status: 'cancelled' });
    const res = await saveDate(admin, dates[0], { recurringUntil: localDay(futureDate(31), SERIES_TZ) });
    assert.equal(res.status, 200);
    const created = (await seriesDatesOf(dates[0].seriesId))[4];
    assert.deepEqual([created.description, created.status, localDay(created.startDate, SERIES_TZ)], ['Aktiv', 'active', localDay(futureDate(31), SERIES_TZ)]);
});

test('an earlier "Wiederholen bis" is refused and changes nothing', async () => {
    const admin = await loginAs('admin');
    const dates = await createSeries(admin, { title: 'Serie-Kürzen' });
    for (const applyTo of ['this', 'following']) {
        const res = await saveDate(admin, dates[1], { description: 'Neu', recurringUntil: localDay(futureDate(10), SERIES_TZ), applyTo });
        assert.equal(res.status, 400);
        assert.equal((await res.json()).error, '„Wiederholen bis“ kann nur verlängert werden. Einzelne Termine löschst du in der Terminliste.');
    }
    const after = await seriesDatesOf(dates[0].seriesId);
    assert.deepEqual(after.map(event => event.description), ['Alt', 'Alt', 'Alt', 'Alt']);
    assert.ok(after.every(event => event.recurringUntil === dates[0].recurringUntil));
});

test('two parallel extensions create the new dates only once', async () => {
    const admin = await loginAs('admin');
    const dates = await createSeries(admin, { title: 'Serie-Parallel' });
    const newUntil = localDay(futureDate(31), SERIES_TZ);
    const responses = await Promise.all([0, 1, 2, 3, 0, 1].map(index => saveDate(admin, dates[index], { recurringUntil: newUntil })));
    assert.deepEqual(responses.map(res => res.status), [200, 200, 200, 200, 200, 200]);
    const bodies = await Promise.all(responses.map(res => res.json()));
    assert.deepEqual(bodies.map(body => body.createdDates).sort(), [0, 0, 0, 0, 0, 1]);
    assert.equal((await seriesDatesOf(dates[0].seriesId)).length, 5);
});

// ── Event templates (W-10) ──────────────────────────────────────────────

const TEMPLATE_SETTINGS = {
    title: 'Spieleabend',
    description: 'Brettspiele und Snacks',
    category: 'Community',
    approvalMode: 'instant',
    formFields: [{ label: 'Lieblingsspiel', type: 'text', required: false, options: [], description: '' }],
    reminderHours: '24, 1',
    slots: [{ name: 'Spielleitung', emoji: '', capacity: 1 }, { name: 'Mitspieler', emoji: '', capacity: 5 }],
    // Never part of a template
    startDate: '2099-03-06T19:00:00.000Z',
    status: 'active',
    checkinCode: '123456',
    recurring: true
};

/** Create a template and return the answer; `body` defaults to a valid one. */
async function createTemplate(admin, name, settings = TEMPLATE_SETTINGS) {
    return admin.send('POST', '/api/admin/event-templates', { name, settings });
}

/** Delete every template whose name starts with the prefix of a test. */
async function deleteTemplates(admin, prefix) {
    const templates = await (await admin.request('/api/admin/event-templates')).json();
    for (const template of templates.filter(item => item.name.startsWith(prefix))) {
        await admin.send('DELETE', `/api/admin/event-templates/${template.id}`);
    }
}

async function auditActions(admin) {
    const { data: logs } = await (await admin.request('/api/admin/audit-log?limit=100')).json();
    return logs;
}

test('an admin creates a template that keeps only the recurring settings', async () => {
    const admin = await loginAs('admin');
    const res = await createTemplate(admin, '  T1 Spieleabend  ');
    assert.equal(res.status, 200, await res.clone().text());
    const created = await res.json();
    assert.equal(created.name, 'T1 Spieleabend');
    assert.equal(created.createdBy, personaById('admin').userId);
    assert.equal(created.settings.title, 'Spieleabend');
    assert.equal(created.settings.maxParticipants, 6);
    assert.equal(created.settings.allowGuests, false);
    assert.deepEqual(created.settings.reminderHours, [{ hours: 24 }, { hours: 1 }]);
    for (const field of ['startDate', 'status', 'checkinCode', 'recurring']) {
        assert.equal(field in created.settings, false, field);
    }

    const logs = await auditActions(admin);
    assert.ok(logs.some(item => item.action === 'CREATE_EVENT_TEMPLATE' && item.targetId === created.id), 'audit entry');
    await deleteTemplates(admin, 'T1 ');
});

test('all admins see the same templates, sorted by name', async () => {
    const admin = await loginAs('admin');
    assert.equal((await createTemplate(admin, 'T2 Zocken')).status, 200);
    assert.equal((await createTemplate(admin, 'T2 Abend')).status, 200);
    const templates = await (await admin.request('/api/admin/event-templates')).json();
    const names = templates.map(template => template.name).filter(name => name.startsWith('T2 '));
    assert.deepEqual(names, ['T2 Abend', 'T2 Zocken']);
    const sorted = [...templates.map(template => template.name)].sort((a, b) => a.localeCompare(b, 'de'));
    assert.deepEqual(templates.map(template => template.name), sorted);
    assert.ok(templates.every(template => template.id && template.settings && template.createdBy));
    await deleteTemplates(admin, 'T2 ');
});

test('members cannot read or write templates and writes need the CSRF token', async () => {
    const member = await loginAs('member');
    assert.equal((await member.request('/api/admin/event-templates')).status, 403);
    assert.equal((await createTemplate(member, 'T3 Mitglied')).status, 403);

    const admin = await loginAs('admin');
    const noToken = await admin.request('/api/admin/event-templates', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'T3 Ohne Token', settings: {} })
    });
    assert.equal(noToken.status, 403);
    const templates = await (await admin.request('/api/admin/event-templates')).json();
    assert.equal(templates.some(template => template.name.startsWith('T3 ')), false);
});

test('template names must be unique, ignoring case, and 1 to 80 characters long', async () => {
    const admin = await loginAs('admin');
    assert.equal((await createTemplate(admin, 'T4 Raid')).status, 200);
    const taken = await createTemplate(admin, 't4 raid');
    assert.equal(taken.status, 409);
    assert.deepEqual(await taken.json(), { error: 'Eine Vorlage mit diesem Namen gibt es schon.' });
    for (const name of ['', '   ', 'x'.repeat(81), undefined]) {
        const res = await createTemplate(admin, name);
        assert.equal(res.status, 400, String(name));
        assert.deepEqual(await res.json(), { error: 'Der Name der Vorlage muss 1 bis 80 Zeichen lang sein.' });
    }
    await deleteTemplates(admin, 'T4 ');
});

test('template settings are checked like event settings, but the title may be empty', async () => {
    const admin = await loginAs('admin');
    const badBanner = await createTemplate(admin, 'T5 Banner', { bannerUrl: 'javascript:alert(1)' });
    assert.equal(badBanner.status, 400);
    assert.deepEqual(await badBanner.json(), { error: 'Banner muss eine http(s)-URL oder ein hochgeladenes Bild sein.' });
    const badSlots = await createTemplate(admin, 'T5 Slots', { slots: [{ name: '', capacity: 1 }] });
    assert.equal(badSlots.status, 400);
    assert.match((await badSlots.json()).error, /Slot braucht einen Namen/);

    const empty = await createTemplate(admin, 'T5 Leer', { title: '' });
    assert.equal(empty.status, 200, await empty.clone().text());
    const templates = await (await admin.request('/api/admin/event-templates')).json();
    assert.deepEqual(templates.filter(template => template.name.startsWith('T5 ')).map(template => template.name), ['T5 Leer']);
    await deleteTemplates(admin, 'T5 ');
});

test('an admin overwrites a template; renaming onto another name is refused', async () => {
    const admin = await loginAs('admin');
    const { id } = await (await createTemplate(admin, 'T6 Raid')).json();
    assert.equal((await createTemplate(admin, 'T6 Turnier')).status, 200);
    const raider = await loginAs('raider');
    assert.equal((await raider.send('PUT', `/api/admin/event-templates/${id}`, { name: 'T6 Raid', settings: {} })).status, 403);

    const other = await loginAs('admin');
    const formFields = [{ label: 'Klasse', type: 'text', required: true, options: [], description: '' }];
    const res = await other.send('PUT', `/api/admin/event-templates/${id}`, { name: 'T6 Raid', settings: { title: 'Raid', formFields } });
    assert.equal(res.status, 200, await res.clone().text());
    const updated = await res.json();
    assert.deepEqual(updated.settings.formFields, formFields);
    assert.equal(updated.updatedBy, personaById('admin').userId);
    assert.ok(updated.updatedAt);
    assert.equal(updated.createdBy, personaById('admin').userId);

    const listed = (await (await other.request('/api/admin/event-templates')).json()).find(template => template.id === id);
    assert.deepEqual(listed.settings.formFields, formFields);
    assert.ok((await auditActions(other)).some(item => item.action === 'UPDATE_EVENT_TEMPLATE' && item.targetId === id));

    const rename = await other.send('PUT', `/api/admin/event-templates/${id}`, { name: 't6 turnier', settings: {} });
    assert.equal(rename.status, 409);
    assert.deepEqual(await rename.json(), { error: 'Eine Vorlage mit diesem Namen gibt es schon.' });
    // Same name in other case is the template itself
    assert.equal((await other.send('PUT', `/api/admin/event-templates/${id}`, { name: 't6 raid', settings: {} })).status, 200);
    await deleteTemplates(other, 'T6 ');
    await deleteTemplates(other, 't6 ');
});

test('unknown templates answer 404 on overwrite and delete', async () => {
    const admin = await loginAs('admin');
    for (const method of ['PUT', 'DELETE']) {
        const res = await admin.send(method, '/api/admin/event-templates/gibt-es-nicht', { name: 'T7', settings: {} });
        assert.equal(res.status, 404, method);
        assert.deepEqual(await res.json(), { error: 'Vorlage nicht gefunden' });
    }
});

test('deleting a template leaves events with the same settings alone', async () => {
    const admin = await loginAs('admin');
    const { id, settings } = await (await createTemplate(admin, 'T8 Spieleabend')).json();
    const start = new Date(Date.now() + 6 * 86_400_000).toISOString();
    const eventRes = await admin.send('POST', '/api/admin/events', { ...settings, status: 'draft', startDate: start });
    assert.equal(eventRes.status, 200, await eventRes.clone().text());
    const { id: eventId } = await eventRes.json();

    const res = await admin.send('DELETE', `/api/admin/event-templates/${id}`);
    assert.equal(res.status, 200);
    const templates = await (await admin.request('/api/admin/event-templates')).json();
    assert.equal(templates.some(template => template.id === id), false);
    assert.ok((await auditActions(admin)).some(item => item.action === 'DELETE_EVENT_TEMPLATE' && item.targetId === id));

    const event = await (await admin.request(`/api/events/${eventId}?status=all`)).json();
    assert.equal(event.title, 'Spieleabend');
    assert.equal(event.slots.length, 2);
    await admin.send('DELETE', `/api/admin/events/${eventId}`);
});

test('at most 50 templates can exist', async () => {
    const admin = await loginAs('admin');
    const existing = (await (await admin.request('/api/admin/event-templates')).json()).length;
    const { db, doc, setDoc, deleteDoc } = serverStore();
    const filler = [];
    for (let i = existing; i < 50; i++) {
        const id = `t9-filler-${i}`;
        filler.push(id);
        await setDoc(doc(db, 'eventTemplates', id), {
            name: `T9 Füller ${i}`, settings: {}, createdAt: new Date().toISOString(), createdBy: 'test', updatedAt: null, updatedBy: null
        });
    }
    const res = await createTemplate(admin, 'T9 Zu viel');
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'Es sind höchstens 50 Vorlagen möglich.' });
    for (const id of filler) await deleteDoc(doc(db, 'eventTemplates', id));
});

test('a template keeps its uploaded banner when the event using it is deleted', async () => {
    const admin = await loginAs('admin');
    const { bannerUrl } = await (await uploadBanner(admin, PNG_BYTES)).json();
    const start = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const { id: eventId } = await (await admin.send('POST', '/api/admin/events', { title: 'Mit Banner', status: 'draft', startDate: start, bannerUrl })).json();
    const created = await createTemplate(admin, 'T10 Banner', { bannerUrl });
    assert.equal(created.status, 200, await created.clone().text());

    await admin.send('DELETE', `/api/admin/events/${eventId}`);
    assert.ok(bannerFiles().includes(path.basename(bannerUrl)), 'the template still uses it');
    await deleteTemplates(admin, 'T10 ');
    assert.equal(bannerFiles().includes(path.basename(bannerUrl)), false, 'deleted with the last template');
});

test('overwriting a template with another banner deletes the old unused file', async () => {
    const admin = await loginAs('admin');
    const { bannerUrl: first } = await (await uploadBanner(admin, PNG_BYTES)).json();
    const { bannerUrl: second } = await (await uploadBanner(admin, PNG_BYTES)).json();
    const { id } = await (await createTemplate(admin, 'T11 Banner', { bannerUrl: first })).json();

    const res = await admin.send('PUT', `/api/admin/event-templates/${id}`, { name: 'T11 Banner', settings: { bannerUrl: second } });
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal(bannerFiles().includes(path.basename(first)), false, 'old file gone');
    assert.ok(bannerFiles().includes(path.basename(second)), 'new file kept');
    await deleteTemplates(admin, 'T11 ');
});

// ── Bot center switches (B-02) ──────────────────────────────────────────

/**
 * Change some bot center settings and keep the rest as stored.
 *
 * @param {Object} admin -> Admin client.
 * @param {Object} changes -> Settings to change.
 * @returns {Promise<Object>} -> The settings before the change (for restoring).
 */
async function changeBotSettings(admin, changes) {
    const current = await (await admin.request('/api/admin/bot/settings')).json();
    const res = await admin.send('PUT', '/api/admin/bot/settings', { ...current, ...changes });
    assert.equal(res.status, 200, await res.clone().text());
    return current;
}

/** Run `fn` with bot center settings changed, then restore them. */
async function withBotSettings(admin, changes, fn) {
    const before = await changeBotSettings(admin, changes);
    try {
        await fn();
    } finally {
        await admin.send('PUT', '/api/admin/bot/settings', before);
    }
}

test('DM notifications off: registering is accepted without a DM, on again it comes', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    await withBotSettings(admin, { dmNotifications: false }, async () => {
        const event = await createEventAs(admin, { title: 'Stilles Treffen' });
        const before = dmCount('Tom');
        const reg = await (await member.send('POST', `/api/events/${event.id}/register`, {})).json();
        assert.equal(reg.status, 'accepted', JSON.stringify(reg));
        assert.equal(dmCount('Tom'), before);
    });
    const event = await createEventAs(admin, { title: 'Lautes Treffen' });
    const before = dmCount('Tom');
    const reg = await (await member.send('POST', `/api/events/${event.id}/register`, {})).json();
    assert.equal(reg.status, 'accepted', JSON.stringify(reg));
    assert.equal(dmCount('Tom'), before + 1);
});

test('DM notifications off: an admin accepts without a DM, the event role is still given', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    await withBotSettings(admin, { dmNotifications: false }, async () => {
        const event = await createEventAs(admin, { title: 'Mit Rolle', approvalMode: 'manual', assignRoleId: ROLE_ID.RAID_TEAM });
        const pending = await (await member.send('POST', `/api/events/${event.id}/register`, {})).json();
        assert.equal(pending.status, 'pending', JSON.stringify(pending));
        const dms = dmCount('Tom');
        const roles = server.output().split('vergeben').length;
        assert.equal((await admin.send('PUT', `/api/admin/registrations/${pending.id}/status`, { status: 'accepted' })).status, 200);
        assert.equal(dmCount('Tom'), dms);
        assert.ok(server.output().split('vergeben').length > roles, 'the event role is given');
    });
});

test('DM notifications off: moving up from the waitlist sends no DM', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    // Instant move-up: with offers (B-15) the offer DM is sent anyway, see the offer tests
    await withBotSettings(admin, { dmNotifications: false, waitlistConfirmation: false }, async () => {
        const event = await createEventAs(admin, { title: 'Stiller Platz', maxParticipants: 1 });
        const taken = await (await addMember(admin, event.id, { userId: MEMBER_ID.DENNIS })).json();
        const before = dmCount('Tom');
        const waiting = await (await member.send('POST', `/api/events/${event.id}/register`, {})).json();
        assert.equal(waiting.status, 'waitlisted', JSON.stringify(waiting));
        assert.equal((await admin.send('PUT', `/api/admin/registrations/${taken.id}/status`, { status: 'rejected' })).status, 200);
        const mine = await (await member.request(`/api/events/${event.id}/my-registration`)).json();
        assert.equal(mine.status, 'accepted');
        assert.equal(dmCount('Tom'), before);
    });
});

test('DM notifications off: cancelling an event and the team message still reach participants', async () => {
    const admin = await loginAs('admin');
    await withBotSettings(admin, { dmNotifications: false }, async () => {
        const event = await createEventAs(admin, { title: 'Trotzdem Post' });
        assert.equal((await addMember(admin, event.id, { userId: MEMBER_ID.DENNIS })).status, 201);
        const before = dmCount('Dennis');
        const message = await admin.send('POST', `/api/admin/events/${event.id}/message`, { group: 'accepted', text: 'Bitte pünktlich sein.' });
        assert.equal(message.status, 200, await message.clone().text());
        assert.equal(dmCount('Dennis'), before + 1);
        assert.equal((await admin.send('PUT', `/api/admin/events/${event.id}/cancel`, {})).status, 200);
        assert.equal(dmCount('Dennis'), before + 2);
    });
});

/** Read an event as admin. */
const adminEvent = async (admin, id) => (await admin.request(`/api/events/${id}?status=all`)).json();

/** Channel creation runs in the background -> give it time, then read the event. */
async function settledEvent(admin, id) {
    await new Promise(resolve => setTimeout(resolve, 400));
    return adminEvent(admin, id);
}

const CHANNEL_EVENT = { autoCreateChannels: true, channelConfig: { type: 'both', voiceName: '', textName: '' } };

test('channel creation off: no channels for new, activated or edited events; the option is kept', async () => {
    const admin = await loginAs('admin');
    await withBotSettings(admin, { autoChannelCreation: false }, async () => {
        const created = await createEventAs(admin, { title: 'Ohne Kanal', ...CHANNEL_EVENT });
        let event = await settledEvent(admin, created.id);
        assert.equal(event.autoCreateChannels, true);
        assert.ok(!event.discordChannelId && !event.discordTextChannelId, 'no channel on create');

        const draft = await createEventAs(admin, { title: 'Entwurf ohne Kanal', status: 'draft', ...CHANNEL_EVENT });
        assert.equal((await admin.send('PUT', `/api/admin/events/${draft.id}/status`, { status: 'active' })).status, 200);
        event = await settledEvent(admin, draft.id);
        assert.ok(!event.discordChannelId && !event.discordTextChannelId, 'no channel on activation');

        const res = await admin.send('PUT', `/api/admin/events/${created.id}`, { ...event, title: 'Ohne Kanal 2', ...CHANNEL_EVENT });
        assert.equal(res.status, 200, await res.clone().text());
        event = await settledEvent(admin, created.id);
        assert.ok(!event.discordChannelId && !event.discordTextChannelId, 'no channel on update');
        assert.equal(event.autoCreateChannels, true);
    });
});

test('channel creation on again: saving the event creates its channels', async () => {
    const admin = await loginAs('admin');
    let id;
    await withBotSettings(admin, { autoChannelCreation: false }, async () => {
        id = (await createEventAs(admin, { title: 'Später mit Kanal', ...CHANNEL_EVENT })).id;
    });
    const stored = await settledEvent(admin, id);
    assert.ok(!stored.discordChannelId, 'still none after switching on');
    const res = await admin.send('PUT', `/api/admin/events/${id}`, { ...stored, ...CHANNEL_EVENT });
    assert.equal(res.status, 200, await res.clone().text());
    const event = await settledEvent(admin, id);
    assert.ok(event.discordChannelId && event.discordTextChannelId, 'channels exist');
});

test('channel creation off: existing channels are still deleted with their event', async () => {
    const admin = await loginAs('admin');
    const { id } = await createEventAs(admin, { title: 'Hat Kanal', ...CHANNEL_EVENT });
    assert.ok((await settledEvent(admin, id)).discordChannelId, 'created while on');
    await withBotSettings(admin, { autoChannelCreation: false }, async () => {
        const before = server.output().split('gelöscht').length;
        assert.equal((await admin.send('DELETE', `/api/admin/events/${id}`)).status, 200);
        await new Promise(resolve => setTimeout(resolve, 200));
        assert.ok(server.output().split('gelöscht').length > before, 'channels deleted');
    });
});

test('DM notifications off: a flagged new start sends no change DM and logs no notice', async () => {
    const admin = await loginAs('admin');
    await withBotSettings(admin, { dmNotifications: false }, async () => {
        const { id, fields } = await createChangeEvent(admin);
        const before = dmCount('Dennis');
        const res = await admin.send('PUT', `/api/admin/events/${id}`, { ...fields, startDate: futureDate(6), notifyParticipants: true });
        const body = await res.json();
        assert.equal(res.status, 200, JSON.stringify(body));
        assert.equal(body.notifiedCount, 0);
        assert.equal(dmCount('Dennis'), before);
        assert.equal((await changeNotices(admin, id)).length, 0);
    });
});

// ── Announcement channel (B-02) ─────────────────────────────────────────

const { CHANNEL_ID } = require('../dev/mockGuild');
const { POLL_ID } = require('../dev/seedData');

/** Text after the last mock log line that names a channel message. */
const lastChannelPost = () => server.output().split('Nachricht in ').at(-1).split('\n')[0];

test('announcements go to the channel chosen in the bot center, else to the .env channel', async () => {
    const admin = await loginAs('admin');
    const event = await createEventAs(admin, { title: 'Kanalwahl' });
    await withBotSettings(admin, { announceChannel: CHANNEL_ID.EVENTS }, async () => {
        const saved = await (await admin.request('/api/admin/bot/settings')).json();
        assert.equal(saved.announceChannel, CHANNEL_ID.EVENTS);
        const res = await admin.send('POST', `/api/admin/events/${event.id}/announce`, { text: '' });
        assert.equal(res.status, 200, await res.clone().text());
        assert.match(lastChannelPost(), /^#events/);
    });
    await withBotSettings(admin, { announceChannel: '' }, async () => {
        const res = await admin.send('POST', `/api/admin/events/${event.id}/announce`, { text: '' });
        assert.equal(res.status, 200, await res.clone().text());
        assert.match(lastChannelPost(), /^#ankündigungen/);
    });
});

test('a poll announcement uses the bot center channel too', async () => {
    const admin = await loginAs('admin');
    await withBotSettings(admin, { announceChannel: CHANNEL_ID.GENERAL }, async () => {
        const res = await admin.send('POST', `/api/admin/polls/${POLL_ID.OPEN}/announce`, { text: '' });
        assert.equal(res.status, 200, await res.clone().text());
        assert.match(lastChannelPost(), /^#allgemein/);
    });
});

test('an announcement channel that is not a text channel of the server is refused', async () => {
    const admin = await loginAs('admin');
    const before = await (await admin.request('/api/admin/bot/settings')).json();
    for (const announceChannel of ['999999999999999999', CHANNEL_ID.LOBBY]) {
        const res = await admin.send('PUT', '/api/admin/bot/settings', { ...before, announceChannel, welcomeMessage: 'geändert' });
        assert.equal(res.status, 400, announceChannel);
        assert.deepEqual(await res.json(), { error: 'Ankündigungskanal nicht gefunden.' });
    }
    const after = await (await admin.request('/api/admin/bot/settings')).json();
    assert.equal(after.welcomeMessage, before.welcomeMessage, 'nothing saved');
});

// ── Approval channel (B-06) ─────────────────────────────────────────────

test('the bot center stores the approval channel, empty by default', async () => {
    const admin = await loginAs('admin');
    const current = await (await admin.request('/api/admin/bot/settings')).json();
    assert.equal(current.approvalChannel, '');
    await withBotSettings(admin, { approvalChannel: CHANNEL_ID.EVENTS }, async () => {
        const saved = await (await admin.request('/api/admin/bot/settings')).json();
        assert.equal(saved.approvalChannel, CHANNEL_ID.EVENTS);
        // Saving again with the same channel does not need the channel list
        const again = await admin.send('PUT', '/api/admin/bot/settings', { ...saved, welcomeMessage: saved.welcomeMessage });
        assert.equal(again.status, 200, await again.clone().text());
    });
    assert.equal((await (await admin.request('/api/admin/bot/settings')).json()).approvalChannel, '');
});

test('an approval channel that is not a text channel of the server is refused', async () => {
    const admin = await loginAs('admin');
    const before = await (await admin.request('/api/admin/bot/settings')).json();
    for (const approvalChannel of ['999999999999999999', CHANNEL_ID.LOBBY]) {
        const res = await admin.send('PUT', '/api/admin/bot/settings', { ...before, approvalChannel, welcomeMessage: 'geändert' });
        assert.equal(res.status, 400, approvalChannel);
        assert.deepEqual(await res.json(), { error: 'Freigabe-Kanal nicht gefunden.' });
    }
    const after = await (await admin.request('/api/admin/bot/settings')).json();
    assert.equal(after.welcomeMessage, before.welcomeMessage, 'nothing saved');
});

/** Manual event with requests of `personas`, posted to the approval channel; returns event and registration ids. */
async function createRequests(admin, title, personas, fields = {}) {
    const event = await createEventAs(admin, { title, approvalMode: 'manual', ...fields });
    const ids = [];
    for (const personaId of personas) {
        const client = await loginAs(personaId);
        const res = await client.send('POST', `/api/events/${event.id}/register`, {});
        const body = await res.json();
        assert.equal(body.status, 'pending', JSON.stringify(body));
        ids.push(body.id);
        await server.waitForOutput(`Freigabe-Anfrage in #events für`);
    }
    return { event, ids };
}

const closedLine = (title, line) => `geschlossen ("${title}"): ${line}`;

test('a request is posted and closed when an admin decides on the website', async () => {
    const admin = await loginAs('admin');
    await withBotSettings(admin, { approvalChannel: CHANNEL_ID.EVENTS }, async () => {
        const { ids } = await createRequests(admin, 'Freigabe-Web', ['member']);
        const res = await admin.send('PUT', `/api/admin/registrations/${ids[0]}/status`, { status: 'accepted' });
        assert.equal(res.status, 200, await res.clone().text());
        await server.waitForOutput(closedLine('Freigabe-Web', '✅ Angenommen von Mori (Admin)'));
    });
});

test('a bulk action closes every request it decides', async () => {
    const admin = await loginAs('admin');
    await withBotSettings(admin, { approvalChannel: CHANNEL_ID.EVENTS }, async () => {
        const { event, ids } = await createRequests(admin, 'Freigabe-Sammel', ['member', 'raider']);
        const before = server.output().split(closedLine('Freigabe-Sammel', '❌ Abgelehnt von Mori (Admin)')).length;
        const res = await admin.send('POST', `/api/admin/events/${event.id}/registrations/bulk`, { action: 'reject', ids });
        assert.equal(res.status, 200, await res.clone().text());
        await server.waitForOutput(closedLine('Freigabe-Sammel', '❌ Abgelehnt von Mori (Admin)'));
        const deadline = Date.now() + 3000;
        while (server.output().split(closedLine('Freigabe-Sammel', '❌ Abgelehnt von Mori (Admin)')).length - before < 2 && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        assert.equal(server.output().split(closedLine('Freigabe-Sammel', '❌ Abgelehnt von Mori (Admin)')).length - before, 2);
    });
});

test('a member who withdraws a request closes its message', async () => {
    const admin = await loginAs('admin');
    await withBotSettings(admin, { approvalChannel: CHANNEL_ID.EVENTS }, async () => {
        const { event } = await createRequests(admin, 'Freigabe-Rückzug', ['member']);
        const member = await loginAs('member');
        assert.equal((await member.send('DELETE', `/api/events/${event.id}/register`)).status, 200);
        await server.waitForOutput(closedLine('Freigabe-Rückzug', '↩️ Vom Mitglied zurückgezogen'));
    });
});

test('cancelling or deleting events closes their open requests', async () => {
    const admin = await loginAs('admin');
    await withBotSettings(admin, { approvalChannel: CHANNEL_ID.EVENTS }, async () => {
        const cancelled = await createRequests(admin, 'Freigabe-Absage', ['member']);
        assert.equal((await admin.send('PUT', `/api/admin/events/${cancelled.event.id}/cancel`)).status, 200);
        await server.waitForOutput(closedLine('Freigabe-Absage', '🚫 Event abgesagt'));

        const deleted = await createRequests(admin, 'Freigabe-Löschen', ['member']);
        assert.equal((await admin.send('DELETE', `/api/admin/events/${deleted.event.id}`)).status, 200);
        await server.waitForOutput(closedLine('Freigabe-Löschen', '🗑️ Event gelöscht'));

        const res = await admin.send('POST', '/api/admin/events', {
            title: 'Freigabe-Serie', status: 'active', accessMode: 'open', approvalMode: 'manual',
            recurring: true, recurringInterval: 'weekly', startDate: futureDate(5), recurringUntil: futureDate(13).slice(0, 10)
        });
        const { events } = await res.json();
        const member = await loginAs('member');
        assert.equal((await (await member.send('POST', `/api/events/${events[0].id}/register`, {})).json()).status, 'pending');
        await server.waitForOutput('Freigabe-Anfrage in #events für');
        assert.equal((await admin.send('DELETE', `/api/admin/events/series/${events[0].seriesId}`)).status, 200);
        await server.waitForOutput(closedLine('Freigabe-Serie', '🗑️ Event gelöscht'));
    });
});

test('without an approval channel nothing is posted or closed', async () => {
    const admin = await loginAs('admin');
    const event = await createEventAs(admin, { title: 'Ohne-Freigabekanal', approvalMode: 'manual' });
    const member = await loginAs('member');
    const body = await (await member.send('POST', `/api/events/${event.id}/register`, {})).json();
    assert.equal(body.status, 'pending');
    assert.equal((await admin.send('PUT', `/api/admin/registrations/${body.id}/status`, { status: 'accepted' })).status, 200);
    await new Promise(resolve => setTimeout(resolve, 200));
    // Neither a posted request nor a closing names the event
    assert.ok(!server.output().includes('("Ohne-Freigabekanal")'));
});

// ── V2 announcements and discussion threads (B-05, B-14) ───────────────

const { GUILD } = require('../dev/mockGuild');

test('the bot center saves the thread switch, on by default', async () => {
    const admin = await loginAs('admin');
    const current = await (await admin.request('/api/admin/bot/settings')).json();
    assert.equal(current.announcementThreads, true);
    await withBotSettings(admin, { announcementThreads: false }, async () => {
        const saved = await (await admin.request('/api/admin/bot/settings')).json();
        assert.equal(saved.announcementThreads, false);
    });
    assert.equal((await (await admin.request('/api/admin/bot/settings')).json()).announcementThreads, true);
});

/** Event as members get it from the API. */
async function publicEvent(eventId) {
    const member = await loginAs('member');
    const res = await member.request(`/api/events/${eventId}`);
    assert.equal(res.status, 200);
    return res.json();
}

test('announcing stores the ping line and opens one discussion thread per event', async () => {
    const admin = await loginAs('admin');
    const event = await createEventAs(admin, { title: 'Thread-Abend' });
    const first = await admin.send('POST', `/api/admin/events/${event.id}/announce`, { text: 'Heute!', roleIds: [ROLE_ID.RAID_TEAM], pingEveryone: true });
    assert.equal(first.status, 200, await first.clone().text());
    assert.equal((await first.json()).message, 'Event im Discord-Channel angekündigt!');

    const afterFirst = await publicEvent(event.id);
    assert.equal(afterFirst.announcements.length, 1);
    assert.equal(afterFirst.announcements[0].intro, `<@&${ROLE_ID.RAID_TEAM}>\n@everyone\nHeute!`);
    assert.equal(afterFirst.discordThread.guildId, GUILD.id);
    assert.match(afterFirst.discordThread.threadId, /^\d{18}$/);

    // Announcing again keeps the thread
    await admin.send('POST', `/api/admin/events/${event.id}/announce`, { text: '' });
    const afterSecond = await publicEvent(event.id);
    assert.equal(afterSecond.announcements.length, 2);
    assert.equal(afterSecond.announcements[1].intro, '');
    assert.deepEqual(afterSecond.discordThread, afterFirst.discordThread);
});

test('with the thread switch off an announcement opens no thread', async () => {
    const admin = await loginAs('admin');
    const event = await createEventAs(admin, { title: 'Ohne Thread' });
    await withBotSettings(admin, { announcementThreads: false }, async () => {
        const res = await admin.send('POST', `/api/admin/events/${event.id}/announce`, { text: '' });
        assert.equal(res.status, 200, await res.clone().text());
    });
    const stored = await publicEvent(event.id);
    assert.equal(stored.announcements.length, 1);
    assert.ok(!stored.discordThread);
});

test('a thread is bot-owned: event saves cannot set it and a copy starts without one', async () => {
    const admin = await loginAs('admin');
    const fakeThread = { guildId: GUILD.id, threadId: '123456789012345678' };
    const event = await createEventAs(admin, { title: 'Kopier-Thread', discordThread: fakeThread });
    assert.ok(!(await publicEvent(event.id)).discordThread);

    await admin.send('POST', `/api/admin/events/${event.id}/announce`, { text: '' });
    const announced = await publicEvent(event.id);
    assert.ok(announced.discordThread);
    const put = await admin.send('PUT', `/api/admin/events/${event.id}`, { ...announced, discordThread: fakeThread });
    assert.equal(put.status, 200, await put.clone().text());
    assert.deepEqual((await publicEvent(event.id)).discordThread, announced.discordThread);

    const copy = await (await admin.send('POST', `/api/admin/events/${event.id}/duplicate`)).json();
    assert.equal(copy.discordThread, null);
    assert.deepEqual(copy.announcements, []);
});

test('a copy and a new thread start not closed (#169 review)', async () => {
    const admin = await loginAs('admin');
    const event = await createEventAs(admin, { title: 'Geschlossen-Kopie' });
    const { db, doc, getDoc, updateDoc } = serverStore();
    await updateDoc(doc(db, 'events', event.id), { discordThreadClosed: true });

    const copy = await (await admin.send('POST', `/api/admin/events/${event.id}/duplicate`)).json();
    assert.equal(copy.discordThreadClosed, false);

    await admin.send('POST', `/api/admin/events/${event.id}/announce`, { text: '' });
    const stored = (await getDoc(doc(db, 'events', event.id))).data();
    assert.ok(stored.discordThread, 'a thread was opened');
    assert.equal(stored.discordThreadClosed, false);
});

test('moving the end of a closed event into the future reopens its thread (#169 review)', async () => {
    const admin = await loginAs('admin');
    const hoursAgo = (hours) => new Date(Date.now() - hours * 3600000).toISOString();
    const event = await createEventAs(admin, { title: 'Wieder offen', startDate: futureDate(5) });
    const { db, doc, getDoc, updateDoc } = serverStore();
    const thread = { guildId: GUILD.id, threadId: '123456789012340169' };
    await updateDoc(doc(db, 'events', event.id), { startDate: hoursAgo(4), endDate: hoursAgo(1), discordThread: thread, discordThreadClosed: true });
    const current = (await getDoc(doc(db, 'events', event.id))).data();

    // Still over: the thread stays closed
    const same = await admin.send('PUT', `/api/admin/events/${event.id}`, { ...current, title: 'Wieder offen!' });
    assert.equal(same.status, 200, await same.clone().text());
    assert.equal((await getDoc(doc(db, 'events', event.id))).data().discordThreadClosed, true);

    const later = await admin.send('PUT', `/api/admin/events/${event.id}`, { ...current, endDate: futureDate(1) });
    assert.equal(later.status, 200, await later.clone().text());
    assert.equal((await getDoc(doc(db, 'events', event.id))).data().discordThreadClosed, false);
    // The reopen runs fire and forget after the save
    const start = Date.now();
    while (!/Diskussions-Thread 123456789012340169 wieder geöffnet/.test(server.output()) && Date.now() - start < 3000) {
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.match(server.output(), /Diskussions-Thread 123456789012340169 wieder geöffnet/);
});

test('posting a poll stores its ping line and opens no thread', async () => {
    const admin = await loginAs('admin');
    const res = await admin.send('POST', `/api/admin/polls/${POLL_ID.OPEN}/announce`, { text: 'Abstimmen!', roleIds: [] });
    assert.equal(res.status, 200, await res.clone().text());
    const { db, doc, getDoc } = serverStore();
    const poll = (await getDoc(doc(db, 'polls', POLL_ID.OPEN))).data();
    assert.equal(poll.announcements.at(-1).intro, 'Abstimmen!');
    assert.ok(!poll.discordThread);
    assert.doesNotMatch(server.output(), /Diskussions-Thread "[^"]*Termin/);
});

// ── Check-in per Discord (B-07) ─────────────────────────────────────────

test('generating the code during an event invites the open participants at once', async () => {
    const { db, doc, getDoc, setDoc } = serverStore();
    const invitedAt = async (id) => (await getDoc(doc(db, 'registrations', id))).data().checkinInvitedAt;
    await setDoc(doc(db, 'registrations', 'b07-late'), {
        eventId: EVENT_ID.RUNNING, userId: '200000000000000099', userName: 'Spät', status: 'accepted', createdAt: new Date().toISOString()
    });
    const admin = await loginAs('admin');
    try {
        assert.equal((await admin.send('POST', `/api/admin/events/${EVENT_ID.RUNNING}/generate-checkin`)).status, 200);
        const start = Date.now();
        while (!(await invitedAt('b07-late')) && Date.now() - start < 3000) await new Promise(resolve => setTimeout(resolve, 20));
        const first = await invitedAt('b07-late');
        assert.ok(first, 'invited right away');
        assert.equal(await invitedAt('dev-reg-running-lena'), undefined, 'checked in -> no invitation');

        // A new code does not invite again
        assert.equal((await admin.send('POST', `/api/admin/events/${EVENT_ID.RUNNING}/generate-checkin`)).status, 200);
        await new Promise(resolve => setTimeout(resolve, 200));
        assert.equal(await invitedAt('b07-late'), first);

        // Before the start nothing is sent
        assert.equal((await admin.send('POST', `/api/admin/events/${EVENT_ID.FULL}/generate-checkin`)).status, 200);
        await new Promise(resolve => setTimeout(resolve, 200));
        assert.equal(await invitedAt('dev-reg-full-lena'), undefined);
    } finally {
        await patchEvent(EVENT_ID.RUNNING, { checkinCode: CHECKIN_CODE });
    }
});

// ── Comments ↔ discussion thread (B-16) ────────────────────────────────

/** Wait until a stored comment has a field, or give up. */
async function waitForCommentField(commentId, field, timeoutMs = 3000) {
    const { db, doc, getDoc } = serverStore();
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        const snap = await getDoc(doc(db, 'comments', commentId));
        if (snap.exists() && snap.data()[field]) return snap.data()[field];
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    return undefined;
}

test('a comment on an event with thread is mirrored, one without thread is not', async () => {
    const admin = await loginAs('admin');
    const res = await admin.send('POST', `/api/events/${EVENT_ID.ROLE}/comments`, { text: 'Treffpunkt 19:45 im Voice.' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual([body.text, body.source, body.replyTo], ['Treffpunkt 19:45 im Voice.', 'web', null]);
    assert.match(await waitForCommentField(body.id, 'discordMessageId'), /^\d+$/);

    // Earlier tests announce the open event (and open a thread) -> take it away again
    await patchEvent(EVENT_ID.OPEN, { discordThread: null });
    const plain = await (await admin.send('POST', `/api/events/${EVENT_ID.OPEN}/comments`, { text: 'Ohne Thread' })).json();
    assert.equal(await waitForCommentField(plain.id, 'discordMessageId', 300), undefined);
});

test('deleting a mirrored comment on the website removes its thread copy', async () => {
    const admin = await loginAs('admin');
    const created = await (await admin.send('POST', `/api/events/${EVENT_ID.ROLE}/comments`, { text: 'Wird gelöscht' })).json();
    const messageId = await waitForCommentField(created.id, 'discordMessageId');
    assert.ok(messageId);

    const res = await admin.send('DELETE', `/api/events/${EVENT_ID.ROLE}/comments/${created.id}`);
    assert.deepEqual([res.status, await res.json()], [200, { success: true }]);
    await server.waitForOutput(messageId + ' im Thread');
});

// ── Discord server events in step (B-09) ───────────────────────────────

/** An event of the admin, synced to Discord by writing its scheduled event id. */
async function createSyncedEvent(admin, title, fields = {}, { sync = true } = {}) {
    const res = await admin.send('POST', '/api/admin/events', {
        title, description: 'Server-Event-Test', status: 'active', accessMode: 'open', approvalMode: 'instant',
        maxParticipants: 10, startDate: futureDate(5), endDate: futureDate(5, 20), ...fields
    });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    if (sync) await patchEvent(body.id, { discordScheduledEventId: `se-${body.id}`, discordScheduledEventStatus: 'scheduled' });
    return body.id;
}

/** Stored event, read straight from the server's database. */
async function storedEventOf(id) {
    const { db, doc, getDoc } = serverStore();
    const snap = await getDoc(doc(db, 'events', id));
    return snap.exists() ? { id, ...snap.data() } : null;
}

/** Wait until a stored event field has a value (fire-and-forget writes). */
async function waitForEventField(id, field, expected, timeoutMs = 3000) {
    const start = Date.now();
    let value;
    do {
        value = (await storedEventOf(id))?.[field];
        if (value === expected) return value;
        await new Promise(resolve => setTimeout(resolve, 20));
    } while (Date.now() - start < timeoutMs);
    return value;
}

test('saving a synced event updates its Discord server event, an unsynced one does not', async () => {
    const admin = await loginAs('admin');
    const id = await createSyncedEvent(admin, 'B09 Speichern');
    assert.equal((await saveDate(admin, await storedEventOf(id), { title: 'B09 Gespeichert' })).status, 200);
    await server.waitForOutput('Server-Event "B09 Gespeichert" aktualisiert');

    const plain = await createSyncedEvent(admin, 'B09 Ohne Sync', {}, { sync: false });
    assert.equal((await saveDate(admin, await storedEventOf(plain), { title: 'B09 Ohne Sync 2' })).status, 200);
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.doesNotMatch(server.output(), /Server-Event "B09 Ohne Sync 2"/);
});

test('a series save with the following dates updates every synced date', async () => {
    const admin = await loginAs('admin');
    const dates = await createSeries(admin, { title: 'B09 Serie' });
    for (const date of dates.slice(1, 3)) await patchEvent(date.id, { discordScheduledEventId: `se-${date.id}` });
    const res = await saveDate(admin, dates[1], { title: 'B09 Serie neu', applyTo: 'following' });
    assert.equal(res.status, 200);
    await server.waitForOutput('Server-Event "B09 Serie neu" aktualisiert');
    const start = Date.now();
    while ((server.output().match(/Server-Event "B09 Serie neu" aktualisiert/g) || []).length < 2 && Date.now() - start < 3000) {
        await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.equal((server.output().match(/Server-Event "B09 Serie neu" aktualisiert/g) || []).length, 2);
});

test('cancelling or drafting a synced event removes its Discord server event', async () => {
    const admin = await loginAs('admin');
    const cancelled = await createSyncedEvent(admin, 'B09 Absage');
    assert.equal((await admin.send('PUT', `/api/admin/events/${cancelled}/cancel`)).status, 200);
    await server.waitForOutput('Server-Event "B09 Absage" entfernt');
    assert.equal(await waitForEventField(cancelled, 'discordScheduledEventId', null), null);

    const drafted = await createSyncedEvent(admin, 'B09 Entwurf');
    assert.equal((await admin.send('PUT', `/api/admin/events/${drafted}/status`, { status: 'draft' })).status, 200);
    await server.waitForOutput('Server-Event "B09 Entwurf" entfernt');
    assert.equal(await waitForEventField(drafted, 'discordScheduledEventId', null), null);
    assert.equal((await storedEventOf(drafted)).discordScheduledEventStatus, null);
});

test('deleting a synced event or its series removes the Discord server events', async () => {
    const admin = await loginAs('admin');
    const single = await createSyncedEvent(admin, 'B09 Loeschen');
    assert.equal((await admin.send('DELETE', `/api/admin/events/${single}`)).status, 200);
    await server.waitForOutput('Server-Event "B09 Loeschen" entfernt');

    const dates = await createSeries(admin, { title: 'B09 Serie weg' });
    for (const date of dates.slice(0, 2)) await patchEvent(date.id, { discordScheduledEventId: `se-${date.id}` });
    assert.equal((await admin.send('DELETE', `/api/admin/events/series/${dates[0].seriesId}`)).status, 200);
    await server.waitForOutput('Server-Event "B09 Serie weg" entfernt');
    assert.equal((server.output().match(/Server-Event "B09 Serie weg" entfernt/g) || []).length, 2);
});

test('„Starten“ and „Beenden“ set the Discord status at once', async () => {
    const admin = await loginAs('admin');
    const id = await createSyncedEvent(admin, 'B09 Status');
    assert.equal((await admin.send('POST', `/api/admin/events/${id}/start`)).status, 200);
    await server.waitForOutput('Server-Event "B09 Status" läuft');
    assert.equal(await waitForEventField(id, 'discordScheduledEventStatus', 'active'), 'active');

    assert.equal((await admin.send('POST', `/api/admin/events/${id}/end`)).status, 200);
    await server.waitForOutput('Server-Event "B09 Status" beendet');
    assert.equal(await waitForEventField(id, 'discordScheduledEventStatus', 'completed'), 'completed');
});

test('syncing stores the Discord server event as scheduled', async () => {
    const admin = await loginAs('admin');
    const id = await createSyncedEvent(admin, 'B09 Sync', {}, { sync: false });
    const res = await admin.send('POST', `/api/admin/events/${id}/sync-discord`);
    assert.equal(res.status, 200);
    const stored = await storedEventOf(id);
    assert.match(stored.discordScheduledEventId, /^\d+$/);
    assert.equal(stored.discordScheduledEventStatus, 'scheduled');
});

test('a Discord server event deleted in Discord is forgotten on the next save', async () => {
    const admin = await loginAs('admin');
    const id = await createSyncedEvent(admin, 'B09 Weg');
    // The mock treats ids starting with "gone" as deleted in Discord
    await patchEvent(id, { discordScheduledEventId: `gone-${id}` });
    assert.equal((await saveDate(admin, await storedEventOf(id), { title: 'B09 Weg 2' })).status, 200);
    assert.equal(await waitForEventField(id, 'discordScheduledEventId', null), null);
    assert.equal((await storedEventOf(id)).discordScheduledEventStatus, null);
});

test('copies are never linked to the Discord server event of the original', async () => {
    const admin = await loginAs('admin');
    const id = await createSyncedEvent(admin, 'B09 Original');
    const copy = await (await admin.send('POST', `/api/admin/events/${id}/duplicate`)).json();
    const storedCopy = await storedEventOf(copy.id);
    assert.equal(storedCopy.discordScheduledEventId, null);
    assert.equal(storedCopy.discordScheduledEventStatus, null);

    const dates = await createSeries(admin, { title: 'B09 Serie Kopie' });
    await patchEvent(dates[3].id, { discordScheduledEventId: `se-${dates[3].id}`, discordScheduledEventStatus: 'scheduled' });
    const res = await saveDate(admin, dates[1], { recurringUntil: localDay(futureDate(38), SERIES_TZ) });
    assert.equal(res.status, 200);
    const created = (await seriesDatesOf(dates[0].seriesId)).slice(4);
    assert.equal(created.length, 2);
    for (const event of created) {
        assert.equal(event.discordScheduledEventId, null);
        assert.equal(event.discordScheduledEventStatus, null);
    }
});

// ── Clean-up after the event (B-10) ─────────────────────────────────────

let cleanupCounter = 0;
/**
 * An active event with channels, an accepted and a pending member. Each event
 * gets its own role id (the mock logs unknown roles by id), so the log lines of
 * the tests differ and no other test event shares the role.
 */
async function createCleanupEvent(admin, fields = {}) {
    const n = ++cleanupCounter;
    const roleId = `b10-role-${n}`;
    const { eventId } = await eventWithRegistrations(admin, { title: `B10 Event ${n}`, assignRoleId: roleId, ...fields }, [
        { key: 'kira', status: 'accepted', member: KIRA },
        { key: 'jonas', status: 'pending', member: JONAS }
    ]);
    await patchEvent(eventId, { discordChannelId: `b10-voice-${n}`, discordTextChannelId: `b10-text-${n}` });
    return { id: eventId, roleId };
}

async function cleanupAudit(admin, eventId) {
    const { data: logs } = await (await admin.request('/api/admin/audit-log?limit=500')).json();
    return logs.filter(entry => entry.action === 'DISCORD_CLEANUP' && entry.targetId === eventId);
}

async function assertCleanedUp(admin, { id, roleId }) {
    await server.waitForOutput(`Rolle ${roleId} von 1 Mitglied entfernt`);
    assert.equal(await waitForEventField(id, 'discordCleanup', 'done'), 'done');
    const event = await storedEventOf(id);
    assert.equal(event.discordChannelId, null);
    assert.equal(event.discordTextChannelId, null);
    const [entry] = await cleanupAudit(admin, id);
    assert.ok(entry, 'DISCORD_CLEANUP entry');
    assert.match(entry.details, /from 1 member/);
}

test('ending an event by hand takes the role and deletes the channels', async () => {
    const admin = await loginAs('admin');
    const event = await createCleanupEvent(admin);
    assert.equal((await admin.send('POST', `/api/admin/events/${event.id}/end`)).status, 200);
    await assertCleanedUp(admin, event);
});

test('archiving or cancelling through the status, and absagen, clean up', async () => {
    const admin = await loginAs('admin');
    const archived = await createCleanupEvent(admin);
    assert.equal((await admin.send('PUT', `/api/admin/events/${archived.id}/status`, { status: 'archived' })).status, 200);
    await assertCleanedUp(admin, archived);

    const cancelledByStatus = await createCleanupEvent(admin);
    assert.equal((await admin.send('PUT', `/api/admin/events/${cancelledByStatus.id}/status`, { status: 'cancelled' })).status, 200);
    await assertCleanedUp(admin, cancelledByStatus);

    const cancelled = await createCleanupEvent(admin);
    assert.equal((await admin.send('PUT', `/api/admin/events/${cancelled.id}/cancel`)).status, 200);
    await assertCleanedUp(admin, cancelled);
});

test('channels go on archive also without "Auto Channel-Erstellung"', async () => {
    const admin = await loginAs('admin');
    const event = await createCleanupEvent(admin, { autoCreateChannels: false });
    assert.equal((await admin.send('PUT', `/api/admin/events/${event.id}/status`, { status: 'archived' })).status, 200);
    await assertCleanedUp(admin, event);
});

test('back to draft keeps the role', async () => {
    const admin = await loginAs('admin');
    const event = await createCleanupEvent(admin);
    assert.equal((await admin.send('PUT', `/api/admin/events/${event.id}/status`, { status: 'draft' })).status, 200);
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal((await storedEventOf(event.id)).discordCleanup, undefined);
    assert.deepEqual(await cleanupAudit(admin, event.id), []);
    assert.doesNotMatch(server.output(), new RegExp(`Rolle ${event.roleId} von`));
});

test('saving an event as archived cleans it up', async () => {
    const admin = await loginAs('admin');
    const event = await createCleanupEvent(admin);
    const res = await saveDate(admin, await storedEventOf(event.id), { status: 'archived' });
    assert.equal(res.status, 200, await res.clone().text());
    await assertCleanedUp(admin, event);
});

test('reactivating a cleaned-up event hands the role back', async () => {
    const admin = await loginAs('admin');
    const event = await createCleanupEvent(admin);
    assert.equal((await admin.send('PUT', `/api/admin/events/${event.id}/status`, { status: 'archived' })).status, 200);
    await assertCleanedUp(admin, event);

    assert.equal((await admin.send('PUT', `/api/admin/events/${event.id}/status`, { status: 'active' })).status, 200);
    await server.waitForOutput(`Rolle ${event.roleId} an Kira (${KIRA.userId}) vergeben`);
    assert.equal(await waitForEventField(event.id, 'discordCleanup', null), null);
});

test('deleting an event or a series takes the role before the registrations go', async () => {
    const admin = await loginAs('admin');
    const event = await createCleanupEvent(admin);
    assert.equal((await admin.send('DELETE', `/api/admin/events/${event.id}`)).status, 200);
    await server.waitForOutput(`Rolle ${event.roleId} von 1 Mitglied entfernt`);
    assert.equal(await storedEventOf(event.id), null);

    const dates = await createSeries(admin, { title: 'B10 Serie', assignRoleId: 'b10-role-series' });
    const { db, doc, setDoc } = serverStore();
    await setDoc(doc(db, 'registrations', `b10-series-${dates[0].id}`), {
        eventId: dates[0].id, userId: KIRA.userId, userName: KIRA.displayName, status: 'accepted', source: 'web', formAnswers: {}
    });
    assert.equal((await admin.send('DELETE', `/api/admin/events/series/${dates[0].seriesId}`)).status, 200);
    await server.waitForOutput('Rolle b10-role-series von 1 Mitglied entfernt');
});

test('a copy does not carry the clean-up marker', async () => {
    const admin = await loginAs('admin');
    const { id } = await createCleanupEvent(admin);
    await patchEvent(id, { discordCleanup: 'done' });
    const copy = await (await admin.send('POST', `/api/admin/events/${id}/duplicate`)).json();
    assert.equal((await storedEventOf(copy.id)).discordCleanup, null);
});

// ── Announcement channel per event (B-11) ───────────────────────────────

const OWN_CHANNEL = '199000000000000011';

async function createEventWith(admin, fields) {
    const res = await admin.send('POST', '/api/admin/events', {
        title: 'B11 Event', description: 'Kanal', status: 'active', accessMode: 'open', approvalMode: 'instant',
        maxParticipants: 5, startDate: futureDate(6), endDate: futureDate(6, 20), ...fields
    });
    return { res, body: await res.json() };
}

test('the announcement channel is stored on create and save, empty by default', async () => {
    const admin = await loginAs('admin');
    const { res, body } = await createEventWith(admin, { title: 'B11 Eigener Kanal', announceChannelId: OWN_CHANNEL });
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal((await storedEventOf(body.id)).announceChannelId, OWN_CHANNEL);

    const saved = await saveDate(admin, await storedEventOf(body.id), { announceChannelId: '' });
    assert.equal(saved.status, 200);
    assert.equal((await storedEventOf(body.id)).announceChannelId, '');

    const plain = await createEventWith(admin, { title: 'B11 Standard' });
    assert.equal((await storedEventOf(plain.body.id)).announceChannelId, '');
});

test('„Vielleicht“ is stored on create and save, off by default (B-17)', async () => {
    const admin = await loginAs('admin');
    const { res, body } = await createEventWith(admin, { title: 'B17 Bank', allowTentative: true });
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal((await storedEventOf(body.id)).allowTentative, true);

    const off = await saveDate(admin, await storedEventOf(body.id), { allowTentative: false });
    assert.equal(off.status, 200);
    assert.equal((await storedEventOf(body.id)).allowTentative, false);
    const on = await saveDate(admin, await storedEventOf(body.id), { allowTentative: true });
    assert.equal(on.status, 200);
    assert.equal((await storedEventOf(body.id)).allowTentative, true);

    const plain = await createEventWith(admin, { title: 'B17 Standard' });
    assert.equal((await storedEventOf(plain.body.id)).allowTentative, false);
});

test('an invalid announcement channel is refused', async () => {
    const admin = await loginAs('admin');
    const { res, body } = await createEventWith(admin, { title: 'B11 Kaputt', announceChannelId: 'abc' });
    assert.equal(res.status, 400);
    assert.match(body.error, /Ankündigungskanal ist ungültig\./);

    const ok = await createEventWith(admin, { title: 'B11 Später kaputt' });
    const put = await saveDate(admin, await storedEventOf(ok.body.id), { announceChannelId: '12' });
    assert.equal(put.status, 400);
});

test('„Ankündigen“ posts to the event channel; a duplicate keeps it', async () => {
    const admin = await loginAs('admin');
    const { body } = await createEventWith(admin, { title: 'B11 Ankündigen', announceChannelId: OWN_CHANNEL });
    const res = await admin.send('POST', `/api/admin/events/${body.id}/announce`, { text: '', roleIds: [], pingEveryone: false });
    assert.equal(res.status, 200);
    await server.waitForOutput(`Nachricht in ${OWN_CHANNEL}`);
    assert.equal((await storedEventOf(body.id)).announcements[0].channelId, OWN_CHANNEL);

    const copy = await (await admin.send('POST', `/api/admin/events/${body.id}/duplicate`)).json();
    assert.equal((await storedEventOf(copy.id)).announceChannelId, OWN_CHANNEL);
});

test('following dates and new dates of a series take the channel', async () => {
    const admin = await loginAs('admin');
    const dates = await createSeries(admin, { title: 'B11 Serie' });
    const res = await saveDate(admin, dates[1], {
        announceChannelId: OWN_CHANNEL, applyTo: 'following', recurringUntil: localDay(futureDate(38), SERIES_TZ)
    });
    assert.equal(res.status, 200, await res.clone().text());
    const stored = await seriesDatesOf(dates[0].seriesId);
    assert.equal(stored[0].announceChannelId, '', 'the earlier date stays');
    for (const date of stored.slice(1)) assert.equal(date.announceChannelId, OWN_CHANNEL, date.id);
    assert.ok(stored.length > 4, 'the series was extended');
});

test('the bot settings answer the effective default announcement channel (B-11)', async () => {
    const admin = await loginAs('admin');
    const settings = await (await admin.request('/api/admin/bot/settings')).json();
    assert.equal(typeof settings.defaultAnnounceChannel, 'string');
    // Bot center choice, else the .env default of mock mode (the mock guild's announcement channel)
    const { CHANNEL_ID } = require('../dev/mockGuild');
    assert.equal(settings.defaultAnnounceChannel, settings.announceChannel || CHANNEL_ID.ANNOUNCEMENTS);
});

// ── Waitlist offers: bot center settings (B-15) ─────────────────────────

test('the bot center stores the confirmation switch and period and refuses periods outside 1–72', async () => {
    const admin = await loginAs('admin');
    const before = await (await admin.request('/api/admin/bot/settings')).json();
    assert.equal(before.waitlistConfirmation, true);
    assert.equal(before.waitlistConfirmHours, 12);
    try {
        for (const hours of [0, 73, 'viele']) {
            const res = await admin.send('PUT', '/api/admin/bot/settings', { ...before, waitlistConfirmHours: hours });
            assert.equal(res.status, 400, String(hours));
            assert.deepEqual(await res.json(), { error: 'Die Bestätigungsfrist muss zwischen 1 und 72 Stunden liegen.' });
        }
        const ok = await admin.send('PUT', '/api/admin/bot/settings', { ...before, waitlistConfirmation: false, waitlistConfirmHours: 24 });
        assert.equal(ok.status, 200);
        const after = await (await admin.request('/api/admin/bot/settings')).json();
        assert.deepEqual([after.waitlistConfirmation, after.waitlistConfirmHours], [false, 24]);
    } finally {
        await admin.send('PUT', '/api/admin/bot/settings', before);
    }
});

// ── Waitlist offers on the website (B-15) ───────────────────────────────

let offerCounter = 0;
/**
 * A full event (Dennis accepted) with Tom (persona member) and optionally Neo
 * (newbie) on the waitlist; rejecting Dennis offers the place to Tom.
 */
async function eventWithOffer(admin, { withNext = false } = {}) {
    const event = await createEventAs(admin, { title: `B15 Angebot ${++offerCounter}`, maxParticipants: 1 });
    const taken = await (await addMember(admin, event.id, { userId: MEMBER_ID.DENNIS })).json();
    const member = await loginAs('member');
    assert.equal((await (await member.send('POST', `/api/events/${event.id}/register`, {})).json()).status, 'waitlisted');
    let newbie = null;
    if (withNext) {
        newbie = await loginAs('newbie');
        assert.equal((await (await newbie.send('POST', `/api/events/${event.id}/register`, {})).json()).status, 'waitlisted');
    }
    assert.equal((await admin.send('PUT', `/api/admin/registrations/${taken.id}/status`, { status: 'rejected' })).status, 200);
    const mine = await (await member.request(`/api/events/${event.id}/my-registration`)).json();
    return { event, member, newbie, mine };
}

test('a freed place is offered: my-registration shows it, confirming accepts', async () => {
    const admin = await loginAs('admin');
    const { event, member, mine } = await eventWithOffer(admin);
    assert.equal(mine.status, 'offered');
    assert.ok(new Date(mine.offer.expiresAt) > new Date());
    await server.waitForOutput(`Platz angeboten: Tom (${MEMBER_PERSONA_ID}) für "${event.title}"`);

    const res = await member.send('POST', `/api/events/${event.id}/offer/confirm`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { success: true, status: 'accepted' });
    const after = await (await member.request(`/api/events/${event.id}/my-registration`)).json();
    assert.equal(after.status, 'accepted');
    assert.equal(after.offer, null);
});

test('declining removes the registration and offers the place to the next', async () => {
    const admin = await loginAs('admin');
    const { event, member, newbie } = await eventWithOffer(admin, { withNext: true });
    const res = await member.send('POST', `/api/events/${event.id}/offer/decline`);
    assert.deepEqual([res.status, await res.json()], [200, { success: true }]);
    assert.equal((await (await member.request(`/api/events/${event.id}/my-registration`)).json()).registered, false);
    assert.equal((await (await newbie.request(`/api/events/${event.id}/my-registration`)).json()).status, 'offered');
});

test('an expired, missing or not offered place is refused, and the routes need the CSRF token', async () => {
    const admin = await loginAs('admin');
    const { event, member, mine } = await eventWithOffer(admin);

    const noToken = await member.request(`/api/events/${event.id}/offer/confirm`, { method: 'POST' });
    assert.equal(noToken.status, 403);

    await serverStore().updateDoc(serverStore().doc(serverStore().db, 'registrations', mine.id), {
        offer: { offeredAt: new Date().toISOString(), expiresAt: new Date(Date.now() - 60_000).toISOString() }
    });
    const late = await member.send('POST', `/api/events/${event.id}/offer/confirm`);
    assert.deepEqual([late.status, await late.json()], [409, { error: 'Das Angebot ist nicht mehr gültig.' }]);

    const raider = await loginAs('raider');
    const none = await raider.send('POST', `/api/events/${event.id}/offer/confirm`);
    assert.deepEqual([none.status, await none.json()], [404, { error: 'Keine Anmeldung gefunden.' }]);

    const plain = await createEventAs(admin, { title: 'B15 Ohne Angebot' });
    await member.send('POST', `/api/events/${plain.id}/register`, {});
    const notOffered = await member.send('POST', `/api/events/${plain.id}/offer/decline`);
    assert.equal(notOffered.status, 409);
});

test('admins decide offered registrations directly, which ends the offer', async () => {
    const admin = await loginAs('admin');
    const single = await eventWithOffer(admin);
    assert.equal((await admin.send('PUT', `/api/admin/registrations/${single.mine.id}/status`, { status: 'accepted' })).status, 200);
    const accepted = (await serverStore().getDoc(serverStore().doc(serverStore().db, 'registrations', single.mine.id))).data();
    assert.deepEqual([accepted.status, accepted.offer], ['accepted', null]);

    const bulk = await eventWithOffer(admin);
    const res = await admin.send('POST', `/api/admin/events/${bulk.event.id}/registrations/bulk`, { action: 'reject', ids: [bulk.mine.id] });
    assert.equal(res.status, 200, await res.clone().text());
    const rejected = (await serverStore().getDoc(serverStore().doc(serverStore().db, 'registrations', bulk.mine.id))).data();
    assert.deepEqual([rejected.status, rejected.offer], ['rejected', null]);
});

test('the profile lists an offered registration with its deadline', async () => {
    const admin = await loginAs('admin');
    const { event, member } = await eventWithOffer(admin);
    const profile = await (await member.request('/api/user/profile')).json();
    const entry = profile.upcoming.find(item => item.event.id === event.id);
    assert.equal(entry.status, 'offered');
    assert.ok(entry.offerExpiresAt);
});

// ── „Vielleicht“ / Ersatzbank on the website (B-17) ─────────────────────

test('members answer „Vielleicht“ only where the event allows it (B-17)', async () => {
    const admin = await loginAs('admin');
    const raider = await loginAs('raider');
    const closed = await createEventWith(admin, { title: 'B17 Ohne Bank' });
    const refused = await raider.send('POST', `/api/events/${closed.body.id}/register`, { tentative: true });
    assert.equal(refused.status, 400);
    assert.deepEqual(await refused.json(), { error: 'Für dieses Event gibt es kein „Vielleicht“.' });

    const open = await createEventWith(admin, { title: 'B17 Mit Bank', allowTentative: true });
    const res = await raider.send('POST', `/api/events/${open.body.id}/register`, { tentative: true });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.status, 'tentative');
    assert.equal(body.message, 'Du stehst auf der Ersatzbank.');
    assert.equal((await (await raider.request(`/api/events/${open.body.id}/my-registration`)).json()).status, 'tentative');
});

test('the event shows the bench count, the participants the names only (B-17)', async () => {
    const admin = await loginAs('admin');
    const raider = await loginAs('raider');
    const member = await loginAs('member');
    const { body: created } = await createEventWith(admin, { title: 'B17 Zählung', allowTentative: true, maxParticipants: 5 });
    await member.send('POST', `/api/events/${created.id}/register`, {});
    await raider.send('POST', `/api/events/${created.id}/register`, { tentative: true, formAnswers: { Notiz: 'geheim' } });

    const event = await (await member.request(`/api/events/${created.id}`)).json();
    assert.equal(event.places.taken, 1);
    assert.equal(event.places.bench, 1);
    assert.equal(event.places.benchText, '1 auf der Ersatzbank');
    assert.equal(event.allowTentative, true);
    assert.ok(!('bench' in event), 'no names in the event data');

    const participants = await (await member.request(`/api/events/${created.id}/participants`)).json();
    assert.equal(participants.total, 1);
    assert.equal(participants.bench.length, 1);
    assert.deepEqual(Object.keys(participants.bench[0]).sort(), ['avatar', 'displayName']);
    assert.equal(participants.bench[0].displayName, 'Lena');
});

test('on slot events the bench names the wanted role (B-17)', async () => {
    const admin = await loginAs('admin');
    const raider = await loginAs('raider');
    const created = await createSlotEvent(admin, 'B17 Raid', [
        { name: 'Tank', emoji: '🛡️', capacity: 1 },
        { name: 'Heiler', emoji: '💚', capacity: 1 }
    ], { allowTentative: true });
    const heal = created.slots[1].id;
    const res = await raider.send('POST', `/api/events/${created.id}/register`, { tentative: true, slotId: heal });
    assert.equal(res.status, 200, await res.clone().text());
    const participants = await (await raider.request(`/api/events/${created.id}/participants`)).json();
    assert.deepEqual(participants.bench.map(entry => [entry.displayName, entry.preferredSlotId]), [['Lena', heal]]);
    assert.ok(participants.slots.every(slot => slot.taken === 0));
});

test('„Fest zusagen“ turns the answer into a registration and needs login and CSRF (B-17)', async () => {
    const admin = await loginAs('admin');
    const raider = await loginAs('raider');
    const { body: created } = await createEventWith(admin, { title: 'B17 Zusage', allowTentative: true });
    await raider.send('POST', `/api/events/${created.id}/register`, { tentative: true });
    const url = `/api/events/${created.id}/register/confirm`;

    const anonymous = await createClient(server.baseUrl).send('POST', url);
    assert.equal(anonymous.status, 401);
    const noToken = await raider.request(url, { method: 'POST' });
    assert.equal(noToken.status, 403);

    const res = await raider.send('POST', url);
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.status, 'accepted');
    assert.equal(body.message, 'Erfolgreich angemeldet!');
    assert.equal((await (await raider.request(`/api/events/${created.id}/my-registration`)).json()).status, 'accepted');

    const again = await raider.send('POST', url);
    assert.equal(again.status, 400);
    assert.deepEqual(await again.json(), { error: 'Du stehst nicht auf der Ersatzbank.' });
});

// Extra details only the AI assistant reads: admin-only in answers, copied by duplicates
test('aiNotes are stored, shown to admins only and copied by a duplicate', async () => {
    const admin = await loginAs('admin');
    const created = await createSlotEvent(admin, 'KI-Notizen', [], { aiNotes: 'Treffpunkt: Lobby' });
    assert.equal(created.aiNotes, 'Treffpunkt: Lobby');

    const adminDetail = await (await admin.request(`/api/events/${created.id}`)).json();
    assert.equal(adminDetail.aiNotes, 'Treffpunkt: Lobby');

    const updated = await admin.send('PUT', `/api/admin/events/${created.id}`, { ...adminDetail, aiNotes: 'Neu: Voice 2' });
    assert.equal(updated.status, 200);
    assert.equal((await (await admin.request(`/api/events/${created.id}`)).json()).aiNotes, 'Neu: Voice 2');

    const copy = await (await admin.send('POST', `/api/admin/events/${created.id}/duplicate`)).json();
    assert.equal(copy.aiNotes, 'Neu: Voice 2');

    const member = await loginAs('member');
    const memberDetail = await (await member.request(`/api/events/${EVENT_ID.OPEN}`)).json();
    assert.equal(Object.hasOwn(memberDetail, 'aiNotes'), false);
    const list = (await (await member.request('/api/events')).json()).data;
    assert.ok(list.length > 0);
    assert.equal(list.some(event => Object.hasOwn(event, 'aiNotes')), false);
    const adminOpen = await (await admin.request(`/api/events/${EVENT_ID.OPEN}`)).json();
    assert.match(adminOpen.aiNotes, /Treffpunkt/);
});

test('aiNotes longer than 4000 characters are refused', async () => {
    const admin = await loginAs('admin');
    const res = await admin.send('POST', '/api/admin/events', {
        title: 'Zu lang', status: 'draft', aiNotes: 'x'.repeat(4001)
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, 'Die Zusatzinfos für den Event-Assistenten dürfen höchstens 4000 Zeichen lang sein.');
    const ok = await admin.send('POST', '/api/admin/events', { title: 'Passt', status: 'draft', aiNotes: 'x'.repeat(4000) });
    assert.equal(ok.status, 200);
});

// ── MiniPage editor ─────────────────────────────────────────────────────

const editorPath = '/api/site/editor';
const siteDraft = (revision, text) => ({
    revision, mode: 'public', theme: { scheme: 'light' },
    blocks: [{ id: 'intro', type: 'title', settings: { text }, visibility: 'public', order: 0 }]
});

async function readSite(client, path) {
    const response = await client.request(editorPath + path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /application\/json/);
    return response.json();
}

async function clearEditorPages() {
    const { db, collection, getDocs, deleteDoc } = serverStore();
    for (const name of ['sitePages', 'siteHistory']) {
        for (const page of (await getDocs(collection(db, name))).docs) await deleteDoc(page.ref);
    }
}

test('MiniPage saves drafts separately from live content and rejects a concurrent edit of the same revision', async t => {
    t.after(clearEditorPages);
    const admin = await loginAs('admin');
    const classic = { revision: 0, mode: 'classic', blocks: [], theme: {} };
    assert.deepEqual(await readSite(admin, '/draft'), classic);
    assert.deepEqual(await readSite(admin, '/published'), classic);
    const texts = ['Willkommen', 'Alternativer Entwurf'];
    const attempts = await Promise.all(texts.map(text => admin.send('PUT', editorPath + '/draft', siteDraft(0, text))));
    assert.deepEqual(attempts.map(res => res.status).sort(), [200, 409]);
    const draft = await readSite(admin, '/draft');
    assert.equal(draft.revision, 1);
    assert.equal(draft.blocks[0].settings.text, texts[attempts.findIndex(res => res.ok)]);
    assert.deepEqual(await readSite(admin, '/published'), classic);
    assert.deepEqual(await readSite(admin, '/history'), []);
});

test('MiniPage protects every editor route, including published content, and logs delegated writes', async t => {
    t.after(clearEditorPages);
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const draft = await readSite(admin, '/draft');
    const data = siteDraft(draft.revision, 'Nur für die Redaktion');
    const { db, doc, setDoc, deleteDoc } = serverStore();
    const config = doc(db, 'permissionRoles', 'config');
    const grant = permission => setDoc(config, { roles: [{ discordRoleIds: [ROLE_ID.MEMBER], permissions: [permission] }] });
    await grant('news.edit');
    try {
        for (const [client, status] of [[createClient(server.baseUrl), 401], [member, 403]]) {
            for (const path of ['/draft', '/published', '/history', '/history/1']) {
                assert.equal((await client.request(editorPath + path)).status, status, path);
            }
            for (const [method, path] of [['PUT', '/draft'], ['POST', '/published'], ['DELETE', '/published'], ['POST', '/history/1/restore']]) {
                assert.equal((await client.send(method, editorPath + path, data)).status, status, method + path);
            }
        }
        const noToken = await admin.request(editorPath + '/draft', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
        });
        assert.equal(noToken.status, 403);
        assert.deepEqual(await readSite(admin, '/draft'), draft);
        assert.deepEqual(await readSite(admin, '/history'), []);
        assert.equal((await readSite(admin, '/published')).mode, 'classic');

        await grant('site.edit');
        const save = await member.send('PUT', editorPath + '/draft', data);
        assert.equal(save.status, 200);
        const saved = await save.json();
        assert.equal(saved.updatedBy, personaById('member').userId);
        assert.ok(Date.parse(saved.updatedAt));
        assert.deepEqual(await readSite(member, '/draft'), saved);
        assert.equal((await member.request('/api/admin/system/settings')).status, 403);
        const logs = await (await admin.request('/api/admin/audit-log?limit=100')).json();
        const entry = logs.data.find(item => item.action === 'SAVE_SITE_DRAFT' && item.adminId === saved.updatedBy);
        assert.deepEqual(entry.details, { revision: saved.revision });
    } finally {
        await deleteDoc(config);
    }
    assert.equal((await member.request(editorPath + '/draft')).status, 403);
});

test('MiniPage publishes immutable snapshots, restores into a new draft and withdraws to classic', async t => {
    t.after(clearEditorPages);
    const admin = await loginAs('admin');
    let { revision } = await readSite(admin, '/draft');
    const write = async (method, path, body = { revision }) => {
        const res = await admin.send(method, editorPath + path, body);
        assert.equal(res.status, 200, await res.clone().text());
        const page = await res.json();
        assert.equal(page.revision, ++revision);
        return page;
    };
    await write('PUT', '/draft', siteDraft(revision, 'Erste Ausgabe'));
    const first = await write('POST', '/published');
    await write('PUT', '/draft', siteDraft(revision, 'Zweite Ausgabe'));
    assert.deepEqual(await readSite(admin, '/published'), first);
    const second = await write('POST', '/published');
    const history = await readSite(admin, '/history');
    assert.deepEqual(history.map(page => page.revision), [second.revision, first.revision]);
    const historicalPath = '/history/' + first.revision;
    assert.deepEqual(await readSite(admin, historicalPath), first);

    for (const [method, path] of [['POST', '/published'], ['DELETE', '/published'], ['POST', historicalPath + '/restore']]) {
        assert.equal((await admin.send(method, editorPath + path, { revision: first.revision })).status, 409);
    }
    assert.equal((await admin.send('POST', editorPath + '/history/999/restore', { revision })).status, 404);
    assert.equal((await admin.request(editorPath + '/history/2e0')).status, 400);
    assert.deepEqual(await readSite(admin, '/draft'), second);
    const restored = await write('POST', historicalPath + '/restore');
    assert.deepEqual(restored.blocks, first.blocks);
    assert.deepEqual(await readSite(admin, '/draft'), restored);
    assert.deepEqual(await readSite(admin, '/published'), second);
    assert.deepEqual(await readSite(admin, '/history'), history);
    await write('DELETE', '/published');
    const withdrawn = await readSite(admin, '/published');
    assert.equal(withdrawn.mode, 'classic');
    assert.deepEqual(withdrawn.blocks, []);
    assert.deepEqual((await readSite(admin, '/draft')).blocks, first.blocks);
    assert.deepEqual(await readSite(admin, historicalPath), first);
    assert.deepEqual(await readSite(admin, '/history'), history);
    const logs = await (await admin.request('/api/admin/audit-log?limit=100')).json();
    const restore = logs.data.find(item => item.action === 'RESTORE_SITE_DRAFT');
    assert.deepEqual(restore.details, { revision: restored.revision, sourceRevision: first.revision });
    assert.equal(restore.adminId, personaById('admin').userId);
});

test('only active plugin areas reach the authorized dashboard, profile, navigation and site editor', async t => {
    const root = createTempDir('plugin-surfaces');
    const pluginDir = path.join(root, 'plugins');
    fs.cpSync(path.join(__dirname, '../examples/surface-demo'), path.join(pluginDir, 'surface-demo'), { recursive: true });
    const own = await startServer('dev/start.js', { DEV_SQLITE_PATH: path.join(root, 'dev.sqlite'),
        DEV_UPLOAD_DIR: path.join(root, 'uploads'), PLUGINS_DIR: pluginDir });
    t.after(() => own.stop());
    const login = async persona => {
        const client = createClient(own.baseUrl);
        await client.request('/auth/dev-login/' + persona);
        return client;
    };
    const guest = createClient(own.baseUrl);
    const admin = await login('admin');
    const member = await login('member');
    const toggle = enabled => admin.send('PUT', '/api/admin/plugins/surface-demo/enabled', { enabled, trust: true, password: 'dev' });
    const dashboard = async () => (await member.request('/api/user/dashboard')).json();
    const settings = '/api/user/dashboard/settings';
    const key = 'plugin:surface-demo:welcome';
    assert.equal((await guest.request('/api/plugins')).status, 401);
    assert.equal((await guest.request('/api/user/dashboard')).status, 401);
    const gamesEnabled = enabled => admin.send('PUT', '/api/admin/plugins/spielesuche/enabled', { enabled });
    assert.ok((await dashboard()).extensions.items.some(row => row.key === 'plugin:spielesuche:rounds'));
    assert.equal((await gamesEnabled(false)).status, 200);
    assert.equal((await member.request('/api/plugins/spielesuche/board')).status, 404);
    assert.equal((await dashboard()).extensions, undefined);
    assert.equal((await toggle(true)).status, 200);
    assert.equal((await dashboard()).extensions.items[0].key, key);
    const profile = await (await member.request('/api/user/profile')).json();
    assert.equal(profile.extensions.items[0].title, 'Spielertipp');
    const client = (await (await member.request('/api/plugins')).json()).find(row => row.id === 'surface-demo');
    assert.equal(client.navigation.title, 'Spielideen');
    const actions = '/api/admin/plugins/actions';
    const notify = '/api/plugins/surface-demo/notice';
    assert.equal((await guest.request(actions)).status, 401);
    assert.equal((await member.request(actions)).status, 403);
    const declared = await (await admin.request(actions)).json();
    assert.ok(declared.actions.some(row => row.key === 'plugin:surface-demo:suggest'));
    assert.equal((await guest.send('POST', notify, {})).status, 401);
    assert.equal((await member.request(notify, { method: 'POST', body: '{}' })).status, 403);
    const inbox = async () => (await (await member.request('/api/user/notifications?category=plugin')).json()).items;
    assert.equal((await member.send('POST', notify, { target: 'admin' })).status, 400);
    assert.equal((await inbox()).length, 0);
    for (let i = 0; i < 2; i++) assert.equal((await member.send('POST', notify, {})).status, 200);
    const messages = await inbox();
    assert.equal(messages.length, 1);
    const open = '/api/user/notifications/' + messages[0].id + '/target';
    assert.deepEqual(await (await member.request(open)).json(), { type: 'plugin', id: 'surface-demo' });
    assert.equal((await member.request('/api/site/editor/live')).status, 403);
    const live = await (await admin.request('/api/site/editor/live')).json();
    assert.equal(live.blocks.find(row => row.type === 'plugin').settings.items[0].blockId, 'intro');
    const page = { revision: 0, mode: 'public', blocks: [
        { id: 'public-demo', type: 'plugin', visibility: 'public', settings: { pluginId: 'surface-demo', blockId: 'intro' } },
        { id: 'open-games', type: 'games', visibility: 'members', settings: {} }
    ] };
    assert.equal((await admin.send('PUT', editorPath + '/draft', page)).status, 200);
    assert.equal((await admin.send('POST', editorPath + '/published', { revision: 1 })).status, 200);
    const watch = async (viewer, path, expected) => {
        const response = await viewer.request(path);
        const data = await response.json();
        assert.deepEqual(data.blocks.map(block => block.type), expected);
        assert.doesNotMatch(JSON.stringify(data), /surface-demo|blockId|pluginId|open-games/);
        const version = response.headers.get('X-Site-Events');
        assert.ok(version);
        const stream = await viewer.request('/api/site/watch?v=' + encodeURIComponent(version), {
            headers: { Accept: 'text/event-stream' }, signal: AbortSignal.timeout(10000)
        });
        assert.equal(stream.status, 200);
        return stream;
    };
    const guestStream = await watch(guest, '/api/site', ['plugin']);
    assert.equal((await member.send('PUT', settings, { widgetOrder: [key] })).status, 200);
    assert.equal((await member.send('PUT', settings, { hiddenWidgets: [key] })).status, 200);
    assert.equal((await dashboard()).extensions.items.length, 0);
    assert.equal((await toggle(false)).status, 200);
    assert.match(await guestStream.text(), /data: refresh/);
    assert.deepEqual((await (await guest.request('/api/site')).json()).blocks, []);
    const onlyGames = { ...page, revision: 2, blocks: [page.blocks[1]] };
    assert.equal((await admin.send('PUT', editorPath + '/draft', onlyGames)).status, 200);
    assert.equal((await admin.send('POST', editorPath + '/published', { revision: 3 })).status, 200);
    assert.equal((await guest.request('/api/site')).headers.get('X-Site-Events'), null);
    const memberStream = await watch(member, '/api/site/member', []);
    assert.equal((await gamesEnabled(true)).status, 200);
    assert.match(await memberStream.text(), /data: refresh/);
    assert.deepEqual((await (await member.request('/api/site/member')).json()).blocks.map(row => row.type), ['games']);
    assert.deepEqual((await (await guest.request('/api/site')).json()).blocks, []);
    assert.equal((await gamesEnabled(false)).status, 200);
    assert.equal((await member.request(open)).status, 404);
    assert.equal((await member.send('POST', notify, {})).status, 404);
    assert.ok(!(await (await admin.request(actions)).json()).actions.some(row => row.pluginId === 'surface-demo'));
    assert.equal((await dashboard()).extensions, undefined);
    assert.equal((await member.send('PUT', settings, { widgetOrder: [key] })).status, 400);
    assert.equal((await member.send('PUT', settings, { widgetOrder: ['week'], hiddenWidgets: [] })).status, 200);
    assert.equal((await toggle(true)).status, 200);
    const stored = await (await member.request(settings)).json();
    assert.equal(stored.widgetOrder[0], key);
    assert.ok(stored.hiddenWidgets.includes(key));
    assert.equal((await gamesEnabled(true)).status, 200);
    assert.equal((await member.request('/api/plugins/spielesuche/board')).status, 200);
    assert.deepEqual((await dashboard()).extensions.items.map(row => row.key), ['plugin:spielesuche:rounds']);
});

test('an admin uploads and installs a .dems package that then shows as custom and off', async () => {
    // Own server: PLUGINS_UPLOAD on and a temp PLUGINS_DIR
    const { packPlugin } = require('../plugin-sdk/package');
    const tmpDir = createTempDir('plugin-upload');
    const source = path.join(tmpDir, 'source', 'upload-demo');
    fs.mkdirSync(source, { recursive: true });
    fs.writeFileSync(path.join(source, 'plugin.json'), JSON.stringify({
        id: 'upload-demo', name: 'Upload-Demo', version: '1.0.0', sdk: 1, author: 'Test', description: 'Hochgeladen', server: 'server.js'
    }));
    fs.writeFileSync(path.join(source, 'server.js'), 'module.exports = { async register() {} };');
    const { buffer } = packPlugin(source);
    const pluginsDir = path.join(tmpDir, 'plugins');

    const own = await startServer('dev/start.js', {
        DEV_SQLITE_PATH: path.join(tmpDir, 'dev.sqlite'),
        DEV_UPLOAD_DIR: path.join(tmpDir, 'uploads'),
        PLUGINS_UPLOAD: 'true',
        PLUGINS_DIR: pluginsDir
    });
    try {
        const admin = createClient(own.baseUrl);
        assert.equal((await admin.request('/auth/dev-login/admin')).status, 302);
        assert.equal((await (await admin.request('/api/admin/plugins')).json()).uploadEnabled, true);

        const { token } = await (await admin.request('/api/csrf-token')).json();
        const checked = await admin.request('/api/admin/plugins/upload/check', {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream', 'X-CSRF-TOKEN': token },
            body: buffer
        });
        assert.equal(checked.status, 200);
        const { uploadId, report } = await checked.json();
        assert.equal(report.ok, true);

        const installed = await admin.send('POST', '/api/admin/plugins/upload/install', { uploadId, password: 'dev', replace: false });
        assert.equal(installed.status, 200);
        assert.equal(fs.existsSync(path.join(pluginsDir, 'upload-demo', 'plugin.json')), true);

        const listed = (await (await admin.request('/api/admin/plugins')).json()).plugins.find(plugin => plugin.id === 'upload-demo');
        assert.equal(listed.official, false);
        assert.equal(listed.status, 'off');
    } finally {
        await own.stop();
    }
});

test('MiniPage returns only published, audience-safe fields and keeps event data protected', async t => {
    const guest = createClient(server.baseUrl);
    const member = await loginAs('member');
    const raider = await loginAs('raider');
    const admin = await loginAs('admin');
    const { db, doc, getDoc, setDoc, deleteDoc } = serverStore();
    const ref = doc(db, 'sitePages', 'published');
    const previous = await getDoc(ref);
    t.after(() => previous.exists() ? setDoc(ref, previous.data()) : deleteDoc(ref));
    const read = async (client, path = '/api/site/member') => {
        const response = await client.request(path);
        assert.equal(response.status, 200);
        assert.match(response.headers.get('cache-control') || '', /private, no-store/);
        return response.json();
    };
    const classic = { mode: 'classic', blocks: [] };
    await deleteDoc(ref);
    assert.deepEqual(await read(guest, '/api/site'), classic);
    assert.equal((await guest.request('/api/site/member')).status, 401);
    assert.equal((await guest.request('/api/events')).status, 401);
    const blocks = ['public', 'members', 'roles', 'hidden', 'unknown'].map((visibility, order) => ({
        id: 'private-id-' + order, order, type: 'text', visibility, roleIds: [ROLE_ID.RAID_TEAM],
        settings: { text: 'Beitrag ' + order, source: 'internal' }
    }));
    const published = { mode: 'public', updatedBy: 'internal', revision: 3, blocks };
    await setDoc(ref, published);
    const expected = count => ({ mode: 'public', blocks: blocks.slice(0, count).map(block =>
        ({ type: 'text', settings: { text: block.settings.text } })) });
    assert.deepEqual(await read(guest, '/api/site'), expected(1));
    assert.deepEqual(await read(raider, '/api/site'), expected(1));
    assert.deepEqual(await read(member), expected(2));
    assert.deepEqual(await read(admin), expected(2));
    assert.deepEqual(await read(raider), expected(3));
    try {
        assert.equal((await admin.send('PUT', '/api/admin/maintenance', { loginDisabled: true })).status, 200);
        assert.deepEqual(await read(guest, '/api/site'), classic);
        assert.deepEqual(await read(member), classic);
    } finally {
        await admin.send('PUT', '/api/admin/maintenance', { loginDisabled: false });
    }
    await setDoc(ref, { ...published, mode: 'members' });
    assert.deepEqual(await read(guest, '/api/site'), classic);
    assert.deepEqual(await read(raider), { ...expected(3), mode: 'members' });
    await setDoc(ref, { ...published, mode: 'classic' });
    assert.deepEqual(await read(member), classic);
});

test('site media protects both sizes, rejects fake images and enforces editorial rights and CSRF', async () => {
    const guest = createClient(server.baseUrl);
    const member = await loginAs('member');
    const admin = await loginAs('admin');
    const root = '/api/site/media';
    const png = await require('sharp')({ create: { width: 540, height: 60, channels: 3, background: '#126' } }).png().toBuffer();
    const upload = async (client, body, alt = 'Stern über dem Lager', visibility = 'private') => {
        const { token } = await (await client.request('/api/csrf-token')).json();
        return client.request(root, { method: 'POST', body, headers: {
            'Content-Type': 'image/png', 'X-CSRF-TOKEN': token, 'X-Media-Alt': encodeURIComponent(alt),
            'X-Media-Kind': 'banner', 'X-Media-Visibility': visibility
        } });
    };
    for (const [client, status] of [[guest, 401], [member, 403]]) {
        assert.equal((await client.request(root)).status, status);
        assert.equal((await upload(client, png)).status, status);
    }
    assert.equal((await admin.request(root, { method: 'POST', body: png })).status, 403);
    assert.equal((await upload(admin, Buffer.from('fake.png'))).status, 400);
    assert.equal((await upload(admin, png, '')).status, 400);
    assert.equal((await upload(admin, Buffer.alloc(5242881))).status, 413);
    const result = await upload(admin, png);
    assert.equal(result.status, 201);
    const item = await result.json();
    assert.equal(item.alt, 'Stern über dem Lager');
    const url = root + '/' + item.id;
    assert.equal((await member.send('DELETE', url)).status, 403);
    assert.equal((await member.send('PUT', url, { visibility: 'public' })).status, 403);
    for (const suffix of ['', '/preview']) {
        for (const viewer of [guest, member]) assert.equal((await viewer.request(url + suffix)).status, 404);
        const file = await admin.request(url + suffix);
        assert.equal(file.headers.get('content-type'), 'image/webp');
        assert.match(file.headers.get('cache-control'), /no-store/);
        assert.equal((await require('sharp')(Buffer.from(await file.arrayBuffer())).metadata()).width, suffix ? 360 : 540);
    }
    assert.equal((await admin.request(root + '/..%2Fconfig/preview')).status, 404);
    assert.equal((await admin.send('PUT', url, { visibility: 'public' })).status, 200);
    for (const suffix of ['', '/preview']) assert.equal((await guest.request(url + suffix)).status, 200);
    assert.equal((await admin.send('DELETE', url)).status, 200);
    assert.equal((await guest.request(url)).status, 404);
    assert.deepEqual(await (await admin.request(root)).json(), []);
});

test('MiniPage content blocks keep privacy, reject unauthorized edits and validate all social links', async t => {
    await clearEditorPages();
    t.after(clearEditorPages);
    const guest = createClient(server.baseUrl);
    const member = await loginAs('member');
    const admin = await loginAs('admin');
    const row = { id: 'public-team', type: 'team', visibility: 'public',
        settings: { items: [{ name: 'Alex', role: 'Community', profile: 'private' }] } };
    const body = { revision: 0, mode: 'public', blocks: [row] };
    for (const [client, status] of [[guest,401],[member,403]]) {
        assert.equal((await client.send('PUT', editorPath + '/draft', body)).status, status);
    }
    const invalid = { ...row, type: 'partners', settings: { items: [{ label: 'X', url: 'javascript:alert(1)' }] } };
    assert.equal((await admin.send('PUT', editorPath + '/draft', { ...body, blocks: [invalid] })).status, 400);
    assert.equal((await readSite(admin, '/draft')).revision, 0);
    assert.equal((await admin.send('PUT', editorPath + '/draft', body)).status, 200);
    assert.equal((await admin.send('POST', editorPath + '/published', { revision: 1 })).status, 200);
    const live = await (await guest.request('/api/site')).json();
    assert.equal(live.blocks[0].settings.items[0].name, 'Alex');
    assert.doesNotMatch(JSON.stringify(live), /private|profile|userId/);
});

test('MiniPage live cards require explicit public approval, admin writes and a fresh event state', async t => {
    const guest = createClient(server.baseUrl);
    const member = await loginAs('member');
    const admin = await loginAs('admin');
    await clearEditorPages();
    t.after(clearEditorPages);
    const cards = { mode: 'public', revision: 0, blocks:
        ['events', 'countdown', 'polls', 'stats'].map(type => ({ id: type, type, settings: {}, visibility: 'public' })) };
    assert.equal((await admin.send('PUT', editorPath + '/draft', cards)).status, 200);
    assert.equal((await admin.send('POST', editorPath + '/published', { revision: 1 })).status, 200);
    const view = async () => (await (await guest.request('/api/site')).json()).blocks;
    const event = { title: 'Öffentliche Vorschau', description: 'intern', status: 'active', startDate: futureDate(28),
        endDate: futureDate(28, 22), approvalMode: 'instant', maxParticipants: 5 };
    const created = await createEventWith(admin, event);
    const id = created.body.id;
    t.after(() => admin.send('DELETE', '/api/admin/events/' + id));
    assert.deepEqual(await view(), []);
    const write = (viewer, sitePreview) => viewer.send('PUT', '/api/admin/events/' + id, { ...event, sitePreview });
    const approved = { enabled: true, text: 'Komm vorbei!' };
    assert.equal((await write(guest, approved)).status, 401);
    assert.equal((await write(member, approved)).status, 403);
    assert.equal((await write(admin, { enabled: 'true' })).status, 400);
    assert.deepEqual(await view(), []);
    assert.equal((await write(admin, approved)).status, 200);
    const live = await view();
    assert.deepEqual(live.map(row => row.type), ['events','countdown','stats']);
    assert.equal(live[0].settings.items[0].title, event.title);
    assert.doesNotMatch(JSON.stringify(live), /intern|role|guest|Channel|formFields|checkinCode|updatedBy/);
    assert.equal((await guest.request('/api/events/' + id)).status, 401);
    assert.equal((await write(admin, { enabled: false })).status, 200);
    assert.deepEqual(await view(), []);
    assert.equal((await write(admin, approved)).status, 200);
    assert.equal((await admin.send('PUT', '/api/admin/events/' + id + '/cancel', {})).status, 200);
    assert.deepEqual(await view(), []);
});

test('event co-organizers cannot delegate, edit another event or save after an admin revokes the grant', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const userId = personaById('member').userId;
    const coOrganizers = [{ userId, edit: true, registrations: false }];
    const fields = { title: 'Nur dieser Termin', status: 'active', startDate: new Date(Date.now() + 8640000000).toISOString() };
    const { id } = await (await admin.send('POST', '/api/admin/events', { ...fields, coOrganizers })).json();
    const url = '/api/event-management/' + id;
    const grants = '/api/admin/events/' + id + '/organizers';
    assert.equal((await createClient(server.baseUrl).request(url)).status, 401);
    assert.equal((await member.request(url)).status, 200);
    assert.equal((await member.request(url + '/registrations')).status, 403);
    assert.equal((await member.send('PUT', grants, { coOrganizers: [] })).status, 403);
    assert.equal((await member.send('PUT', '/api/event-management/' + SERIES_EVENT_IDS[0], { title: 'Fremd' })).status, 403);
    for (const unsafe of [{ applyTo: 'following' }, { requiredRoles: [] }, { assignRoleId: '1' }, { coOrganizers }, { status: 'draft' }]) {
        assert.equal((await member.send('PUT', url, { ...unsafe, title: 'Verboten' })).status, 403);
    }
    const read = async () => (await member.request('/api/events/' + id)).json();
    assert.equal((await read()).title, fields.title);
    assert.equal((await read()).coOrganizers, undefined);
    assert.equal((await member.send('PUT', url, { title: 'Neuer Titel' })).status, 200);
    assert.equal((await admin.send('PUT', grants, { coOrganizers: [] })).status, 200);
    assert.equal((await member.send('PUT', url, { title: 'Alter Tab' })).status, 403);
    assert.equal((await read()).title, 'Neuer Titel');
    const { data } = await (await admin.request('/api/admin/audit-log?limit=100')).json();
    assert.ok(data.some(entry => entry.adminId === userId && entry.targetId === id));
});

test('MiniPage designers receive only draft appearance and cannot overwrite its content', async t => {
    await clearEditorPages();
    const { db, doc, setDoc, deleteDoc } = serverStore();
    const config = doc(db, 'permissionRoles', 'config');
    t.after(async () => { await deleteDoc(config); await clearEditorPages(); });
    const [admin, member] = await Promise.all([loginAs('admin'), loginAs('member')]);
    const guest = createClient(server.baseUrl);
    const url = '/api/site/design';
    const theme = { font: 'display', radius: 'round', spacing: 'wide', colors: {
        background: '#ffffff', foreground: '#111133', accent: '#321070'
    } };
    const input = { revision: 1, theme };
    const before = siteDraft(0, 'Vertraulicher Text');
    assert.equal((await admin.send('PUT', editorPath + '/draft', before)).status, 200);
    for (const [viewer, status] of [[guest,401],[member,403]]) {
        assert.equal((await viewer.request(url)).status, status);
        assert.equal((await viewer.send('PUT', url, input)).status, status);
    }
    await setDoc(config, { roles: [{ discordRoleIds: [ROLE_ID.MEMBER], permissions: ['site.design'] }] });
    const response = await (await member.request(url)).json();
    assert.doesNotMatch(JSON.stringify(response), /Vertraulicher Text|updatedBy|private/);
    assert.equal(response.revision, 1);
    assert.equal((await member.request(editorPath + '/draft')).status, 403);
    assert.equal((await member.send('PUT', editorPath + '/draft', before)).status, 403);
    assert.equal((await member.send('PUT', url, { ...input, blocks: [] })).status, 400);
    assert.equal((await member.send('PUT', url, input)).status, 200);
    const saved = await readSite(admin, '/draft');
    assert.deepEqual(saved.theme, theme);
    assert.deepEqual(saved.blocks, before.blocks);
    assert.equal((await member.send('POST', editorPath + '/published', { revision:2 })).status, 403);
    assert.equal((await admin.send('PUT', url, input)).status, 409);
    assert.equal((await admin.send('POST', editorPath + '/published', { revision:2 })).status, 200);
    assert.deepEqual((await (await guest.request('/api/site')).json()).theme, theme);
    await deleteDoc(config);
    assert.equal((await member.request(url)).status, 403);
});

test('event library belongs only to its session and rechecks visibility even for saved events', async () => {
    const base = '/api/user/event-library';
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const guest = createClient(server.baseUrl);
    const fields = { title: 'Privater Verlauf', status: 'active', startDate: new Date(Date.now() + 8640000000).toISOString() };
    const { id } = await (await admin.send('POST', '/api/admin/events', fields)).json();
    const favorites = base + '/favorites/' + id;
    const history = base + '/recent/' + id;
    const view = async client => (await client.request(base)).json();
    const ids = (data, list) => data[list].map(row => row.id);
    assert.equal((await guest.request(base)).status, 401);
    assert.equal((await guest.send('PUT', favorites, {})).status, 401);
    assert.equal((await member.send('PUT', favorites, { userId: personaById('admin').userId })).status, 400);
    assert.equal(ids(await view(member), 'favorites').includes(id), false);
    for (let i = 0; i < 2; i++) {
        assert.equal((await member.send('PUT', favorites, {})).status, 200);
        assert.equal((await member.send('PUT', history, {})).status, 200);
    }
    const mine = await view(member);
    for (const list of ['favorites', 'recent']) {
        assert.equal(ids(mine, list).filter(value => value === id).length, 1);
        assert.equal(ids(await view(admin), list).includes(id), false);
    }
    const { db, doc, getDoc, setDoc } = serverStore();
    const ref = doc(db, 'events', id);
    const open = (await getDoc(ref)).data();
    for (const change of [{ private: true }, { requirements: { allRoles: [ROLE_ID.ADMIN] } },
        { requirements: { anyRoles: [ROLE_ID.ADMIN] } }, { requirements: { attended: ['missing-event'] } }]) {
        await setDoc(ref, { ...open, ...change });
        const restricted = await view(member);
        for (const key of ['favorites', 'recent', 'recommendations']) assert.ok(!ids(restricted, key).includes(id));
        assert.equal((await member.send('PUT', history, {})).status, 404);
        assert.equal((await member.send('PUT', favorites, {})).status, 404);
    }
    await setDoc(ref, open);
    assert.ok(ids(await view(member), 'favorites').includes(id));
    assert.equal((await admin.send('PUT', '/api/admin/events/' + id + '/cancel', {})).status, 200);
    assert.equal((await member.send('PUT', history, {})).status, 404);
    for (const list of ['favorites', 'recent']) assert.equal(ids(await view(member), list).includes(id), false);
    for (let i = 0; i < 2; i++) {
        assert.equal((await member.send('DELETE', favorites, {})).status, 200);
        assert.equal((await member.send('DELETE', base + '/recent', {})).status, 200);
    }
});

test('management access is private, fresh and does not turn editorial tasks into admin rights', async t => {
    const [guest, member, admin] = [createClient(server.baseUrl), await loginAs('member'), await loginAs('admin')];
    const url = '/api/management/access';
    const { db, doc, setDoc, deleteDoc, getDoc } = serverStore();
    const ref = doc(db, 'permissionRoles', 'config');
    const before = (await getDoc(ref)).data();
    const assign = permissions => setDoc(ref, { roles: [{ discordRoleIds: [ROLE_ID.MEMBER], permissions }] });
    t.after(() => before ? setDoc(ref, before) : deleteDoc(ref));
    assert.equal((await guest.request(url)).status, 401);
    await assign([]);
    assert.equal((await member.request(url)).status, 403);
    const all = await (await admin.request(url)).json();
    assert.ok(all.isAdmin && all.areas.includes('system'));
    await assign(['news.edit']);
    const staff = await member.request(url);
    assert.equal(staff.status, 200);
    assert.match(staff.headers.get('cache-control'), /no-store/);
    assert.deepEqual(await staff.json(), { permissions: ['news.edit'], isAdmin: false, areas: ['overview', 'community'], canOrganize: false });
    assert.equal((await member.request('/api/community/editor')).status, 200);
    for (const area of ['permission-roles', 'audit-log', 'insights', 'stats', 'system/service-status']) {
        assert.equal((await member.request('/api/admin/' + area)).status, 403, area);
    }
    await assign(['insights.read']);
    assert.equal((await member.request('/api/community/editor')).status, 403);
    assert.deepEqual((await (await member.request(url)).json()).areas, ['overview', 'events']);
    const comments = '/api/events/' + EVENT_ID.OPEN + '/comments';
    const row = await (await admin.send('POST', comments, { text: 'Nur für die Moderation' })).json();
    const remove = () => member.send('DELETE', comments + '/' + row.id);
    assert.equal((await remove()).status, 403);
    assert.ok((await (await member.request(comments)).json()).some(item => item.id === row.id));
    await assign(['comments.moderate']);
    assert.equal((await remove()).status, 200);
    assert.ok((await (await admin.request('/api/admin/audit-log?limit=100')).json()).data.some(log =>
        log.action === 'MODERATE_EVENT_COMMENT' && log.adminId === personaById('member').userId && log.targetId === row.id));
    await assign([]);
    assert.equal((await member.request(url)).status, 403);
});

test('relative event program validates before saving and remains scoped to the authorized date', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const guest = createClient(server.baseUrl);
    const userId = personaById('member').userId;
    const program = [{ id: 'alpha', title: 'Start', start: 0 }, { id: 'beta', title: 'Pause', start: 15 }];
    const fields = { title: 'Zeitplan', status: 'active', startDate: '2098-01-01T10:00:00Z', program,
        coOrganizers: [{ userId, edit: true, registrations: false }] };
    const { id } = await (await admin.send('POST', '/api/admin/events', fields)).json();
    const url = '/api/event-management/' + id;
    const api = '/api/admin/events/' + id;
    const load = async () => (await member.request('/api/events/' + id)).json();
    assert.equal((await guest.send('PUT', url, { program })).status, 401);
    assert.equal((await member.send('PUT', api, fields)).status, 403);
    assert.deepEqual((await load()).program, program);
    const invalid = program.toReversed();
    assert.equal((await admin.send('PUT', api, { ...fields, program: invalid })).status, 400);
    assert.equal((await member.send('PUT', url, { program: invalid })).status, 400);
    assert.deepEqual((await load()).program, program);
    assert.equal((await member.send('PUT', url, { program, startDate: '2098-01-01T11:00:00Z' })).status, 200);
    assert.equal((await load()).timeline.items[1].startDate, '2098-01-01T11:15:00.000Z');
    assert.equal((await admin.send('PUT', api, { ...fields, program: [] })).status, 200);
    assert.deepEqual((await load()).program, []);
});

test('team confirmation is actor-specific, freezes the preview and rejects a withdrawn registration', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const guest = createClient(server.baseUrl);
    const { eventId, ids } = await eventWithRegistrations(admin, {}, [
        { key: 'first', status: 'accepted', member: personaById('member') },
        { key: 'second', status: 'accepted', member: personaById('raider') }
    ]);
    const url = '/api/event-management/' + eventId + '/teams';
    const input = { teams: [{ name: 'Nord', capacity: 0 }, { name: 'Süd', capacity: 0 }], mode: 'random' };
    assert.equal((await guest.request(url)).status, 401);
    assert.equal((await member.send('POST', url + '/preview', input)).status, 403);
    const preview = async () => (await admin.send('POST', url + '/preview', input)).json();
    const confirm = (client, token) => client.send('POST', url + '/confirm', { token });
    const first = await preview();
    assert.ok(first.token);
    assert.equal((await confirm(member, first.token)).status, 403);
    assert.equal((await confirm(admin, first.token)).status, 200);
    assert.deepEqual((await (await admin.request(url)).json()).assignment.teams, first.teams);
    assert.equal((await confirm(admin, first.token)).status, 409);
    const next = await preview();
    assert.equal((await member.send('DELETE', '/api/events/' + eventId + '/register', {})).status, 200);
    assert.equal((await confirm(admin, next.token)).status, 409);
    const actual = await (await admin.request(url)).json();
    assert.equal(JSON.stringify(actual).includes(ids.first), false);
    assert.match(JSON.stringify(actual), new RegExp(ids.second));
});

test('configuration transfer requires admin, CSRF, a fresh dry run and reset password, recording only key names', async t => {
    const guest = createClient(server.baseUrl);
    const member = await loginAs('member');
    const admin = await loginAs('admin');
    const url = '/api/admin/system/transfer';
    const get = async () => (await admin.request(url)).json();
    const before = await get();
    const file = { ...before, values: { SERVER_NAME: 'Transfer 415' } };
    const plan = data => admin.send('POST', url + '/preview', { file: data });
    const apply = (ticket, password = 'dev') => admin.send('PUT', url, { ticket, password, file });
    for (const [client, code] of [[guest, 401], [member, 403]]) {
        assert.equal((await client.request(url)).status, code);
        assert.equal((await client.send('POST', url + '/preview', { file })).status, code);
        assert.equal((await client.send('PUT', url, { file, password: 'dev' })).status, code);
    }
    assert.equal((await admin.request(url, { method: 'PUT' })).status, 403);
    assert.equal(before.format, 'dems.settings');
    assert.doesNotMatch(JSON.stringify(before), /SECRET|TOKEN|PASSWORD|GUILD_ID|SESSION|AI_/);
    assert.deepEqual((await (await plan(before)).json()).changes, []);
    const bad = await (await plan({ ...file, values: { SERVER_NAME: 'Andere', AI_API_KEY: 'never' } })).json();
    assert.ok(bad.errors.length && !bad.ticket);
    const { ticket, changes } = await (await plan(file)).json();
    assert.deepEqual(changes.map(item => item.key), ['SERVER_NAME']);
    assert.equal((await apply(ticket, 'wrong')).status, 401);
    assert.equal((await apply('expired')).status, 409);
    assert.deepEqual(await get(), before);
    t.after(() => admin.send('PUT', '/api/admin/system/settings', {
        password: 'dev', values: { SERVER_NAME: before.values.SERVER_NAME }
    }));
    assert.equal((await apply(ticket)).status, 200);
    assert.equal((await get()).values.SERVER_NAME, 'Transfer 415');
    const logs = (await (await admin.request('/api/admin/audit-log?limit=100')).json()).data;
    assert.deepEqual(logs.find(item => item.action === 'IMPORT_SETTINGS').details, { keys: ['SERVER_NAME'] });
});

test('combined registration requirements gate web, tentative confirmations and offers and hide internal references', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const guest = createClient(server.baseUrl);
    const { db, doc, getDoc, setDoc } = serverStore();
    const previous = await eventWithRegistrations(admin, { title: 'Geheimes Treffen', status: 'archived' }, [
        { key: 'past', status: 'waitlisted', member: personaById('member') }
    ]);
    const requirements = { allRoles: [ROLE_ID.MEMBER], attended: [previous.eventId] };
    const fields = { title: 'Neue Runde', status: 'active', startDate: '2098-01-01T10:00:00Z', requirements };
    const target = await eventWithRegistrations(admin, fields, []);
    const url = '/api/events/' + target.eventId;
    const management = '/api/admin/events/' + target.eventId;
    assert.equal((await guest.request(url)).status, 401);
    assert.equal((await member.send('PUT', management, fields)).status, 403);
    for (const invalid of [{ attended: [target.eventId] }, { attended: ['missing'] }, { anyRoles: ['999999999999999999'] }]) {
        assert.equal((await admin.send('PUT', management, { ...fields, requirements: invalid })).status, 400);
    }
    const cycle = { ...fields, requirements: { attended: [target.eventId] } };
    assert.equal((await admin.send('PUT', '/api/admin/events/' + previous.eventId, cycle)).status, 400);
    const data = await (await member.request(url)).json();
    assert.equal(JSON.stringify(data).includes(previous.eventId), false);
    assert.doesNotMatch(JSON.stringify(data), /Geheimes Treffen/);
    assert.equal((await member.send('POST', url + '/register', {})).status, 403);
    const taskForTarget = async () => (await (await member.request('/api/user/dashboard')).json()).tasks.find(task => task.id === target.eventId);
    const reg = doc(db, 'registrations', 'eligibility-' + target.eventId);
    const record = { userId: personaById('member').userId, eventId: target.eventId, userName: 'Tom' };
    for (const [status, suffix] of [['tentative', '/register/confirm'], ['offered', '/offer/confirm']]) {
        await setDoc(reg, { ...record, status, offer: { expiresAt: '2098-01-01T09:00:00Z' } });
        assert.equal(await taskForTarget(), undefined);
        assert.equal((await member.send('POST', url + suffix, {})).status, 403);
        assert.equal((await getDoc(reg)).data().status, status);
    }
    const ref = doc(db, 'registrations', previous.ids.past);
    await setDoc(ref, { ...(await getDoc(ref)).data(), status: 'accepted', checkedIn: true });
    assert.equal((await taskForTarget()).type, 'offer');
    assert.equal((await member.send('POST', url + '/offer/confirm', {})).status, 200);
});

test('a guest missing a compound requirement cannot reserve a place through the eligible host', async () => {
    const admin = await loginAs('admin');
    const host = await loginAs('member');
    await loginAs('raider');
    const previous = await eventWithRegistrations(admin, { title: 'Private Einweisung', status: 'archived' }, [
        { key: 'host', status: 'accepted', checkedIn: true, member: personaById('member') },
        { key: 'guest', status: 'waitlisted', member: personaById('raider') }
    ]);
    const target = await eventWithRegistrations(admin, {
        requirements: { attended: [previous.eventId] }, allowGuests: true, maxParticipants: 2, approvalMode: 'instant'
    }, []);
    const url = '/api/events/' + target.eventId;
    const guests = [{ id: personaById('raider').userId }];
    const answer = await host.send('POST', url + '/register', { guests });
    assert.equal(answer.status, 403);
    const error = (await answer.json()).error;
    assert.match(error, /Gast/);
    assert.doesNotMatch(error, /Einweisung|Check-in|Warteliste/);
    assert.equal(error.includes(previous.eventId), false);
    assert.equal((await (await host.request(url)).json()).places.taken, 0);
    const { db, doc, getDoc, setDoc } = serverStore();
    const ref = doc(db, 'registrations', previous.ids.guest);
    await setDoc(ref, { ...(await getDoc(ref)).data(), status: 'accepted', checkedIn: true });
    assert.equal((await host.send('POST', url + '/register', { guests })).status, 200);
    assert.equal((await (await host.request(url)).json()).places.taken, 2);
});

test('a revocable QR requires a running event, a matching participant and confirmation; accepted guests count once', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    // Raider exhausted the real shared check-in limiter in the wrong-code test.
    const host = await loginAs('newbie');
    const guest = createClient(server.baseUrl);
    const { eventId, ids } = await eventWithRegistrations(admin, { startDate: new Date(Date.now() - 60000).toISOString() }, [
        { key: 'host', member: personaById('newbie'), status: 'accepted', guests: [personaById('member').userId] }
    ]);
    const manage = '/api/event-management/' + eventId + '/attendance';
    const base = '/api/events/' + eventId + '/checkin/qr';
    const qr = manage + '/qr';
    assert.equal((await guest.request(manage)).status, 401);
    assert.equal((await member.request(manage)).status, 403);
    assert.equal((await member.send('POST', qr, {})).status, 403);
    assert.equal((await admin.send('POST', qr, {})).status, 409);
    const code = (await (await admin.send('POST', '/api/admin/events/' + eventId + '/generate-checkin', {})).json()).code;
    const scan = await (await admin.send('POST', qr, {})).json();
    assert.match(scan.image, /^data:image\/png;base64,/);
    assert.equal(scan.url.includes(code), false);
    assert.equal(new URL(scan.url).hash, '#event/' + eventId + '/checkin/' + scan.token);
    const input = { token: scan.token };
    assert.equal((await guest.send('POST', base, input)).status, 401);
    assert.equal((await member.request(base)).status, 405);
    assert.equal((await admin.send('POST', base, input)).status, 403);
    assert.equal((await member.send('POST', base, { ...input, userId: personaById('raider').userId })).status, 400);
    assert.equal((await member.send('POST', '/api/events/' + EVENT_ID.RUNNING + '/checkin/qr', input)).status, 410);
    const read = async () => (await (await admin.request(manage)).json());
    assert.equal((await read()).present, 0);
    const results = await Promise.all([member.send('POST', base, input), member.send('POST', base, input)]);
    assert.ok(results.every(result => result.ok));
    const attendance = await read();
    assert.equal(attendance.present, 1);
    assert.equal(attendance.total, 2);
    assert.equal(attendance.people.find(row => row.guest).checkedIn, true);
    assert.equal(JSON.stringify(attendance).includes('checkinCode'), false);
    assert.equal((await admin.send('DELETE', qr, {})).status, 200);
    assert.equal((await host.send('POST', base, input)).status, 410);
    assert.notEqual((await registrationOf(ids.host)).checkedIn, true);
});

test('private backups disclose only status to administrators and require a checked maintenance window before recovery', async t => {
    const guest = createClient(server.baseUrl);
    const member = await loginAs('member');
    const admin = await loginAs('admin');
    const root = '/api/admin/system/backups';
    const get = async () => (await admin.request(root)).json();
    const settings = { enabled: false, at: '21:01', keep: 3 };
    for (const [client, code] of [[guest, 401], [member, 403]]) {
        assert.equal((await client.request(root)).status, code);
        assert.equal((await client.send('POST', root, { password: 'dev' })).status, code);
        assert.equal((await client.send('PUT', root, { password: 'dev', schedule: settings })).status, code);
        assert.equal((await client.send('POST', root + '/verify', { id: 'x' })).status, code);
        assert.equal((await client.send('POST', root + '/restore', { password: 'dev', id: 'x' })).status, code);
    }
    const before = await get();
    const maintenance = '/api/admin/maintenance';
    const previous = await (await admin.request(maintenance)).json();
    t.after(async () => {
        await admin.send('DELETE', root + '/restore', { password: 'dev' });
        await admin.send('PUT', root, { password: 'dev', schedule: before.schedule });
        await admin.send('PUT', maintenance, previous);
    });
    assert.equal((await admin.request(root, { method: 'POST' })).status, 403);
    assert.equal((await admin.send('PUT', root, { password: 'dev', schedule: { ...settings, directory: '/tmp' } })).status, 400);
    assert.deepEqual((await get()).schedule, before.schedule);
    assert.equal((await admin.send('PUT', root, { password: 'dev', schedule: settings })).status, 200);
    assert.equal((await admin.send('POST', root, { password: 'wrong' })).status, 401);
    assert.equal((await admin.send('POST', root, { password: 'dev' })).status, 200);
    const status = await get();
    assert.deepEqual(status.schedule, settings);
    const { id } = status.archives[0];
    assert.doesNotMatch(JSON.stringify(status), /digest|password|token|documentData|\.sqlite|\/private|\.gz/i);
    assert.equal((await admin.send('POST', root + '/verify', { id: '../bad' })).status, 400);
    const prepare = () => admin.send('POST', root + '/restore', { password: 'dev', id });
    assert.equal((await prepare()).status, 409);
    assert.equal((await admin.send('POST', root + '/verify', { id })).status, 200);
    assert.equal((await prepare()).status, 409);
    assert.equal((await admin.send('PUT', maintenance, { loginDisabled: true, registrationDisabled: true })).status, 200);
    assert.equal((await prepare()).status, 200);
    assert.equal((await get()).pending, id);
    assert.equal((await admin.send('DELETE', root + '/restore', { password: 'dev' })).status, 200);
    assert.equal((await get()).pending, null);
    assert.equal((await get()).lastCheck.ok, true);
});

test('only an editor can publish a finished event report, viewers see tied ranks and public images until withdrawal', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const guest = createClient(server.baseUrl);
    const { db, doc, setDoc } = serverStore();
    const imageId = require('node:crypto').randomUUID();
    const imageRef = doc(db, 'siteMedia', imageId);
    const { eventId } = await eventWithRegistrations(admin, { title: 'Auswertung', status: 'archived', startDate: '2021-01-03T11:00:00Z' }, []);
    const write = '/api/event-management/' + eventId + '/report';
    const read = '/api/event-reports/' + eventId;
    const report = { summary: 'Abschluss', rows: [{ rank: 2, name: 'C' }, { rank: 1, name: 'A' }, { rank: 1, name: 'B' }],
        gallery: [imageId], feedback: true };
    const produce = () => admin.send('PUT', write, report);
    assert.equal((await guest.request(read)).status, 401);
    assert.equal((await member.send('PUT', write, report)).status, 403);
    assert.equal((await admin.send('PUT', '/api/event-management/' + EVENT_ID.OPEN + '/report', report)).status, 409);
    await setDoc(imageRef, { visibility: 'private', alt: 'Privat', kind: 'gallery' });
    assert.equal((await produce()).status, 400);
    await setDoc(imageRef, { visibility: 'public', alt: 'Siegerbild', kind: 'gallery', ownerId: 'private' });
    assert.equal((await produce()).status, 200);
    assert.equal((await member.request(read)).status, 404);
    assert.equal((await member.send('POST', write + '/publish', {})).status, 403);
    assert.equal((await admin.send('POST', write + '/publish', {})).status, 200);
    assert.equal((await member.request('/api/events/' + eventId)).status, 404);
    const view = await (await member.request(read)).json();
    assert.deepEqual(view.rows.map(row => row.name), ['A', 'B', 'C']);
    assert.deepEqual(view.gallery, [{ id: imageId, alt: 'Siegerbild' }]);
    assert.doesNotMatch(JSON.stringify(view), /ownerId|answers|checkinCode/);
    assert.equal((await admin.send('PUT', write, { summary: 'Noch geheim' })).status, 200);
    assert.equal((await (await member.request(read)).json()).summary, 'Abschluss');
    assert.equal((await admin.send('DELETE', write + '/publish', {})).status, 200);
    assert.equal((await member.request(read)).status, 404);
    assert.equal((await admin.send('POST', write + '/publish', {})).status, 200);
    assert.equal((await (await member.request(read)).json()).summary, 'Noch geheim');
    await serverStore().updateDoc(doc(db, 'events', eventId), { hidden: true });
    assert.equal((await member.request(read)).status, 404);
    assert.ok(!(await (await member.request('/api/event-reports')).json()).reports.some(event => event.id === eventId));
    assert.equal((await admin.request(read)).status, 200);
});

test('only admins may schedule or withdraw announcements; hidden draft and release fields never leak', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const guest = createClient(server.baseUrl);
    const publication = { at: '2098-01-01T11:00:00.000Z', timeZone: 'Europe/Berlin', announce: true, channelId: '120000000000000002' };
    const fields = { title: 'Geplante Veröffentlichung', status: 'draft', publication, startDate: '2098-01-01T12:00:00.000Z' };
    const created = await admin.send('POST', '/api/admin/events', fields);
    assert.equal(created.status, 200);
    const { id } = await created.json();
    const url = '/api/admin/events/' + id;
    const detail = '/api/events/' + id;
    const plan = async () => (await (await admin.request(detail)).json()).publication;
    assert.equal((await plan()).state, 'scheduled');
    assert.equal((await member.request(detail)).status, 404);
    assert.equal((await guest.send('PUT', url, fields)).status, 401);
    assert.equal((await member.send('PUT', url, fields)).status, 403);
    for (const patch of [{ at: fields.startDate }, { timeZone: 'Unknown/Unknown' }, { channelId: '129999999999999999' }]) {
        assert.equal((await admin.send('PUT', url, { ...fields, publication: { ...publication, ...patch } })).status, 400);
    }
    assert.equal((await plan()).at, publication.at);
    assert.equal((await admin.send('PUT', url, { ...fields, publication: null })).status, 200);
    assert.equal((await plan()).state, 'cancelled');
    await admin.send('PUT', url + '/status', { status: 'active' });
    const visible = await (await member.request(detail)).json();
    assert.equal(visible.publication, undefined);
    assert.equal(visible.releaseDelivery, undefined);
});

test('session management is owner-only and revokes an individual browser or every other login', async () => {
    const root = '/api/user/sessions';
    const guest = createClient(server.baseUrl);
    const current = await loginAs('member');
    const second = await loginAs('member');
    const admin = await loginAs('admin');
    const list = async client => (await (await client.request(root)).json()).sessions;
    assert.equal((await guest.request(root)).status, 401);
    const rows = await list(current);
    const target = (await list(second)).find(item => item.current).reference;
    assert.ok(rows.some(row => row.reference === target && !row.current));
    assert.equal(rows.filter(row => row.current).length, 1);
    assert.ok(rows.every(row => ['phone', 'tablet', 'desktop', 'other'].includes(row.device) &&
        Number.isFinite(Date.parse(row.activeAt)) && /^[a-f0-9]{32}$/.test(row.reference)));
    assert.equal((await list(admin)).some(row => row.reference === target), false);
    assert.doesNotMatch(JSON.stringify(rows), /cookie|secret|csrf|token|username|userAgent/i);
    assert.equal((await current.request(root + '/' + target, { method: 'DELETE' })).status, 403);
    assert.equal((await admin.send('DELETE', root + '/' + target)).status, 200);
    assert.ok((await currentUser(second)).id);
    assert.equal((await current.send('DELETE', root + '/' + target)).status, 200);
    assert.equal((await current.send('DELETE', root + '/' + target)).status, 200);
    assert.equal(await currentUser(second), null);
    const third = await loginAs('member');
    assert.equal((await current.send('DELETE', root + '/others')).status, 200);
    assert.equal(await currentUser(third), null);
    assert.equal((await list(current)).length, 1);
    assert.ok((await currentUser(admin)).isAdmin);
    assert.equal((await current.request('/auth/session')).headers.get('cache-control'), 'private, no-store');
    assert.deepEqual(await (await second.request('/auth/session')).json(), { active: false });
});

test('community app manifest has a stable local identity, real PNG icons and no session', async () => {
    const guest = createClient(server.baseUrl);
    const response = await guest.request('/manifest.webmanifest');
    assert.match(response.headers.get('content-type'), /application\/manifest\+json/);
    const manifest = await response.json();
    assert.equal(manifest.id, '/');
    assert.equal(manifest.start_url, '/#home');
    assert.equal(manifest.display, 'standalone');
    assert.deepEqual(manifest.shortcuts.map(item => item.url).sort(), ['/#events', '/#home']);
    for (const size of [192, 512]) {
        const icon = manifest.icons.find(item => item.sizes === size + 'x' + size);
        assert.match(icon.src, /^\/app-icons\/\d+\.png/);
        const png = await guest.request(icon.src);
        const data = await require('sharp')(Buffer.from(await png.arrayBuffer())).metadata();
        assert.equal(data.format, 'png');
        assert.equal(data.width, size);
        assert.equal(data.height, size);
    }
    assert.equal(guest.cookie('connect.sid'), undefined);
    assert.equal((await guest.request('/app-icons/15.png')).status, 404);
});

test('the offline projection is private, expires within six hours and contains only own event summaries', async () => {
    const root = '/api/user/offline-events';
    const guest = createClient(server.baseUrl);
    assert.equal((await guest.request(root)).status, 401);
    for (const name of ['member', 'admin']) {
        const client = await loginAs(name);
        const res = await client.request(root);
        assert.equal(res.status, 200);
        assert.match(res.headers.get('cache-control'), /no-store/);
        const data = await res.json();
        assert.deepEqual(Object.keys(data).sort(), ['asOf', 'events', 'expiresAt']);
        assert.ok(Date.parse(data.expiresAt) <= Date.parse(data.asOf) + 6 * 3600000);
        const profile = await (await client.request('/api/user/profile')).json();
        assert.ok(name === 'admin' || data.events.length);
        for (const row of data.events) {
            assert.deepEqual(Object.keys(row).sort(), ['endDate', 'startDate', 'status', 'title']);
            assert.ok(profile.upcoming.some(item => item.event?.title === row.title && item.status === row.status));
        }
        assert.equal(client.cookie('dems-browser'), (await currentUser(client)).sessionRef);
    }
});

test('Discord publication validates placeholders and mirrors approved community excerpts into one message', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const preview = '/api/admin/bot-messages/preview';
    const sample = { kind: 'community', template: 'Spiel · {post.summary}' };
    assert.equal((await member.send('POST', preview, sample)).status, 403);
    const response = await (await admin.send('POST', preview, sample)).json();
    assert.match(response.content, /Spiel/);
    const invalid = await admin.send('POST', preview, { ...sample, template: '{unknown.person}' });
    assert.equal(invalid.status, 400);
    assert.match((await invalid.json()).error, /unknown.person/);
    assert.equal((await admin.send('PUT', '/api/admin/bot-messages', { change: '@everyone' })).status, 400);
    const input = { title: 'Freitag', markdown: 'VERTRAULICH', summary: 'Spielbeginn', category: 'Spiel', scope: 'public',
        status: 'published', discordApproved: true, discordChannelId: '120000000000000002' };
    const path = '/api/community/editor';
    assert.equal((await admin.send('POST', path, { ...input, scope: 'members' })).status, 400);
    const checked = await (await admin.send('POST', path + '/discord-preview', input)).json();
    assert.match(checked.content, /Spielbeginn/);
    assert.doesNotMatch(checked.content, /VERTRAULICH/);
    const created = await (await admin.send('POST', path, input)).json();
    assert.equal(created.delivery?.state, 'sent');
    let version = created.version;
    for (const summary of ['Erste Korrektur', 'Zweite Korrektur']) {
        const updated = await (await admin.send('PUT', path + '/' + created.id, { ...input, version, summary })).json();
        assert.equal(updated.delivery.messageId, created.delivery.messageId);
        version = updated.version;
    }
    const result = await (await admin.send('POST', path + '/' + created.id + '/withdraw', { version })).json();
    assert.equal(result.delivery.state, 'withdrawn');
    assert.equal(result.delivery.messageId, created.delivery.messageId);
});

test('community assistant is opt-in, read-only and restricted to sources visible to the authenticated member', async t => {
    const endpoint = '/api/user/ask';
    const settings = '/api/admin/ai/settings';
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const loggedOut = createClient(server.baseUrl);
    const question = { scope: 'rules', question: 'Welche Regeln gelten?' };
    const { db, doc, setDoc, getDoc, deleteDoc } = serverStore();
    const ref = doc(db, 'sitePages', 'published');
    const before = (await getDoc(ref)).data();
    const previous = (await (await admin.request(settings)).json()).settings.communityAssistant;
    t.after(async () => {
        await admin.send('PUT', settings, { communityAssistant: previous });
        if (before) await setDoc(ref, before); else await deleteDoc(ref);
    });
    assert.equal((await loggedOut.send('POST', endpoint, question)).status, 401);
    assert.equal((await member.send('PUT', settings, { communityAssistant: true })).status, 403);
    assert.equal((await member.send('POST', endpoint, question)).status, 404);
    assert.equal((await admin.send('PUT', settings, { communityAssistant: true })).status, 200);
    const page = { mode: 'members', blocks: [
        { type: 'rules', settings: { items: [{ text: 'Sprich freundlich.' }] }, visibility: 'members' },
        { type: 'rules', settings: { items: [{ text: 'Adminregel' }] }, visibility: 'roles', roleIds: [ROLE_ID.ADMIN] }
    ] };
    await setDoc(ref, page);
    const response = await member.send('POST', endpoint, question);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('Cache-Control'), /no-store/);
    const result = await response.json();
    assert.match(JSON.stringify(result), /freundlich/);
    assert.doesNotMatch(JSON.stringify(result), /Adminregel/);
    assert.match(await (await admin.send('POST', endpoint, question)).text(), /Adminregel/);
    assert.equal((await member.send('POST', endpoint, { ...question, action: 'publish' })).status, 400);
    assert.deepEqual((await getDoc(ref)).data(), page);
    await deleteDoc(ref);
    assert.deepEqual((await (await admin.send('POST', endpoint, question)).json()).sources, []);
});

test('browser push settings require an active session and explicit consent per device', async () => {
    const url = '/api/user/push';
    const guest = createClient(server.baseUrl);
    const member = await loginAs('member');
    const other = await loginAs('member');
    const admin = await loginAs('admin');
    const read = async client => (await client.request(url)).json();
    const subscription = {
        endpoint: 'https://fcm.googleapis.com/fcm/send/abcdefghijk123456789xyz',
        expirationTime: null,
        keys: { auth: Buffer.alloc(16, 5).toString('base64url'), p256dh: require('web-push').generateVAPIDKeys().publicKey }
    };
    assert.equal((await guest.request(url)).status, 401);
    assert.equal((await guest.send('PUT', url, { subscription })).status, 401);
    assert.equal((await guest.send('DELETE', url)).status, 401);
    for (const client of [member, other, admin]) {
        const response = await client.request(url);
        assert.equal(response.headers.get('cache-control'), 'private, no-store');
        const result = await response.json();
        assert.deepEqual(Object.keys(result).sort(), ['active', 'enabled', 'publicKey']);
        assert.equal(result.enabled, true);
        assert.equal(result.active, false);
        assert.equal(Buffer.from(result.publicKey, 'base64url').length, 65);
    }
    assert.equal((await member.request(url, { method: 'PUT' })).status, 403);
    for (const body of [
        { subscription, userId: 'other' },
        { subscription: { ...subscription, endpoint: 'https://localhost/secret' } },
        { subscription: { ...subscription, keys: { auth: 'notvalid' } } }
    ]) assert.equal((await member.send('PUT', url, body)).status, 400);
    assert.equal((await read(member)).active, false);
    assert.equal((await member.send('PUT', url, { subscription })).status, 200);
    assert.equal((await read(member)).active, true);
    assert.equal((await read(other)).active, false);
    assert.equal((await read(admin)).active, false);
    subscription.endpoint += 'admin';
    assert.equal((await admin.send('PUT', url, { subscription })).status, 200);
    assert.equal((await read(admin)).active, true);
    assert.equal((await admin.send('DELETE', url)).status, 200);
    assert.equal((await read(admin)).active, false);
    assert.equal((await read(member)).active, true);
    assert.equal((await member.send('DELETE', url)).status, 200);
    assert.equal((await read(member)).active, false);
});

test('editorial AI suggestions require full admin rights and CSRF, never change live data and respect the switch', async t => {
    const url = '/api/admin/ai/proposal';
    const settings = '/api/admin/ai/settings';
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const input = { kind: 'website', blockType: 'text', text: 'Willkommen!' };
    const { db, doc, getDoc, setDoc, deleteDoc } = serverStore();
    const read = async () => Promise.all([['sitePages', 'published'], ['events', EVENT_ID.OPEN]].map(async ([name, id]) =>
        (await getDoc(doc(db, name, id))).data()));
    const before = await read();
    assert.equal((await createClient(server.baseUrl).send('POST', url, input)).status, 401);
    assert.equal((await member.send('POST', url, input)).status, 403);
    assert.equal((await admin.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })).status, 403);
    for (const body of [input, { kind: 'announcement', eventId: EVENT_ID.OPEN }, { kind: 'news', text: 'Hallo' },
        { kind: 'insights', range: '90' }]) {
        const response = await admin.send('POST', url, body);
        assert.equal(response.status, 200, await response.clone().text());
        assert.deepEqual(Object.keys(await response.json()), ['text']);
    }
    const { eventId } = await eventWithRegistrations(admin, { title: 'Auswertung', status: 'archived', startDate: '2021-01-03T11:00:00Z' }, []);
    const write = '/api/event-management/' + eventId + '/report';
    const feedback = { kind: 'feedback', eventId };
    const refs = [1, 2, 3].map(i => doc(db, 'plugin:event-feedback:answers', eventId + '_' + i));
    t.after(async () => {
        await Promise.all([...refs, doc(db, 'eventReports', eventId), doc(db, 'events', eventId)].map(ref => deleteDoc(ref)));
    });
    await Promise.all(refs.map((ref, i) => setDoc(ref, { eventId, rating: 3 + i, userId: 'private-' + i, comment: 'private' })));
    assert.equal((await admin.send('POST', url, feedback)).status, 409);
    assert.equal((await admin.send('PUT', write, { summary: 'Bisher', feedback: true })).status, 200);
    const proposed = await admin.send('POST', url, feedback);
    assert.equal(proposed.status, 200, await proposed.clone().text());
    assert.doesNotMatch(await proposed.text(), /private/);
    assert.equal((await (await admin.request(write)).json()).draft.summary, 'Bisher');
    const previous = (await (await admin.request(settings)).json()).settings.adminAssistant;
    t.after(() => admin.send('PUT', settings, { adminAssistant: previous }));
    assert.equal((await admin.send('PUT', settings, { adminAssistant: false })).status, 200);
    assert.equal((await admin.send('POST', url, input)).status, 404);
    assert.deepEqual(await read(), before);
});

test('Discord digests require admin, active public channels and separate approval of the previewed report', async () => {
    const path = '/api/admin/bot/digests';
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const { CHANNEL_ID } = require('../dev/mockGuild');
    assert.equal((await createClient(server.baseUrl).request(path)).status, 401);
    assert.equal((await member.request(path)).status, 403);
    const settings = { weekly: CHANNEL_ID.ANNOUNCEMENTS, overview: CHANNEL_ID.EVENTS };
    assert.equal((await member.send('PUT', path, settings)).status, 403);
    assert.equal((await admin.send('PUT', path, { ...settings, weekly: CHANNEL_ID.MOD_INTERNAL })).status, 400);
    assert.equal((await admin.send('PUT', path, { ...settings, weekly: CHANNEL_ID.FORUM })).status, 400);
    const saved = await (await admin.send('PUT', path, settings)).json();
    assert.deepEqual(saved.results, { weekly: 'sent', overview: 'sent' });
    const { eventId } = await eventWithRegistrations(admin, { title: 'Rückblick', status: 'archived', startDate: '2021-01-03T11:00:00Z' }, []);
    const write = '/api/event-management/' + eventId + '/report';
    await admin.send('PUT', write, { summary: 'Öffentliche Zusammenfassung' });
    const report = path + '/report/' + eventId;
    assert.equal((await admin.request(report)).status, 400);
    await admin.send('POST', write + '/publish', {});
    const { preview } = await (await admin.request(report)).json();
    assert.match(preview, /Öffentliche Zusammenfassung/);
    const submit = { preview, channelId: CHANNEL_ID.GENERAL, approved: true };
    assert.equal((await admin.send('POST', report, { ...submit, approved: false })).status, 400);
    assert.equal((await admin.send('POST', report, { ...submit, preview: 'Veraltet' })).status, 409);
    const receipt = await (await admin.send('POST', report, submit)).json();
    assert.equal(receipt.state, 'sent');
    await admin.send('DELETE', write + '/publish', {});
    const { db, doc, getDoc } = serverStore();
    assert.equal((await getDoc(doc(db, 'discordDeliveries', 'report-' + eventId))).data().state, 'withdrawn');
    assert.equal((await admin.send('PUT', path, { weekly: '', overview: '' })).status, 200);
});

test('published public branding replaces both community app icons without changing the app identity or shortcuts', async t => {
    t.after(clearEditorPages);
    const guest = createClient(server.baseUrl);
    const admin = await loginAs('admin');
    const manifest = async () => (await guest.request('/manifest.webmanifest')).json();
    const before = await manifest();
    const { token } = await (await admin.request('/api/csrf-token')).json();
    const png = await require('sharp')({ create: { width: 256, height: 256, channels: 3, background: '#ad1166' } }).png().toBuffer();
    const upload = await admin.request('/api/site/media', { method: 'POST', body: png, headers: {
        'Content-Type': 'image/png', 'X-CSRF-TOKEN': token, 'X-Media-Alt': 'Community-Logo',
        'X-Media-Kind': 'logo', 'X-Media-Visibility': 'public'
    } });
    assert.equal(upload.status, 201);
    const { id } = await upload.json();
    const draft = siteDraft(0, 'Willkommen');
    draft.theme.logoId = id;
    const save = await admin.send('PUT', editorPath + '/draft', draft);
    assert.equal(save.status, 200, await save.text());
    assert.deepEqual(await manifest(), before);
    assert.equal((await admin.send('POST', editorPath + '/published', { revision: 1 })).status, 200);
    const live = await manifest();
    assert.equal(live.id, before.id);
    assert.equal(live.start_url, before.start_url);
    assert.deepEqual(live.shortcuts, before.shortcuts);
    assert.notDeepEqual(live.icons, before.icons);
    for (const icon of live.icons) {
        const response = await guest.request(icon.src);
        const image = require('sharp')(Buffer.from(await response.arrayBuffer()));
        const pixel = await image.resize(1, 1).removeAlpha().raw().toBuffer();
        assert.ok(pixel[0] > 160 && pixel[1] < 30 && pixel[2] > 90);
    }
    const published = await readSite(admin, '/published');
    assert.equal((await admin.send('DELETE', editorPath + '/published', { revision: published.revision })).status, 200);
    assert.deepEqual(await manifest(), before);
    await clearEditorPages();
    assert.ok((await admin.send('DELETE', '/api/site/media/' + id)).ok);
});

test('live event snapshots recheck visibility before the validator, follow series and preserve closed registrations', async () => {
    const base = '/api/events/live';
    assert.equal((await createClient(server.baseUrl).request(base)).status, 401);
    const member = await loginAs('member');
    const admin = await loginAs('admin');
    const draft = await createEventAs(admin, { status: 'draft' });
    const first = await createEventAs(admin, { maxParticipants: 2 });
    const closed = await createEventAs(admin, { registrationDeadline: new Date(Date.now() - 60000).toISOString() });
    const draftUrl = base + '?id=' + draft.id;
    const draftResponse = await admin.request(draftUrl);
    assert.equal(draftResponse.status, 200);
    const headers = { 'If-None-Match': draftResponse.headers.get('etag') };
    assert.equal((await member.request(draftUrl, { headers })).status, 404);
    assert.equal((await member.request(base + '?id=one&id=two')).status, 400);
    const list = await (await member.request(base)).json();
    assert.ok(!list.events.some(row => row.id === draft.id));
    assert.ok(SERIES_EVENT_IDS.some(id => list.events.some(row => row.id === id)));
    assert.ok(list.events.find(row => row.id === closed.id).registrationClosed);
    assert.doesNotMatch(JSON.stringify(list), /checkinCode|formAnswers|userId|userName/);
    const path = base + '?id=' + first.id;
    const before = await member.request(path);
    assert.match(before.headers.get('cache-control'), /private/);
    assert.equal((await before.json()).events[0].currentParticipants, 0);
    headers['If-None-Match'] = before.headers.get('etag');
    assert.equal((await member.request(path, { headers })).status, 304);
    assert.equal((await member.send('POST', '/api/events/' + first.id + '/register', {})).status, 200);
    const after = await member.request(path, { headers });
    assert.equal(after.status, 200);
    const row = (await after.json()).events[0];
    assert.equal(row.currentParticipants, 1);
    assert.equal(row.myStatus, 'accepted');
    assert.equal(row.registration.status, 'accepted');
    assert.equal((await (await admin.request(path)).json()).events[0].myStatus, null);
});

test('official game and streaming widgets are opt-in, limited to members and revocable in mock mode', async () => {
    const member = await loginAs('member');
    const admin = await loginAs('admin');
    const anonymous = createClient(server.baseUrl);
    const dashboard = async () => (await (await member.request('/api/user/dashboard')).json()).extensions?.items || [];
    for (const id of ['game-status', 'streaming']) {
        const path = '/api/plugins/' + id + '/status';
        const enabled = '/api/admin/plugins/' + id + '/enabled';
        const toggle = async value => assert.equal((await admin.send('PUT', enabled, { enabled: value })).status, 200);
        assert.equal((await member.request(path)).status, 404);
        assert.equal((await member.send('PUT', enabled, { enabled: true })).status, 403);
        await toggle(true);
        try {
            assert.equal((await anonymous.request(path)).status, 401);
            assert.equal((await member.request(path + '?url=https://elsewhere.test/')).status, 400);
            const response = await member.request(path);
            assert.equal(response.status, 200);
            const json = await response.json();
            assert.doesNotMatch(JSON.stringify(json), /https|token|access_token|secret|client_id|thumbnail/);
            const widget = (await dashboard()).find(row => row.pluginId === id);
            assert.equal(widget.page, id === 'game-status' ? 'status' : 'live');
            if (id === 'game-status') {
                assert.match(widget.items[0], /Survival.*7\/24/);
                assert.equal(json.servers[1].state, 'offline');
            } else {
                assert.equal(widget.links[0].login, 'teamplay');
                const url = '/api/plugins/streaming/alerts';
                assert.equal((await member.send('PUT', url, { channelId: 'unknown', enabled: true })).status, 400);
                assert.equal((await member.send('PUT', url, { channelId: '5501', enabled: true })).status, 200);
                assert.deepEqual((await (await admin.request(path)).json()).subscribed, []);
            }
            await toggle(false);
            assert.equal((await member.request(path)).status, 404);
            assert.equal((await dashboard()).some(row => row.pluginId === id), false);
            await toggle(true);
            assert.equal((await member.request(path)).status, 200);
        } finally { await toggle(false); }
    }
});

test('the offline projection removes links from the title before sending it to the device', async () => {
    const admin = await loginAs('admin');
    const member = await loginAs('member');
    const event = await createEventAs(admin, { title: 'Probe https://example.invalid/?token=secret /calendar/secret.ics #checkin/secret' });
    try {
        const response = await member.send('POST', `/api/events/${event.id}/register`, {});
        assert.equal(response.status, 200);
        const offline = await (await member.request('/api/user/offline-events')).json();
        assert.doesNotMatch(JSON.stringify(offline), /secret/);
        assert.ok(offline.events.some(row => row.title === 'Probe [Link] [Link] [Link]'));
        assert.equal((await (await member.request('/api/events/' + event.id)).json()).title, event.title);
    } finally {
        await admin.send('DELETE', '/api/admin/events/' + event.id);
    }
});

test('private support rechecks the current role on every access and sends no text into channels or logs', async () => {
    const member = await loginAs('member');
    const team = await loginAs('raider');
    const admin = await loginAs('admin');
    const anonymous = createClient(server.baseUrl);
    const path = '/api/plugins/support-tickets/tickets';
    const settings = '/api/admin/plugins/support-tickets/';
    const toggle = async enabled => {
        const response = await admin.send('PUT', settings + 'enabled', { enabled });
        assert.equal(response.status, 200);
    };
    const scope = async (teamRole, teamChannel) => {
        const res = await admin.send('PUT', settings + 'settings', { values: { teamRole, teamChannel } });
        assert.equal(res.status, 200);
    };
    assert.equal((await member.request(path)).status, 404);
    await toggle(true);
    try {
        assert.equal((await anonymous.request(path)).status, 401);
        assert.equal((await member.send('PUT', settings + 'settings', { values: { teamRole: ROLE_ID.MEMBER } })).status, 403);
        await scope(ROLE_ID.RAID_TEAM, CHANNEL_ID.GENERAL);
        const create = { category: 'event', text: 'Nur für die Supportgruppe #547923', requestId: 'private-test-1' };
        const first = await member.send('POST', path, create);
        assert.equal(first.status, 200);
        const ticket = await first.json();
        assert.match(ticket.warning, /intern/);
        const item = path + '/' + ticket.id;
        assert.equal((await admin.request(item)).status, 404);
        assert.equal((await team.request(item)).status, 200);
        assert.equal((await member.send('PUT', item, { action: 'claim' })).status, 403);
        assert.equal((await team.send('PUT', item, { action: 'claim' })).status, 200);
        await scope(ROLE_ID.RAID_TEAM, CHANNEL_ID.MOD_INTERNAL);
        const note = { internal: true, text: 'Streng vertrauliche Notiz #329845', requestId: 'private-note-1' };
        const added = await team.send('POST', item + '/messages', note);
        assert.equal(added.status, 200);
        assert.match(await added.text(), /329845/);
        assert.doesNotMatch(await (await member.request(item)).text(), /329845|authorId|discordMessageId|sourceId/);
        const response = await team.send('POST', item + '/messages', { ...note, internal: false, text: 'Antwort', requestId: 'private-reply-1' });
        assert.equal(response.status, 200);
        assert.equal((await response.json()).warning, undefined);
        await scope(ROLE_ID.MODERATOR, CHANNEL_ID.MOD_INTERNAL);
        assert.equal((await team.request(item)).status, 404);
        assert.equal((await team.send('POST', item + '/messages', note)).status, 404);
        assert.deepEqual((await (await team.request(path)).json()).tickets, []);
        assert.equal((await member.send('PUT', item, { action: 'close' })).status, 200);
        assert.equal((await member.send('POST', item + '/messages', { text: 'Nachtrag', requestId: 'post-close' })).status, 409);
        await toggle(false);
        assert.equal((await member.request(item)).status, 404);
        await toggle(true);
        assert.equal((await (await member.request(item)).json()).messages.length, 2);
        assert.doesNotMatch(server.output(), /547923|329845/);
    } finally {
        await toggle(false);
        await scope('', '');
    }
});
