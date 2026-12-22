/**
 * Entry point of the Discord bot. Routes, utils and the server require only
 * this file; the code lives in the area modules of bot/ (map in
 * docs/wiki/modules/bot.md). In dev mock mode dev/mockBot.js replaces the
 * Discord-facing exports at the end of this file.
 */
// Loaded before firebaseAdmin.js and the bot/ modules so the mock environment is in place
// even when bot.js is required without server.js (e.g. in tests)
const { IS_MOCK_MODE } = require('./dev/mockMode');
const { parseTemplate } = require('./utils/template');
const { wireClient, startBot, restartBot, whenBotSettled, stopBot } = require('./bot/lifecycle');
const { state } = require('./bot/client');
const { publishChannelText } = require('./bot/publishedMessages');
const {
    sendDM, sendChannelMessage, sendPluginChannelMessage, buildEventAnnouncement, canRegisterViaDiscord,
    isGoneDiscordError, refreshEventAnnouncements
} = require('./bot/messages');
const { buildPollMessage, buildPollVoteReply, refreshPollMessages, markPollMessagesDeleted } = require('./bot/polls');
const { buildSlotModal, buildRegisteredSlotReply } = require('./bot/registrationModal');
const {
    assignRole, removeRole, removeRoleFromMembers, getUserRoles, fetchMemberRoleIds, searchGuildMembers, fetchGuildMember,
    isGuildMember, getGuildName, getGuildIconUrl, getGuildRoles, getGuildChannels, getPublicGuildChannels,
    getGuildCategories
} = require('./bot/guild');
const {
    createEventChannels, addParticipantToEventChannels, removeParticipantFromEventChannels, deleteEventChannels
} = require('./bot/channels');
const {
    getGuildScheduledEvents, createScheduledEvent, updateScheduledEvent, removeScheduledEvent, setScheduledEventStatus
} = require('./bot/scheduledEvents');
const { checkReminders, startReminderScheduler } = require('./bot/scheduler');
const { getBotStatus, getBotSettings, saveBotSettings, getRunningEvents } = require('./bot/settings');
const { sendGuestInvitation } = require('./bot/guests');
const { buildAnnouncementIntro } = require('./bot/layout');
const { ensureAnnouncementThread, closeEventThread, reopenEventThread } = require('./bot/threads');
const { sendApprovalRequest, closeApprovalRequest } = require('./bot/approvals');
const { sendCheckinInvitations } = require('./bot/checkin');
const { mirrorCommentToThread, deleteMirroredMessage } = require('./bot/threadSync');
const { sendWaitlistOffer } = require('./bot/waitlistOffers');
const { refreshAskFeature } = require('./bot/commands');
const { listPluginRoles, setPluginRole } = require('./bot/pluginRoles');

// Ready, error and interaction listeners, attached once when the bot is loaded
wireClient();

module.exports = {
    syncGroups: require('./bot/groups').syncGroups,
    refreshSupportCommands: require('./bot/support').refreshSupportCommands,
    sendSupportSignal: require('./bot/support').sendSupportSignal,
    setupGroupChannels: require('./bot/groupSetup').setupGroupChannels,
    checkDiscordPermissions: require('./bot/permissionCheck').checkDiscordPermissions,
    get client() { return state.client; },
    startBot,
    restartBot,
    whenBotSettled,
    stopBot,
    sendDM,
    sendChannelMessage,
    publishChannelText,
    refreshEventAnnouncements,
    isGoneDiscordError,
    buildPollMessage,
    buildPollVoteReply,
    refreshPollMessages,
    markPollMessagesDeleted,
    buildSlotModal,
    buildRegisteredSlotReply,
    buildEventAnnouncement,
    assignRole,
    removeRole,
    getUserRoles,
    fetchMemberRoleIds,
    isGuildMember,
    searchGuildMembers,
    fetchGuildMember,
    getGuildName,
    getGuildIconUrl,
    getGuildRoles,
    getGuildChannels,
    getPublicGuildChannels,
    getGuildCategories,
    getGuildScheduledEvents,
    parseTemplate,
    startReminderScheduler,
    checkReminders,
    createEventChannels,
    addParticipantToEventChannels,
    removeParticipantFromEventChannels,
    deleteEventChannels,
    createScheduledEvent,
    getBotStatus,
    getBotSettings,
    saveBotSettings,
    getRunningEvents,
    sendGuestInvitation,
    canRegisterViaDiscord,
    buildAnnouncementIntro,
    ensureAnnouncementThread,
    sendApprovalRequest,
    closeApprovalRequest,
    sendCheckinInvitations,
    mirrorCommentToThread,
    deleteMirroredMessage,
    updateScheduledEvent,
    removeScheduledEvent,
    setScheduledEventStatus,
    removeRoleFromMembers,
    sendWaitlistOffer,
    refreshAskFeature,
    sendPluginChannelMessage,
    listPluginRoles,
    setPluginRole,
    closeEventThread,
    reopenEventThread
};

// Dev mock mode: every call that would reach Discord goes to the simulated
// server instead (see dev/mockBot.js)
if (IS_MOCK_MODE) Object.assign(module.exports, require('./dev/mockBot'));
