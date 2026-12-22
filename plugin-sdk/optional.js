// Optional bundled extensions need explicit activation, even in a new mock database.
const optionalPlugins = new Set([
    'tournaments', 'giveaways', 'birthdays', 'community-levels', 'challenges',
    'event-gallery', 'applications', 'game-status', 'streaming', 'support-tickets'
]);

module.exports = { optionalPlugins };
