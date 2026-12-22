/**
 * Reminder scheduler of the bot: reminder and start DMs, closing announcements
 * at the registration deadline, closing discussion threads after the end, every 5 minutes.
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { db, collection, doc, getDocs, updateDoc, query, where } = require('../firebaseAdmin');
const { loadBotSettings } = require('../utils/botSettings');
const { debugLog } = require('../utils/debugLog');
const { buildEventUrl } = require('../utils/eventUrl');
const { normalizeReminderHours, findDueReminders } = require('../utils/reminders');
const { filterByPreference } = require('../utils/notificationPrefs');
const { isHiddenEvent, isEventOver, isRegistrationClosed, isUnregisterClosed } = require('../utils/eventListing');
const { isCheckinRunning } = require('../utils/checkin');
const { sendDM } = require('./messages');
const { inviteToCheckin } = require('./checkin');
const { setScheduledEventStatus } = require('./scheduledEvents');
const { closeEventThread } = require('./threads');
const { state } = require('./client');
const { MY_LEAVE_PREFIX } = require('./constants');
const { getTimezone } = require('../utils/timezone');

/**
 * Reminder scheduler — every 5 min: DM accepted participants when a reminder
 * time is reached, and once when the event starts. Duplicates are prevented only
 * by the flags stored in the event (reminderHours[].sent, eventStartNotificationSent),
 * written before the DMs go out: a restart or a crash while sending never repeats them.
 */
let reminderInterval = null;

/**
 * Discord server event status of a synced event (B-09): running from the start, completed
 * once the event is over. The status is stored after a successful call, so a failed or
 * offline call is tried again in the next pass; 'gone' forgets the link.
 *
 * @param {string} eventId -> Event document id.
 * @param {Object} event -> Event data.
 * @param {Date} now -> Pass time.
 * @param {Function} scheduledStatus -> (event, target) => 'active' | 'completed' | 'gone' | false.
 * @returns {Promise<void>}
 */
async function syncScheduledEventStatus(eventId, event, now, scheduledStatus) {
    if (!event.discordScheduledEventId) return;
    const current = event.discordScheduledEventStatus;
    let target = null;
    if (isEventOver(event, now)) target = 'completed';
    else if (now >= new Date(event.startDate)) target = 'active';
    if (!target || current === 'completed' || current === target) return;

    const result = await scheduledStatus({ id: eventId, ...event }, target);
    if (result === 'gone') {
        await updateDoc(doc(db, 'events', eventId), { discordScheduledEventId: null, discordScheduledEventStatus: null });
    } else if (result === 'active' || result === 'completed') {
        await updateDoc(doc(db, 'events', eventId), { discordScheduledEventStatus: result });
    }
}

/**
 * Close the discussion thread of an event that is over (#169). `discordThreadClosed`
 * is stored only after Discord answered, so a failed or offline call is tried again
 * in the next pass; a thread deleted in Discord counts as closed.
 *
 * @param {string} eventId -> Event document id.
 * @param {Object} event -> Event data.
 * @param {Date} now -> Pass time.
 * @param {Function} closeThread -> (thread, event) => 'closed' | 'archived' | 'gone' | false.
 * @returns {Promise<void>}
 */
async function closeEndedEventThread(eventId, event, now, closeThread) {
    if (!event.discordThread || event.discordThreadClosed || !isEventOver(event, now)) return;
    const result = await closeThread(event.discordThread, { id: eventId, ...event });
    if (!result) return;
    await updateDoc(doc(db, 'events', eventId), { discordThreadClosed: true });
    if (result !== 'gone') console.log(`🔒 Discussion thread closed for "${event.title}"`);
}

/**
 * Reminder DM with its actions (B-08): „Zum Event“ and „Ich kann doch nicht“.
 * The second one is the my_leave button of /my-events, so a click asks first and
 * unregisters through handleSlotLeaveButton (waitlist moves up). It is left out
 * once the unregister deadline has passed. The same payload goes to every recipient.
 *
 * @param {Object} event -> Event data (`title`, `startDate`, optional `unregisterDeadline`).
 * @param {string} eventId -> Event document id.
 * @param {Date} [now] -> Send time, for the deadline.
 * @returns {{ content: string, components: ActionRowBuilder[] }} -> Classic message payload.
 */
function buildReminderMessage(event, eventId, now = new Date()) {
    const timeStr = new Date(event.startDate).toLocaleString('de-DE', { timeZone: getTimezone() });
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setLabel('Zum Event').setStyle(ButtonStyle.Link).setURL(buildEventUrl(eventId))
    );
    if (!isUnregisterClosed(event, now)) {
        row.addComponents(new ButtonBuilder()
            .setCustomId(`${MY_LEAVE_PREFIX}:${eventId}`)
            .setLabel('Ich kann doch nicht')
            .setStyle(ButtonStyle.Danger));
    }
    return {
        content: `⏰ **Erinnerung!** Das Event **${event.title}** startet am ${timeStr}. Sei bereit!`,
        components: [row]
    };
}

/**
 * Accepted participants of an event who want reminders (W-16).
 *
 * @param {string} eventId -> Event document id.
 * @returns {Promise<string[]>} -> Unique user ids.
 */
async function acceptedReminderRecipients(eventId, notice) {
    const regs = await getDocs(query(
        collection(db, 'registrations'),
        where('eventId', '==', eventId),
        where('status', '==', 'accepted')
    ));
    const participants = regs.docs.map(regDoc => regDoc.data().userId);
    const direct = notice && await require('../utils/memberNotices').eventNotices(participants, eventId, 'reminder', notice.key, notice.text, notice.now);
    const { userIds } = await filterByPreference(participants, 'reminders');
    return direct ? userIds.filter(id => direct.has(id)) : userIds;
}

/**
 * DM every accepted participant of an event who wants reminders (W-16).
 *
 * @param {string} eventId -> Event document id.
 * @param {string|Object} message -> DM text or payload with buttons (buildReminderMessage).
 * @param {Function} send -> DM function (userId, message).
 * @returns {Promise<number>} -> Number of recipients messaged.
 */
async function messageAcceptedParticipants(eventId, message, send, notice) {
    const userIds = await acceptedReminderRecipients(eventId, notice);
    for (const userId of userIds) {
        await send(userId, message);
    }
    return userIds.length;
}

/**
 * One scheduler pass.
 *
 * @param {Object} [options] -> Overrides for tests.
 * @param {Date} [options.now] -> Current time.
 * @param {Function} [options.send] -> DM function (userId, message), default sendDM.
 * @param {Function} [options.refresh] -> Announcement refresh (eventId), default notifyRegistrationsChanged.
 * @param {Object} [options.settings] -> Bot center settings, default loadBotSettings() (B-02).
 * @param {Function} [options.canInvite] -> Whether check-in invitations can go out now (B-07), default: the bot is ready.
 * @param {Function} [options.scheduledStatus] -> Sets the Discord server event status (B-09), default setScheduledEventStatus.
 * @param {Function} [options.closeThread] -> Closes the discussion thread of an ended event (#169), default closeEventThread.
 * @returns {Promise<void>}
 */
async function checkReminders({ now = new Date(), send = sendDM, refresh = (eventId) => require('../utils/announcementRefresh').notifyRegistrationsChanged(eventId), settings = null, canInvite = () => state.isReady, scheduledStatus = setScheduledEventStatus, closeThread = closeEventThread } = {}) {
    try {
        const options = settings || await loadBotSettings();
        if (options.dmNotifications !== false) {
            try {
                await require('../utils/notificationDelivery').flushDeliveries({ now, send });
            } catch (error) {
                console.error('Notification delivery failed:', error.message);
            }
        }
        // Switches of the bot center (B-02): a due reminder or start DM is marked
        // either way, so nothing is sent late after a switch is turned on again
        const { reminderEnabled, eventStartNotifications } = options;
        const snapshot = await getDocs(query(collection(db, 'events')));

        for (const docSnap of snapshot.docs) {
            const event = docSnap.data();
            const eventId = docSnap.id;

            if (event.status !== 'active' || !event.startDate) continue;
            if (isHiddenEvent(event)) {
                // Still close an existing thread after the event. Never advertise or invite.
                await closeEndedEventThread(eventId, event, now, closeThread);
                continue;
            }

            // Registration deadline passed -> refresh once so the register buttons go away (W-03);
            // the flag is written first, like the reminder flags, so a crash cannot repeat it
            if (!event.registrationClosedRefreshed && !isEventOver(event, now) && isRegistrationClosed(event, now)) {
                await updateDoc(doc(db, 'events', eventId), { registrationClosedRefreshed: true });
                refresh(eventId);
            }

            const startTime = new Date(event.startDate);

            // After a downtime several reminders can be due at once -> one DM, all marked.
            // Legacy numeric reminderHours are stored as a list on the way.
            const due = findDueReminders(event, now);
            if (due.length > 0 && !reminderEnabled) {
                // Dropped, not postponed: marked as sent without a DM
                const reminderHours = normalizeReminderHours(event.reminderHours)
                    .map((reminder, index) => (due.includes(index) ? { ...reminder, sent: true } : reminder));
                await updateDoc(doc(db, 'events', eventId), { reminderHours });
                debugLog('bot.reminderSkipped', { eventId });
            } else if (due.length > 0) {
                const reminderHours = normalizeReminderHours(event.reminderHours)
                    .map((reminder, index) => (due.includes(index) ? { ...reminder, sent: true } : reminder));
                await updateDoc(doc(db, 'events', eventId), { reminderHours });

                console.log(`⏰ Sending reminder for event: ${event.title}`);
                const message = buildReminderMessage(event, eventId, now);
                message.content = await require('../utils/messageTemplates').configuredMessage('reminder', {
                    'event.title': event.title, 'event.url': buildEventUrl(eventId),
                    'event.start': new Date(event.startDate).toLocaleString('de-DE', { timeZone: getTimezone() })
                }, message.content);
                const recipientCount = await messageAcceptedParticipants(eventId, message, send, {
                    now, key: 'reminder:' + event.startDate + ':' + due.join(','),
                    text: `${event.title} beginnt bald.`
                });
                debugLog('bot.sendReminder', { eventId, recipientCount });
            }

            // Event-start notification during the first 5 minutes
            const fiveMinutes = 5 * 60 * 1000;
            let startRecipients = [];
            if (now >= startTime && now < new Date(startTime.getTime() + fiveMinutes) && !event.eventStartNotificationSent) {
                await updateDoc(doc(db, 'events', eventId), { eventStartNotificationSent: true });

                console.log(`🎯 Event started: ${event.title}`);
                if (eventStartNotifications) startRecipients = await acceptedReminderRecipients(eventId, {
                    now, key: 'start:' + event.startDate, text: `${event.title} hat begonnen.`
                });
            }

            // Check-in invitations (B-07): independent of the start switch and the reminder choice;
            // a member who gets the start DM as well gets one message with the start text and the button.
            // While the bot cannot send, nothing is marked, so the invitations follow once it is back.
            let invited = new Set();
            if (isCheckinRunning(event, now) && canInvite()) {
                invited = await inviteToCheckin(eventId, event, { now, send, startRecipients: new Set(startRecipients) });
            }

            const startMessage = `🎯 **${event.title}** hat gerade begonnen! Viel Spaß!\n\n🔗 Event ansehen: ${buildEventUrl(eventId)}`;
            for (const userId of startRecipients) {
                if (!invited.has(userId)) await send(userId, startMessage);
            }

            await syncScheduledEventStatus(eventId, event, now, scheduledStatus);
            await closeEndedEventThread(eventId, event, now, closeThread);
        }
        await require('../utils/discordDigests').runDigests({ now });
    } catch (err) {
        console.error('Reminder check error:', err.message);
    }
}

function startReminderScheduler() {
    if (reminderInterval) clearInterval(reminderInterval);
    reminderInterval = setInterval(checkReminders, 5 * 60 * 1000); // Every 5 min
    console.log('⏰ Reminder scheduler started (checks every 5 min)');
}

/**
 * Stop the reminder scheduler (graceful shutdown).
 */
function stopReminderScheduler() {
    if (reminderInterval) {
        clearInterval(reminderInterval);
        reminderInterval = null;
    }
}

/**
 * Whether the reminder scheduler runs (bot control center status).
 *
 * @returns {boolean}
 */
function isReminderSchedulerRunning() {
    return !!reminderInterval;
}

module.exports = {
    buildReminderMessage,
    checkReminders,
    startReminderScheduler,
    stopReminderScheduler,
    isReminderSchedulerRunning
};
