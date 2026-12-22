import { registerActions } from '../core/actions.js';
import { state } from '../core/state.js';
import { setLeaveGuard } from '../core/router.js';
import { showConfirmDialog } from '../core/ui.js';
import { renderRuleEditor, renderRuleList, renderRulePlan, ruleSentence } from './management-rules-view.js';

const endpoint = '/api/admin/rules';
const el = id => document.getElementById(id);
const root = () => el('automation-rules');

async function request(path = '', method = 'GET', body) {
    const response = await fetch(endpoint + path, method === 'GET' ? { cache: 'no-store' } : {
        method, headers: { 'X-CSRF-TOKEN': state.csrfToken, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error), { field: data.field || 'rule' });
    return data;
}

function control(field) {
    const controls = Array.from(root().querySelectorAll('[data-field]'));
    return controls.find(item => item.dataset.field === field) || controls.find(item => item.dataset.field.startsWith(field + '.'));
}

function errorMessage(error) {
    const alert = el('rule-warning');
    alert.textContent = error.field ? error.message : 'Die Automatisierung ist nicht erreichbar. Bitte versuche es erneut.';
    const input = error.field && control(error.field);
    if (input) {
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', 'rule-warning');
        input.focus();
    } else alert.focus();
}

async function submit(task) {
    const page = root();
    if (!page || page.busy) return;
    page.busy = true;
    el('rule-warning').textContent = '';
    try {
        await task(page);
    } catch (error) {
        if (page.isConnected) errorMessage(error);
    } finally { page.busy = false; }
}

function showList(page) {
    setLeaveGuard(null);
    page.editor = null;
    el('rule-warning').textContent = '';
    el('rule-body').innerHTML = renderRuleList(page.data);
    el('rule-body').focus();
}

async function loadList(page) {
    page.data = await request();
    if (page.isConnected) showList(page);
}

export async function showManagementRules(access) {
    if (!access.isAdmin) return;
    el('management-content').innerHTML = `<div id="automation-rules">
        <p id="rule-warning" role="alert" tabindex="-1"></p>
        <div id="rule-body" tabindex="-1">Automatisierungen werden geladen …</div></div>`;
    await submit(loadList);
}

function draw(field) {
    el('rule-body').innerHTML = renderRuleEditor(root().editor);
    (control(field) || control('title')).focus();
}

function mayDiscard(page) {
    return !page.editor?.dirty || showConfirmDialog('Deine Änderungen sind nicht gespeichert. Entwurf verwerfen?', 'Verwerfen');
}

function openEditor(item, dirty) {
    const page = root();
    const { rule, id, version, example } = structuredClone(item);
    const defaults = page.data.templates.find(row => row.rule.trigger.kind === rule.trigger.kind)?.example;
    page.editor = { rule, id, version, example: example || structuredClone(defaults || page.data.templates[0].example), catalog: page.data.catalog, dirty };
    setLeaveGuard(() => mayDiscard(page));
    draw('title');
}

function nextAction(kind) {
    if (kind.startsWith('plugin:')) return { kind: 'plugin', key: kind, parameters: {} };
    if (kind === 'message') return { kind, channelId: '', text: '' };
    if (kind === 'role') return { kind, roleId: '' };
    return { kind };
}

function editRuleField(input) {
    const model = root().editor;
    const field = input.dataset.field;
    const path = field.split('.');
    const key = path.pop();
    const isExample = path[0] === 'example';
    const value = input.dataset.boolean && input.value !== '' ? input.value === 'true'
        : input.type === 'number' && input.value !== '' ? Number(input.value) : input.value;
    const target = path.reduce((row, name) => row[name], isExample ? model : model.rule);
    if (path.includes('parameters') && value === '') delete target[key];
    else target[key] = value;
    if (!isExample) model.dirty = true;
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
    el('rule-warning').textContent = '';
    el('rule-plan').innerHTML = '';
    if (field === 'trigger.kind') {
        model.rule.trigger = { kind: value, ...(value === 'remaining' ? { hours: 24 } : value === 'ended' ? {} : { count: 1 }) };
        draw(field);
    } else if (key === 'kind' && path[0] === 'actions' && path.length === 2) {
        model.rule.actions[path[1]] = nextAction(value);
        draw(field);
    } else if (key === 'field' && path[0] === 'conditions') {
        target.value = value === 'ended' ? true : 0;
        target.op = 'eq';
        draw(field);
    } else el('rule-sentence').textContent = ruleSentence(model.rule, model.catalog);
}

function editRows(key, index, change) {
    const model = root().editor;
    const rows = model.rule[key];
    change(rows);
    model.dirty = true;
    draw(key + '.' + Math.min(index, rows.length - 1));
}

function testAutomation() {
    return submit(async page => {
        const { rule, example } = page.editor;
        const plan = await request('/test', 'POST', { rule, example });
        if (!page.isConnected || page.editor?.rule !== rule) return;
        el('rule-plan').innerHTML = renderRulePlan(plan);
        const invalid = plan.steps.find(step => step.field);
        if (invalid) errorMessage(invalid);
        else el('rule-plan').focus();
    });
}

function saveAutomation() {
    return submit(async page => {
        const { id, version, rule } = page.editor;
        const before = JSON.stringify(rule);
        const saved = await request(id ? '/' + encodeURIComponent(id) : '', id ? 'PUT' : 'POST', { rule, version });
        if (!page.isConnected || page.editor?.rule !== rule) return;
        Object.assign(page.editor, { id: saved.id, version: saved.version });
        if (JSON.stringify(rule) !== before) return;
        page.editor.dirty = false;
        await loadList(page);
    });
}

function toggleAutomation(button, remove) {
    return submit(async page => {
        const { id, version, active, rule } = page.data.rules[button.dataset.index];
        const path = '/' + encodeURIComponent(id);
        if (remove) {
            if (!await showConfirmDialog('Regel „' + rule.title + '“ löschen?', 'Löschen') || !page.isConnected) return;
            await request(path, 'DELETE', { version });
        } else {
            if (!active && !await showConfirmDialog('Regel „' + rule.title + '“ aktivieren? Die Aktionen werden bei passenden Terminen automatisch ausgeführt.',
                'Aktivieren', { danger: false })) return;
            if (!page.isConnected) return;
            await request(path + '/state', 'POST', { version, active: !active, confirmed: !active });
        }
        await loadList(page);
    });
}

registerActions({
    openRuleTemplate: button => openEditor(root().data.templates[button.dataset.index], true),
    editAutomation: button => openEditor(root().data.rules[button.dataset.index], false),
    editRuleField, saveAutomation, testAutomation,
    toggleAutomation: button => toggleAutomation(button, false),
    deleteAutomation: button => toggleAutomation(button, true),
    async closeRuleEditor() {
        const page = root();
        if (await mayDiscard(page) && page.isConnected) showList(page);
    },
    addRuleCondition: () => editRows('conditions', Infinity, rows => rows.push({ field: 'accepted', op: 'lt', value: 5 })),
    addRuleAction: () => editRows('actions', Infinity, rows => rows.push(nextAction('message'))),
    removeRuleCondition: button => editRows('conditions', button.dataset.index, rows => rows.splice(Number(button.dataset.index), 1)),
    removeRuleAction: button => editRows('actions', button.dataset.index, rows => rows.splice(Number(button.dataset.index), 1)),
    moveRuleAction(button) {
        const i = Number(button.dataset.index);
        const j = i + Number(button.dataset.dir);
        editRows('actions', j, rows => rows.splice(j, 0, ...rows.splice(i, 1)));
    }
});
