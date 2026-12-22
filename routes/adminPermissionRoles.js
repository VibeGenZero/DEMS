/** Mounted in routes/admin.js behind requireAuth and requireAdmin. */
const router = require('express').Router();
const { getGuildRoles } = require('../bot');
const { addAuditLog } = require('../utils/eventUtils');
const { getPermissionRoles, savePermissionRoles, PermissionRoleError } = require('../utils/permissionRoles');

router.get('/permission-roles', async (req, res) => {
    try {
        const roles = await getGuildRoles(process.env.DISCORD_GUILD_ID);
        res.set('Cache-Control', 'private, no-store').json(await getPermissionRoles(roles));
    } catch (err) {
        console.error('Loading permission roles failed:', err);
        res.status(500).json({ error: 'Die Rollen konnten nicht geladen werden.' });
    }
});

router.put('/permission-roles', async (req, res) => {
    try {
        const roles = await getGuildRoles(process.env.DISCORD_GUILD_ID);
        const { audit, ...result } = await savePermissionRoles(req.body, roles, req.session.user.id);
        await addAuditLog('UPDATE_PERMISSION_ROLES', req.session.user.id, audit);
        res.json(result);
    } catch (err) {
        if (err instanceof PermissionRoleError) return res.status(err.status).json({ error: err.message });
        console.error('Saving permission roles failed:', err);
        res.status(500).json({ error: 'Die Rollen konnten nicht gespeichert werden.' });
    }
});

module.exports = router;
