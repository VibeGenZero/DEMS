/** The outbound URL is supplied by a browser. Accept only known Push API endpoint shapes. */
const { createECDH } = require('node:crypto');
const webpush = require('web-push');

const providers = new Map([
    ['fcm.googleapis.com', /^\/fcm\/send\/[a-zA-Z0-9_:-]{16,}$/],
    ['updates.push.services.mozilla.com', /^\/wpush\/v[12]\/[a-zA-Z0-9_-]{16,}={0,2}$/],
    ['web.push.apple.com', /^\/[a-zA-Z0-9_-]{16,}$/]
]);
const only = (input, fields) => input && typeof input === 'object' && !Array.isArray(input)
    && Object.keys(input).every(key => fields.includes(key));
const validKey = (value, length) => {
    if (typeof value !== 'string' || value.length > 90) return false;
    const buffer = Buffer.from(value, 'base64url');
    return buffer.length === length && buffer.toString('base64url') === value && (length !== 65 || buffer[0] === 4);
};

function normalizeSubscription(value, now = Date.now()) {
    if (!only(value, ['endpoint', 'expirationTime', 'keys']) || !only(value.keys, ['p256dh', 'auth'])) return null;
    const { endpoint, expirationTime = null, keys: { p256dh, auth } } = value;
    if (typeof endpoint !== 'string' || endpoint.length > 2048) return null;
    if (expirationTime !== null && (!Number.isSafeInteger(expirationTime) || expirationTime <= now ||
        !Number.isFinite(new Date(expirationTime).getTime()))) return null;
    let url;
    try { url = new URL(endpoint); } catch { return null; }
    if (endpoint !== 'https://' + url.hostname + url.pathname || !providers.get(url.hostname)?.test(url.pathname)) return null;
    if (!validKey(auth, 16) || !validKey(p256dh, 65)) return null;
    try {
        // Check the browser key using Node's built-in curve parser before storing it.
        require('node:crypto').ECDH.convertKey(Buffer.from(p256dh, 'base64url'), 'prime256v1');
    } catch { return null; }
    return { endpoint, expirationTime, keys: { auth, p256dh } };
}

let mock;
function configuration(env = process.env) {
    if (env.DEV_MOCK === 'true' && env.NODE_ENV !== 'production') {
        mock ||= { ...webpush.generateVAPIDKeys(), mock: true };
        return mock;
    }
    const { WEB_PUSH_PUBLIC_KEY: publicKey, WEB_PUSH_PRIVATE_KEY: privateKey, WEB_PUSH_SUBJECT: subject } = env;
    if (!validKey(publicKey, 65) || !validKey(privateKey, 32) || typeof subject !== 'string') return null;
    try {
        const url = new URL(subject);
        if (!/^mailto:[^\s@?]+@[^\s@?]+$/.test(subject) &&
            (url.protocol !== 'https:' || url.username || url.password)) return null;
        const key = createECDH('prime256v1');
        key.setPrivateKey(Buffer.from(privateKey, 'base64url'));
        if (key.getPublicKey().toString('base64url') !== publicKey) return null;
        return { publicKey, privateKey, subject };
    } catch { return null; }
}

let cached;
function activeConfiguration() {
    if (cached === undefined) cached = configuration();
    return cached;
}

async function sendPush(subscription, payload) {
    const vapidDetails = activeConfiguration();
    if (!vapidDetails || vapidDetails.mock) return;
    await webpush.sendNotification(subscription, payload, { vapidDetails, TTL: 300, timeout: 5000, urgency: 'normal' });
}

module.exports = { normalizeSubscription, configuration, activeConfiguration, sendPush };
