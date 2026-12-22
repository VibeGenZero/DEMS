/** @param {DemsClientUi} ui */
export function register(ui) {
    ui.actions.register({
        async notice() {
            try {
                const { visible } = await ui.api.post('/notice', {});
                ui.helpers.showToast(visible ? 'Der Tipp steht in deinem Posteingang.' : 'Keine Nachricht im Posteingang.', visible ? 'success' : 'info');
            } catch {
                ui.helpers.showToast('Der Tipp konnte nicht verschickt werden.', 'danger');
            }
        }
    });
    ui.addPage({
        access: 'member', title: 'Spielideen',
        render(root) {
            root.innerHTML = '<p>Wie wäre es mit einer Quizrunde in Zweierteams?</p>' +
                '<button type="button" class="btn btn-accent" data-click="p:surface-demo:notice">Tipp im Posteingang speichern</button>';
        }
    });
}
