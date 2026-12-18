/**
 * Simulated service outages of the dev panel (dev mock mode only).
 *
 * The mock mode makes no network requests, so every service check reports
 * ok. The dev panel sets a simulated state per service here; wrapChecks()
 * puts it in front of the real checks of the service monitor until it is
 * cleared or the server restarts.
 */
const SIMULATED_STATES = ['degraded', 'down'];
const SIMULATION_DETAIL = 'Simuliert (Dev-Panel)';

const active = new Map();

function serviceIds() {
    // Required here: utils/serviceStatus.js requires this module
    return require('../utils/serviceStatus').SERVICES.map(service => service.id);
}

/**
 * Set or clear the simulated state of a service.
 *
 * @param {string} id -> Service id from SERVICES.
 * @param {'ok'|'degraded'|'down'} state -> 'ok' clears the simulation.
 * @returns {void}
 */
function setSimulation(id, state) {
    if (!serviceIds().includes(id)) throw new Error(`Unknown service: ${id}`);
    if (state === 'ok') {
        active.delete(id);
        return;
    }
    if (!SIMULATED_STATES.includes(state)) throw new Error(`Unknown state: ${state}`);
    active.set(id, state);
}

/** @returns {Object<string, 'degraded'|'down'>} -> Copy of the active simulations. */
function simulations() {
    return Object.fromEntries(active);
}

function clearSimulations() {
    active.clear();
}

/**
 * Put the simulations in front of service checks.
 *
 * @param {Object<string, Function>} checks -> Service id -> async check.
 * @returns {Object<string, Function>}
 */
function wrapChecks(checks) {
    return Object.fromEntries(Object.entries(checks).map(([id, check]) => [id, async () => {
        const simulated = active.get(id);
        if (simulated) return { state: simulated, detail: SIMULATION_DETAIL, latencyMs: null };
        return check();
    }]));
}

module.exports = { SIMULATED_STATES, SIMULATION_DETAIL, setSimulation, simulations, clearSimulations, wrapChecks };
