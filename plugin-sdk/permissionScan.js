'use strict';

// Derives the permissions a plugin needs by reading its code (never running
// it). A developer help ("guard rail, not a wall"): what it cannot see, it
// reports as a warning instead of guessing.

const { tokenize } = require('./tokenize');
const { PERMISSIONS, SDK_1_1_PERMISSIONS, SDK_1_4_PERMISSIONS } = require('./manifest');
const { HOOK_NAMES } = require('./hooks');
const { isClientAsset, isJsFile } = require('./files');

const AREAS = ['events', 'members', 'registrations', 'discord', 'hooks', 'surfaces', 'actions', 'notifications', 'media', 'forms', 'sources', 'support'];
const NETWORK_MODULE = /^(node:)?(http|https|http2|net|dgram|tls)$/;
const AREA_PERMISSIONS = {
  actions: { register: 'actions:register' },
  notifications: { send: 'notifications:send' },
  media: { list: 'media:read', prepare: 'media:upload' },
  forms: { validate: 'forms:validate' },
  support: { register: 'discord:support', access: 'discord:support', signal: 'discord:support' },
  sources: { gameStatus: 'game-status:read', publicGameStatus: 'site:publish', streams: 'streams:read' },
  surfaces: { dashboard: 'ui:extend', profile: 'ui:extend', navigation: 'ui:extend', site: 'site:publish' },
  events: { get: 'events:read', list: 'events:read', fromGame: 'games:draft', teams: 'events:teams' },
  members: { get: 'members:read', search: 'members:read', contacts: 'contacts:read' },
  registrations: { list: 'registrations:read' },
  discord: {
    groups: 'discord:groups',
    sendDM: 'discord:dm',
    sendChannelMessage: 'discord:channel',
    listRoles: 'discord:roles',
    roleOptions: 'roles:read',
    addRole: 'discord:roles',
    removeRole: 'discord:roles',
  },
};

const DYNAMIC = (what) => `Dynamischer Zugriff auf ${what} – Berechtigung nicht erkennbar.`;
const PASSED = (what) => `${what} wird weitergegeben – Berechtigung nicht erkennbar.`;
const RENAMED = (what) => `${what} wird umbenannt oder zerlegt – Berechtigung nicht erkennbar.`;
const HOOK_DYNAMIC = 'Hook-Name ist kein fester Text – Berechtigung nicht erkennbar.';
const HOOK_UNKNOWN = (name) => `Unbekannter Hook „${name}“.`;
const COMPUTED_PATH = 'require/import mit berechnetem Pfad – nicht prüfbar.';
const RECEIVER = (expected) => `register() benennt den Parameter nicht ${expected} – Berechtigungen nicht erkennbar.`;

/**
 * @param {string} code
 * @param {{file: string, kind: 'server'|'client'}} opts
 * @returns {{permissions: Set<string>, warnings: {file: string, line: number, message: string}[], imports: string[]}}
 */
function scanSource(code, { file, kind }) {
  // `?.` is read as `.`: drop the `?` of an optional chain.
  const raw = tokenize(code);
  const isP = (tk, v) => !!tk && tk.type === 'punct' && tk.value === v;
  const t = raw.filter((tk, k) => !(isP(tk, '?') && isP(raw[k + 1], '.'))
    && !(isP(tk, '.') && isP(raw[k - 1], '?') && isP(raw[k + 1], '[')));
  const permissions = new Set();
  const warnings = [];
  const imports = [];
  const warn = (line, message) => warnings.push({ file, line, message });
  const is = (k, type, value) => !!t[k] && t[k].type === type && (value === undefined || t[k].value === value);
  const punct = (k, value) => is(k, 'punct', value);
  const notMember = (k) => !punct(k - 1, '.');
  // `=` is part of ==, ===, !=, !==, <=, >= (not an assignment) unless it ends <<=, >>=, >>>=.
  const isComparison = (k) => {
    if (punct(k - 1, '=') || punct(k - 1, '!')) return true;
    return (punct(k - 1, '<') || punct(k - 1, '>')) && !(t[k - 2] && t[k - 2].value === t[k - 1].value);
  };

  const arrow = (k) => punct(k, '=') && punct(k + 1, '>');
  // k at '(' -> index of the matching ')', -1 when it is missing.
  const closing = (k) => {
    let depth = 0;
    for (let j = k; j < t.length; j++) {
      if (punct(j, '(')) depth++;
      else if (punct(j, ')') && --depth === 0) return j;
    }
    return -1;
  };
  // Parameter tokens [start, end) when the `register` at k defines a function:
  // `function register(`, a method `register(…) {`, `register = (…) =>`,
  // `register = function (`, `register: …`, `exports.register = …`. Else null.
  const registerParams = (k) => {
    if (punct(k + 1, '(')) {
      if (!notMember(k)) return null;
      const end = closing(k + 1);
      return end > 0 && punct(end + 1, '{') ? [k + 2, end] : null;
    }
    const assigned = punct(k + 1, '=') && !punct(k + 2, '=') && !punct(k + 2, '>');
    if (!assigned && !(punct(k + 1, ':') && notMember(k))) return null;
    let v = k + 2;
    if (is(v, 'name', 'async')) v++;
    if (is(v, 'name', 'function')) {
      v++;
      if (is(v, 'name')) v++;
      const end = punct(v, '(') ? closing(v) : -1;
      return end > 0 ? [v + 1, end] : null;
    }
    if (punct(v, '(')) {
      const end = closing(v);
      return end > 0 && arrow(end + 1) ? [v + 1, end] : null;
    }
    return is(v, 'name') && arrow(v + 1) ? [v, v + 1] : null;
  };
  // The scan only follows the plain `ctx`/`ui`: another first parameter gets a warning, not a guess.
  const receiverLines = new Set();
  const checkRegister = (k) => {
    const params = registerParams(k);
    if (!params || params[0] >= params[1]) return;
    const [start, end] = params;
    let stop = end;
    let depth = 0;
    for (let j = start; j < end; j++) {
      if (punct(j, '(') || punct(j, '[') || punct(j, '{')) depth++;
      else if (punct(j, ')') || punct(j, ']') || punct(j, '}')) depth--;
      else if (depth === 0 && punct(j, ',')) { stop = j; break; }
    }
    const expected = kind === 'client' ? 'ui' : 'ctx';
    const plain = is(start, 'name', expected) && (stop === start + 1 || punct(start + 1, '='));
    if (plain || receiverLines.has(t[k].line)) return;
    receiverLines.add(t[k].line);
    warn(t[k].line, RECEIVER(expected));
  };

  const addSpecifier = (spec) => {
    if (spec.startsWith('.')) imports.push(spec);
    if (kind === 'server' && NETWORK_MODULE.test(spec)) permissions.add('network');
  };

  for (let i = 0; i < t.length; i++) {
    const tok = t[i];
    if (tok.type !== 'name') continue;
    const name = tok.value;
    if (name === 'register') { checkRegister(i); continue; }

    if ((name === 'ctx' || name === 'ui') && notMember(i)) {
      if (punct(i - 1, '=') && !punct(i + 1, '.') && !punct(i + 1, '[') && !arrow(i + 1) && !isComparison(i - 1)) {
        warn(tok.line, RENAMED(name));
      }
      if (punct(i + 1, '[')) { warn(tok.line, DYNAMIC(name)); continue; }
      if (!punct(i + 1, '.') || !is(i + 2, 'name')) continue;
      const member = t[i + 2].value;
      if (member === 'theme') { permissions.add('theme'); continue; }
      if (name === 'ui') {
        if (member === 'openEventEditor') permissions.add('events:draft');
        if (member === 'api' && punct(i + 3, '.') && ['imageUrl', 'upload'].includes(t[i + 4]?.value)) permissions.add('media:upload');
        continue;
      }
      if (!AREAS.includes(member)) continue;
      const area = `ctx.${member}`;
      if (punct(i + 3, '[')) { warn(tok.line, DYNAMIC(area)); continue; }
      if (!punct(i + 3, '.')) { warn(tok.line, PASSED(area)); continue; }
      const method = is(i + 4, 'name') ? t[i + 4].value : null;
      if (member !== 'hooks') {
        const permission = method && AREA_PERMISSIONS[member][method];
        if (permission) permissions.add(permission);
        if (permission && member === 'sources') permissions.add('network');
        if (member === 'sources' && method === 'publicGameStatus') permissions.add('game-status:read');
        continue;
      }
      if (method !== 'on' || !punct(i + 5, '(')) continue;
      if (!(is(i + 6, 'string') && (punct(i + 7, ',') || punct(i + 7, ')')))) {
        warn(tok.line, HOOK_DYNAMIC);
      } else {
        const hook = t[i + 6].value;
        if (!HOOK_NAMES.includes(hook)) warn(tok.line, HOOK_UNKNOWN(hook));
        else if (hook.startsWith('event.')) permissions.add('events:read');
        else if (hook.startsWith('registration.')) permissions.add('registrations:read');
        else if (hook === 'clock.tick') permissions.add('clock:tick');
      }
      continue;
    }

    if (!notMember(i)) continue;

    if (name === 'fetch' && kind === 'server' && punct(i + 1, '(')) permissions.add('network');
    else if (name === 'WebSocket' && kind === 'server') permissions.add('network');
    else if ((name === 'require' || name === 'import') && punct(i + 1, '(')) {
      if (is(i + 2, 'string') && (punct(i + 3, ')') || punct(i + 3, ','))) addSpecifier(t[i + 2].value);
      else warn(tok.line, COMPUTED_PATH);
    } else if (name === 'import' && is(i + 1, 'string')) {
      addSpecifier(t[i + 1].value);
    } else if (name === 'from' && is(i + 1, 'string')) {
      addSpecifier(t[i + 1].value);
    }
  }
  return { permissions, warnings, imports };
}

/** Resolve a relative specifier against the importing file; `.js` appended when missing. */
function resolveImport(fromFile, spec, sources) {
  const parts = fromFile.split('/').slice(0, -1);
  for (const seg of spec.split('/')) {
    if (seg === '.' || seg === '') continue;
    if (seg === '..') parts.pop(); else parts.push(seg);
  }
  const base = parts.join('/');
  if (sources.has(base)) return base;
  return sources.has(`${base}.js`) ? `${base}.js` : null;
}

/**
 * @param {Map<string, string>} sources -> relative posix path to text
 * @param {{server: string, client: string}} manifest
 * @returns {{permissions: string[], warnings: {file: string, line: number, message: string}[], clients: string[]}} -> clients: files loaded in the browser (ES modules)
 */
function scanPlugin(sources, manifest) {
  const results = new Map();
  const client = new Set();
  const scanFile = (file, kind) => {
    if (!sources.has(file) || !isJsFile(file)) return;
    if (!results.has(file) || (kind === 'client' && !client.has(file))) {
      results.set(file, scanSource(sources.get(file), { file, kind }));
    }
    return results.get(file);
  };

  // Client files first: manifest.client, every client asset, and what they import (transitively).
  const queue = [String(manifest.client).replace(/^\.\//, ''), ...[...sources.keys()].filter(isClientAsset)];
  while (queue.length) {
    const file = queue.shift();
    if (client.has(file) || !sources.has(file) || !isJsFile(file)) continue;
    client.add(file);
    const result = scanFile(file, 'client');
    for (const spec of result.imports) {
      const target = resolveImport(file, spec, sources);
      if (target) queue.push(target);
    }
  }
  for (const file of sources.keys()) {
    if (isJsFile(file) && !client.has(file)) scanFile(file, 'server');
  }

  const found = new Set();
  const warnings = [];
  for (const file of sources.keys()) {
    const r = results.get(file);
    if (!r) continue;
    r.permissions.forEach(p => found.add(p));
    warnings.push(...r.warnings);
  }
  return { permissions: Object.keys(PERMISSIONS).filter(p => found.has(p)), warnings, clients: [...client] };
}

/** @returns {{missing: string[], unused: string[]}} -> missing: found but not declared; unused: declared but not found. */
function comparePermissions(declared, found) {
  return {
    missing: found.filter(p => !declared.includes(p)),
    unused: declared.filter(p => !found.includes(p)),
  };
}

/** @returns {number} -> Minimum SDK for the permissions and setting types (never lowers). */
function requiredSdk(permissions, current, settings) {
  if (permissions.some(p => SDK_1_4_PERMISSIONS.includes(p))) return Math.max(current, 1.4);
  if (Array.isArray(settings) && settings.some(field => field?.type === 'category')) return Math.max(current, 1.3);
  if (permissions.includes('discord:groups')) return Math.max(current, 1.2);
  return permissions.some(p => SDK_1_1_PERMISSIONS.includes(p)) ? Math.max(1.1, current) : current;
}

function formatWarning(w) {
  return `${w.file}:${w.line}: ${w.message}`;
}

module.exports = { scanSource, scanPlugin, comparePermissions, requiredSdk, formatWarning, HOOK_NAMES };
