const QRCode = require('qrcode');
const { isCheckinRunning } = require('../utils/checkin');
const { issueReference, revokeReference } = require('../utils/checkinReference');
const { withEventLock } = require('../utils/eventLock');
const { toParticipations } = require('../utils/participations');
const { addAuditLog, loadEventRegistrations } = require('../utils/eventUtils');

function mountAttendance(router, managedEvent) {
    const path = '/:id/attendance';

    router.get(path, async (req, res) => {
        try {
            const target = await managedEvent(req, res, 'registrations');
            if (!target) return;
            const rows = await loadEventRegistrations(target.id);
            const people = toParticipations(rows).filter(row => row.status === 'accepted').map(row => ({
                name: row.userName && row.userName !== row.userId ? row.userName : row.asGuest ? 'Gast' : 'Mitglied',
                guest: row.asGuest, checkedIn: row.checkedIn === true
            }));
            res.json({ people, total: people.length, present: people.filter(person => person.checkedIn).length,
                running: isCheckinRunning(target.event) });
        } catch (error) {
            console.error('Attendance read failed:', error);
            res.status(500).json({ error: 'Anwesenheit konnte nicht geladen werden.' });
        }
    });

    router.post(path + '/qr', async (req, res) => {
        try {
            await withEventLock(req.params.id, async () => {
                const target = await managedEvent(req, res, 'registrations');
                if (!target) return;
                const reference = isCheckinRunning(target.event) && issueReference(target.id, target.event);
                if (!reference) return res.status(409).json({ error: 'Dafür muss das Event laufen und der Check-in aktiviert sein.' });
                const image = await QRCode.toDataURL(reference.url, { width: 360, margin: 4 });
                await addAuditLog('ISSUE_ATTENDANCE_QR', req.session.user.id, 'Opened temporary QR check-in', target.id);
                res.json({ ...reference, image });
            });
        } catch (error) {
            console.error('Attendance QR generation failed:', error.message);
            res.status(500).json({ error: 'QR-Code konnte nicht erstellt werden.' });
        }
    });

    router.delete(path + '/qr', async (req, res) => {
        try {
            await withEventLock(req.params.id, async () => {
                const target = await managedEvent(req, res, 'registrations');
                if (!target) return;
                revokeReference(target.id);
                await addAuditLog('REVOKE_ATTENDANCE_QR', req.session.user.id, 'Revoked temporary QR check-in', target.id);
                res.json({ success: true });
            });
        } catch (error) {
            console.error('Attendance QR revocation failed:', error);
            res.status(500).json({ error: 'QR-Code konnte nicht widerrufen werden.' });
        }
    });
}

module.exports = { mountAttendance };
