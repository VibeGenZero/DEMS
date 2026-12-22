/** Scope the source and target to the plugin before reaching the member delivery service. */
const { db, doc, getDoc } = require('../firebaseAdmin');
const { MEMBER_ID } = require('./actions');
const { isPlainObject } = require('./manifest');
const { PluginHostError } = require('./errors');

const allowed = ['userId', 'sourceId', 'eventKey', 'target', 'message', 'discord', 'expiresAt'];
const identifier = value => typeof value === 'string' && /^[\w.:-]{1,128}$/.test(value);

function createNotificationsApi({ id, official, requirePermission, active, hasNavigation }) {
    const game = official && id === 'spielesuche';
    const type = game ? 'game' : official && id === 'badges' ? 'badge' : 'plugin';
    function checkAccess() {
        requirePermission('notifications:send');
        if (!active?.()) throw new PluginHostError('Das Plugin ist nicht aktiv.');
    }
    function destination(target) {
        if (!isPlainObject(target) || Object.keys(target).some(key => !['type', 'id'].includes(key))) return null;
        if (target.type === 'profile' && target.id === undefined) return { type: 'profile', id: 'profile' };
        if (target.type === 'plugin' && hasNavigation?.() && (target.id === undefined || target.id === id)) {
            return { type: 'plugin', id };
        }
        if (game && target.type === 'game' && typeof target.id === 'string' && /^[\w-]{1,128}$/.test(target.id)) {
            return { type: 'game', id: target.id };
        }
        return null;
    }
    return Object.freeze({
        async send(input) {
            checkAccess();
            const { userId, sourceId, eventKey, message, expiresAt, discord = false } = input || {};
            const target = destination(input?.target);
            if (!target || Object.keys(input).some(key => !allowed.includes(key)) ||
                typeof userId !== 'string' || !MEMBER_ID.test(userId) || !identifier(sourceId) || !identifier(eventKey) ||
                typeof message !== 'string' || !message.trim() || message.length > 500 || typeof discord !== 'boolean' ||
                (expiresAt !== undefined && (typeof expiresAt !== 'string' || new Date(expiresAt).toJSON() !== expiresAt))) {
                throw new PluginHostError('Ungültige Benachrichtigung.');
            }
            if (discord) requirePermission('discord:dm');
            if (!(await getDoc(doc(db, 'users', userId))).exists()) throw new PluginHostError('Unbekannter Empfänger.');
            checkAccess();
            return require('../utils/memberNotices').notifyMember({
                userId, sourceId: 'plugin:' + id + ':' + sourceId, eventKey, type,
                message: message.trim(), target, discord, expiresAt, pluginId: id
            });
        }
    });
}

module.exports = { createNotificationsApi };
