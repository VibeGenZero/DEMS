/** Client-side undo history. Server revisions belong to the editor, outside these snapshots. */
const clone = value => JSON.parse(JSON.stringify(value));
const MAX_STEPS = 60;
let sequence = 0;

export function createSiteHistory(page) {
    const { mode, theme, blocks } = page;
    let current = { content: clone({ mode, theme, blocks }), selected: blocks[0]?.id || null };
    let saved = JSON.stringify(current.content);
    let typing = null;
    const past = [];
    const future = [];
    const selected = () => current.content.blocks.find(block => block.id === current.selected);
    const select = id => { current.selected = id; typing = null; };

    function change(apply, group = null) {
        const previous = current;
        current = clone(previous);
        apply(current.content.blocks);
        current.content.blocks.forEach((block, index) => { block.order = index; });
        if (!group || typing !== group) {
            past.push(previous);
            if (past.length > MAX_STEPS) past.shift();
        }
        typing = group;
        future.length = 0;
    }

    function travel(from, to) {
        if (!from.length) return;
        to.push(current);
        current = from.pop();
        typing = null;
    }

    function add(block, position = current.content.blocks.length) {
        if (current.content.blocks.length >= 50) return;
        let id;
        do {
            id = 'block-' + Date.now().toString(36) + '-' + (++sequence).toString(36);
        } while (current.content.blocks.some(item => item.id === id));
        change(items => {
            items.splice(position, 0, { ...clone(block), id });
            current.selected = id;
        });
    }

    return {
        selected, select, add,
        content: () => current.content,
        dirty: () => JSON.stringify(current.content) !== saved,
        markSaved() { saved = JSON.stringify(current.content); typing = null; },
        undo: () => travel(past, future),
        redo: () => travel(future, past),
        canUndo: () => past.length > 0,
        canRedo: () => future.length > 0,
        setMode(value) { change(() => { current.content.mode = value; }); },
        setTheme(theme, field = null) {
            change(() => { current.content.theme = clone(theme); }, field ? 'theme-' + field : null);
        },
        useTemplate(page) {
            change(() => {
                current.content = clone(page);
                current.selected = current.content.blocks[0]?.id || null;
            });
        },
        update(fields, group) {
            if (selected()) change(() => Object.assign(selected(), fields), group);
        },
        duplicate(id) {
            const index = current.content.blocks.findIndex(block => block.id === id);
            if (index >= 0) add(current.content.blocks[index], index + 1);
        },
        remove(id) {
            const index = current.content.blocks.findIndex(block => block.id === id);
            if (index < 0) return;
            change(items => {
                items.splice(index, 1);
                current.selected = (items[index] || items[index - 1])?.id || null;
            });
        },
        move(id, position) {
            const index = current.content.blocks.findIndex(block => block.id === id);
            if (index < 0 || position === index || position < 0 || position >= current.content.blocks.length) return;
            change(items => {
                items.splice(position, 0, ...items.splice(index, 1));
                current.selected = id;
            });
        }
    };
}
