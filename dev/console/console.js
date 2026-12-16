/**
 * Code executor of the dev panel (dev mock mode only). Runs in its own page
 * (/dev/console/), whose CSP allows eval; the app keeps its strict policy.
 * The code reaches the app through `parent.dems` (public/js/dev/panel.js):
 * `dems`, `$` and `$$` are passed in, `await` works at the top level.
 */
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const HISTORY_KEY = 'dems_dev_console_history';
const HISTORY_MAX = 50;

const output = document.getElementById('dev-console-output');
const input = document.getElementById('dev-console-input');
const bridge = window.parent !== window ? window.parent.dems : null;

let history = readHistory();
let historyIndex = history.length;

function readHistory() {
    try {
        return JSON.parse(sessionStorage.getItem(HISTORY_KEY) || '[]');
    } catch {
        return [];
    }
}

function remember(code) {
    if (history[history.length - 1] !== code) history.push(code);
    history = history.slice(-HISTORY_MAX);
    historyIndex = history.length;
    try {
        sessionStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    } catch {
        // Private mode: the history lasts as long as the page
    }
}

// Values of the app come from the parent page (another realm): no instanceof
const isElement = (value) => Boolean(value) && typeof value === 'object' && value.nodeType === 1 && typeof value.tagName === 'string';
const isError = (value) => Boolean(value) && typeof value === 'object' && typeof value.name === 'string' && typeof value.message === 'string' && 'stack' in value;

function describeElement(element) {
    const id = element.id ? `#${element.id}` : '';
    const classes = [...element.classList].slice(0, 3).map(name => `.${name}`).join('');
    return `<${element.tagName.toLowerCase()}${id}${classes}>`;
}

/**
 * Readable text of any value: JSON for data, a short tag for elements,
 * "[Zirkulär]" for a cycle.
 *
 * @param {*} value
 * @returns {string}
 */
function formatValue(value) {
    if (value === undefined) return 'undefined';
    if (typeof value === 'function') return `ƒ ${value.name || 'anonym'}()`;
    if (typeof value === 'bigint') return `${value}n`;
    if (typeof value === 'symbol') return value.toString();
    if (isElement(value)) return describeElement(value);
    if (isError(value)) return `${value.name}: ${value.message}`;
    const seen = new WeakSet();
    try {
        return JSON.stringify(value, (key, entry) => {
            if (isElement(entry)) return describeElement(entry);
            if (typeof entry === 'function') return `ƒ ${entry.name || 'anonym'}()`;
            if (typeof entry === 'bigint') return `${entry}n`;
            if (entry && typeof entry === 'object') {
                if (seen.has(entry)) return '[Zirkulär]';
                seen.add(entry);
            }
            return entry;
        }, 2) ?? String(value);
    } catch (err) {
        return `[nicht darstellbar: ${err.message}]`;
    }
}

/** Compile the code so that its last expression is the result. */
function compile(code) {
    const compileBody = (body) => new AsyncFunction('dems', '$', '$$', body);
    try {
        return compileBody(`return (${code}\n);`);
    } catch {
        // Not one expression: try statements with the last one as result
    }
    const trimmed = code.trim().replace(/;$/, '');
    const split = Math.max(trimmed.lastIndexOf(';'), trimmed.lastIndexOf('\n'));
    if (split > 0) {
        try {
            return compileBody(`${trimmed.slice(0, split + 1)}\nreturn (${trimmed.slice(split + 1)}\n);`);
        } catch {
            // The last part is a statement as well
        }
    }
    return compileBody(code);
}

function print(text, className) {
    const item = document.createElement('li');
    item.className = className;
    item.textContent = text;
    output.appendChild(item);
    item.scrollIntoView({ block: 'end' });
}

async function run(code) {
    print(code, 'dev-console-echo');
    remember(code);
    try {
        const fn = compile(code);
        const result = await fn(bridge, bridge ? bridge.$ : null, bridge ? bridge.$$ : null);
        print(formatValue(result), 'dev-console-result');
    } catch (err) {
        print(isError(err) ? `${err.name}: ${err.message}` : `Fehler: ${formatValue(err)}`, 'dev-console-result is-error');
    }
}

input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        const code = input.value.trim();
        if (!code) return;
        input.value = '';
        run(code);
        return;
    }
    const atStart = input.selectionStart === 0 && input.selectionEnd === 0;
    const atEnd = input.selectionStart === input.value.length;
    if (event.key === 'ArrowUp' && atStart && historyIndex > 0) {
        event.preventDefault();
        historyIndex -= 1;
        input.value = history[historyIndex];
    } else if (event.key === 'ArrowDown' && atEnd && historyIndex < history.length) {
        event.preventDefault();
        historyIndex += 1;
        input.value = history[historyIndex] || '';
    }
});

if (!bridge) print('Kein Dev-Panel gefunden: öffne die Konsole über das Dev-Panel der App.', 'dev-console-result is-error');
document.body.dataset.ready = 'true';
