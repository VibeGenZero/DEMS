/** Side effects live here, apart from the pure, write-free rules. */
const { db, doc, getDoc, setDoc } = require('../firebaseAdmin');
const { withEventLock } = require('./eventLock');
const { normalizeReport, reportReady } = require('./eventReports');
const { buildEventUrl } = require('./eventUrl');
const { isEligible, isCheckinUsed, isOpen } = require('../plugins/event-feedback/rules');
const { isDemsAdmin } = require('./adminAccess');
const { resolvePermissions } = require('./permissions');
const { notifyMember } = require('./memberNotices');

async function authority(bot, userId) {
    const member = await bot.fetchMemberRoleIds(userId);
    if (!member) return 'offline';
    return member.isMember && isDemsAdmin(member) ? 'allowed' : 'forbidden';
}

async function actionCatalog(bot, host) {
    const [roles, channels, assignments] = await Promise.all([
        bot.listPluginRoles(), bot.getGuildChannels(process.env.DISCORD_GUILD_ID),
        getDoc(doc(db, 'permissionRoles', 'config'))
    ]);
    // Roles which also grant delegated DEMS rights must not be used as automatic rewards.
    const allowed = roles.filter(role => !resolvePermissions({ id: 'candidate', roles: [role.id] }, assignments.data()?.roles).length);
    return {
        roles: allowed.map(({ id, name }) => ({ id, name })),
        channels: channels.filter(row => row.type === 'text').map(({ id, name }) => ({ id, name })),
        feedback: host.isEnabled('event-feedback'),
        plugins: host.actions()
    };
}

async function recap({ id, accepted, now }) {
    return withEventLock(id, async () => {
        const ref = doc(db, 'eventReports', id);
        const event = (await getDoc(doc(db, 'events', id))).data();
        if (!reportReady(event, now)) return 'failed';
        const before = (await getDoc(ref)).data();
        if (before?.draft || before?.published) return 'skipped';
        const draft = normalizeReport({ summary: `Rückblick auf ${event.title}\n\nZusagen zum Eventende: ${accepted}.` });
        await setDoc(ref, { ...before, draft, updatedAt: now.toISOString() });
        return 'done';
    });
}

async function feedback({ id, event, people, now }) {
    if (!isOpen(event, now)) return 'skipped';
    const used = isCheckinUsed(event, people);
    const recipients = new Set(people.filter(row => isEligible(event, row, used)).map(row => row.userId));
    let count = 0;
    for (const userId of recipients) {
        const result = await notifyMember({
            userId, type: 'plugin', discord: false, sourceId: id, eventKey: 'feedback-request',
            message: `Wie hat dir „${event.title}“ gefallen? Teile deine Meinung im Bereich Feedback.`,
            target: { type: 'plugin', id: 'event-feedback' }
        }, now);
        if (result.id) count++;
    }
    return count ? 'done' : 'skipped';
}

async function executeAction(action, facts, bot, host) {
    switch (action.kind) {
    case 'message': {
        const content = `${action.text}\n${buildEventUrl(facts.id)}`;
        return await bot.sendPluginChannelMessage(action.channelId, { content }) ? 'done' : 'failed';
    }
    case 'role': {
        const result = await bot.setPluginRole(facts.userId, action.roleId, true);
        return result?.ok ? 'done' : 'failed';
    }
    case 'recap': return recap(facts);
    case 'feedback': return feedback(facts);
    case 'plugin': return await host.runAction(action.key, action.parameters) === true ? 'done' : 'failed';
    default: return 'failed';
    }
}

module.exports = { executeAction, actionCatalog, authority };
