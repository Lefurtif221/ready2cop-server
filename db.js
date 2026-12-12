const { neon } = require('@neondatabase/serverless');
const bcrypt = require('bcryptjs');
const config = require('./config');

const sql = neon(config.DATABASE_URL);

const LEGACY_ADMIN_PASSWORD = 'ready2cop2024';
const BCRYPT_ROUNDS = 12;

async function ensureAdmin() {
  const users = await sql`SELECT id, username, password, role FROM users`;
  const envPassword = config.admin.password;
  const envUsername = config.admin.username;

  if (envPassword) {
    if (envPassword.length < 12) {
      console.error('[SECURITE] ADMIN_PASSWORD doit contenir au moins 12 caractères : compte admin non modifié.');
    } else {
      const existing = users.find((u) => u.username === envUsername);
      if (!existing) {
        const hash = bcrypt.hashSync(envPassword, BCRYPT_ROUNDS);
        await sql`INSERT INTO users (username, password, role) VALUES (${envUsername}, ${hash}, 'admin')`;
        console.log(`Compte admin "${envUsername}" créé depuis ADMIN_PASSWORD.`);
      } else if (!bcrypt.compareSync(envPassword, existing.password)) {
        const hash = bcrypt.hashSync(envPassword, BCRYPT_ROUNDS);
        await sql`UPDATE users SET password = ${hash}, role = 'admin' WHERE id = ${existing.id}`;
        existing.password = hash;
        console.log(`Mot de passe du compte "${envUsername}" synchronisé avec ADMIN_PASSWORD.`);
      }
    }
  } else if (users.length === 0) {
    console.warn(
      '[SECURITE] Aucun compte admin en base et ADMIN_PASSWORD absent. ' +
        'Définissez ADMIN_USERNAME et ADMIN_PASSWORD pour créer un accès.'
    );
  }

  // Détection du mot de passe historique publié dans le code de la v1.
  for (const user of users) {
    if (bcrypt.compareSync(LEGACY_ADMIN_PASSWORD, user.password)) {
      console.error(
        `[SECURITE CRITIQUE] Le compte admin "${user.username}" utilise encore le mot de passe par défaut de la v1. ` +
          'Définissez ADMIN_PASSWORD dans les variables d’environnement pour le remplacer au prochain démarrage.'
      );
    }
  }
}

async function initDB() {
  await sql`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT DEFAULT 'admin',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS products (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      price INTEGER NOT NULL,
      category TEXT NOT NULL DEFAULT 'sneakers',
      image TEXT DEFAULT 'Chaussures-22.jpeg',
      description TEXT DEFAULT '',
      stock INTEGER DEFAULT 0,
      featured INTEGER DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS product_sizes (
      id SERIAL PRIMARY KEY,
      product_id INTEGER REFERENCES products(id) ON DELETE CASCADE,
      size TEXT NOT NULL,
      stock INTEGER NOT NULL DEFAULT 0,
      UNIQUE(product_id, size)
    )
  `;

  // Migration: anciennes tailles numeriques -> texte
  try {
    await sql`ALTER TABLE product_sizes ALTER COLUMN size TYPE TEXT USING size::TEXT`;
  } catch {}

  // Migration: anciennes categories -> chaussures / vetements / sacs
  await sql`UPDATE products SET category = 'vetements' WHERE category = 'casual'`;
  await sql`UPDATE products SET category = 'sacs' WHERE category = 'sport'`;
  await sql`UPDATE products SET category = 'chaussures' WHERE category = 'sneakers'`;

  await sql`
    CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY,
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      customer_address TEXT DEFAULT '',
      items JSONB NOT NULL DEFAULT '[]',
      total INTEGER NOT NULL,
      status TEXT DEFAULT 'pending',
      note TEXT DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `;

  await ensureAdmin();

  const productCount = await sql`SELECT COUNT(*)::int as count FROM products`;
  if (productCount[0].count === 0) {
    await sql`
      INSERT INTO products (name, price, category, image, stock, featured) VALUES
        ('Air Max Revolution', 78500, 'sneakers', 'Chaussures-22.jpeg', 15, 1),
        ('Classic Comfort', 54500, 'casual', 'Chaussures-22.jpeg', 20, 1),
        ('Ultra Sport Pro', 96800, 'sport', 'Chaussures-22.jpeg', 10, 1),
        ('Street Style Elite', 72600, 'sneakers', 'Chaussures-22.jpeg', 12, 1)
    `;

    const sizes = [
      [1, 38, 2], [1, 39, 3], [1, 40, 4], [1, 41, 5], [1, 42, 4], [1, 43, 3], [1, 44, 2],
      [2, 39, 3], [2, 40, 4], [2, 41, 5], [2, 42, 4], [2, 43, 3],
      [3, 40, 2], [3, 41, 3], [3, 42, 4], [3, 43, 3], [3, 44, 2], [3, 45, 1],
      [4, 39, 2], [4, 40, 3], [4, 41, 4], [4, 42, 5], [4, 43, 3], [4, 44, 2],
    ];
    for (const [pid, sz, st] of sizes) {
      await sql`INSERT INTO product_sizes (product_id, size, stock) VALUES (${pid}, ${sz}, ${st})`;
    }
    console.log('Default products and sizes inserted');
  }
}

module.exports = { sql, initDB };
