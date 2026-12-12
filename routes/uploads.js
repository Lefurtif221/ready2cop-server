const express = require('express');
const crypto = require('crypto');
const config = require('../config');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();

function signParams(params, apiSecret) {
  const toSign = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join('&');
  return crypto.createHash('sha1').update(toSign + apiSecret).digest('hex');
}

// Admin: renvoie une signature Cloudinary à usage unique.
// Le preset non signé de la v1 n'est plus utilisé.
router.post('/sign', auth, requireRole('admin'), (req, res) => {
  if (!config.cloudinary.enabled) {
    return res.status(503).json({ error: 'Upload Cloudinary non configuré sur le serveur' });
  }

  const timestamp = Math.round(Date.now() / 1000);
  const params = {
    folder: 'ready2cop',
    timestamp,
    allowed_formats: 'jpg,png,webp',
    max_file_size: 5 * 1024 * 1024,
  };

  res.json({
    cloudName: config.cloudinary.cloudName,
    apiKey: config.cloudinary.apiKey,
    ...params,
    signature: signParams(params, config.cloudinary.apiSecret),
  });
});

module.exports = router;
