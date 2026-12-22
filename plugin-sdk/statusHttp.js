/** Restricted read transport for operator-approved game and streaming adapters. */
const { lookup: resolve } = require('node:dns/promises');
const { request } = require('node:https');
const { BlockList, isIP } = require('node:net');
const { isBlockedAiHost } = require('../ai/addressGuard');

const blocked = new BlockList();
for (const [prefix, bits] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
    ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
    ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
    ['224.0.0.0', 3]
]) blocked.addSubnet(prefix, bits);

/**
 * Validate an exact configured URL before DNS. Only adapter-generated Twitch queries are allowed.
 * @param {URL} url -> Parsed URL from trusted configuration.
 * @returns {boolean} -> Whether the transport can attempt resolution.
 */
function validDestination(url) {
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && !url.hash &&
        !isIP(url.hostname) && !isBlockedAiHost(url.hostname) && !/\.(?:internal|local|localhost)$/.test(url.hostname) &&
        /^(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,63}$/.test(url.hostname);
}

function get(url, options) {
    return new Promise((resolve, reject) => {
        const req = request(url, options, resolve);
        req.on('error', reject);
        req.end();
    });
}

/**
 * Refuse redirects. Pin the verified IPv4 address for the TLS connection, retaining hostname verification.
 * @param {URL} url -> Server-selected destination.
 * @param {object} options -> Body cap, timeout and optional test doubles.
 * @returns {Promise<object>} -> Parsed JSON or a bounded HTTP status.
 */
async function readProviderJson(url, { lookup = resolve, transport = get, headers = {}, maxBytes = 8192, timeoutMs = 3000 } = {}) {
    if (!validDestination(url)) throw new Error('Ziel nicht freigegeben.');
    const controller = new AbortController();
    const { signal } = controller;
    let timer, response;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
            controller.abort();
            reject(new Error('Zeitüberschreitung.'));
        }, timeoutMs);
    });
    async function read() {
        const records = await lookup(url.hostname, { all: true, family: 4, verbatim: true });
        signal.throwIfAborted();
        if (!records.length || records.some(({ address }) => isIP(address) !== 4 || blocked.check(address))) {
            throw new Error('Kein öffentliches Ziel.');
        }
        response = await transport(url, {
            method: 'GET', agent: false, family: 4, autoSelectFamily: false,
            servername: url.hostname, signal, headers: { Accept: 'application/json', ...headers },
            lookup: (hostname, options, done) => done(null, records[0].address, 4)
        });
        const status = response.statusCode;
        if ([401, 403, 429].includes(status)) return { status, reset: Number(response.headers['ratelimit-reset']) };
        if (status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers['content-type'] || '') ||
            Number(response.headers['content-length']) > maxBytes) throw new Error('Ungültige Statusantwort.');
        const chunks = [];
        let size = 0;
        for await (const chunk of response) {
            size += chunk.length;
            if (size > maxBytes) throw new Error('Statusantwort zu groß.');
            chunks.push(chunk);
        }
        return { status, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
    }
    try {
        return await Promise.race([read(), timeout]);
    } finally {
        clearTimeout(timer);
        response?.destroy();
    }
}

module.exports = { validDestination, readProviderJson };
