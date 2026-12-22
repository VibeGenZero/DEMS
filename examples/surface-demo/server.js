/** @param {DemsServerContext} ctx */
exports.register = function register(ctx) {
    ctx.surfaces.dashboard({
        id: 'welcome', title: 'Idee für heute', access: 'member',
        provide: () => ({ text: 'Ein kurzer Spieleabend passt auch unter der Woche.', items: ['Quizrunde', 'Koop-Abenteuer'] })
    });
    ctx.surfaces.profile({
        id: 'tip', title: 'Spielertipp', access: 'member',
        provide: () => ({ text: 'Trage deine Lieblingsspiele im Profil ein.' })
    });
    ctx.surfaces.navigation({ id: 'ideas', title: 'Spielideen', icon: 'bi-dice-4', access: 'member' });
    const suggest = userId => ctx.notifications.send({
        userId, sourceId: 'ideas', eventKey: 'quiz', message: 'Wie wäre es mit einer Quizrunde?', target: { type: 'plugin' }
    });
    ctx.actions.register({
        id: 'suggest', title: 'Spielidee vorschlagen',
        parameters: { recipient: { type: 'member', label: 'Mitglied', required: true } },
        run: async ({ recipient }) => Boolean((await suggest(recipient)).id)
    });
    ctx.routes.post('/notice', { access: 'member' }, async ({ user, body }) => {
        if (Object.keys(body).length) throw ctx.httpError(400, 'Hier kannst du nur dir selbst einen Tipp schicken.');
        return { visible: Boolean((await suggest(user.id)).id) };
    });
    ctx.surfaces.site({
        id: 'intro', title: 'Mitspielen', access: 'public',
        content: { text: 'Bei uns sind auch neue Mitspielerinnen und Mitspieler willkommen.' }
    });
};
