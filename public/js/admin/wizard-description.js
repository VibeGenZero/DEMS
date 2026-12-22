/** Local rich-text editor. The registration page never needs its third-party resources. */
import { state } from '../core/state.js';
import { showToast } from '../core/ui.js';

let editorResources;

/** Delay the editor and its icon font until the event editor is actually opened. */
function loadEditorResources() {
    if (typeof EasyMDE === 'function') return;
    if (!editorResources) {
        const firstTheme = document.querySelector('link[href^="/css/tokens.css"]');
        for (const href of ['/vendor/fontawesome/css/all.min.css', '/vendor/easymde/easymde.min.css']) {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = href;
            document.head.insertBefore(link, firstTheme);
        }
        editorResources = new Promise(resolve => {
            const script = document.createElement('script');
            const timeout = setTimeout(resolve, 8000);
            script.onload = script.onerror = () => { clearTimeout(timeout); resolve(); };
            script.src = '/vendor/easymde/easymde.min.js';
            document.head.appendChild(script);
        });
    }
    return editorResources;
}

/** Fall back to the existing textarea so drafts, templates and submission still work. */
export async function ensureDescriptionEditor() {
    if (state.descriptionEditor) return;
    await loadEditorResources();
    if (state.descriptionEditor) return;
    if (typeof EasyMDE !== 'function') {
        const area = document.getElementById('event-description');
        state.descriptionEditor = {
            value(value) {
                if (value !== undefined) area.value = value;
                return area.value;
            },
            codemirror: { refresh() {} }
        };
        showToast('Formatierung konnte nicht geladen werden. Du kannst im Textfeld weiterschreiben.', 'warning');
        return;
    }
    state.descriptionEditor = new EasyMDE({
        element: document.getElementById('event-description'),
        spellChecker: false,
        status: false,
        maxHeight: "200px",
        autoDownloadFontAwesome: false,
        // Without "fullscreen" and "side-by-side": both draw the editor under the fixed navbar of the page
        toolbar: ['bold', 'italic', 'heading', '|', 'quote', 'unordered-list', 'ordered-list', '|', 'link', 'image', '|', 'preview', '|', 'guide'],
    });
}
