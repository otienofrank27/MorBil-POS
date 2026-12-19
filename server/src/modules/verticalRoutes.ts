import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { createAuthMiddleware } from '../middleware/authMiddleware.ts';
import { recordAuditLog } from '../services/auditService.ts';
import { newId } from '../services/security.ts';

function parseNonNegInt(value: unknown, fallback = 0): number | null {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  if (!Number.isInteger(num) || num < 0) return null;
  return num;
}

function parsePosInt(value: unknown): number | null {
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

function genRef(prefix: string): string {
  const ymd = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${ymd}-${rand}`;
}

export function createVerticalRouter(db: DatabaseSync): Router {
  const router = Router();
  const { requireAuth, requireBusinessPermission } = createAuthMiddleware(db);

  router.use(requireAuth);

  router.get(
    '/:businessId/vertical/restaurant/overview',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const branchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';

      const tableRows = (branchId
        ? db
            .prepare(`
              SELECT rt.*, b.branch_name
              FROM restaurant_tables rt
              JOIN branches b ON b.id = rt.branch_id
              WHERE rt.business_id = ? AND rt.branch_id = ?
              ORDER BY rt.area ASC, rt.table_number ASC
            `)
            .all(businessId, branchId)
        : db
            .prepare(`
              SELECT rt.*, b.branch_name
              FROM restaurant_tables rt
              JOIN branches b ON b.id = rt.branch_id
              WHERE rt.business_id = ?
              ORDER BY b.is_primary DESC, rt.area ASC, rt.table_number ASC
            `)
            .all(businessId)) as Array<{
        id: string;
        branch_id: string;
        branch_name: string;
        table_number: string;
        area: string;
        capacity: number;
        status: 'available' | 'occupied' | 'reserved';
        assigned_waiter_user_id: string | null;
        assigned_waiter_name: string;
        created_at: string;
      }>;

      const reservationRows = db
        .prepare(`
          SELECT rr.*, b.branch_name, rt.table_number
          FROM restaurant_reservations rr
          JOIN branches b ON b.id = rr.branch_id
          LEFT JOIN restaurant_tables rt ON rt.id = rr.table_id
          WHERE rr.business_id = ?
          ORDER BY rr.reserved_for DESC
          LIMIT 50
        `)
        .all(businessId) as Array<{
        id: string;
        branch_id: string;
        branch_name: string;
        table_id: string | null;
        table_number: string | null;
        guest_name: string;
        guest_phone: string;
        party_size: number;
        reserved_for: string;
        status: 'confirmed' | 'seated' | 'cancelled' | 'completed';
        notes: string;
        created_at: string;
      }>;

      const orderRows = db
        .prepare(`
          SELECT ko.*, b.branch_name, rt.table_number
          FROM kitchen_orders ko
          JOIN branches b ON b.id = ko.branch_id
          LEFT JOIN restaurant_tables rt ON rt.id = ko.table_id
          WHERE ko.business_id = ?
          ORDER BY CASE WHEN ko.status IN ('queued', 'preparing', 'ready', 'served') THEN 0 ELSE 1 END, ko.created_at DESC
          LIMIT 60
        `)
        .all(businessId) as Array<{
        id: string;
        branch_id: string;
        branch_name: string;
        order_number: string;
        order_type: 'dine_in' | 'takeaway' | 'delivery';
        table_id: string | null;
        table_number: string | null;
        waiter_user_id: string | null;
        waiter_name: string;
        customer_name: string;
        customer_phone: string;
        delivery_address: string;
        items_json: string;
        subtotal_minor: number;
        service_charge_minor: number;
        total_minor: number;
        split_count: number;
        status: 'queued' | 'preparing' | 'ready' | 'served' | 'billed' | 'cancelled';
        notes: string;
        created_at: string;
        updated_at: string;
      }>;

      res.json({
        tables: tableRows.map((t) => ({
          id: t.id,
          branchId: t.branch_id,
          branchName: t.branch_name,
          tableNumber: t.table_number,
          area: t.area,
          capacity: t.capacity,
          status: t.status,
          assignedWaiterUserId: t.assigned_waiter_user_id,
          assignedWaiterName: t.assigned_waiter_name,
          createdAt: t.created_at,
        })),
        reservations: reservationRows.map((r) => ({
          id: r.id,
          branchId: r.branch_id,
          branchName: r.branch_name,
          tableId: r.table_id,
          tableNumber: r.table_number ?? 'Any Table',
          guestName: r.guest_name,
          guestPhone: r.guest_phone,
          partySize: r.party_size,
          reservedFor: r.reserved_for,
          status: r.status,
          notes: r.notes,
          createdAt: r.created_at,
        })),
        orders: orderRows.map((o) => {
          let items: unknown[] = [];
          try {
            items = JSON.parse(o.items_json) as unknown[];
          } catch {
            items = [];
          }
          return {
            id: o.id,
            branchId: o.branch_id,
            branchName: o.branch_name,
            orderNumber: o.order_number,
            orderType: o.order_type,
            tableId: o.table_id,
            tableNumber: o.table_number,
            waiterUserId: o.waiter_user_id,
            waiterName: o.waiter_name,
            customerName: o.customer_name,
            customerPhone: o.customer_phone,
            deliveryAddress: o.delivery_address,
            items,
            subtotalMinor: o.subtotal_minor,
            serviceChargeMinor: o.service_charge_minor,
            totalMinor: o.total_minor,
            splitCount: o.split_count,
            status: o.status,
            notes: o.notes,
            createdAt: o.created_at,
            updatedAt: o.updated_at,
          };
        }),
      });
    }
  );

  router.post(
    '/:businessId/vertical/restaurant/tables',
    requireBusinessPermission('edit_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const branchId = typeof body?.branchId === 'string' ? body.branchId.trim() : '';
      const tableNumber = typeof body?.tableNumber === 'string' ? body.tableNumber.trim() : '';
      const area = typeof body?.area === 'string' && body.area.trim() ? body.area.trim() : 'Main Dining';
      const capacity = parsePosInt(body?.capacity ?? 4);
      const assignedWaiterUserId =
        typeof body?.assignedWaiterUserId === 'string' && body.assignedWaiterUserId.trim()
          ? body.assignedWaiterUserId.trim()
          : null;

      if (!branchId || !tableNumber || !capacity) {
        res.status(400).json({ error: 'Branch, table number, and positive capacity are required.' });
        return;
      }

      const branch = db
        .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
        .get(branchId, businessId);
      if (!branch) {
        res.status(404).json({ error: 'Branch not found.' });
        return;
      }

      const dup = db
        .prepare('SELECT id FROM restaurant_tables WHERE branch_id = ? AND LOWER(table_number) = LOWER(?)')
        .get(branchId, tableNumber);
      if (dup) {
        res.status(409).json({ error: `Table ${tableNumber} already exists in this branch.` });
        return;
      }

      let waiterName = '';
      if (assignedWaiterUserId) {
        const waiter = db
          .prepare(`
            SELECT u.full_name FROM business_members bm
            JOIN users u ON u.id = bm.user_id
            WHERE bm.business_id = ? AND bm.user_id = ? AND bm.status = 'active'
          `)
          .get(businessId, assignedWaiterUserId) as { full_name: string } | undefined;
        if (!waiter) {
          res.status(400).json({ error: 'Assigned waiter is not an active business member.' });
          return;
        }
        waiterName = waiter.full_name;
      }

      const id = newId('tbl');
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO restaurant_tables (
          id, business_id, branch_id, table_number, area, capacity, status,
          assigned_waiter_user_id, assigned_waiter_name, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, 'available', ?, ?, ?)
      `).run(id, businessId, branchId, tableNumber, area, capacity, assignedWaiterUserId, waiterName, now);

      res.status(201).json({ tableId: id });
    }
  );

  router.patch(
    '/:businessId/vertical/restaurant/tables/:tableId',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId, tableId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const current = db
        .prepare('SELECT * FROM restaurant_tables WHERE id = ? AND business_id = ?')
        .get(tableId, businessId) as
        | { id: string; status: string; assigned_waiter_user_id: string | null; assigned_waiter_name: string }
        | undefined;
      if (!current) {
        res.status(404).json({ error: 'Restaurant table not found.' });
        return;
      }

      const nextStatus =
        typeof body?.status === 'string' &&
        ['available', 'occupied', 'reserved'].includes(body.status)
          ? body.status
          : current.status;

      let waiterId = current.assigned_waiter_user_id;
      let waiterName = current.assigned_waiter_name;
      if (body?.assignedWaiterUserId !== undefined) {
        if (body.assignedWaiterUserId === null || body.assignedWaiterUserId === '') {
          waiterId = null;
          waiterName = '';
        } else if (typeof body.assignedWaiterUserId === 'string') {
          const waiter = db
            .prepare(`
              SELECT u.full_name FROM business_members bm
              JOIN users u ON u.id = bm.user_id
              WHERE bm.business_id = ? AND bm.user_id = ? AND bm.status = 'active'
            `)
            .get(businessId, body.assignedWaiterUserId.trim()) as { full_name: string } | undefined;
          if (!waiter) {
            res.status(400).json({ error: 'Selected waiter is not an active staff member.' });
            return;
          }
          waiterId = body.assignedWaiterUserId.trim();
          waiterName = waiter.full_name;
        }
      }

      db.prepare(`
        UPDATE restaurant_tables
        SET status = ?, assigned_waiter_user_id = ?, assigned_waiter_name = ?
        WHERE id = ? AND business_id = ?
      `).run(nextStatus, waiterId, waiterName, tableId, businessId);

      res.json({ ok: true });
    }
  );

  router.post(
    '/:businessId/vertical/restaurant/reservations',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const branchId = typeof body?.branchId === 'string' ? body.branchId.trim() : '';
      const tableId =
        typeof body?.tableId === 'string' && body.tableId.trim() ? body.tableId.trim() : null;
      const guestName = typeof body?.guestName === 'string' ? body.guestName.trim() : '';
      const guestPhone = typeof body?.guestPhone === 'string' ? body.guestPhone.trim() : '';
      const partySize = parsePosInt(body?.partySize ?? 2);
      const reservedFor = typeof body?.reservedFor === 'string' ? body.reservedFor.trim() : '';
      const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';

      if (!branchId || guestName.length < 2 || !partySize || !reservedFor) {
        res.status(400).json({ error: 'Branch, guest name, party size, and reservation time are required.' });
        return;
      }

      const branchExists = db
        .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
        .get(branchId, businessId);
      if (!branchExists) {
        res.status(404).json({ error: 'Selected branch not found in this business.' });
        return;
      }

      if (tableId) {
        const table = db
          .prepare('SELECT id, branch_id FROM restaurant_tables WHERE id = ? AND business_id = ?')
          .get(tableId, businessId) as { id: string; branch_id: string } | undefined;
        if (!table || table.branch_id !== branchId) {
          res.status(404).json({ error: 'Selected table not found in selected branch.' });
          return;
        }
      }

      const id = newId('res');
      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          INSERT INTO restaurant_reservations (
            id, business_id, branch_id, table_id, guest_name, guest_phone,
            party_size, reserved_for, status, notes, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?)
        `).run(id, businessId, branchId, tableId, guestName, guestPhone, partySize, reservedFor, notes, now);

        if (tableId) {
          db.prepare(
            "UPDATE restaurant_tables SET status = 'reserved' WHERE id = ? AND business_id = ? AND status = 'available'"
          ).run(tableId, businessId);
        }
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      res.status(201).json({ reservationId: id });
    }
  );

  router.patch(
    '/:businessId/vertical/restaurant/reservations/:reservationId',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId, reservationId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const nextStatus =
        typeof body?.status === 'string' &&
        ['confirmed', 'seated', 'cancelled', 'completed'].includes(body.status)
          ? body.status
          : null;
      if (!nextStatus) {
        res.status(400).json({ error: 'Invalid reservation status.' });
        return;
      }

      const resRow = db
        .prepare('SELECT id, table_id FROM restaurant_reservations WHERE id = ? AND business_id = ?')
        .get(reservationId, businessId) as { id: string; table_id: string | null } | undefined;
      if (!resRow) {
        res.status(404).json({ error: 'Reservation not found.' });
        return;
      }

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare('UPDATE restaurant_reservations SET status = ? WHERE id = ? AND business_id = ?').run(
          nextStatus,
          reservationId,
          businessId
        );
        if (resRow.table_id) {
          if (nextStatus === 'seated') {
            db.prepare("UPDATE restaurant_tables SET status = 'occupied' WHERE id = ? AND business_id = ?").run(
              resRow.table_id,
              businessId
            );
          } else if (nextStatus === 'cancelled' || nextStatus === 'completed') {
            db.prepare("UPDATE restaurant_tables SET status = 'available' WHERE id = ? AND business_id = ?").run(
              resRow.table_id,
              businessId
            );
          }
        }
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      res.json({ ok: true });
    }
  );

  router.post(
    '/:businessId/vertical/restaurant/orders',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const branchId = typeof body?.branchId === 'string' ? body.branchId.trim() : '';
      const orderType =
        typeof body?.orderType === 'string' &&
        ['dine_in', 'takeaway', 'delivery'].includes(body.orderType)
          ? (body.orderType as 'dine_in' | 'takeaway' | 'delivery')
          : 'dine_in';
      const tableId =
        typeof body?.tableId === 'string' && body.tableId.trim() ? body.tableId.trim() : null;
      const customerName =
        typeof body?.customerName === 'string' && body.customerName.trim()
          ? body.customerName.trim()
          : 'Guest';
      const customerPhone = typeof body?.customerPhone === 'string' ? body.customerPhone.trim() : '';
      const deliveryAddress =
        typeof body?.deliveryAddress === 'string' ? body.deliveryAddress.trim() : '';
      const serviceChargeMinor = parseNonNegInt(body?.serviceChargeMinor, 0);
      const splitCount = parsePosInt(body?.splitCount ?? 1);
      const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';
      const rawItems = Array.isArray(body?.items) ? body.items : [];

      if (!branchId || rawItems.length === 0 || serviceChargeMinor === null || !splitCount) {
        res.status(400).json({ error: 'Branch, order items, and valid split/service values are required.' });
        return;
      }
      if (orderType === 'dine_in' && !tableId) {
        res.status(400).json({ error: 'Dine-in orders require a table selection.' });
        return;
      }
      if (orderType === 'delivery' && deliveryAddress.length < 3) {
        res.status(400).json({ error: 'Delivery address is required for delivery orders.' });
        return;
      }

      const orderBranch = db
        .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
        .get(branchId, businessId);
      if (!orderBranch) {
        res.status(404).json({ error: 'Selected branch not found in this business.' });
        return;
      }

      if (tableId) {
        const tbl = db
          .prepare('SELECT id, branch_id FROM restaurant_tables WHERE id = ? AND business_id = ?')
          .get(tableId, businessId) as { id: string; branch_id: string } | undefined;
        if (!tbl || tbl.branch_id !== branchId) {
          res.status(404).json({ error: 'Selected table not found in selected branch.' });
          return;
        }
      }

      const verifiedItems: Array<{
        productId: string | null;
        name: string;
        quantity: number;
        unitPriceMinor: number;
        lineTotalMinor: number;
        kitchenNote: string;
      }> = [];
      let subtotalMinor = 0;

      for (const entry of rawItems) {
        const rec = entry as Record<string, unknown>;
        const productId =
          typeof rec.productId === 'string' && rec.productId.trim() ? rec.productId.trim() : null;
        const quantity = parsePosInt(rec.quantity);
        const kitchenNote = typeof rec.kitchenNote === 'string' ? rec.kitchenNote.trim() : '';
        if (!quantity) {
          res.status(400).json({ error: 'Order line quantities must be positive integers.' });
          return;
        }

        let name = typeof rec.name === 'string' ? rec.name.trim() : '';
        let unitPriceMinor = parseNonNegInt(rec.unitPriceMinor, 0);

        if (productId) {
          const prod = db
            .prepare('SELECT name, selling_price_minor FROM products WHERE id = ? AND business_id = ? AND is_active = 1')
            .get(productId, businessId) as
            | { name: string; selling_price_minor: number }
            | undefined;
          if (!prod) {
            res.status(404).json({ error: `Menu item ${productId} not found.` });
            return;
          }
          name = prod.name;
          unitPriceMinor = prod.selling_price_minor;
        }

        if (!name || unitPriceMinor === null) {
          res.status(400).json({ error: 'Each menu item must have a valid name and price.' });
          return;
        }

        const lineTotalMinor = unitPriceMinor * quantity;
        subtotalMinor += lineTotalMinor;
        verifiedItems.push({
          productId,
          name,
          quantity,
          unitPriceMinor,
          lineTotalMinor,
          kitchenNote,
        });
      }

      const totalMinor = subtotalMinor + serviceChargeMinor;
      const orderId = newId('kds');
      const orderNumber = genRef('KOT');
      const now = new Date().toISOString();

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          INSERT INTO kitchen_orders (
            id, business_id, branch_id, order_number, order_type, table_id,
            waiter_user_id, waiter_name, customer_name, customer_phone, delivery_address,
            items_json, subtotal_minor, service_charge_minor, total_minor, split_count,
            status, notes, created_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?)
        `).run(
          orderId,
          businessId,
          branchId,
          orderNumber,
          orderType,
          tableId,
          req.authUser!.id,
          req.authUser!.fullName,
          customerName,
          customerPhone,
          deliveryAddress,
          JSON.stringify(verifiedItems),
          subtotalMinor,
          serviceChargeMinor,
          totalMinor,
          splitCount,
          notes,
          now,
          now
        );

        if (orderType === 'dine_in' && tableId) {
          db.prepare("UPDATE restaurant_tables SET status = 'occupied' WHERE id = ? AND business_id = ?").run(
            tableId,
            businessId
          );
        }

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'restaurant.order_created',
          entityType: 'kitchen_order',
          entityId: orderId,
          metadata: { orderNumber, orderType, totalMinor, splitCount },
        });

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      res.status(201).json({ orderId, orderNumber, totalMinor });
    }
  );

  router.patch(
    '/:businessId/vertical/restaurant/orders/:orderId',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId, orderId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;

      const order = db
        .prepare('SELECT * FROM kitchen_orders WHERE id = ? AND business_id = ?')
        .get(orderId, businessId) as
        | { id: string; table_id: string | null; status: string; split_count: number }
        | undefined;

      if (!order) {
        res.status(404).json({ error: 'Kitchen order not found.' });
        return;
      }

      const nextStatus =
        typeof body?.status === 'string' &&
        ['queued', 'preparing', 'ready', 'served', 'billed', 'cancelled'].includes(body.status)
          ? body.status
          : order.status;
      const nextSplitCount =
        body?.splitCount !== undefined ? parsePosInt(body.splitCount) : order.split_count;
      if (!nextSplitCount) {
        res.status(400).json({ error: 'Split count must be >= 1.' });
        return;
      }

      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          UPDATE kitchen_orders
          SET status = ?, split_count = ?, updated_at = ?
          WHERE id = ? AND business_id = ?
        `).run(nextStatus, nextSplitCount, now, orderId, businessId);

        if (order.table_id && (nextStatus === 'billed' || nextStatus === 'cancelled')) {
          const otherActive = db
            .prepare(`
              SELECT COUNT(*) AS count FROM kitchen_orders
              WHERE table_id = ? AND id != ? AND status IN ('queued', 'preparing', 'ready', 'served')
            `)
            .get(order.table_id, orderId) as { count: number };
          if (otherActive.count === 0) {
            db.prepare("UPDATE restaurant_tables SET status = 'available' WHERE id = ? AND business_id = ?").run(
              order.table_id,
              businessId
            );
          }
        }
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      res.json({ ok: true, status: nextStatus, splitCount: nextSplitCount });
    }
  );

  router.get(
    '/:businessId/vertical/hotel/overview',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;

      const rooms = db
        .prepare(`
          SELECT hr.*, b.branch_name
          FROM hotel_rooms hr
          JOIN branches b ON b.id = hr.branch_id
          WHERE hr.business_id = ?
          ORDER BY b.is_primary DESC, hr.room_number ASC
        `)
        .all(businessId) as Array<{
        id: string;
        branch_id: string;
        branch_name: string;
        room_number: string;
        room_type: string;
        floor_label: string;
        nightly_rate_minor: number;
        status: 'available' | 'reserved' | 'occupied' | 'maintenance';
        created_at: string;
      }>;

      const reservations = db
        .prepare(`
          SELECT res.*, b.branch_name, hr.room_number, hr.room_type
          FROM hotel_reservations res
          JOIN branches b ON b.id = res.branch_id
          JOIN hotel_rooms hr ON hr.id = res.room_id
          WHERE res.business_id = ?
          ORDER BY CASE WHEN res.status = 'checked_in' THEN 0 WHEN res.status = 'reserved' THEN 1 ELSE 2 END, res.check_in_date DESC
          LIMIT 80
        `)
        .all(businessId) as Array<{
        id: string;
        branch_id: string;
        branch_name: string;
        room_id: string;
        room_number: string;
        room_type: string;
        guest_name: string;
        guest_phone: string;
        guest_email: string;
        guest_id_number: string;
        check_in_date: string;
        check_out_date: string;
        nightly_rate_minor: number;
        status: 'reserved' | 'checked_in' | 'checked_out' | 'cancelled';
        notes: string;
        checked_in_at: string | null;
        checked_out_at: string | null;
        created_at: string;
      }>;

      const chargeStmt = db.prepare(`
        SELECT * FROM hotel_folio_charges
        WHERE reservation_id = ? AND business_id = ?
        ORDER BY created_at ASC
      `);

      res.json({
        rooms: rooms.map((r) => ({
          id: r.id,
          branchId: r.branch_id,
          branchName: r.branch_name,
          roomNumber: r.room_number,
          roomType: r.room_type,
          floorLabel: r.floor_label,
          nightlyRateMinor: r.nightly_rate_minor,
          status: r.status,
          createdAt: r.created_at,
        })),
        reservations: reservations.map((resv) => {
          const charges = (chargeStmt.all(resv.id, businessId) as Array<{
            id: string;
            description: string;
            charge_type: 'room_night' | 'restaurant' | 'minibar' | 'service' | 'payment';
            amount_minor: number;
            created_by_name: string;
            created_at: string;
          }>).map((c) => ({
            id: c.id,
            description: c.description,
            chargeType: c.charge_type,
            amountMinor: c.amount_minor,
            createdByName: c.created_by_name,
            createdAt: c.created_at,
          }));

          const totalChargesMinor = charges
            .filter((c) => c.chargeType !== 'payment')
            .reduce((s, c) => s + c.amountMinor, 0);
          const totalPaymentsMinor = charges
            .filter((c) => c.chargeType === 'payment')
            .reduce((s, c) => s + Math.abs(c.amountMinor), 0);

          return {
            id: resv.id,
            branchId: resv.branch_id,
            branchName: resv.branch_name,
            roomId: resv.room_id,
            roomNumber: resv.room_number,
            roomType: resv.room_type,
            guestName: resv.guest_name,
            guestPhone: resv.guest_phone,
            guestEmail: resv.guest_email,
            guestIdNumber: resv.guest_id_number,
            checkInDate: resv.check_in_date,
            checkOutDate: resv.check_out_date,
            nightlyRateMinor: resv.nightly_rate_minor,
            status: resv.status,
            notes: resv.notes,
            checkedInAt: resv.checked_in_at,
            checkedOutAt: resv.checked_out_at,
            createdAt: resv.created_at,
            charges,
            totalChargesMinor,
            totalPaymentsMinor,
            balanceDueMinor: Math.max(0, totalChargesMinor - totalPaymentsMinor),
          };
        }),
      });
    }
  );

  router.post(
    '/:businessId/vertical/hotel/rooms',
    requireBusinessPermission('edit_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const branchId = typeof body?.branchId === 'string' ? body.branchId.trim() : '';
      const roomNumber = typeof body?.roomNumber === 'string' ? body.roomNumber.trim() : '';
      const roomType =
        typeof body?.roomType === 'string' && body.roomType.trim() ? body.roomType.trim() : 'Standard';
      const floorLabel =
        typeof body?.floorLabel === 'string' && body.floorLabel.trim()
          ? body.floorLabel.trim()
          : '1st Floor';
      const nightlyRateMinor = parseNonNegInt(body?.nightlyRateMinor, 0);

      if (!branchId || !roomNumber || nightlyRateMinor === null) {
        res.status(400).json({ error: 'Branch, room number, and valid nightly rate are required.' });
        return;
      }

      const branchExists = db
        .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
        .get(branchId, businessId);
      if (!branchExists) {
        res.status(404).json({ error: 'Selected branch not found in this business.' });
        return;
      }

      const dup = db
        .prepare('SELECT id FROM hotel_rooms WHERE business_id = ? AND branch_id = ? AND LOWER(room_number) = LOWER(?)')
        .get(businessId, branchId, roomNumber);
      if (dup) {
        res.status(409).json({ error: `Room ${roomNumber} already exists in this branch.` });
        return;
      }

      const id = newId('rom');
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO hotel_rooms (
          id, business_id, branch_id, room_number, room_type, floor_label, nightly_rate_minor, status, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, 'available', ?)
      `).run(id, businessId, branchId, roomNumber, roomType, floorLabel, nightlyRateMinor, now);

      res.status(201).json({ roomId: id });
    }
  );

  router.patch(
    '/:businessId/vertical/hotel/rooms/:roomId',
    requireBusinessPermission('edit_records'),
    (req, res) => {
      const { businessId, roomId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const room = db
        .prepare('SELECT * FROM hotel_rooms WHERE id = ? AND business_id = ?')
        .get(roomId, businessId) as { id: string; status: string } | undefined;
      if (!room) {
        res.status(404).json({ error: 'Room not found.' });
        return;
      }
      const nextStatus =
        typeof body?.status === 'string' &&
        ['available', 'reserved', 'occupied', 'maintenance'].includes(body.status)
          ? body.status
          : room.status;
      db.prepare('UPDATE hotel_rooms SET status = ? WHERE id = ? AND business_id = ?').run(
        nextStatus,
        roomId,
        businessId
      );
      res.json({ ok: true });
    }
  );

  router.post(
    '/:businessId/vertical/hotel/reservations',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const branchId = typeof body?.branchId === 'string' ? body.branchId.trim() : '';
      const roomId = typeof body?.roomId === 'string' ? body.roomId.trim() : '';
      const guestName = typeof body?.guestName === 'string' ? body.guestName.trim() : '';
      const guestPhone = typeof body?.guestPhone === 'string' ? body.guestPhone.trim() : '';
      const guestEmail = typeof body?.guestEmail === 'string' ? body.guestEmail.trim() : '';
      const guestIdNumber = typeof body?.guestIdNumber === 'string' ? body.guestIdNumber.trim() : '';
      const checkInDate = typeof body?.checkInDate === 'string' ? body.checkInDate.trim() : '';
      const checkOutDate = typeof body?.checkOutDate === 'string' ? body.checkOutDate.trim() : '';
      const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';

      if (!branchId || !roomId || guestName.length < 2 || !checkInDate || !checkOutDate) {
        res.status(400).json({ error: 'Room, guest name, check-in date, and check-out date are required.' });
        return;
      }
      if (checkOutDate <= checkInDate) {
        res.status(400).json({ error: 'Check-out date must be after check-in date.' });
        return;
      }

      const room = db
        .prepare('SELECT id, branch_id, nightly_rate_minor, status FROM hotel_rooms WHERE id = ? AND business_id = ?')
        .get(roomId, businessId) as
        | { id: string; branch_id: string; nightly_rate_minor: number; status: string }
        | undefined;
      if (!room || room.branch_id !== branchId) {
        res.status(404).json({ error: 'Hotel room not found in selected branch.' });
        return;
      }
      if (room.status === 'maintenance') {
        res.status(409).json({ error: 'Selected room is under maintenance.' });
        return;
      }

      const id = newId('hrv');
      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          INSERT INTO hotel_reservations (
            id, business_id, branch_id, room_id, guest_name, guest_phone, guest_email,
            guest_id_number, check_in_date, check_out_date, nightly_rate_minor,
            status, notes, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'reserved', ?, ?)
        `).run(
          id,
          businessId,
          branchId,
          roomId,
          guestName,
          guestPhone,
          guestEmail,
          guestIdNumber,
          checkInDate,
          checkOutDate,
          room.nightly_rate_minor,
          notes,
          now
        );

        if (room.status === 'available') {
          db.prepare("UPDATE hotel_rooms SET status = 'reserved' WHERE id = ? AND business_id = ?").run(
            roomId,
            businessId
          );
        }
        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      res.status(201).json({ reservationId: id });
    }
  );

  router.post(
    '/:businessId/vertical/hotel/reservations/:reservationId/check-in',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId, reservationId } = req.params;
      const resv = db
        .prepare('SELECT * FROM hotel_reservations WHERE id = ? AND business_id = ?')
        .get(reservationId, businessId) as
        | {
            id: string;
            room_id: string;
            check_in_date: string;
            check_out_date: string;
            nightly_rate_minor: number;
            status: string;
          }
        | undefined;

      if (!resv) {
        res.status(404).json({ error: 'Reservation not found.' });
        return;
      }
      if (resv.status !== 'reserved') {
        res.status(409).json({ error: `Cannot check in a ${resv.status} reservation.` });
        return;
      }

      const nights = Math.max(
        1,
        Math.round(
          (new Date(resv.check_out_date).getTime() - new Date(resv.check_in_date).getTime()) /
            86_400_000
        )
      );
      const roomChargeMinor = nights * resv.nightly_rate_minor;
      const now = new Date().toISOString();

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          UPDATE hotel_reservations
          SET status = 'checked_in', checked_in_at = ?
          WHERE id = ? AND business_id = ?
        `).run(now, reservationId, businessId);

        db.prepare("UPDATE hotel_rooms SET status = 'occupied' WHERE id = ? AND business_id = ?").run(
          resv.room_id,
          businessId
        );

        if (roomChargeMinor > 0) {
          db.prepare(`
            INSERT INTO hotel_folio_charges (
              id, business_id, reservation_id, description, charge_type, amount_minor, created_by_name, created_at
            )
            VALUES (?, ?, ?, ?, 'room_night', ?, ?, ?)
          `).run(
            newId('hfc'),
            businessId,
            reservationId,
            `Room Accommodation (${nights} ${nights === 1 ? 'night' : 'nights'})`,
            roomChargeMinor,
            req.authUser!.fullName,
            now
          );
        }

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'hotel.checked_in',
          entityType: 'hotel_reservation',
          entityId: reservationId,
          metadata: { nights, roomChargeMinor },
        });

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      res.json({ ok: true, nights, roomChargeMinor });
    }
  );

  router.post(
    '/:businessId/vertical/hotel/reservations/:reservationId/charges',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId, reservationId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const description = typeof body?.description === 'string' ? body.description.trim() : '';
      const chargeType =
        typeof body?.chargeType === 'string' &&
        ['room_night', 'restaurant', 'minibar', 'service', 'payment'].includes(body.chargeType)
          ? (body.chargeType as 'room_night' | 'restaurant' | 'minibar' | 'service' | 'payment')
          : 'service';
      const amountMinor = parsePosInt(body?.amountMinor);

      if (!description || !amountMinor) {
        res.status(400).json({ error: 'Description and positive amount are required.' });
        return;
      }

      const resv = db
        .prepare('SELECT id, status FROM hotel_reservations WHERE id = ? AND business_id = ?')
        .get(reservationId, businessId) as { id: string; status: string } | undefined;
      if (!resv) {
        res.status(404).json({ error: 'Reservation not found.' });
        return;
      }
      if (resv.status === 'cancelled' || resv.status === 'checked_out') {
        res.status(409).json({ error: `Cannot modify folio on a ${resv.status} reservation.` });
        return;
      }

      const id = newId('hfc');
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO hotel_folio_charges (
          id, business_id, reservation_id, description, charge_type, amount_minor, created_by_name, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, businessId, reservationId, description, chargeType, amountMinor, req.authUser!.fullName, now);

      res.status(201).json({ chargeId: id });
    }
  );

  router.post(
    '/:businessId/vertical/hotel/reservations/:reservationId/check-out',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId, reservationId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const settlePaymentMinor = parseNonNegInt(body?.settlePaymentMinor, 0);

      const resv = db
        .prepare('SELECT * FROM hotel_reservations WHERE id = ? AND business_id = ?')
        .get(reservationId, businessId) as
        | { id: string; room_id: string; status: string; guest_name: string }
        | undefined;

      if (!resv) {
        res.status(404).json({ error: 'Reservation not found.' });
        return;
      }
      if (resv.status !== 'checked_in') {
        res.status(409).json({ error: 'Only checked-in guests can be checked out.' });
        return;
      }
      if (settlePaymentMinor === null) {
        res.status(400).json({ error: 'Invalid settlement payment amount.' });
        return;
      }

      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE;');
      try {
        if (settlePaymentMinor > 0) {
          db.prepare(`
            INSERT INTO hotel_folio_charges (
              id, business_id, reservation_id, description, charge_type, amount_minor, created_by_name, created_at
            )
            VALUES (?, ?, ?, 'Check-out Folio Settlement', 'payment', ?, ?, ?)
          `).run(newId('hfc'), businessId, reservationId, settlePaymentMinor, req.authUser!.fullName, now);
        }

        const charges = db
          .prepare('SELECT charge_type, amount_minor FROM hotel_folio_charges WHERE reservation_id = ? AND business_id = ?')
          .all(reservationId, businessId) as Array<{ charge_type: string; amount_minor: number }>;
        const totalCharges = charges
          .filter((c) => c.charge_type !== 'payment')
          .reduce((s, c) => s + c.amount_minor, 0);
        const totalPaid = charges
          .filter((c) => c.charge_type === 'payment')
          .reduce((s, c) => s + c.amount_minor, 0);

        if (totalCharges > totalPaid && !req.businessContext!.permissions.includes('approve_transactions')) {
          db.exec('ROLLBACK;');
          res.status(409).json({
            error: 'Unsettled folio balance requires payment or Approve Transactions permission.',
          });
          return;
        }

        db.prepare(`
          UPDATE hotel_reservations
          SET status = 'checked_out', checked_out_at = ?
          WHERE id = ? AND business_id = ?
        `).run(now, reservationId, businessId);

        db.prepare("UPDATE hotel_rooms SET status = 'available' WHERE id = ? AND business_id = ?").run(
          resv.room_id,
          businessId
        );

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'hotel.checked_out',
          entityType: 'hotel_reservation',
          entityId: reservationId,
          metadata: { guestName: resv.guest_name, totalCharges, totalPaid },
        });

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      res.json({ ok: true });
    }
  );

  router.get(
    '/:businessId/vertical/pharmacy/overview',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;

      const medicines = db
        .prepare(`
          SELECT
            pm.*,
            p.name AS product_name,
            p.sku,
            p.reorder_level,
            p.selling_price_minor,
            COALESCE((SELECT SUM(bi.quantity) FROM branch_inventory bi WHERE bi.product_id = p.id AND bi.business_id = p.business_id), 0) AS total_stock
          FROM pharmacy_medicines pm
          JOIN products p ON p.id = pm.product_id
          WHERE pm.business_id = ? AND p.is_active = 1
          ORDER BY pm.generic_name ASC
        `)
        .all(businessId) as Array<{
        id: string;
        product_id: string;
        product_name: string;
        sku: string;
        reorder_level: number;
        selling_price_minor: number;
        total_stock: number;
        generic_name: string;
        brand_name: string;
        dosage_form: string;
        strength: string;
        requires_prescription: number;
        controlled_schedule: string;
        storage_instructions: string;
        clinical_notes: string;
        created_at: string;
        updated_at: string;
      }>;

      const prescriptions = db
        .prepare(`
          SELECT pr.*, b.branch_name, p.name AS product_name, pm.generic_name
          FROM pharmacy_prescriptions pr
          JOIN branches b ON b.id = pr.branch_id
          JOIN products p ON p.id = pr.product_id
          LEFT JOIN pharmacy_medicines pm ON pm.id = pr.medicine_id
          WHERE pr.business_id = ?
          ORDER BY pr.dispensed_at DESC
          LIMIT 80
        `)
        .all(businessId) as Array<{
        id: string;
        branch_id: string;
        branch_name: string;
        rx_number: string;
        patient_name: string;
        patient_phone: string;
        prescriber_name: string;
        prescriber_license: string;
        medicine_id: string | null;
        product_id: string;
        product_name: string;
        generic_name: string | null;
        batch_id: string | null;
        batch_number: string;
        quantity_dispensed: number;
        dispensed_by_name: string;
        notes: string;
        dispensed_at: string;
      }>;

      res.json({
        medicines: medicines.map((m) => ({
          id: m.id,
          productId: m.product_id,
          productName: m.product_name,
          sku: m.sku,
          reorderLevel: m.reorder_level,
          sellingPriceMinor: m.selling_price_minor,
          totalStock: m.total_stock,
          genericName: m.generic_name,
          brandName: m.brand_name,
          dosageForm: m.dosage_form,
          strength: m.strength,
          requiresPrescription: m.requires_prescription === 1,
          controlledSchedule: m.controlled_schedule,
          storageInstructions: m.storage_instructions,
          clinicalNotes: m.clinical_notes,
          createdAt: m.created_at,
          updatedAt: m.updated_at,
        })),
        prescriptions: prescriptions.map((rx) => ({
          id: rx.id,
          branchId: rx.branch_id,
          branchName: rx.branch_name,
          rxNumber: rx.rx_number,
          patientName: rx.patient_name,
          patientPhone: rx.patient_phone,
          prescriberName: rx.prescriber_name,
          prescriberLicense: rx.prescriber_license,
          medicineId: rx.medicine_id,
          productId: rx.product_id,
          productName: rx.product_name,
          genericName: rx.generic_name ?? '',
          batchId: rx.batch_id,
          batchNumber: rx.batch_number,
          quantityDispensed: rx.quantity_dispensed,
          dispensedByName: rx.dispensed_by_name,
          notes: rx.notes,
          dispensedAt: rx.dispensed_at,
        })),
      });
    }
  );

  router.post(
    '/:businessId/vertical/pharmacy/medicines',
    requireBusinessPermission('edit_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const productId = typeof body?.productId === 'string' ? body.productId.trim() : '';
      const genericName = typeof body?.genericName === 'string' ? body.genericName.trim() : '';
      const brandName = typeof body?.brandName === 'string' ? body.brandName.trim() : '';
      const dosageForm =
        typeof body?.dosageForm === 'string' && body.dosageForm.trim()
          ? body.dosageForm.trim()
          : 'Tablet';
      const strength = typeof body?.strength === 'string' ? body.strength.trim() : '';
      const requiresPrescription = Boolean(body?.requiresPrescription);
      const controlledSchedule =
        typeof body?.controlledSchedule === 'string' ? body.controlledSchedule.trim() : '';
      const storageInstructions =
        typeof body?.storageInstructions === 'string' ? body.storageInstructions.trim() : '';
      const clinicalNotes = typeof body?.clinicalNotes === 'string' ? body.clinicalNotes.trim() : '';

      if (!productId || genericName.length < 2) {
        res.status(400).json({ error: 'Product and generic medicine name are required.' });
        return;
      }

      const prod = db
        .prepare('SELECT id FROM products WHERE id = ? AND business_id = ? AND is_active = 1')
        .get(productId, businessId);
      if (!prod) {
        res.status(404).json({ error: 'Catalog product not found in this business.' });
        return;
      }

      const existing = db
        .prepare('SELECT id FROM pharmacy_medicines WHERE business_id = ? AND product_id = ?')
        .get(businessId, productId) as { id: string } | undefined;

      const now = new Date().toISOString();
      if (existing) {
        db.prepare(`
          UPDATE pharmacy_medicines
          SET generic_name = ?, brand_name = ?, dosage_form = ?, strength = ?,
              requires_prescription = ?, controlled_schedule = ?,
              storage_instructions = ?, clinical_notes = ?, updated_at = ?
          WHERE id = ? AND business_id = ?
        `).run(
          genericName,
          brandName,
          dosageForm,
          strength,
          requiresPrescription ? 1 : 0,
          controlledSchedule,
          storageInstructions,
          clinicalNotes,
          now,
          existing.id,
          businessId
        );
        res.json({ medicineId: existing.id, updated: true });
        return;
      }

      const id = newId('med');
      db.prepare(`
        INSERT INTO pharmacy_medicines (
          id, business_id, product_id, generic_name, brand_name, dosage_form, strength,
          requires_prescription, controlled_schedule, storage_instructions, clinical_notes,
          created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        businessId,
        productId,
        genericName,
        brandName,
        dosageForm,
        strength,
        requiresPrescription ? 1 : 0,
        controlledSchedule,
        storageInstructions,
        clinicalNotes,
        now,
        now
      );

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'pharmacy.medicine_registered',
        entityType: 'pharmacy_medicine',
        entityId: id,
        metadata: { productId, genericName, requiresPrescription },
      });

      res.status(201).json({ medicineId: id, updated: false });
    }
  );

  router.post(
    '/:businessId/vertical/pharmacy/prescriptions',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;

      const branchId = typeof body?.branchId === 'string' ? body.branchId.trim() : '';
      const rxNumber =
        typeof body?.rxNumber === 'string' && body.rxNumber.trim()
          ? body.rxNumber.trim().toUpperCase()
          : genRef('RX');
      const patientName = typeof body?.patientName === 'string' ? body.patientName.trim() : '';
      const patientPhone = typeof body?.patientPhone === 'string' ? body.patientPhone.trim() : '';
      const prescriberName =
        typeof body?.prescriberName === 'string' ? body.prescriberName.trim() : '';
      const prescriberLicense =
        typeof body?.prescriberLicense === 'string' ? body.prescriberLicense.trim() : '';
      const productId = typeof body?.productId === 'string' ? body.productId.trim() : '';
      const batchId =
        typeof body?.batchId === 'string' && body.batchId.trim() ? body.batchId.trim() : null;
      const quantityDispensed = parsePosInt(body?.quantityDispensed);
      const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';

      if (
        !branchId ||
        patientName.length < 2 ||
        prescriberName.length < 2 ||
        !productId ||
        !quantityDispensed
      ) {
        res.status(400).json({
          error: 'Branch, patient name, prescriber name, medicine product, and positive quantity are required.',
        });
        return;
      }

      const branchExists = db
        .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
        .get(branchId, businessId);
      if (!branchExists) {
        res.status(404).json({ error: 'Selected branch not found in this business.' });
        return;
      }

      const prod = db
        .prepare('SELECT id, name, cost_minor FROM products WHERE id = ? AND business_id = ? AND is_active = 1')
        .get(productId, businessId) as { id: string; name: string; cost_minor: number } | undefined;
      if (!prod) {
        res.status(404).json({ error: 'Medicine product not found.' });
        return;
      }

      const med = db
        .prepare('SELECT id FROM pharmacy_medicines WHERE business_id = ? AND product_id = ?')
        .get(businessId, productId) as { id: string } | undefined;

      const dupRx = db
        .prepare('SELECT id FROM pharmacy_prescriptions WHERE business_id = ? AND rx_number = ?')
        .get(businessId, rxNumber);
      if (dupRx) {
        res.status(409).json({ error: `Prescription number ${rxNumber} already logged.` });
        return;
      }

      const now = new Date().toISOString();
      const todayIso = now.slice(0, 10);
      const id = newId('prx');

      db.exec('BEGIN IMMEDIATE;');
      try {
        let batchNumber = '';
        if (batchId) {
          const batch = db
            .prepare(`
              SELECT id, batch_number, expiry_date, quantity
              FROM inventory_batches
              WHERE id = ? AND business_id = ? AND branch_id = ? AND product_id = ?
            `)
            .get(batchId, businessId, branchId, productId) as
            | { id: string; batch_number: string; expiry_date: string | null; quantity: number }
            | undefined;
          if (!batch) {
            db.exec('ROLLBACK;');
            res.status(404).json({ error: 'Selected batch does not match product and branch.' });
            return;
          }
          if (batch.expiry_date && batch.expiry_date < todayIso) {
            db.exec('ROLLBACK;');
            res.status(409).json({
              error: `Cannot dispense expired batch ${batch.batch_number} (expired ${batch.expiry_date}).`,
            });
            return;
          }
          if (batch.quantity < quantityDispensed) {
            db.exec('ROLLBACK;');
            res.status(409).json({
              error: `Insufficient batch quantity in ${batch.batch_number} (available: ${batch.quantity}).`,
            });
            return;
          }
          batchNumber = batch.batch_number;
          db.prepare('UPDATE inventory_batches SET quantity = quantity - ? WHERE id = ? AND business_id = ?').run(
            quantityDispensed,
            batch.id,
            businessId
          );
        }

        const invRow = db
          .prepare(`
            SELECT id, quantity FROM branch_inventory
            WHERE business_id = ? AND branch_id = ? AND product_id = ? AND variant_key = ''
          `)
          .get(businessId, branchId, productId) as { id: string; quantity: number } | undefined;

        const available = invRow?.quantity ?? 0;
        if (!invRow || available < quantityDispensed) {
          db.exec('ROLLBACK;');
          res.status(409).json({
            error: `Insufficient branch stock for ${prod.name}. Available: ${available}, Requested: ${quantityDispensed}.`,
          });
          return;
        }

        const balanceAfter = available - quantityDispensed;
        db.prepare('UPDATE branch_inventory SET quantity = ?, updated_at = ? WHERE id = ? AND business_id = ?').run(
          balanceAfter,
          now,
          invRow.id,
          businessId
        );

        db.prepare(`
          INSERT INTO stock_movements (
            id, business_id, branch_id, product_id, variant_id, batch_id,
            movement_type, quantity_delta, balance_after, unit_cost_minor,
            reference_code, reason, actor_user_id, created_at
          )
          VALUES (?, ?, ?, ?, NULL, ?, 'sale_deduction', ?, ?, ?, ?, ?, ?, ?)
        `).run(
          newId('mov'),
          businessId,
          branchId,
          productId,
          batchId,
          -quantityDispensed,
          balanceAfter,
          prod.cost_minor,
          rxNumber,
          `Pharmacy Prescription Dispense (${patientName})`,
          req.authUser!.id,
          now
        );

        db.prepare(`
          INSERT INTO pharmacy_prescriptions (
            id, business_id, branch_id, rx_number, patient_name, patient_phone,
            prescriber_name, prescriber_license, medicine_id, product_id, batch_id,
            batch_number, quantity_dispensed, dispensed_by_name, notes, dispensed_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          id,
          businessId,
          branchId,
          rxNumber,
          patientName,
          patientPhone,
          prescriberName,
          prescriberLicense,
          med?.id ?? null,
          productId,
          batchId,
          batchNumber,
          quantityDispensed,
          req.authUser!.fullName,
          notes,
          now
        );

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'pharmacy.prescription_dispensed',
          entityType: 'pharmacy_prescription',
          entityId: id,
          metadata: { rxNumber, productId, batchNumber, quantityDispensed },
        });

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      res.status(201).json({ prescriptionId: id, rxNumber });
    }
  );

  return router;
}
