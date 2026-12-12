const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const { sql } = require('../db');
const { auth, JWT_SECRET } = require('../middleware/auth');
const { loginLimiter } = require('../middleware/rateLimit');
const config = require('../config');

const router = express.Router();

const loginSchema = z.object({
  username: z.string().trim().min(1, 'Identifiant requis').max(64),
  password: z.string().min(1, 'Mot de passe requis').max(200),
});

router.post('/login', loginLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Identifiant et mot de passe requis' });
  }

  const { username, password } = parsed.data;
  try {
    const users = await sql`SELECT * FROM users WHERE username = ${username}`;
    const user = users[0];
    // Comparaison même si l'utilisateur n'existe pas pour limiter les attaques temporelles.
    const hash = user ? user.password : '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidi';
    const valid = bcrypt.compareSync(password, hash);
    if (!user || !valid) {
      return res.status(401).json({ error: 'Identifiants incorrects' });
    }
    const token = jwt.sign(
      { id: user.id, username: user.username, role: user.role },
      JWT_SECRET,
      { expiresIn: config.JWT_EXPIRES_IN }
    );
    res.json({ token, user: { id: user.id, username: user.username, role: user.role } });
  } catch (err) {
    console.error('[AUTH] Erreur de connexion:', err);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

router.get('/me', auth, async (req, res) => {
  try {
    const users = await sql`SELECT id, username, role FROM users WHERE id = ${req.user.id}`;
    if (users.length === 0) return res.status(404).json({ error: 'Utilisateur non trouve' });
    res.json(users[0]);
  } catch {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

module.exports = router;
