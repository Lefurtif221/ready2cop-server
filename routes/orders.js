const express = require('express');
const { z } = require('zod');
const { sql } = require('../db');
const { auth, requireRole } = require('../middleware/auth');
const { orderLimiter } = require('../middleware/rateLimit');

const router = express.Router();

const ORDER_STATUSES = ['pending', 'contacted', 'delivered', 'cancelled'];

const itemSchema = z.object({
  id: z.coerce.number().int().positive(),
  quantity: z.coerce.number().int().min(1).max(20),
  size: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .nullish(),
});

const orderSchema = z.object({
  customer_name: z.string().trim().min(2, 'Nom trop court').max(120),
  customer_phone: z
    .string()
    .trim()
    .min(8, 'Téléphone invalide')
    .max(25)
    .regex(/^[0-9+\s().-]+$/, 'Téléphone invalide')
    .refine((v) => v.replace(/\D/g, '').length >= 9, 'Téléphone invalide'),
  customer_address: z.string().trim().max(300).optional().default(''),
  customer_note: z.string().max(1000).optional().default(''),
  items: z.array(itemSchema).min(1, 'Panier vide').max(50),
});

function parseId(value) {
  const id = Number.parseInt(value, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// Public: create order (from checkout). Prix et total recalculés côté serveur.
router.post('/', orderLimiter, async (req, res) => {
  const parsed = orderSchema.safeParse(req.body);
  if (!parsed.success) {
    const first = parsed.error.issues?.[0];
    return res.status(400).json({ error: first?.message || 'Commande invalide' });
  }

  const { customer_name, customer_phone, customer_address, customer_note, items } = parsed.data;

  try {
    const canonicalItems = [];
    let total = 0;

    for (const item of items) {
      const products = await sql`SELECT id, name, price, stock FROM products WHERE id = ${item.id}`;
      if (products.length === 0) {
        return res.status(400).json({ error: `Produit #${item.id} introuvable` });
      }
      const product = products[0];

      const sizes = await sql`SELECT size, stock FROM product_sizes WHERE product_id = ${item.id}`;
      let available = product.stock || 0;

      if (sizes.length > 0) {
        if (!item.size) {
          return res.status(400).json({ error: `Choisissez une taille pour ${product.name}` });
        }
        const sizeRow = sizes.find((s) => String(s.size) === String(item.size));
        if (!sizeRow) {
          return res.status(400).json({ error: `Taille ${item.size} indisponible pour ${product.name}` });
        }
        available = sizeRow.stock;
      }

      if (available < item.quantity) {
        return res.status(409).json({
          error: `Stock insuffisant pour ${product.name}${item.size ? ` (taille ${item.size})` : ''}`,
        });
      }

      canonicalItems.push({
        id: product.id,
        name: product.name,
        price: product.price,
        quantity: item.quantity,
        size: item.size || null,
      });
      total += product.price * item.quantity;
    }

    if (total > 100000000) {
      return res.status(400).json({ error: 'Montant de commande invalide' });
    }

    const result = await sql`
      INSERT INTO orders (customer_name, customer_phone, customer_address, items, total, note, status)
      VALUES (${customer_name}, ${customer_phone}, ${customer_address}, ${JSON.stringify(canonicalItems)}, ${total}, ${customer_note}, 'pending')
      RETURNING *
    `;
    res.status(201).json(result[0]);
  } catch (err) {
    console.error('[COMMANDES] Création:', err);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Admin: stats (déclarée avant /:id)
router.get('/stats/overview', auth, requireRole('admin'), async (req, res) => {
  try {
    const { period } = req.query;
    let orders;
    if (period && String(period).match(/^\d{4}-\d{2}$/)) {
      const [y, m] = String(period).split('-');
      const start = `${y}-${m}-01`;
      const end = m === '12' ? `${Number(y) + 1}-01-01` : `${y}-${String(Number(m) + 1).padStart(2, '0')}-01`;
      orders = await sql`SELECT * FROM orders WHERE created_at >= ${start} AND created_at < ${end} ORDER BY created_at DESC`;
    } else {
      orders = await sql`SELECT * FROM orders ORDER BY created_at DESC`;
    }
    const parsedOrders = orders.map((o) => ({
      ...o,
      items: typeof o.items === 'string' ? JSON.parse(o.items) : o.items,
    }));

    const totalOrders = parsedOrders.length;
    const totalRevenue = parsedOrders
      .filter((o) => o.status !== 'cancelled')
      .reduce((sum, o) => sum + (o.total || 0), 0);
    const pendingOrders = parsedOrders.filter((o) => o.status === 'pending').length;
    const totalProducts = await sql`SELECT COUNT(*)::int as count FROM products`;

    const productCount = {};
    parsedOrders
      .filter((o) => o.status !== 'cancelled')
      .forEach((o) => {
        (o.items || []).forEach((item) => {
          const name = item.name || `Produit #${item.id}`;
          productCount[name] = (productCount[name] || 0) + (item.quantity || item.qty || 1);
        });
      });
    const topProducts = Object.entries(productCount)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    const ordersByStatus = {};
    parsedOrders.forEach((o) => {
      ordersByStatus[o.status] = (ordersByStatus[o.status] || 0) + 1;
    });

    const monthlyData = [];
    const now = new Date();
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const y = d.getFullYear();
      const m = d.getMonth() + 1;
      const start = `${y}-${String(m).padStart(2, '0')}-01`;
      const end = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
      const monthOrders = await sql`
        SELECT COALESCE(SUM(total),0)::int as rev, COUNT(*)::int as cnt
        FROM orders WHERE created_at >= ${start} AND created_at < ${end} AND status != 'cancelled'
      `;
      monthlyData.push({
        month: `${y}-${String(m).padStart(2, '0')}`,
        label: d.toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' }),
        revenue: monthOrders[0].rev,
        orders: monthOrders[0].cnt,
      });
    }

    res.json({
      totalOrders,
      totalRevenue,
      pendingOrders,
      totalProducts: totalProducts[0].count,
      recentOrders: parsedOrders.slice(0, 5),
      topProducts,
      ordersByStatus,
      monthlyData,
    });
  } catch (err) {
    console.error('[COMMANDES] Statistiques:', err);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Admin: get all orders
router.get('/', auth, requireRole('admin'), async (req, res) => {
  try {
    const { status } = req.query;
    let orders;
    if (status) {
      orders = await sql`SELECT * FROM orders WHERE status = ${String(status)} ORDER BY created_at DESC`;
    } else {
      orders = await sql`SELECT * FROM orders ORDER BY created_at DESC`;
    }
    const parsed = orders.map((o) => ({
      ...o,
      items: typeof o.items === 'string' ? JSON.parse(o.items) : o.items,
    }));
    res.json(parsed);
  } catch (err) {
    console.error('[COMMANDES] Liste:', err);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Admin: get single order
router.get('/:id', auth, requireRole('admin'), async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Identifiant invalide' });
  try {
    const orders = await sql`SELECT * FROM orders WHERE id = ${id}`;
    if (orders.length === 0) return res.status(404).json({ error: 'Commande non trouvee' });
    const order = orders[0];
    order.items = typeof order.items === 'string' ? JSON.parse(order.items) : order.items;
    res.json(order);
  } catch (err) {
    console.error('[COMMANDES] Détail:', err);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Admin: update order status
router.put('/:id', auth, requireRole('admin'), async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Identifiant invalide' });

  const bodySchema = z.object({
    status: z.enum(ORDER_STATUSES).optional(),
    note: z.string().max(2000).optional(),
  });
  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Statut invalide' });

  try {
    const existing = await sql`SELECT * FROM orders WHERE id = ${id}`;
    if (existing.length === 0) return res.status(404).json({ error: 'Commande non trouvee' });

    const oldStatus = existing[0].status;
    const newStatus = parsed.data.status || oldStatus;
    const items = typeof existing[0].items === 'string' ? JSON.parse(existing[0].items) : existing[0].items;

    // Si on passe a "delivered" : decrementer le stock (une seule fois).
    if (newStatus === 'delivered' && oldStatus !== 'delivered') {
      for (const item of items) {
        if (item.size && item.id) {
          await sql`UPDATE product_sizes SET stock = GREATEST(0, stock - ${item.quantity || 1}) WHERE product_id = ${item.id} AND size = ${String(item.size)}`;
          const sumResult = await sql`SELECT COALESCE(SUM(stock),0)::int as total FROM product_sizes WHERE product_id = ${item.id}`;
          await sql`UPDATE products SET stock = ${sumResult[0].total} WHERE id = ${item.id}`;
        }
      }
    }

    // Si on quitte "delivered" : restaurer le stock.
    if (oldStatus === 'delivered' && newStatus !== 'delivered') {
      for (const item of items) {
        if (item.size && item.id) {
          await sql`UPDATE product_sizes SET stock = stock + ${item.quantity || 1} WHERE product_id = ${item.id} AND size = ${String(item.size)}`;
          const sumResult = await sql`SELECT COALESCE(SUM(stock),0)::int as total FROM product_sizes WHERE product_id = ${item.id}`;
          await sql`UPDATE products SET stock = ${sumResult[0].total} WHERE id = ${item.id}`;
        }
      }
    }

    const result = await sql`
      UPDATE orders SET
        status = ${newStatus},
        note = ${parsed.data.note !== undefined ? parsed.data.note : existing[0].note}
      WHERE id = ${id}
      RETURNING *
    `;
    const order = result[0];
    order.items = typeof order.items === 'string' ? JSON.parse(order.items) : order.items;
    res.json(order);
  } catch (err) {
    console.error('[COMMANDES] Mise à jour:', err);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Admin: delete order (une commande livrée ne peut pas être supprimée)
router.delete('/:id', auth, requireRole('admin'), async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Identifiant invalide' });
  try {
    const existing = await sql`SELECT status FROM orders WHERE id = ${id}`;
    if (existing.length === 0) return res.status(404).json({ error: 'Commande non trouvee' });
    if (existing[0].status === 'delivered') {
      return res.status(409).json({ error: 'Une commande livrée ne peut pas être supprimée' });
    }
    await sql`DELETE FROM orders WHERE id = ${id}`;
    res.json({ message: 'Commande supprimee' });
  } catch (err) {
    console.error('[COMMANDES] Suppression:', err);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

module.exports = router;
