const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');

const config = require('./config');
const { initDB } = require('./db');
const { apiLimiter } = require('./middleware/rateLimit');

const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      const normalized = origin.replace(/\/$/, '');
      if (config.CORS_ORIGINS.includes(normalized)) return callback(null, true);
      // Domaines Vercel des projets Ready2Cop (production et préversions).
      // À retirer quand le domaine définitif sera branché et CORS_ORIGINS renseigné.
      if (/^https:\/\/ready2cop[a-z0-9-]*\.vercel\.app$/i.test(normalized)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400,
  })
);

app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: false, limit: '100kb' }));

app.use(
  '/uploads',
  express.static(path.join(__dirname, 'uploads'), {
    dotfiles: 'ignore',
    index: false,
    maxAge: '7d',
    setHeaders(res) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  })
);

app.use('/api', apiLimiter);

app.use('/api/auth', require('./routes/auth'));
app.use('/api/products', require('./routes/products'));
app.use('/api/orders', require('./routes/orders'));
app.use('/api/uploads', require('./routes/uploads'));

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Route introuvable' });
});

// Gestion centralisée des erreurs : jamais de détail technique renvoyé au client.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'Image trop lourde (5 Mo maximum)' });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Requête trop volumineuse' });
  }
  if (err.message === 'Format de fichier non supporte') {
    return res.status(415).json({ error: err.message });
  }
  console.error('[API] Erreur non gérée:', err);
  return res.status(500).json({ error: 'Erreur serveur' });
});

initDB()
  .then(() => {
    app.listen(config.PORT, () => {
      console.log(`Ready2Cop API running on http://localhost:${config.PORT}`);
      console.log(`Environnement: ${config.NODE_ENV}`);
      console.log(`CORS autorisé: ${config.CORS_ORIGINS.length ? config.CORS_ORIGINS.join(', ') : '(aucune origine navigateur)'}`);
      console.log(`Cloudinary signé: ${config.cloudinary.enabled ? 'oui' : 'non (upload local de secours)'}`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize database:', err);
    process.exit(1);
  });
