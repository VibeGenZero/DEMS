const { test } = require('node:test');
const assert = require('node:assert/strict');
const { permissionReport } = require('../utils/discordPermissions');
const { BOT_PERMISSIONS } = require('../utils/botPermissions');

const game = { id: 'spielesuche', name: 'Spielersuche', groups: true, settings: { board: '1', rooms: true },
    channels: [{ key: 'board', label: 'Spielersuchen', id: '1' }] };
const full = { has: () => true };
const server = {
    ...full,
    channel: id => id === '1' ? { ...full, name: 'spiele', type: 'text' } : null,
    role: () => null
};

test('server permission checks cover every permission requested by the invite', () => {
    const report = permissionReport({ ...server, has: () => false }, {});
    const missing = report.checks.flatMap(row => row.missing || []);
    assert.equal(new Set(missing).size, BOT_PERMISSIONS.length);
    assert.ok(report.checks.every(c => c.level === 'ok' || c.fix.length));
});

test('a channel deny overrides the server and names the exact channel and Spotlight fix', () => {
    const channel = () => ({ name: 'spiele', type: 'text', has: name => name !== 'PinMessages' });
    const report = permissionReport({ ...server, channel }, { plugins: [game] });
    const issues = report.checks.filter(row => row.level !== 'ok');
    assert.equal(issues.length, 1);
    assert.equal(issues[0].plugin, 'spielesuche');
    assert.match(issues[0].title, /spiele/);
    assert.match(issues[0].detail, /anheften/i);
    assert.match(issues[0].fix.join(' '), /Kanal bearbeiten/);
});

test('missing room rights and an unassignable role each have a fix', () => {
    const guild = { ...server, has: key => key !== 'ManageRoles', role: () => ({ name: 'Gamer', assignable: false }) };
    const plugin = { ...game, settings: { ...game.settings, role: '2' } };
    const rows = permissionReport(guild, { plugins: [plugin] }).checks.filter(c => c.plugin && c.level === 'error');
    assert.ok(rows.some(row => row.missing?.includes('ManageRoles') && /Räume/.test(row.title)));
    assert.ok(rows.some(row => row.fix.join(' ').includes('oberhalb')));
});

test('deleted channels, wrong channel types and disabled thread sync are handled separately', () => {
    const config = { announceChannelId: '2', eventCategoryId: '1' };
    const rows = permissionReport(server, config).checks.filter(row => row.level === 'error');
    assert.equal(rows.length, 2);
    assert.ok(rows.every(row => row.fix.length));
    const guild = { ...server, channel: () => ({ ...full, type: 'text', name: 'events', has: k => k !== 'ManageWebhooks' }) };
    const check = threadSync => permissionReport(guild, { announceChannelId: '1', threadSync }).checks;
    assert.equal(check(false).some(c => c.level === 'error'), false);
    assert.equal(check(true).some(c => c.level === 'error'), true);
});
