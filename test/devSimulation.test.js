/**
 * Service simulation of the dev panel (dev/simulation.js): a simulated state
 * replaces the real check of a service until it is cleared.
 */
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { setSimulation, simulations, clearSimulations, wrapChecks } = require('../dev/simulation');
const { createServiceMonitor } = require('../utils/serviceStatus');

afterEach(clearSimulations);

const realChecks = () => wrapChecks({ discordApi: async () => ({ state: 'ok', detail: 'echt' }) });
const discordApiOf = (snapshot) => snapshot.services.find(service => service.id === 'discordApi');

test('a simulated outage wins over the real check and clearing restores it', async () => {
    const monitor = createServiceMonitor({ checks: realChecks(), log: () => {} });

    setSimulation('discordApi', 'down');
    await monitor.runChecks();
    const down = discordApiOf(monitor.adminSnapshot());
    assert.equal(down.state, 'down');
    assert.equal(down.detail, 'Simuliert (Dev-Panel)');
    assert.deepEqual(simulations(), { discordApi: 'down' });

    setSimulation('discordApi', 'ok');
    await monitor.runChecks();
    const ok = discordApiOf(monitor.adminSnapshot());
    assert.equal(ok.state, 'ok');
    assert.equal(ok.detail, 'echt');
    assert.deepEqual(simulations(), {});
});

test('a simulated outage reaches the public snapshot with the member message', async () => {
    const monitor = createServiceMonitor({ checks: realChecks(), log: () => {} });
    setSimulation('discordApi', 'down');
    await monitor.runChecks();
    const snapshot = monitor.publicSnapshot();
    assert.equal(snapshot.overall, 'down');
    assert.ok(discordApiOf(snapshot).message.length > 0);
});

test('a degraded simulation reports degraded', async () => {
    const monitor = createServiceMonitor({ checks: realChecks(), log: () => {} });
    setSimulation('discordApi', 'degraded');
    await monitor.runChecks();
    assert.equal(discordApiOf(monitor.adminSnapshot()).state, 'degraded');
});

test('unknown ids and states are refused', () => {
    assert.throws(() => setSimulation('nope', 'down'));
    assert.throws(() => setSimulation('bot', 'kaputt'));
    assert.deepEqual(simulations(), {});
});
