const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });

const NODE_ENV = process.env.NODE_ENV || 'development';
const isProd = NODE_ENV === 'production';

function fail(message) {
  console.error(`\n[CONFIG] ${message}\n`);
  process.exit(1);
}

function readSecret(name) {
  const value = (process.env[name] || '').trim();
  if (!value) fail(`Variable d'environnement manquante : ${name}. Renseignez-la dans .env ou dans les variables du serveur.`);
  return value;
}

const DATABASE_URL = readSecret('DATABASE_URL');
const JWT_SECRET = readSecret('JWT_SECRET');

const weakSecrets = new Set([
  'ready2cop-secret-key-2024',
  'your-secret-key',
  'secret',
  'changeme',
  'jwt_secret',
]);

if (weakSecrets.has(JWT_SECRET.toLowerCase())) {
  fail('JWT_SECRET utilise une valeur par défaut connue. Générez un secret aléatoire (32 caractères minimum).');
}
if (JWT_SECRET.length < 32) {
  fail(`JWT_SECRET trop court (${JWT_SECRET.length} caractères). Minimum 32.`);
}

// Origines autorisées pour le navigateur (liste séparée par des virgules).
// En développement, le front Vite local est ajouté automatiquement.
const corsOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((o) => o.trim().replace(/\/$/, ''))
  .filter(Boolean);

if (!isProd) {
  for (const devOrigin of [
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:4173',
  ]) {
    if (!corsOrigins.includes(devOrigin)) corsOrigins.push(devOrigin);
  }
}

if (isProd && corsOrigins.length === 0) {
  console.warn(
    '[CONFIG] CORS_ORIGINS est vide en production : les appels du navigateur depuis un autre domaine seront bloqués. ' +
      'Définissez CORS_ORIGINS (ex. https://ready2cop.sn).'
  );
}

const cloudinary = {
  cloudName: (process.env.CLOUDINARY_CLOUD_NAME || '').trim(),
  apiKey: (process.env.CLOUDINARY_API_KEY || '').trim(),
  apiSecret: (process.env.CLOUDINARY_API_SECRET || '').trim(),
};
cloudinary.enabled = Boolean(cloudinary.cloudName && cloudinary.apiKey && cloudinary.apiSecret);

const admin = {
  username: (process.env.ADMIN_USERNAME || 'admin').trim(),
  password: process.env.ADMIN_PASSWORD || '',
};

module.exports = {
  NODE_ENV,
  isProd,
  PORT: Number(process.env.PORT) || 3001,
  DATABASE_URL,
  JWT_SECRET,
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '12h',
  CORS_ORIGINS: corsOrigins,
  cloudinary,
  admin,
};
