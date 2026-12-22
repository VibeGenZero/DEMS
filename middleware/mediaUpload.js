/** Shared bounded raw input for the website media library and official event gallery. */
const express = require('express');
const { MAX_BANNER_BYTES } = require('../utils/bannerStore');
const raw = express.raw({ type: 'image/*', limit: MAX_BANNER_BYTES, inflate: false });

function uploadBody(req, res, next) {
    raw(req, res, error => {
        if (error?.type === 'entity.too.large')
            return res.status(413).json({ error: 'Das Bild darf höchstens 5 MB groß sein.' });
        if (error || !Buffer.isBuffer(req.body))
            return res.status(400).json({ error: 'Keine Bilddatei empfangen.' });
        next();
    });
}

module.exports = { uploadBody };
