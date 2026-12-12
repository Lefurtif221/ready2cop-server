const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { z } = require('zod');
const { sql } = require('../db');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();

const ALLOWED_MIME = new Map([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
]);

const storage = multer.diskStorage({
  destination: path.join(__dirname, '../uploads'),
  filename: (req, file, cb) => {
    const ext = ALLOWED_MIME.get(file.mimetype) || '.jpg';
    const unique = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, unique + ext);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) {
      return cb(new Error('Format de fichier non supporte'));
    }
    return cb(null, true);
  },
});

// Vérifie les octets d'en-tête : un fichier renommé en .jpg n'est pas accepté.
async function hasValidImageSignature(filePath) {
  let handle;
  try {
    handle = await fs.promises.open(filePath, 'r');
    const buffer = Buffer.alloc(12);
    await handle.read(buffer, 0, 12, 0);
    const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isPng = buffer.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const isWebp =
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    return isJpeg || isPng || isWebp;
  } catch {
    return false;
  } finally {
    if (handle) await handle.close();
  }
}

async function removeFile(file) {
  if (!file) return;
  try {
    await fs.promises.unlink(file.path);
  } catch {}
}

const sizeSchema = z.object({
  size: z.union([z.string(), z.number()]).transform((v) => String(v).trim()).pipe(z.string().min(1).max(10)),
  stock: z.coerce.number().int().min(0).max(100000),
});

const sizesSchema = z.preprocess((value) => {
  if (typeof value === 'string' && value.trim() !== '') {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
}, z.array(sizeSchema).max(50).optional());

const imageSchema = z
  .string()
  .trim()
  .max(500)
  .refine(
    (value) => value === '' || /^https?:\/\//i.test(value) || /^[A-Za-z0-9._-]+$/.test(value),
    'Image invalide'
  )
  .optional();

const productFields = {
  name: z.string().trim().min(1, 'Nom requis').max(200),
  price: z.coerce.number().int().positive('Prix invalide').max(100000000),
  category: z.enum(['chaussures', 'vetements', 'sacs']),
  description: z.string().max(5000).optional(),
  featured: z.coerce.number().int().min(0).max(1).optional(),
  sizes: sizesSchema,
  image: imageSchema,
};

const createSchema = z.object({
  ...productFields,
  category: productFields.category.default('chaussures'),
});

const updateSchema = z.object(productFields).partial();

function validationError(res, error) {
  const first = error.issues?.[0];
  return res.status(400).json({ error: first?.message || 'Données invalides' });
}

function parseId(value) {
  const id = Number.parseInt(value, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// Public: get all products (with sizes)
router.get('/', async (req, res) => {
  try {
    const { category, featured } = req.query;
    let products;
    if (category && category !== 'all') {
      products = await sql`SELECT * FROM products WHERE category = ${String(category)} ORDER BY created_at DESC`;
    } else if (featured === '1') {
      products = await sql`SELECT * FROM products WHERE featured = 1 ORDER BY created_at DESC`;
    } else {
      products = await sql`SELECT * FROM products ORDER BY created_at DESC`;
    }
    const sizes = await sql`SELECT * FROM product_sizes ORDER BY size`;
    const sizeMap = {};
    sizes.forEach((s) => {
      if (!sizeMap[s.product_id]) sizeMap[s.product_id] = [];
      sizeMap[s.product_id].push({ size: s.size, stock: s.stock });
    });
    const result = products.map((p) => ({ ...p, sizes: sizeMap[p.id] || [] }));
    res.json(result);
  } catch (err) {
    console.error('[PRODUITS] Liste:', err);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Public: get single product (with sizes)
router.get('/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Identifiant invalide' });
  try {
    const products = await sql`SELECT * FROM products WHERE id = ${id}`;
    if (products.length === 0) return res.status(404).json({ error: 'Produit non trouve' });
    const sizes = await sql`SELECT * FROM product_sizes WHERE product_id = ${id} ORDER BY size`;
    res.json({ ...products[0], sizes: sizes.map((s) => ({ size: s.size, stock: s.stock })) });
  } catch (err) {
    console.error('[PRODUITS] Détail:', err);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Admin: create product
router.post('/', auth, requireRole('admin'), upload.single('image'), async (req, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    await removeFile(req.file);
    return validationError(res, parsed.error);
  }

  if (req.file && !(await hasValidImageSignature(req.file.path))) {
    await removeFile(req.file);
    return res.status(415).json({ error: 'Le fichier envoyé n’est pas une image valide' });
  }

  const data = parsed.data;

  try {
    let image = 'Chaussures-22.jpeg';
    if (req.file) image = req.file.filename;
    else if (data.image) image = data.image;

    const sizes = data.sizes || [];
    const totalStock = sizes.reduce((sum, size) => sum + size.stock, 0);

    const result = await sql`
      INSERT INTO products (name, price, category, image, description, stock, featured)
      VALUES (${data.name}, ${data.price}, ${data.category}, ${image}, ${data.description || ''}, ${totalStock}, ${data.featured || 0})
      RETURNING *
    `;
    const product = result[0];

    for (const size of sizes) {
      await sql`INSERT INTO product_sizes (product_id, size, stock) VALUES (${product.id}, ${size.size}, ${size.stock})`;
    }

    const allSizes = await sql`SELECT size, stock FROM product_sizes WHERE product_id = ${product.id} ORDER BY size`;
    res.status(201).json({ ...product, sizes: allSizes });
  } catch (err) {
    await removeFile(req.file);
    console.error('[PRODUITS] Création:', err);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Admin: update product
router.put('/:id', auth, requireRole('admin'), upload.single('image'), async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    await removeFile(req.file);
    return res.status(400).json({ error: 'Identifiant invalide' });
  }

  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) {
    await removeFile(req.file);
    return validationError(res, parsed.error);
  }

  if (req.file && !(await hasValidImageSignature(req.file.path))) {
    await removeFile(req.file);
    return res.status(415).json({ error: 'Le fichier envoyé n’est pas une image valide' });
  }

  const data = parsed.data;

  try {
    const existing = await sql`SELECT * FROM products WHERE id = ${id}`;
    if (existing.length === 0) {
      await removeFile(req.file);
      return res.status(404).json({ error: 'Produit non trouve' });
    }
    const current = existing[0];

    let image = current.image;
    if (req.file) image = req.file.filename;
    else if (data.image) image = data.image;

    const sizes = data.sizes;
    const totalStock = sizes ? sizes.reduce((sum, size) => sum + size.stock, 0) : current.stock;

    const result = await sql`
      UPDATE products SET
        name = ${data.name ?? current.name},
        price = ${data.price ?? current.price},
        category = ${data.category ?? current.category},
        image = ${image},
        description = ${data.description ?? current.description},
        stock = ${totalStock},
        featured = ${data.featured ?? current.featured}
      WHERE id = ${id}
      RETURNING *
    `;

    if (sizes) {
      await sql`DELETE FROM product_sizes WHERE product_id = ${id}`;
      for (const size of sizes) {
        await sql`INSERT INTO product_sizes (product_id, size, stock) VALUES (${id}, ${size.size}, ${size.stock})`;
      }
    }

    const allSizes = await sql`SELECT size, stock FROM product_sizes WHERE product_id = ${id} ORDER BY size`;
    res.json({ ...result[0], sizes: allSizes });
  } catch (err) {
    await removeFile(req.file);
    console.error('[PRODUITS] Mise à jour:', err);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Admin: delete product
router.delete('/:id', auth, requireRole('admin'), async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Identifiant invalide' });
  try {
    const existing = await sql`SELECT * FROM products WHERE id = ${id}`;
    if (existing.length === 0) return res.status(404).json({ error: 'Produit non trouve' });
    await sql`DELETE FROM products WHERE id = ${id}`;
    res.json({ message: 'Produit supprime' });
  } catch (err) {
    console.error('[PRODUITS] Suppression:', err);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

module.exports = router;
