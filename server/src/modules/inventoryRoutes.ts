import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { createAuthMiddleware } from '../middleware/authMiddleware.ts';
import { recordAuditLog } from '../services/auditService.ts';
import { newId } from '../services/security.ts';

function normalizeSku(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '-');
}

function normalizeBarcode(raw: string): string {
  return raw.trim().replace(/\s+/g, '');
}

const VALID_BARCODE_FORMATS = new Set([
  'AUTO',
  'EAN13',
  'EAN8',
  'UPCA',
  'UPCE',
  'CODE128',
  'CODE39',
  'QR',
]);

function isValidBarcodeValue(code: string): boolean {
  if (!code) return false;
  if (code.length < 2 || code.length > 128) return false;

  return /^[\x21-\x7E]+$/.test(code);
}

function findDuplicateBarcode(
  db: DatabaseSync,
  businessId: string,
  barcode: string,
  excludeProductId?: string,
  excludeVariantId?: string
): { productId: string; productName: string; source: string } | null {
  if (!barcode) return null;

  const existingExtra = db
    .prepare(`
      SELECT pb.product_id, pb.variant_id, p.name
      FROM product_barcodes pb
      JOIN products p ON p.id = pb.product_id
      WHERE pb.business_id = ? AND pb.barcode = ? AND p.is_active = 1
      LIMIT 1
    `)
    .get(businessId, barcode) as
    | { product_id: string; variant_id: string | null; name: string }
    | undefined;

  if (existingExtra) {
    const isSameProductBase =
      excludeProductId &&
      existingExtra.product_id === excludeProductId &&
      !excludeVariantId &&
      existingExtra.variant_id === null;
    const isSameVariant =
      excludeVariantId && existingExtra.variant_id === excludeVariantId;
    if (!isSameProductBase && !isSameVariant) {
      return {
        productId: existingExtra.product_id,
        productName: existingExtra.name,
        source: 'product_barcodes',
      };
    }
  }

  const existingProd = db
    .prepare(`
      SELECT id, name FROM products
      WHERE business_id = ? AND barcode = ? AND is_active = 1
      LIMIT 1
    `)
    .get(businessId, barcode) as { id: string; name: string } | undefined;

  if (existingProd && existingProd.id !== excludeProductId) {
    return {
      productId: existingProd.id,
      productName: existingProd.name,
      source: 'products',
    };
  }

  const existingVar = db
    .prepare(`
      SELECT pv.id, pv.product_id, p.name
      FROM product_variants pv
      JOIN products p ON p.id = pv.product_id
      WHERE pv.business_id = ? AND pv.barcode = ? AND pv.is_active = 1 AND p.is_active = 1
      LIMIT 1
    `)
    .get(businessId, barcode) as
    | { id: string; product_id: string; name: string }
    | undefined;

  if (existingVar && existingVar.id !== excludeVariantId) {
    return {
      productId: existingVar.product_id,
      productName: existingVar.name,
      source: 'product_variants',
    };
  }

  return null;
}

function parseNonNegInt(value: unknown, fallback: number = 0): number | null {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  if (!Number.isInteger(num) || num < 0) return null;
  return num;
}

function isValidProductImageDataUrl(value: string): boolean {
  const maxEncodedLength = Math.ceil((2 * 1024 * 1024 * 4) / 3) + 128;
  return (
    value.length <= maxEncodedLength &&
    /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  );
}

const VALID_MOVEMENT_TYPES = new Set([
  'opening_stock',
  'purchase_receipt',
  'adjustment_in',
  'adjustment_out',
  'damage_loss',
  'return_restock',
]);

export function createInventoryRouter(db: DatabaseSync): Router {
  const router = Router();
  const { requireAuth, requireBusinessPermission } = createAuthMiddleware(db);

  router.use(requireAuth);

  router.get(
    '/:businessId/inventory/summary',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;

      const products = db
        .prepare(`
          SELECT
            p.id,
            p.reorder_level,
            COALESCE(SUM(bi.quantity), 0) AS total_stock,
            COALESCE(SUM(bi.quantity * COALESCE(pv.cost_minor, p.cost_minor)), 0) AS valuation_minor
          FROM products p
          LEFT JOIN branch_inventory bi ON bi.product_id = p.id AND bi.business_id = p.business_id
          LEFT JOIN product_variants pv ON pv.id = bi.variant_id AND pv.business_id = p.business_id
          WHERE p.business_id = ? AND p.is_active = 1
          GROUP BY p.id
        `)
        .all(businessId) as Array<{
        id: string;
        reorder_level: number;
        total_stock: number;
        valuation_minor: number;
      }>;

      let lowStockProducts = 0;
      let outOfStockProducts = 0;
      let totalStockUnits = 0;
      let totalStockValuationMinor = 0;

      for (const p of products) {
        totalStockUnits += p.total_stock;
        totalStockValuationMinor += p.valuation_minor;
        if (p.total_stock <= 0) {
          outOfStockProducts += 1;
          lowStockProducts += 1;
        } else if (p.total_stock <= p.reorder_level) {
          lowStockProducts += 1;
        }
      }

      const todayIso = new Date().toISOString().slice(0, 10);
      const in30Days = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

      const batchStats = db
        .prepare(`
          SELECT
            SUM(CASE WHEN expiry_date IS NOT NULL AND expiry_date != '' AND expiry_date < ? AND quantity > 0 THEN 1 ELSE 0 END) AS expired_count,
            SUM(CASE WHEN expiry_date IS NOT NULL AND expiry_date != '' AND expiry_date >= ? AND expiry_date <= ? AND quantity > 0 THEN 1 ELSE 0 END) AS expiring_soon_count
          FROM inventory_batches
          WHERE business_id = ?
        `)
        .get(todayIso, todayIso, in30Days, businessId) as {
        expired_count: number | null;
        expiring_soon_count: number | null;
      };

      res.json({
        totalProducts: products.length,
        lowStockProducts,
        outOfStockProducts,
        totalStockUnits,
        totalStockValuationMinor,
        expiredBatches: batchStats.expired_count ?? 0,
        expiringSoonBatches: batchStats.expiring_soon_count ?? 0,
      });
    }
  );

  router.get(
    '/:businessId/inventory/categories',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const rows = db
        .prepare(`
          SELECT id, name, description, created_at
          FROM product_categories
          WHERE business_id = ? AND is_active = 1
          ORDER BY name ASC
        `)
        .all(businessId) as Array<{
        id: string;
        name: string;
        description: string;
        created_at: string;
      }>;

      res.json({
        categories: rows.map((r) => ({
          id: r.id,
          name: r.name,
          description: r.description,
          createdAt: r.created_at,
        })),
      });
    }
  );

  router.post(
    '/:businessId/inventory/categories',
    requireBusinessPermission('edit_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      const description = typeof body?.description === 'string' ? body.description.trim() : '';

      if (name.length < 2) {
        res.status(400).json({ error: 'Category name must be at least 2 characters.' });
        return;
      }

      const duplicate = db
        .prepare('SELECT id FROM product_categories WHERE business_id = ? AND LOWER(name) = LOWER(?) AND is_active = 1')
        .get(businessId, name);
      if (duplicate) {
        res.status(409).json({ error: 'A category with this name already exists.' });
        return;
      }

      const categoryId = newId('cat');
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO product_categories (id, business_id, name, description, is_active, created_at)
        VALUES (?, ?, ?, ?, 1, ?)
      `).run(categoryId, businessId, name, description, now);

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'inventory.category_created',
        entityType: 'product_category',
        entityId: categoryId,
        metadata: { name },
      });

      res.status(201).json({
        category: { id: categoryId, name, description, createdAt: now },
      });
    }
  );

  router.delete(
    '/:businessId/inventory/categories/:categoryId',
    requireBusinessPermission('delete_records'),
    (req, res) => {
      const { businessId, categoryId } = req.params;
      const existing = db
        .prepare('SELECT id, name FROM product_categories WHERE id = ? AND business_id = ?')
        .get(categoryId, businessId) as { id: string; name: string } | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Category not found in this business.' });
        return;
      }

      db.prepare('DELETE FROM product_categories WHERE id = ? AND business_id = ?').run(
        categoryId,
        businessId
      );

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'inventory.category_deleted',
        entityType: 'product_category',
        entityId: categoryId,
        metadata: { name: existing.name },
      });

      res.json({ ok: true });
    }
  );

  router.get(
    '/:businessId/inventory/suppliers',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const rows = db
        .prepare(`
          SELECT id, name, contact_person, phone, email, address, balance_minor, created_at
          FROM suppliers
          WHERE business_id = ? AND is_active = 1
          ORDER BY name ASC
        `)
        .all(businessId) as Array<{
        id: string;
        name: string;
        contact_person: string;
        phone: string;
        email: string;
        address: string;
        balance_minor: number;
        created_at: string;
      }>;

      res.json({
        suppliers: rows.map((r) => ({
          id: r.id,
          name: r.name,
          contactPerson: r.contact_person,
          phone: r.phone,
          email: r.email,
          address: r.address,
          balanceMinor: r.balance_minor,
          createdAt: r.created_at,
        })),
      });
    }
  );

  router.post(
    '/:businessId/inventory/suppliers',
    requireBusinessPermission('manage_stock'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      const contactPerson = typeof body?.contactPerson === 'string' ? body.contactPerson.trim() : '';
      const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
      const email = typeof body?.email === 'string' ? body.email.trim() : '';
      const address = typeof body?.address === 'string' ? body.address.trim() : '';

      if (name.length < 2) {
        res.status(400).json({ error: 'Supplier name must be at least 2 characters.' });
        return;
      }

      const supplierId = newId('sup');
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO suppliers (id, business_id, name, contact_person, phone, email, address, balance_minor, is_active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ?)
      `).run(supplierId, businessId, name, contactPerson, phone, email, address, now);

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'inventory.supplier_created',
        entityType: 'supplier',
        entityId: supplierId,
        metadata: { name },
      });

      res.status(201).json({
        supplier: {
          id: supplierId,
          name,
          contactPerson,
          phone,
          email,
          address,
          balanceMinor: 0,
          createdAt: now,
        },
      });
    }
  );

  router.get(
    '/:businessId/inventory/products',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const rows = db
        .prepare(`
          SELECT
            p.*,
            c.name AS category_name,
            s.name AS supplier_name
          FROM products p
          LEFT JOIN product_categories c ON c.id = p.category_id
          LEFT JOIN suppliers s ON s.id = p.supplier_id
          WHERE p.business_id = ? AND p.is_active = 1
          ORDER BY p.created_at DESC
        `)
        .all(businessId) as Array<{
        id: string;
        category_id: string | null;
        supplier_id: string | null;
        category_name: string | null;
        supplier_name: string | null;
        name: string;
        brand: string;
        image_data_url: string;
        sku: string;
        barcode: string;
        unit: string;
        description: string;
        cost_minor: number;
        selling_price_minor: number;
        wholesale_price_minor: number;
        tax_rate_bps: number;
        tax_category: 'standard' | 'zero_rated' | 'exempt' | 'custom';
        reorder_level: number;
        track_batches: number;
        has_variations: number;
        created_at: string;
        updated_at: string;
      }>;

      const variantStmt = db.prepare(`
        SELECT id, variant_name, sku, barcode, cost_minor, selling_price_minor, wholesale_price_minor
        FROM product_variants
        WHERE product_id = ? AND business_id = ? AND is_active = 1
        ORDER BY created_at ASC
      `);

      const stockStmt = db.prepare(`
        SELECT bi.branch_id, br.branch_name, bi.variant_id, bi.quantity
        FROM branch_inventory bi
        JOIN branches br ON br.id = bi.branch_id
        WHERE bi.product_id = ? AND bi.business_id = ?
        ORDER BY br.is_primary DESC, br.branch_name ASC
      `);

      const barcodeStmt = db.prepare(`
        SELECT id, product_id, variant_id, barcode, format, is_primary, label, created_at
        FROM product_barcodes
        WHERE product_id = ? AND business_id = ?
        ORDER BY is_primary DESC, created_at ASC
      `);

      const products = rows.map((p) => {
        const isCashier = req.businessContext!.roleSlug === 'cashier';
        const variants = (
          variantStmt.all(p.id, businessId) as Array<{
            id: string;
            variant_name: string;
            sku: string;
            barcode: string;
            cost_minor: number;
            selling_price_minor: number;
            wholesale_price_minor: number;
          }>
        ).map((v) => ({
          id: v.id,
          variantName: v.variant_name,
          sku: v.sku,
          barcode: v.barcode,
          costMinor: isCashier ? 0 : v.cost_minor,
          sellingPriceMinor: v.selling_price_minor,
          wholesalePriceMinor: isCashier ? 0 : v.wholesale_price_minor,
        }));

        const branchStocks = (
          stockStmt.all(p.id, businessId) as Array<{
            branch_id: string;
            branch_name: string;
            variant_id: string | null;
            quantity: number;
          }>
        ).map((bs) => ({
          branchId: bs.branch_id,
          branchName: bs.branch_name,
          variantId: bs.variant_id,
          quantity: bs.quantity,
        })).filter((stock) =>
          !isCashier || stock.branchId === req.businessContext!.branchId
        );

        const additionalBarcodes = (
          barcodeStmt.all(p.id, businessId) as Array<{
            id: string;
            product_id: string;
            variant_id: string | null;
            barcode: string;
            format: string;
            is_primary: number;
            label: string;
            created_at: string;
          }>
        ).map((b) => ({
          id: b.id,
          productId: b.product_id,
          variantId: b.variant_id,
          barcode: b.barcode,
          format: b.format,
          isPrimary: b.is_primary === 1,
          label: b.label,
          createdAt: b.created_at,
        }));

        const totalStock = branchStocks.reduce((acc, s) => acc + s.quantity, 0);

        return {
          id: p.id,
          categoryId: p.category_id,
          categoryName: p.category_name ?? 'Uncategorized',
          supplierId: p.supplier_id,
          supplierName: p.supplier_name ?? '',
          name: p.name,
          brand: p.brand ?? '',
          imageDataUrl: p.image_data_url ?? '',
          sku: p.sku,
          barcode: p.barcode,
          unit: p.unit,
          description: p.description,
          costMinor: isCashier ? 0 : p.cost_minor,
          sellingPriceMinor: p.selling_price_minor,
          wholesalePriceMinor: isCashier ? 0 : p.wholesale_price_minor,
          taxRateBps: p.tax_rate_bps,
          taxCategory: p.tax_category,
          reorderLevel: p.reorder_level,
          trackBatches: p.track_batches === 1,
          hasVariations: p.has_variations === 1,
          totalStock,
          variants,
          additionalBarcodes,
          branchStocks,
          createdAt: p.created_at,
          updatedAt: p.updated_at,
        };
      });

      res.json({ products });
    }
  );

  router.post(
    '/:businessId/inventory/products',
    requireBusinessPermission('edit_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;

      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      const rawSku = typeof body?.sku === 'string' ? body.sku : '';
      const sku = normalizeSku(rawSku);
      const barcode = typeof body?.barcode === 'string' ? normalizeBarcode(body.barcode) : '';
      const categoryId =
        typeof body?.categoryId === 'string' && body.categoryId.trim()
          ? body.categoryId.trim()
          : null;
      const supplierId =
        typeof body?.supplierId === 'string' && body.supplierId.trim()
          ? body.supplierId.trim()
          : null;
      const unit = typeof body?.unit === 'string' && body.unit.trim() ? body.unit.trim() : 'pcs';
      const description = typeof body?.description === 'string' ? body.description.trim() : '';
      const brand = typeof body?.brand === 'string' ? body.brand.trim() : '';
      const imageDataUrl = typeof body?.imageDataUrl === 'string' ? body.imageDataUrl : '';

      const costMinor = parseNonNegInt(body?.costMinor, 0);
      const sellingPriceMinor = parseNonNegInt(body?.sellingPriceMinor, 0);
      const wholesalePriceMinor = parseNonNegInt(body?.wholesalePriceMinor, 0);
      const requestedTaxRateBps = parseNonNegInt(body?.taxRateBps, 0);
      const validTaxCategories = new Set(['standard', 'zero_rated', 'exempt', 'custom']);
      const taxCategory =
        typeof body?.taxCategory === 'string' && validTaxCategories.has(body.taxCategory)
          ? body.taxCategory as 'standard' | 'zero_rated' | 'exempt' | 'custom'
          : requestedTaxRateBps === 0
            ? 'exempt'
            : requestedTaxRateBps === 1600
              ? 'standard'
              : 'custom';
      const taxRateBps =
        taxCategory === 'standard'
          ? 1600
          : taxCategory === 'zero_rated' || taxCategory === 'exempt'
            ? 0
            : requestedTaxRateBps;
      const reorderLevel = parseNonNegInt(body?.reorderLevel, 5);
      const openingQuantity = parseNonNegInt(body?.openingQuantity, 0);
      const openingBranchId =
        typeof body?.openingBranchId === 'string' && body.openingBranchId.trim()
          ? body.openingBranchId.trim()
          : null;
      const trackBatches = Boolean(body?.trackBatches);
      const batchNumber = typeof body?.batchNumber === 'string' ? body.batchNumber.trim() : '';
      const expiryDate = typeof body?.expiryDate === 'string' ? body.expiryDate.trim() : null;

      const rawVariants = Array.isArray(body?.variants) ? body.variants : [];

      if (name.length < 2 || sku.length < 2) {
        res.status(400).json({ error: 'Product name and SKU (min 2 chars) are required.' });
        return;
      }
      if (brand.length > 80 || (imageDataUrl && !isValidProductImageDataUrl(imageDataUrl))) {
        res.status(400).json({
          error: 'Brand must be 80 characters or fewer and images must be PNG, JPEG, or WebP under 2 MB.',
        });
        return;
      }
      if (
        costMinor === null ||
        sellingPriceMinor === null ||
        wholesalePriceMinor === null ||
        taxRateBps === null ||
        taxRateBps > 10000 ||
        reorderLevel === null ||
        openingQuantity === null
      ) {
        res.status(400).json({ error: 'Numeric prices, tax rate, reorder level, and stock must be valid non-negative integers.' });
        return;
      }

      if (categoryId) {
        const cat = db
          .prepare('SELECT id FROM product_categories WHERE id = ? AND business_id = ?')
          .get(categoryId, businessId);
        if (!cat) {
          res.status(400).json({ error: 'Selected category does not belong to this business.' });
          return;
        }
      }

      if (supplierId) {
        const sup = db
          .prepare('SELECT id FROM suppliers WHERE id = ? AND business_id = ?')
          .get(supplierId, businessId);
        if (!sup) {
          res.status(400).json({ error: 'Selected supplier does not belong to this business.' });
          return;
        }
      }

      if (openingQuantity > 0 && !req.businessContext!.permissions.includes('manage_stock')) {
        res.status(403).json({ error: 'Insufficient permission (manage_stock) to record opening stock.' });
        return;
      }

      let targetBranchId = openingBranchId;
      if (openingQuantity > 0) {
        if (targetBranchId) {
          const validBranch = db
            .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
            .get(targetBranchId, businessId);
          if (!validBranch) {
            res.status(400).json({ error: 'Selected branch does not belong to this business.' });
            return;
          }
        } else {
          const primaryBranch = db
            .prepare('SELECT id FROM branches WHERE business_id = ? ORDER BY is_primary DESC, created_at ASC LIMIT 1')
            .get(businessId) as { id: string } | undefined;
          targetBranchId = primaryBranch?.id ?? null;
        }
      }

      const duplicateSku = db
        .prepare('SELECT id FROM products WHERE business_id = ? AND sku = ?')
        .get(businessId, sku);
      if (duplicateSku) {
        res.status(409).json({ error: `SKU "${sku}" is already registered in this business.` });
        return;
      }

      if (barcode) {
        if (!isValidBarcodeValue(barcode)) {
          res.status(400).json({ error: 'Barcode contains invalid characters or is too short.' });
          return;
        }
        const dupBarcode = findDuplicateBarcode(db, businessId, barcode);
        if (dupBarcode) {
          res.status(409).json({
            error: `Barcode "${barcode}" is already assigned to "${dupBarcode.productName}".`,
          });
          return;
        }
      }

      const parsedVariants: Array<{
        id: string;
        variantName: string;
        sku: string;
        barcode: string;
        costMinor: number;
        sellingPriceMinor: number;
        wholesalePriceMinor: number;
      }> = [];

      const batchBarcodesSeen = new Set<string>(barcode ? [barcode] : []);

      for (const item of rawVariants) {
        if (!item || typeof item !== 'object') continue;
        const vObj = item as Record<string, unknown>;
        const vName = typeof vObj.variantName === 'string' ? vObj.variantName.trim() : '';
        const vSku = typeof vObj.sku === 'string' ? normalizeSku(vObj.sku) : '';
        const vBarcode = typeof vObj.barcode === 'string' ? normalizeBarcode(vObj.barcode) : '';
        const vCost = parseNonNegInt(vObj.costMinor, costMinor);
        const vSell = parseNonNegInt(vObj.sellingPriceMinor, sellingPriceMinor);
        const vWhole = parseNonNegInt(vObj.wholesalePriceMinor, wholesalePriceMinor);

        if (!vName || !vSku || vCost === null || vSell === null || vWhole === null) {
          res.status(400).json({ error: 'All product variants must specify a valid name, SKU, and prices.' });
          return;
        }
        if (vBarcode) {
          if (!isValidBarcodeValue(vBarcode)) {
            res.status(400).json({ error: `Variant "${vName}" barcode is invalid.` });
            return;
          }
          if (batchBarcodesSeen.has(vBarcode)) {
            res.status(409).json({ error: `Duplicate barcode "${vBarcode}" within product variants.` });
            return;
          }
          const dupVarBarcode = findDuplicateBarcode(db, businessId, vBarcode);
          if (dupVarBarcode) {
            res.status(409).json({
              error: `Variant barcode "${vBarcode}" is already assigned to "${dupVarBarcode.productName}".`,
            });
            return;
          }
          batchBarcodesSeen.add(vBarcode);
        }
        parsedVariants.push({
          id: newId('var'),
          variantName: vName,
          sku: vSku,
          barcode: vBarcode,
          costMinor: vCost,
          sellingPriceMinor: vSell,
          wholesalePriceMinor: vWhole,
        });
      }

      const now = new Date().toISOString();
      const productId = newId('prd');

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          INSERT INTO products (
            id, business_id, category_id, supplier_id, name, brand, image_data_url, sku, barcode, unit, description,
            cost_minor, selling_price_minor, wholesale_price_minor, tax_rate_bps, tax_category, reorder_level,
            track_batches, has_variations, is_active, created_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        `).run(
          productId,
          businessId,
          categoryId,
          supplierId,
          name,
          brand,
          imageDataUrl,
          sku,
          barcode,
          unit,
          description,
          costMinor,
          sellingPriceMinor,
          wholesalePriceMinor,
          taxRateBps,
          taxCategory,
          reorderLevel,
          trackBatches ? 1 : 0,
          parsedVariants.length > 0 ? 1 : 0,
          now,
          now
        );

        const insertVariant = db.prepare(`
          INSERT INTO product_variants (
            id, business_id, product_id, variant_name, sku, barcode,
            cost_minor, selling_price_minor, wholesale_price_minor, is_active, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
        `);

        const insertBarcodeStmt = db.prepare(`
          INSERT OR IGNORE INTO product_barcodes (
            id, business_id, product_id, variant_id, barcode, format, is_primary, label, created_at
          )
          VALUES (?, ?, ?, ?, ?, 'AUTO', 1, ?, ?)
        `);

        if (barcode) {
          insertBarcodeStmt.run(
            newId('pbc'),
            businessId,
            productId,
            null,
            barcode,
            'Primary product barcode',
            now
          );
        }

        for (const v of parsedVariants) {
          const dupVar = db
            .prepare('SELECT id FROM product_variants WHERE business_id = ? AND sku = ?')
            .get(businessId, v.sku);
          if (dupVar) {
            db.exec('ROLLBACK;');
            res.status(409).json({ error: `Variant SKU "${v.sku}" already exists.` });
            return;
          }
          insertVariant.run(
            v.id,
            businessId,
            productId,
            v.variantName,
            v.sku,
            v.barcode,
            v.costMinor,
            v.sellingPriceMinor,
            v.wholesalePriceMinor,
            now
          );
          if (v.barcode) {
            insertBarcodeStmt.run(
              newId('pbc'),
              businessId,
              productId,
              v.id,
              v.barcode,
              v.variantName,
              now
            );
          }
        }

        if (openingQuantity > 0 && targetBranchId) {
          const firstVariantId = parsedVariants[0]?.id ?? null;
          const variantKey = firstVariantId ?? '';

          db.prepare(`
            INSERT INTO branch_inventory (id, business_id, branch_id, product_id, variant_id, variant_key, quantity, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            newId('inv'),
            businessId,
            targetBranchId,
            productId,
            firstVariantId,
            variantKey,
            openingQuantity,
            now
          );

          let batchId: string | null = null;
          if (trackBatches || batchNumber || expiryDate) {
            batchId = newId('bat');
            db.prepare(`
              INSERT INTO inventory_batches (
                id, business_id, branch_id, product_id, variant_id, supplier_id,
                batch_number, expiry_date, quantity, unit_cost_minor, received_at
              )
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              batchId,
              businessId,
              targetBranchId,
              productId,
              firstVariantId,
              supplierId,
              batchNumber || `OPEN-${sku}`,
              expiryDate || null,
              openingQuantity,
              costMinor,
              now
            );
          }

          db.prepare(`
            INSERT INTO stock_movements (
              id, business_id, branch_id, product_id, variant_id, batch_id,
              movement_type, quantity_delta, balance_after, unit_cost_minor,
              reference_code, reason, actor_user_id, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, 'opening_stock', ?, ?, ?, ?, 'Initial product setup', ?, ?)
          `).run(
            newId('mov'),
            businessId,
            targetBranchId,
            productId,
            firstVariantId,
            batchId,
            openingQuantity,
            openingQuantity,
            costMinor,
            sku,
            req.authUser!.id,
            now
          );
        }

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'inventory.product_created',
          entityType: 'product',
          entityId: productId,
          metadata: { name, sku, openingQuantity },
        });

        db.exec('COMMIT;');
        res.status(201).json({ productId });
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }
    }
  );

  router.patch(
    '/:businessId/inventory/products/:productId',
    requireBusinessPermission('edit_records'),
    (req, res) => {
      const { businessId, productId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;

      const current = db
        .prepare('SELECT * FROM products WHERE id = ? AND business_id = ? AND is_active = 1')
        .get(productId, businessId) as Record<string, unknown> | undefined;

      if (!current) {
        res.status(404).json({ error: 'Product not found in this business.' });
        return;
      }

      const name = typeof body?.name === 'string' ? body.name.trim() : String(current.name);
      const barcode =
        typeof body?.barcode === 'string'
          ? normalizeBarcode(body.barcode)
          : String(current.barcode);
      const categoryId =
        body?.categoryId === null
          ? null
          : typeof body?.categoryId === 'string'
          ? body.categoryId.trim() || null
          : (current.category_id as string | null);
      const supplierId =
        body?.supplierId === null
          ? null
          : typeof body?.supplierId === 'string'
          ? body.supplierId.trim() || null
          : (current.supplier_id as string | null);
      const unit = typeof body?.unit === 'string' && body.unit.trim() ? body.unit.trim() : String(current.unit);
      const description =
        typeof body?.description === 'string' ? body.description.trim() : String(current.description);
      const brand = typeof body?.brand === 'string' ? body.brand.trim() : String(current.brand ?? '');
      const imageDataUrl =
        typeof body?.imageDataUrl === 'string'
          ? body.imageDataUrl
          : String(current.image_data_url ?? '');

      const costMinor = parseNonNegInt(body?.costMinor, Number(current.cost_minor));
      const sellingPriceMinor = parseNonNegInt(
        body?.sellingPriceMinor,
        Number(current.selling_price_minor)
      );
      const wholesalePriceMinor = parseNonNegInt(
        body?.wholesalePriceMinor,
        Number(current.wholesale_price_minor)
      );
      const requestedTaxRateBps = parseNonNegInt(
        body?.taxRateBps,
        Number(current.tax_rate_bps)
      );
      const allowedTaxCategories = ['standard', 'zero_rated', 'exempt', 'custom'] as const;
      const requestedTaxCategory =
        typeof body?.taxCategory === 'string'
          ? body.taxCategory
          : body?.taxRateBps !== undefined
            ? requestedTaxRateBps === 0
              ? 'exempt'
              : requestedTaxRateBps === 1600
                ? 'standard'
                : 'custom'
            : String(current.tax_category);
      if (!allowedTaxCategories.includes(requestedTaxCategory as (typeof allowedTaxCategories)[number])) {
        res.status(400).json({ error: 'Invalid product tax category.' });
        return;
      }
      const taxCategory = requestedTaxCategory as (typeof allowedTaxCategories)[number];
      const taxRateBps =
        taxCategory === 'standard'
          ? 1600
          : taxCategory === 'zero_rated' || taxCategory === 'exempt'
            ? 0
            : requestedTaxRateBps;
      const reorderLevel = parseNonNegInt(body?.reorderLevel, Number(current.reorder_level));

      if (
        name.length < 2 ||
        brand.length > 80 ||
        (imageDataUrl && !isValidProductImageDataUrl(imageDataUrl)) ||
        costMinor === null ||
        sellingPriceMinor === null ||
        wholesalePriceMinor === null ||
        taxRateBps === null ||
        taxRateBps > 10000 ||
        reorderLevel === null
      ) {
        res.status(400).json({ error: 'Invalid product details or numeric values.' });
        return;
      }

      if (categoryId) {
        const cat = db
          .prepare('SELECT id FROM product_categories WHERE id = ? AND business_id = ?')
          .get(categoryId, businessId);
        if (!cat) {
          res.status(400).json({ error: 'Category does not belong to this business.' });
          return;
        }
      }

      if (supplierId) {
        const sup = db
          .prepare('SELECT id FROM suppliers WHERE id = ? AND business_id = ?')
          .get(supplierId, businessId);
        if (!sup) {
          res.status(400).json({ error: 'Supplier does not belong to this business.' });
          return;
        }
      }

      if (barcode) {
        if (!isValidBarcodeValue(barcode)) {
          res.status(400).json({ error: 'Barcode contains invalid characters or is too short.' });
          return;
        }
        const duplicateVariantBarcode = db
          .prepare(`
            SELECT id FROM product_barcodes
            WHERE business_id = ? AND product_id = ? AND variant_id IS NOT NULL AND barcode = ?
          `)
          .get(businessId, productId, barcode);
        if (duplicateVariantBarcode) {
          res.status(409).json({ error: 'This barcode is already assigned to a product variant.' });
          return;
        }
        const dupBarcode = findDuplicateBarcode(db, businessId, barcode, productId);
        if (dupBarcode) {
          res.status(409).json({
            error: `Barcode "${barcode}" is already assigned to "${dupBarcode.productName}".`,
          });
          return;
        }
      }

      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          UPDATE products
          SET name = ?, brand = ?, image_data_url = ?, barcode = ?, category_id = ?, supplier_id = ?, unit = ?, description = ?,
              cost_minor = ?, selling_price_minor = ?, wholesale_price_minor = ?,
              tax_rate_bps = ?, tax_category = ?, reorder_level = ?, updated_at = ?
          WHERE id = ? AND business_id = ?
        `).run(
          name,
          brand,
          imageDataUrl,
          barcode,
          categoryId,
          supplierId,
          unit,
          description,
          costMinor,
          sellingPriceMinor,
          wholesalePriceMinor,
          taxRateBps,
          taxCategory,
          reorderLevel,
          now,
          productId,
          businessId
        );

        if (barcode !== String(current.barcode)) {
          db.prepare(`
            DELETE FROM product_barcodes
            WHERE business_id = ? AND product_id = ? AND variant_id IS NULL AND barcode = ?
          `).run(businessId, productId, String(current.barcode));
        }

        if (barcode) {
          const sameProductCode = db
            .prepare(`
              SELECT id FROM product_barcodes
              WHERE business_id = ? AND product_id = ? AND variant_id IS NULL AND barcode = ?
            `)
            .get(businessId, productId, barcode) as { id: string } | undefined;
          db.prepare(`
            UPDATE product_barcodes SET is_primary = 0
            WHERE business_id = ? AND product_id = ? AND variant_id IS NULL
          `).run(businessId, productId);

          if (sameProductCode) {
            db.prepare('UPDATE product_barcodes SET is_primary = 1 WHERE id = ?').run(sameProductCode.id);
          } else {
            db.prepare(`
              INSERT INTO product_barcodes (
                id, business_id, product_id, variant_id, barcode, format, is_primary, label, created_at
              )
              VALUES (?, ?, ?, NULL, ?, 'AUTO', 1, 'Primary product barcode', ?)
            `).run(newId('pbc'), businessId, productId, barcode, now);
          }
        }
        db.exec('COMMIT;');
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'inventory.product_updated',
        entityType: 'product',
        entityId: productId,
        metadata: { name, sellingPriceMinor, reorderLevel },
      });

      res.json({ ok: true });
    }
  );

  router.delete(
    '/:businessId/inventory/products/:productId',
    requireBusinessPermission('delete_records'),
    (req, res) => {
      const { businessId, productId } = req.params;
      const existing = db
        .prepare('SELECT id, name, sku FROM products WHERE id = ? AND business_id = ? AND is_active = 1')
        .get(productId, businessId) as { id: string; name: string; sku: string } | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Product not found in this business.' });
        return;
      }

      const now = new Date().toISOString();
      db.prepare('UPDATE products SET is_active = 0, updated_at = ? WHERE id = ? AND business_id = ?').run(
        now,
        productId,
        businessId
      );

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'inventory.product_archived',
        entityType: 'product',
        entityId: productId,
        metadata: { name: existing.name, sku: existing.sku },
      });

      res.json({ ok: true });
    }
  );

  router.post(
    '/:businessId/inventory/products/import',
    requireBusinessPermission('edit_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const rows = Array.isArray(body?.rows) ? body.rows : [];
      const branchId = typeof body?.branchId === 'string' && body.branchId.trim() ? body.branchId.trim() : null;

      if (rows.length === 0 || rows.length > 500) {
        res.status(400).json({ error: 'Provide between 1 and 500 product rows for CSV import.' });
        return;
      }

      const validationErrors: string[] = [];
      rows.forEach((item, index) => {
        const rowNumber = index + 2;
        if (!item || typeof item !== 'object') {
          validationErrors.push(`Row ${rowNumber}: expected a product object.`);
          return;
        }
        const row = item as Record<string, unknown>;
        const name = typeof row.name === 'string' ? row.name.trim() : '';
        const brand = typeof row.brand === 'string' ? row.brand.trim() : '';
        const sku = typeof row.sku === 'string' ? normalizeSku(row.sku) : '';
        const numericFields = [
          ['cost', parseNonNegInt(row.costMinor, 0)],
          ['selling price', parseNonNegInt(row.sellingPriceMinor, 0)],
          ['wholesale price', parseNonNegInt(row.wholesalePriceMinor, 0)],
          ['reorder level', parseNonNegInt(row.reorderLevel, 5)],
          ['opening stock', parseNonNegInt(row.openingQuantity, 0)],
        ] as const;

        if (name.length < 2 || sku.length < 2) {
          validationErrors.push(`Row ${rowNumber}: product name and SKU must each have at least 2 characters.`);
        }
        if (brand.length > 80) validationErrors.push(`Row ${rowNumber}: brand must be 80 characters or fewer.`);
        for (const [label, value] of numericFields) {
          if (value === null) validationErrors.push(`Row ${rowNumber}: ${label} must be a non-negative integer amount.`);
        }
      });

      if (validationErrors.length > 0) {
        res.status(400).json({ error: 'Product import validation failed.', details: validationErrors });
        return;
      }

      let targetBranchId = branchId;
      if (targetBranchId) {
        const validBranch = db
          .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
          .get(targetBranchId, businessId);
        if (!validBranch) {
          res.status(400).json({ error: 'Selected branch does not belong to this business.' });
          return;
        }
      } else {
        const primaryBranch = db
          .prepare('SELECT id FROM branches WHERE business_id = ? ORDER BY is_primary DESC, created_at ASC LIMIT 1')
          .get(businessId) as { id: string } | undefined;
        targetBranchId = primaryBranch?.id ?? null;
      }

      const now = new Date().toISOString();
      let importedCount = 0;
      const skippedSkus: string[] = [];

      const seenImportSkus = new Set<string>();
      const seenImportBarcodes = new Set<string>();
      const insertBarcodeStmt = db.prepare(`
        INSERT OR IGNORE INTO product_barcodes (
          id, business_id, product_id, variant_id, barcode, format, is_primary, label, created_at
        )
        VALUES (?, ?, ?, NULL, ?, 'AUTO', 1, 'Primary product barcode', ?)
      `);

      db.exec('BEGIN IMMEDIATE;');
      try {
        for (const item of rows) {
          if (!item || typeof item !== 'object') continue;
          const r = item as Record<string, unknown>;
          const name = typeof r.name === 'string' ? r.name.trim() : '';
          const brand = typeof r.brand === 'string' ? r.brand.trim() : '';
          const sku = typeof r.sku === 'string' ? normalizeSku(r.sku) : '';
          const barcode = typeof r.barcode === 'string' ? normalizeBarcode(r.barcode) : '';
          const categoryName = typeof r.categoryName === 'string' ? r.categoryName.trim() : '';
          const unit = typeof r.unit === 'string' && r.unit.trim() ? r.unit.trim() : 'pcs';
          const costMinor = parseNonNegInt(r.costMinor, 0);
          const sellingPriceMinor = parseNonNegInt(r.sellingPriceMinor, 0);
          const wholesalePriceMinor = parseNonNegInt(r.wholesalePriceMinor, 0);
          const reorderLevel = parseNonNegInt(r.reorderLevel, 5);
          const openingQuantity = parseNonNegInt(r.openingQuantity, 0);

          if (
            name.length < 2 ||
            sku.length < 2 ||
            costMinor === null ||
            sellingPriceMinor === null ||
            wholesalePriceMinor === null ||
            reorderLevel === null ||
            openingQuantity === null
          ) {
            continue;
          }

          if (openingQuantity > 0 && !req.businessContext!.permissions.includes('manage_stock')) {
            db.exec('ROLLBACK;');
            res.status(403).json({ error: 'Insufficient permission (manage_stock) to import opening stock.' });
            return;
          }

          const existing = db
            .prepare('SELECT id FROM products WHERE business_id = ? AND sku = ?')
            .get(businessId, sku);
          if (existing || seenImportSkus.has(sku)) {
            skippedSkus.push(sku);
            continue;
          }

          if (barcode) {
            if (
              !isValidBarcodeValue(barcode) ||
              seenImportBarcodes.has(barcode) ||
              findDuplicateBarcode(db, businessId, barcode)
            ) {
              skippedSkus.push(sku);
              continue;
            }
          }

          seenImportSkus.add(sku);
          if (barcode) {
            seenImportBarcodes.add(barcode);
          }

          let categoryId: string | null = null;
          if (categoryName) {
            const existingCat = db
              .prepare('SELECT id FROM product_categories WHERE business_id = ? AND LOWER(name) = LOWER(?) AND is_active = 1')
              .get(businessId, categoryName) as { id: string } | undefined;
            if (existingCat) {
              categoryId = existingCat.id;
            } else {
              categoryId = newId('cat');
              db.prepare(`
                INSERT INTO product_categories (id, business_id, name, description, is_active, created_at)
                VALUES (?, ?, ?, '', 1, ?)
              `).run(categoryId, businessId, categoryName, now);
            }
          }

          const productId = newId('prd');
          db.prepare(`
            INSERT INTO products (
              id, business_id, category_id, supplier_id, name, brand, sku, barcode, unit, description,
              cost_minor, selling_price_minor, wholesale_price_minor, tax_rate_bps, reorder_level,
              track_batches, has_variations, is_active, created_at, updated_at
            )
            VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, '', ?, ?, ?, 0, ?, 0, 0, 1, ?, ?)
          `).run(
            productId,
            businessId,
            categoryId,
            name,
            brand,
            sku,
            barcode,
            unit,
            costMinor,
            sellingPriceMinor,
            wholesalePriceMinor,
            reorderLevel,
            now,
            now
          );

          if (barcode) {
            insertBarcodeStmt.run(newId('pbc'), businessId, productId, barcode, now);
          }

          if (openingQuantity > 0 && targetBranchId) {
            db.prepare(`
              INSERT INTO branch_inventory (id, business_id, branch_id, product_id, variant_id, variant_key, quantity, updated_at)
              VALUES (?, ?, ?, ?, NULL, '', ?, ?)
            `).run(newId('inv'), businessId, targetBranchId, productId, openingQuantity, now);

            db.prepare(`
              INSERT INTO stock_movements (
                id, business_id, branch_id, product_id, variant_id, batch_id,
                movement_type, quantity_delta, balance_after, unit_cost_minor,
                reference_code, reason, actor_user_id, created_at
              )
              VALUES (?, ?, ?, ?, NULL, NULL, 'opening_stock', ?, ?, ?, ?, 'CSV catalog import', ?, ?)
            `).run(
              newId('mov'),
              businessId,
              targetBranchId,
              productId,
              openingQuantity,
              openingQuantity,
              costMinor,
              sku,
              req.authUser!.id,
              now
            );
          }

          importedCount += 1;
        }

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'inventory.csv_imported',
          entityType: 'product',
          metadata: { importedCount, skippedCount: skippedSkus.length },
        });

        db.exec('COMMIT;');
        res.status(201).json({ importedCount, skippedSkus });
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }
    }
  );

  router.post(
    '/:businessId/inventory/stock/adjust',
    requireBusinessPermission('manage_stock'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;

      const productId = typeof body?.productId === 'string' ? body.productId.trim() : '';
      const variantId =
        typeof body?.variantId === 'string' && body.variantId.trim() ? body.variantId.trim() : null;
      const branchId = typeof body?.branchId === 'string' ? body.branchId.trim() : '';
      const movementType = typeof body?.movementType === 'string' ? body.movementType.trim() : '';
      const quantity = parseNonNegInt(body?.quantity, 0);
      const unitCostMinor = parseNonNegInt(body?.unitCostMinor, 0);
      const supplierId =
        typeof body?.supplierId === 'string' && body.supplierId.trim() ? body.supplierId.trim() : null;
      const batchNumber = typeof body?.batchNumber === 'string' ? body.batchNumber.trim() : '';
      const expiryDate = typeof body?.expiryDate === 'string' ? body.expiryDate.trim() : null;
      const referenceCode = typeof body?.referenceCode === 'string' ? body.referenceCode.trim() : '';
      const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';

      if (!productId || !branchId || !VALID_MOVEMENT_TYPES.has(movementType) || !quantity || quantity <= 0) {
        res.status(400).json({ error: 'Valid product, branch, movement type, and positive quantity are required.' });
        return;
      }
      if (unitCostMinor === null) {
        res.status(400).json({ error: 'Unit cost must be a valid non-negative integer.' });
        return;
      }

      const product = db
        .prepare('SELECT id, name, cost_minor FROM products WHERE id = ? AND business_id = ? AND is_active = 1')
        .get(productId, businessId) as { id: string; name: string; cost_minor: number } | undefined;
      if (!product) {
        res.status(404).json({ error: 'Product not found in this business.' });
        return;
      }

      const branch = db
        .prepare('SELECT id, branch_name FROM branches WHERE id = ? AND business_id = ?')
        .get(branchId, businessId) as { id: string; branch_name: string } | undefined;
      if (!branch) {
        res.status(400).json({ error: 'Branch does not belong to this business.' });
        return;
      }

      if (variantId) {
        const variant = db
          .prepare('SELECT id FROM product_variants WHERE id = ? AND product_id = ? AND business_id = ?')
          .get(variantId, productId, businessId);
        if (!variant) {
          res.status(400).json({ error: 'Variant does not belong to this product.' });
          return;
        }
      }

      if (supplierId) {
        const sup = db
          .prepare('SELECT id FROM suppliers WHERE id = ? AND business_id = ?')
          .get(supplierId, businessId);
        if (!sup) {
          res.status(400).json({ error: 'Supplier does not belong to this business.' });
          return;
        }
      }

      const isInbound =
        movementType === 'opening_stock' ||
        movementType === 'purchase_receipt' ||
        movementType === 'adjustment_in' ||
        movementType === 'return_restock';
      const delta = isInbound ? quantity : -quantity;
      const variantKey = variantId ?? '';
      const now = new Date().toISOString();

      db.exec('BEGIN IMMEDIATE;');
      try {
        const currentInv = db
          .prepare(`
            SELECT id, quantity FROM branch_inventory
            WHERE business_id = ? AND branch_id = ? AND product_id = ? AND variant_key = ?
          `)
          .get(businessId, branchId, productId, variantKey) as { id: string; quantity: number } | undefined;

        const currentQty = currentInv?.quantity ?? 0;
        const nextQty = currentQty + delta;

        if (nextQty < 0) {
          db.exec('ROLLBACK;');
          res.status(409).json({
            error: `Insufficient stock in ${branch.branch_name} (available: ${currentQty}, requested deduction: ${quantity}).`,
          });
          return;
        }

        if (currentInv) {
          db.prepare('UPDATE branch_inventory SET quantity = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
            nextQty,
            now,
            currentInv.id,
            businessId
          );
        } else {
          db.prepare(`
            INSERT INTO branch_inventory (id, business_id, branch_id, product_id, variant_id, variant_key, quantity, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).run(newId('inv'), businessId, branchId, productId, variantId, variantKey, nextQty, now);
        }

        let batchId: string | null = null;
        if (isInbound && (batchNumber || expiryDate)) {
          batchId = newId('bat');
          db.prepare(`
            INSERT INTO inventory_batches (
              id, business_id, branch_id, product_id, variant_id, supplier_id,
              batch_number, expiry_date, quantity, unit_cost_minor, received_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            batchId,
            businessId,
            branchId,
            productId,
            variantId,
            supplierId,
            batchNumber || `BATCH-${Date.now()}`,
            expiryDate || null,
            quantity,
            unitCostMinor || product.cost_minor,
            now
          );
        }

        const movementId = newId('mov');
        db.prepare(`
          INSERT INTO stock_movements (
            id, business_id, branch_id, product_id, variant_id, batch_id,
            movement_type, quantity_delta, balance_after, unit_cost_minor,
            reference_code, reason, actor_user_id, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          movementId,
          businessId,
          branchId,
          productId,
          variantId,
          batchId,
          movementType,
          delta,
          nextQty,
          unitCostMinor || product.cost_minor,
          referenceCode,
          reason || movementType,
          req.authUser!.id,
          now
        );

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'inventory.stock_adjusted',
          entityType: 'stock_movement',
          entityId: movementId,
          metadata: { productName: product.name, branchName: branch.branch_name, delta, nextQty },
        });

        db.exec('COMMIT;');
        res.status(201).json({ movementId, balanceAfter: nextQty });
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }
    }
  );

  router.post(
    '/:businessId/inventory/stock/transfer',
    requireBusinessPermission('manage_stock'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;

      const productId = typeof body?.productId === 'string' ? body.productId.trim() : '';
      const variantId =
        typeof body?.variantId === 'string' && body.variantId.trim() ? body.variantId.trim() : null;
      const fromBranchId = typeof body?.fromBranchId === 'string' ? body.fromBranchId.trim() : '';
      const toBranchId = typeof body?.toBranchId === 'string' ? body.toBranchId.trim() : '';
      const quantity = parseNonNegInt(body?.quantity, 0);
      const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';

      if (!productId || !fromBranchId || !toBranchId || !quantity || quantity <= 0) {
        res.status(400).json({ error: 'Product, source branch, destination branch, and positive quantity are required.' });
        return;
      }
      if (fromBranchId === toBranchId) {
        res.status(400).json({ error: 'Source and destination branches must be different.' });
        return;
      }

      const product = db
        .prepare('SELECT id, name, cost_minor FROM products WHERE id = ? AND business_id = ? AND is_active = 1')
        .get(productId, businessId) as { id: string; name: string; cost_minor: number } | undefined;
      if (!product) {
        res.status(404).json({ error: 'Product not found in this business.' });
        return;
      }

      const fromBranch = db
        .prepare('SELECT id, branch_name FROM branches WHERE id = ? AND business_id = ?')
        .get(fromBranchId, businessId) as { id: string; branch_name: string } | undefined;
      const toBranch = db
        .prepare('SELECT id, branch_name FROM branches WHERE id = ? AND business_id = ?')
        .get(toBranchId, businessId) as { id: string; branch_name: string } | undefined;

      if (!fromBranch || !toBranch) {
        res.status(400).json({ error: 'Both branches must belong to this business.' });
        return;
      }

      const variantKey = variantId ?? '';
      const now = new Date().toISOString();
      const transferRef = `TRF-${Date.now()}`;

      db.exec('BEGIN IMMEDIATE;');
      try {
        const sourceInv = db
          .prepare(`
            SELECT id, quantity FROM branch_inventory
            WHERE business_id = ? AND branch_id = ? AND product_id = ? AND variant_key = ?
          `)
          .get(businessId, fromBranchId, productId, variantKey) as { id: string; quantity: number } | undefined;

        const sourceQty = sourceInv?.quantity ?? 0;
        if (!sourceInv || sourceQty < quantity) {
          db.exec('ROLLBACK;');
          res.status(409).json({
            error: `Insufficient stock in ${fromBranch.branch_name} (available: ${sourceQty}, requested transfer: ${quantity}).`,
          });
          return;
        }

        const nextSourceQty = sourceQty - quantity;
        db.prepare('UPDATE branch_inventory SET quantity = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
          nextSourceQty,
          now,
          sourceInv.id,
          businessId
        );

        const destInv = db
          .prepare(`
            SELECT id, quantity FROM branch_inventory
            WHERE business_id = ? AND branch_id = ? AND product_id = ? AND variant_key = ?
          `)
          .get(businessId, toBranchId, productId, variantKey) as { id: string; quantity: number } | undefined;

        const nextDestQty = (destInv?.quantity ?? 0) + quantity;
        if (destInv) {
          db.prepare('UPDATE branch_inventory SET quantity = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
            nextDestQty,
            now,
            destInv.id,
            businessId
          );
        } else {
          db.prepare(`
            INSERT INTO branch_inventory (id, business_id, branch_id, product_id, variant_id, variant_key, quantity, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).run(newId('inv'), businessId, toBranchId, productId, variantId, variantKey, nextDestQty, now);
        }

        const insertMovement = db.prepare(`
          INSERT INTO stock_movements (
            id, business_id, branch_id, product_id, variant_id, batch_id,
            movement_type, quantity_delta, balance_after, unit_cost_minor,
            reference_code, reason, actor_user_id, created_at
          )
          VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        insertMovement.run(
          newId('mov'),
          businessId,
          fromBranchId,
          productId,
          variantId,
          'transfer_out',
          -quantity,
          nextSourceQty,
          product.cost_minor,
          transferRef,
          reason || `Transfer to ${toBranch.branch_name}`,
          req.authUser!.id,
          now
        );

        insertMovement.run(
          newId('mov'),
          businessId,
          toBranchId,
          productId,
          variantId,
          'transfer_in',
          quantity,
          nextDestQty,
          product.cost_minor,
          transferRef,
          reason || `Transfer from ${fromBranch.branch_name}`,
          req.authUser!.id,
          now
        );

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'inventory.stock_transferred',
          entityType: 'stock_movement',
          metadata: {
            productName: product.name,
            fromBranch: fromBranch.branch_name,
            toBranch: toBranch.branch_name,
            quantity,
            transferRef,
          },
        });

        db.exec('COMMIT;');
        res.status(201).json({
          transferRef,
          fromBalanceAfter: nextSourceQty,
          toBalanceAfter: nextDestQty,
        });
      } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
      }
    }
  );

  router.get(
    '/:businessId/inventory/batches',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const rows = db
        .prepare(`
          SELECT
            b.id,
            b.branch_id,
            br.branch_name,
            b.product_id,
            p.name AS product_name,
            p.sku AS product_sku,
            b.batch_number,
            b.expiry_date,
            b.quantity,
            b.unit_cost_minor,
            b.received_at,
            s.name AS supplier_name
          FROM inventory_batches b
          JOIN products p ON p.id = b.product_id
          JOIN branches br ON br.id = b.branch_id
          LEFT JOIN suppliers s ON s.id = b.supplier_id
          WHERE b.business_id = ?
          ORDER BY CASE WHEN b.expiry_date IS NULL THEN 1 ELSE 0 END, b.expiry_date ASC, b.received_at DESC
          LIMIT 200
        `)
        .all(businessId) as Array<{
        id: string;
        branch_id: string;
        branch_name: string;
        product_id: string;
        product_name: string;
        product_sku: string;
        batch_number: string;
        expiry_date: string | null;
        quantity: number;
        unit_cost_minor: number;
        received_at: string;
        supplier_name: string | null;
      }>;

      res.json({
        batches: rows.map((r) => ({
          id: r.id,
          branchId: r.branch_id,
          branchName: r.branch_name,
          productId: r.product_id,
          productName: r.product_name,
          productSku: r.product_sku,
          batchNumber: r.batch_number,
          expiryDate: r.expiry_date,
          quantity: r.quantity,
          unitCostMinor: r.unit_cost_minor,
          receivedAt: r.received_at,
          supplierName: r.supplier_name ?? '',
        })),
      });
    }
  );

  router.get(
    '/:businessId/inventory/movements',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const rows = db
        .prepare(`
          SELECT
            m.id,
            m.branch_id,
            br.branch_name,
            m.product_id,
            p.name AS product_name,
            p.sku AS product_sku,
            m.movement_type,
            m.quantity_delta,
            m.balance_after,
            m.unit_cost_minor,
            m.reference_code,
            m.reason,
            m.created_at,
            u.full_name AS actor_name,
            u.email AS actor_email
          FROM stock_movements m
          JOIN products p ON p.id = m.product_id
          JOIN branches br ON br.id = m.branch_id
          LEFT JOIN users u ON u.id = m.actor_user_id
          WHERE m.business_id = ?
          ORDER BY m.created_at DESC
          LIMIT 200
        `)
        .all(businessId) as Array<{
        id: string;
        branch_id: string;
        branch_name: string;
        product_id: string;
        product_name: string;
        product_sku: string;
        movement_type: string;
        quantity_delta: number;
        balance_after: number;
        unit_cost_minor: number;
        reference_code: string;
        reason: string;
        created_at: string;
        actor_name: string | null;
        actor_email: string | null;
      }>;

      res.json({
        movements: rows.map((r) => ({
          id: r.id,
          branchId: r.branch_id,
          branchName: r.branch_name,
          productId: r.product_id,
          productName: r.product_name,
          productSku: r.product_sku,
          movementType: r.movement_type,
          quantityDelta: r.quantity_delta,
          balanceAfter: r.balance_after,
          unitCostMinor: r.unit_cost_minor,
          referenceCode: r.reference_code,
          reason: r.reason,
          actorName: r.actor_name ?? 'System',
          actorEmail: r.actor_email ?? '',
          createdAt: r.created_at,
        })),
      });
    }
  );

  router.get(
    '/:businessId/inventory/barcodes/lookup',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const rawCode = typeof req.query.code === 'string' ? normalizeBarcode(req.query.code) : '';
      if (!rawCode) {
        res.status(400).json({ error: 'Query parameter "code" is required.' });
        return;
      }

      const extraMatch = db
        .prepare(`
          SELECT pb.product_id, pb.variant_id, pb.barcode, pb.format
          FROM product_barcodes pb
          JOIN products p ON p.id = pb.product_id
          WHERE pb.business_id = ? AND LOWER(pb.barcode) = LOWER(?) AND p.is_active = 1
          LIMIT 1
        `)
        .get(businessId, rawCode) as
        | { product_id: string; variant_id: string | null; barcode: string; format: string }
        | undefined;

      if (extraMatch) {
        res.json({
          found: true,
          productId: extraMatch.product_id,
          variantId: extraMatch.variant_id,
          matchedBarcode: extraMatch.barcode,
          format: extraMatch.format,
        });
        return;
      }

      const variantMatch = db
        .prepare(`
          SELECT pv.id AS variant_id, pv.product_id, pv.barcode
          FROM product_variants pv
          JOIN products p ON p.id = pv.product_id
          WHERE pv.business_id = ? AND pv.is_active = 1 AND p.is_active = 1
            AND (LOWER(pv.barcode) = LOWER(?) OR LOWER(pv.sku) = LOWER(?))
          LIMIT 1
        `)
        .get(businessId, rawCode, rawCode) as
        | { variant_id: string; product_id: string; barcode: string }
        | undefined;

      if (variantMatch) {
        res.json({
          found: true,
          productId: variantMatch.product_id,
          variantId: variantMatch.variant_id,
          matchedBarcode: variantMatch.barcode || rawCode,
          format: 'AUTO',
        });
        return;
      }

      const prodMatch = db
        .prepare(`
          SELECT id AS product_id, barcode
          FROM products
          WHERE business_id = ? AND is_active = 1
            AND (LOWER(barcode) = LOWER(?) OR LOWER(sku) = LOWER(?))
          LIMIT 1
        `)
        .get(businessId, rawCode, rawCode) as
        | { product_id: string; barcode: string }
        | undefined;

      if (prodMatch) {
        res.json({
          found: true,
          productId: prodMatch.product_id,
          variantId: null,
          matchedBarcode: prodMatch.barcode || rawCode,
          format: 'AUTO',
        });
        return;
      }

      res.json({ found: false, productId: null, variantId: null });
    }
  );

  router.post(
    '/:businessId/inventory/products/:productId/barcodes',
    requireBusinessPermission('edit_records'),
    (req, res) => {
      const { businessId, productId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;

      const barcode = typeof body?.barcode === 'string' ? normalizeBarcode(body.barcode) : '';
      const variantId =
        typeof body?.variantId === 'string' && body.variantId.trim() ? body.variantId.trim() : null;
      const format =
        typeof body?.format === 'string' && VALID_BARCODE_FORMATS.has(body.format)
          ? body.format
          : 'CODE128';
      const label = typeof body?.label === 'string' ? body.label.trim().slice(0, 80) : '';

      if (!isValidBarcodeValue(barcode)) {
        res.status(400).json({ error: 'Barcode must be 2–128 printable ASCII characters with no control characters.' });
        return;
      }

      const product = db
        .prepare('SELECT id, name, barcode FROM products WHERE id = ? AND business_id = ? AND is_active = 1')
        .get(productId, businessId) as { id: string; name: string; barcode: string } | undefined;
      if (!product) {
        res.status(404).json({ error: 'Product not found in this business.' });
        return;
      }

      let variantRow: { id: string; variant_name: string; barcode: string } | undefined;
      if (variantId) {
        variantRow = db
          .prepare('SELECT id, variant_name, barcode FROM product_variants WHERE id = ? AND product_id = ? AND business_id = ? AND is_active = 1')
          .get(variantId, productId, businessId) as typeof variantRow;
        if (!variantRow) {
          res.status(404).json({ error: 'Product variation not found.' });
          return;
        }
      }

      const dup = findDuplicateBarcode(db, businessId, barcode);
      if (dup) {
        res.status(409).json({
          error: `Barcode "${barcode}" is already registered to "${dup.productName}" in this business.`,
        });
        return;
      }

      const now = new Date().toISOString();
      const barcodeId = newId('pbc');
      const shouldBePrimary = variantRow ? !variantRow.barcode : !product.barcode;

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          INSERT INTO product_barcodes (
            id, business_id, product_id, variant_id, barcode, format, is_primary, label, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          barcodeId,
          businessId,
          productId,
          variantId,
          barcode,
          format,
          shouldBePrimary ? 1 : 0,
          label || (variantRow ? variantRow.variant_name : shouldBePrimary ? 'Primary barcode' : 'Additional barcode'),
          now
        );

        if (variantRow && !variantRow.barcode) {
          db.prepare('UPDATE product_variants SET barcode = ? WHERE id = ? AND business_id = ?').run(
            barcode,
            variantRow.id,
            businessId
          );
        } else if (!variantRow && !product.barcode) {
          db.prepare('UPDATE products SET barcode = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
            barcode,
            now,
            productId,
            businessId
          );
        }

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'inventory.barcode_assigned',
          entityType: 'product',
          entityId: productId,
          metadata: { barcode, format, variantId, isPrimary: shouldBePrimary },
        });

        db.exec('COMMIT;');
        res.status(201).json({
          barcodeRecord: {
            id: barcodeId,
            productId,
            variantId,
            barcode,
            format,
            isPrimary: shouldBePrimary,
            label: label || (variantRow ? variantRow.variant_name : 'Additional barcode'),
            createdAt: now,
          },
        });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    }
  );

  router.delete(
    '/:businessId/inventory/products/:productId/barcodes/:barcodeId',
    requireBusinessPermission('edit_records'),
    (req, res) => {
      const { businessId, productId, barcodeId } = req.params;
      const existing = db
        .prepare('SELECT id, barcode, variant_id, is_primary FROM product_barcodes WHERE id = ? AND product_id = ? AND business_id = ?')
        .get(barcodeId, productId, businessId) as
        | { id: string; barcode: string; variant_id: string | null; is_primary: number }
        | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Barcode association not found.' });
        return;
      }

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare('DELETE FROM product_barcodes WHERE id = ? AND business_id = ?').run(
          barcodeId,
          businessId
        );

        if (existing.is_primary === 1) {
          if (existing.variant_id) {
            db.prepare('UPDATE product_variants SET barcode = ? WHERE id = ? AND business_id = ?').run(
              '',
              existing.variant_id,
              businessId
            );
          } else {
            db.prepare('UPDATE products SET barcode = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
              '',
              new Date().toISOString(),
              productId,
              businessId
            );
          }
        }

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'inventory.barcode_removed',
          entityType: 'product',
          entityId: productId,
          metadata: { barcode: existing.barcode },
        });
        db.exec('COMMIT;');
        res.json({ ok: true });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    }
  );

  router.post(
    '/:businessId/inventory/barcodes/import',
    requireBusinessPermission('edit_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const rows = Array.isArray(body?.rows) ? body.rows : [];

      if (rows.length === 0 || rows.length > 500) {
        res.status(400).json({ error: 'Provide between 1 and 500 barcode rows to import.' });
        return;
      }

      const now = new Date().toISOString();
      let importedCount = 0;
      const skippedDuplicates: string[] = [];
      const notFoundSkus: string[] = [];
      const invalidRows: string[] = [];

      db.exec('BEGIN IMMEDIATE;');
      try {
        for (const item of rows) {
          if (!item || typeof item !== 'object') continue;
          const r = item as Record<string, unknown>;
          const sku = typeof r.sku === 'string' ? normalizeSku(r.sku) : '';
          const variantSku = typeof r.variantSku === 'string' ? normalizeSku(r.variantSku) : '';
          const barcode = typeof r.barcode === 'string' ? normalizeBarcode(r.barcode) : '';
          const format =
            typeof r.format === 'string' && VALID_BARCODE_FORMATS.has(r.format)
              ? r.format
              : 'CODE128';
          const label = typeof r.label === 'string' ? r.label.trim().slice(0, 80) : '';

          if (!sku || !isValidBarcodeValue(barcode)) {
            invalidRows.push(sku || barcode || 'unknown');
            continue;
          }

          const dup = findDuplicateBarcode(db, businessId, barcode);
          if (dup) {
            skippedDuplicates.push(barcode);
            continue;
          }

          let productId: string | null = null;
          let variantId: string | null = null;
          let hasPrimary = false;

          if (variantSku) {
            const vRow = db
              .prepare(`
                SELECT pv.id AS variant_id, pv.product_id, pv.barcode
                FROM product_variants pv
                JOIN products p ON p.id = pv.product_id
                WHERE pv.business_id = ? AND pv.sku = ? AND pv.is_active = 1 AND p.is_active = 1
                LIMIT 1
              `)
              .get(businessId, variantSku) as
              | { variant_id: string; product_id: string; barcode: string }
              | undefined;
            if (!vRow) {
              notFoundSkus.push(variantSku);
              continue;
            }
            productId = vRow.product_id;
            variantId = vRow.variant_id;
            hasPrimary = Boolean(vRow.barcode);
          } else {
            const pRow = db
              .prepare('SELECT id, barcode FROM products WHERE business_id = ? AND sku = ? AND is_active = 1 LIMIT 1')
              .get(businessId, sku) as { id: string; barcode: string } | undefined;
            if (!pRow) {
              notFoundSkus.push(sku);
              continue;
            }
            productId = pRow.id;
            hasPrimary = Boolean(pRow.barcode);
          }

          db.prepare(`
            INSERT INTO product_barcodes (
              id, business_id, product_id, variant_id, barcode, format, is_primary, label, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            newId('pbc'),
            businessId,
            productId,
            variantId,
            barcode,
            format,
            hasPrimary ? 0 : 1,
            label || 'Imported barcode',
            now
          );

          if (!hasPrimary) {
            if (variantId) {
              db.prepare('UPDATE product_variants SET barcode = ? WHERE id = ? AND business_id = ?').run(
                barcode,
                variantId,
                businessId
              );
            } else {
              db.prepare('UPDATE products SET barcode = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
                barcode,
                now,
                productId,
                businessId
              );
            }
          }

          importedCount += 1;
        }

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'inventory.barcodes_imported',
          entityType: 'product',
          metadata: {
            importedCount,
            skippedDuplicates: skippedDuplicates.length,
            notFoundSkus: notFoundSkus.length,
          },
        });

        db.exec('COMMIT;');
        res.status(201).json({
          importedCount,
          skippedDuplicates,
          notFoundSkus,
          invalidRows,
        });
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }
    }
  );

  return router;
}
