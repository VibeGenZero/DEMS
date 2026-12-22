/** One process timer. Hook queues, switch checks and error handling stay in the host. */
const { safeEmit } = require('./coreHooks');

function startClock() {
    const tick = () => safeEmit('clock.tick', { at: new Date().toISOString() });
    const timer = setInterval(tick, 5 * 60 * 1000);
    timer.unref?.();
    tick();
    return () => clearInterval(timer);
}

module.exports = { startClock };
