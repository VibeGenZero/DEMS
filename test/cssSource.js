/**
 * Small CSS reader for the stylesheet guard tests (designTokens.test.js,
 * cssRules.test.js). No parser dependency: the project stylesheets only use
 * plain rules, media and container queries, support checks and keyframes.
 */
const fs = require('fs');
const path = require('path');
const { REPO_ROOT } = require('./helpers');

const CSS_DIR = path.join(REPO_ROOT, 'public', 'css');
// At-rules that contain rules; everything else with a block is a rule itself
const NESTING_AT_RULE = /^@(media|container|supports|keyframes|-webkit-keyframes)\b/;

/**
 * Read a project stylesheet.
 *
 * @param {string} name -> File name below public/css, e.g. "tokens.css".
 * @returns {string} -> File content.
 */
function readCss(name) {
    return fs.readFileSync(path.join(CSS_DIR, name), 'utf8');
}

/**
 * Blank out comments. Newlines stay, so every character keeps its line.
 *
 * @param {string} css -> Stylesheet source.
 * @returns {string} -> Source of the same length without comment text.
 */
function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '));
}

/**
 * Rules of a stylesheet in source order.
 *
 * @param {string} css -> Stylesheet source.
 * @returns {Array<{ selector: string, context: string, declarations: Array<{ property: string, value: string, line: number }>, line: number }>} -> selector is the normalised selector list, context the open at-rules ('' at the top level).
 */
function parseRules(css) {
    const text = stripComments(css);
    const rules = [];
    const contexts = [];
    let rule = null;
    let buffer = '';
    let bufferLine = 1;
    let line = 1;
    const addDeclaration = () => {
        const colon = buffer.indexOf(':');
        if (rule && colon > 0) {
            rule.declarations.push({ property: buffer.slice(0, colon).trim(), value: buffer.slice(colon + 1).trim().replace(/\s+/g, ' '), line: bufferLine });
        }
        buffer = '';
    };
    for (const char of text) {
        if (char === '\n') line++;
        if (char === '{') {
            const prelude = buffer.trim().replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ');
            if (NESTING_AT_RULE.test(prelude)) {
                contexts.push(prelude);
            } else {
                rule = { selector: prelude, context: contexts.join(' '), declarations: [], line: bufferLine };
                rules.push(rule);
            }
            buffer = '';
        } else if (char === '}') {
            if (rule) {
                addDeclaration();
                rule = null;
            } else {
                contexts.pop();
                buffer = '';
            }
        } else if (char === ';' && rule) {
            addDeclaration();
        } else {
            if (buffer.trim() === '' && char.trim() !== '') bufferLine = line;
            buffer += char;
        }
    }
    return rules;
}

/**
 * Custom properties of one colour scheme. Dark: the top-level rules whose
 * selector list holds :root or [data-bs-theme="dark"]. Light: dark, overlaid
 * with the rules for [data-bs-theme="light"]. Rules in @media and other
 * selectors (e.g. :root.is-theme-switching) do not count.
 *
 * @param {string} css -> Stylesheet source.
 * @param {'dark'|'light'} scheme -> Colour scheme.
 * @returns {Map<string, string>} -> Token name -> value as written.
 */
function readSchemeTokens(css, scheme) {
    const selectors = scheme === 'light'
        ? [[':root', '[data-bs-theme="dark"]'], ['[data-bs-theme="light"]']]
        : [[':root', '[data-bs-theme="dark"]']];
    const rules = parseRules(css).filter(rule => rule.context === '');
    const tokens = new Map();
    for (const wanted of selectors) {
        for (const rule of rules) {
            if (!rule.selector.split(', ').some(selector => wanted.includes(selector))) continue;
            for (const { property, value } of rule.declarations) {
                if (property.startsWith('--')) tokens.set(property, value);
            }
        }
    }
    return tokens;
}

/**
 * Custom properties of the dark (default) scheme.
 *
 * @param {string} css -> Stylesheet source.
 * @returns {Map<string, string>} -> Token name -> value as written.
 */
function readTokens(css) {
    return readSchemeTokens(css, 'dark');
}

// A colour written out: hex, rgb(), hsl() or a colour name (white-space is no colour)
const RAW_COLOR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|(?<![-\w])(white|black)(?![-\w])/;
const withoutImportant = (value) => value.replace(/\s*!important$/, '');

/**
 * Raw values that belong into tokens.css, one predicate per rule of
 * cssRules.test.js (also used for the stylesheets of official plugins).
 * Each takes a declaration `{ property, value }` and answers true for a raw value.
 */
const RAW_VALUE_CHECKS = {
    colour: (declaration) => RAW_COLOR.test(declaration.value),
    fontSize: (declaration) => declaration.property === 'font-size' && /\d(px|rem)\b/.test(declaration.value),
    // Layers above local stacking (10 and more) use the z tokens
    zIndex: (declaration) => declaration.property === 'z-index' && /^-?\d+$/.test(withoutImportant(declaration.value)) && Math.abs(Number(withoutImportant(declaration.value))) >= 10,
    radius: (declaration) => declaration.property.startsWith('border') && declaration.property.endsWith('radius') && /\dpx\b/.test(declaration.value)
};

module.exports = { readCss, stripComments, parseRules, readTokens, readSchemeTokens, RAW_VALUE_CHECKS };
