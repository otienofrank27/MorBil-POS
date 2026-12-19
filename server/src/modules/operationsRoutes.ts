import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { createAuthMiddleware } from '../middleware/authMiddleware.ts';
import { postExpenseJournal, postRepaymentJournal } from '../services/accountingService.ts';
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

function generateCode(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `${prefix}-${rand}`;
}

export function createOperationsRouter(db: DatabaseSync): Router {
  const router = Router();
  const { requireAuth, requireBusinessPermission } = createAuthMiddleware(db);

  router.use(requireAuth);

  router.get(
    '/:businessId/operations/customers',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';

      const clauses = ['business_id = ?', 'is_active = 1'];
      const params: string[] = [businessId];

      if (category && ['regular', 'vip', 'wholesale', 'corporate'].includes(category)) {
        clauses.push('category = ?');
        params.push(category);
      }
      if (q) {
        clauses.push(
          '(LOWER(full_name) LIKE ? OR LOWER(customer_code) LIKE ? OR LOWER(phone) LIKE ? OR LOWER(email) LIKE ? OR LOWER(customer_group) LIKE ?)'
        );
        const like = `%${q}%`;
        params.push(like, like, like, like, like);
      }

      const rows = db
        .prepare(`
          SELECT * FROM customers
          WHERE ${clauses.join(' AND ')}
          ORDER BY created_at DESC
          LIMIT 200
        `)
        .all(...params) as Array<{
        id: string;
        customer_code: string;
        full_name: string;
        phone: string;
        email: string;
        address: string;
        category: 'regular' | 'vip' | 'wholesale' | 'corporate';
        customer_group: string;
        credit_limit_minor: number;
        outstanding_balance_minor: number;
        loyalty_points: number;
        default_discount_bps: number;
        notes: string;
        created_at: string;
        updated_at: string;
      }>;

      res.json({
        customers: rows.map((r) => ({
          id: r.id,
          customerCode: r.customer_code,
          fullName: r.full_name,
          phone: r.phone,
          email: r.email,
          address: r.address,
          category: r.category,
          customerGroup: r.customer_group,
          creditLimitMinor: req.businessContext!.roleSlug === 'cashier' ? 0 : r.credit_limit_minor,
          outstandingBalanceMinor: req.businessContext!.roleSlug === 'cashier' ? 0 : r.outstanding_balance_minor,
          loyaltyPoints: req.businessContext!.roleSlug === 'cashier' ? 0 : r.loyalty_points,
          defaultDiscountBps: req.businessContext!.roleSlug === 'cashier' ? 0 : r.default_discount_bps,
          notes: req.businessContext!.roleSlug === 'cashier' ? '' : r.notes,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
        })),
      });
    }
  );

  router.post(
    '/:businessId/operations/customers',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;

      const fullName = typeof body?.fullName === 'string' ? body.fullName.trim() : '';
      const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
      const email = typeof body?.email === 'string' ? body.email.trim() : '';
      const address = typeof body?.address === 'string' ? body.address.trim() : '';
      const category =
        typeof body?.category === 'string' &&
        ['regular', 'vip', 'wholesale', 'corporate'].includes(body.category)
          ? (body.category as 'regular' | 'vip' | 'wholesale' | 'corporate')
          : 'regular';
      const customerGroup = typeof body?.customerGroup === 'string' ? body.customerGroup.trim() : '';
      const requestedCreditLimit = parseNonNegInt(body?.creditLimitMinor, 0);
      const requestedDiscount = parseNonNegInt(body?.defaultDiscountBps, 0);
      if (
        req.businessContext!.roleSlug === 'cashier' &&
        (requestedCreditLimit === null ||
          requestedCreditLimit > 0 ||
          requestedDiscount === null ||
          requestedDiscount > 0)
      ) {
        res.status(403).json({ error: 'Cashiers cannot configure customer credit or discounts.' });
        return;
      }
      const creditLimitMinor = req.businessContext!.roleSlug === 'cashier'
        ? 0
        : requestedCreditLimit;
      const defaultDiscountBps = req.businessContext!.roleSlug === 'cashier'
        ? 0
        : requestedDiscount;
      const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';

      if (fullName.length < 2) {
        res.status(400).json({ error: 'Customer full name must be at least 2 characters.' });
        return;
      }
      if (creditLimitMinor === null || defaultDiscountBps === null || defaultDiscountBps > 5000) {
        res.status(400).json({ error: 'Credit limit must be >= 0 and default discount <= 50% (5000 bps).' });
        return;
      }

      if (creditLimitMinor > 0 && !req.businessContext!.permissions.includes('approve_transactions')) {
        res.status(403).json({
          error: 'Setting a customer credit limit requires Approve Transactions permission.',
        });
        return;
      }

      const id = newId('cus');
      const customerCode =
        typeof body?.customerCode === 'string' && body.customerCode.trim()
          ? body.customerCode.trim().toUpperCase()
          : generateCode('CUS');
      const now = new Date().toISOString();

      const dup = db
        .prepare('SELECT id FROM customers WHERE business_id = ? AND customer_code = ?')
        .get(businessId, customerCode);
      if (dup) {
        res.status(409).json({ error: `Customer code ${customerCode} already exists.` });
        return;
      }

      db.prepare(`
        INSERT INTO customers (
          id, business_id, customer_code, full_name, phone, email, address,
          category, customer_group, credit_limit_minor, outstanding_balance_minor,
          loyalty_points, default_discount_bps, notes, is_active, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, 1, ?, ?)
      `).run(
        id,
        businessId,
        customerCode,
        fullName,
        phone,
        email,
        address,
        category,
        customerGroup,
        creditLimitMinor,
        defaultDiscountBps,
        notes,
        now,
        now
      );

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'customer.created',
        entityType: 'customer',
        entityId: id,
        metadata: { customerCode, fullName, creditLimitMinor },
      });

      res.status(201).json({
        customer: {
          id,
          customerCode,
          fullName,
          phone,
          email,
          address,
          category,
          customerGroup,
          creditLimitMinor,
          outstandingBalanceMinor: 0,
          loyaltyPoints: 0,
          defaultDiscountBps,
          notes,
          createdAt: now,
          updatedAt: now,
        },
      });
    }
  );

  router.patch(
    '/:businessId/operations/customers/:customerId',
    requireBusinessPermission('edit_records'),
    (req, res) => {
      const { businessId, customerId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;

      const current = db
        .prepare('SELECT * FROM customers WHERE id = ? AND business_id = ? AND is_active = 1')
        .get(customerId, businessId) as Record<string, unknown> | undefined;

      if (!current) {
        res.status(404).json({ error: 'Customer not found.' });
        return;
      }

      const fullName =
        typeof body?.fullName === 'string' ? body.fullName.trim() : String(current.full_name);
      const phone = typeof body?.phone === 'string' ? body.phone.trim() : String(current.phone);
      const email = typeof body?.email === 'string' ? body.email.trim() : String(current.email);
      const address = typeof body?.address === 'string' ? body.address.trim() : String(current.address);
      const category =
        typeof body?.category === 'string' &&
        ['regular', 'vip', 'wholesale', 'corporate'].includes(body.category)
          ? body.category
          : String(current.category);
      const customerGroup =
        typeof body?.customerGroup === 'string'
          ? body.customerGroup.trim()
          : String(current.customer_group);
      const creditLimitMinor = parseNonNegInt(
        body?.creditLimitMinor,
        Number(current.credit_limit_minor)
      );
      const defaultDiscountBps = parseNonNegInt(
        body?.defaultDiscountBps,
        Number(current.default_discount_bps)
      );
      const notes = typeof body?.notes === 'string' ? body.notes.trim() : String(current.notes);

      if (
        fullName.length < 2 ||
        creditLimitMinor === null ||
        defaultDiscountBps === null ||
        defaultDiscountBps > 5000
      ) {
        res.status(400).json({ error: 'Invalid customer update values.' });
        return;
      }

      if (
        creditLimitMinor !== Number(current.credit_limit_minor) &&
        !req.businessContext!.permissions.includes('approve_transactions')
      ) {
        res.status(403).json({
          error: 'Changing credit limits requires Approve Transactions permission.',
        });
        return;
      }

      const now = new Date().toISOString();
      db.prepare(`
        UPDATE customers
        SET full_name = ?, phone = ?, email = ?, address = ?, category = ?,
            customer_group = ?, credit_limit_minor = ?, default_discount_bps = ?,
            notes = ?, updated_at = ?
        WHERE id = ? AND business_id = ?
      `).run(
        fullName,
        phone,
        email,
        address,
        category,
        customerGroup,
        creditLimitMinor,
        defaultDiscountBps,
        notes,
        now,
        customerId,
        businessId
      );

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'customer.updated',
        entityType: 'customer',
        entityId: customerId,
        metadata: { fullName, creditLimitMinor },
      });

      res.json({ ok: true });
    }
  );

  router.get(
    '/:businessId/operations/customers/:customerId/statement',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId, customerId } = req.params;
      const customer = db
        .prepare('SELECT * FROM customers WHERE id = ? AND business_id = ? AND is_active = 1')
        .get(customerId, businessId) as
        | {
            id: string;
            customer_code: string;
            full_name: string;
            phone: string;
            email: string;
            address: string;
            category: 'regular' | 'vip' | 'wholesale' | 'corporate';
            customer_group: string;
            credit_limit_minor: number;
            outstanding_balance_minor: number;
            loyalty_points: number;
            default_discount_bps: number;
            notes: string;
            created_at: string;
            updated_at: string;
          }
        | undefined;

      if (!customer) {
        res.status(404).json({ error: 'Customer not found.' });
        return;
      }

      const txRows = db
        .prepare(`
          SELECT ct.*, u.full_name AS actor_name
          FROM customer_credit_transactions ct
          LEFT JOIN users u ON u.id = ct.actor_user_id
          WHERE ct.customer_id = ? AND ct.business_id = ?
          ORDER BY ct.created_at DESC
          LIMIT 100
        `)
        .all(customerId, businessId) as Array<{
        id: string;
        sale_id: string | null;
        tx_type: string;
        amount_minor: number;
        balance_after_minor: number;
        payment_method: string;
        reference_code: string;
        due_date: string | null;
        notes: string;
        actor_name: string | null;
        created_at: string;
      }>;

      const salesRows = db
        .prepare(`
          SELECT s.id, s.receipt_number, b.branch_name, s.total_minor, s.paid_minor, s.credit_due_minor, s.status, s.created_at
          FROM sales s
          JOIN branches b ON b.id = s.branch_id
          WHERE s.business_id = ? AND s.customer_id = ?
          ORDER BY s.created_at DESC
          LIMIT 50
        `)
        .all(businessId, customerId) as Array<{
        id: string;
        receipt_number: string;
        branch_name: string;
        total_minor: number;
        paid_minor: number;
        credit_due_minor: number;
        status: string;
        created_at: string;
      }>;

      const todayIso = new Date().toISOString().slice(0, 10);
      const overdueRow = db
        .prepare(`
          SELECT COUNT(*) AS count
          FROM customer_credit_transactions
          WHERE business_id = ? AND customer_id = ? AND tx_type = 'credit_charge'
            AND due_date IS NOT NULL AND due_date < ?
        `)
        .get(businessId, customerId, todayIso) as { count: number };

      res.json({
        customer: {
          id: customer.id,
          customerCode: customer.customer_code,
          fullName: customer.full_name,
          phone: customer.phone,
          email: customer.email,
          address: customer.address,
          category: customer.category,
          customerGroup: customer.customer_group,
          creditLimitMinor: customer.credit_limit_minor,
          outstandingBalanceMinor: customer.outstanding_balance_minor,
          loyaltyPoints: customer.loyalty_points,
          defaultDiscountBps: customer.default_discount_bps,
          notes: customer.notes,
          createdAt: customer.created_at,
          updatedAt: customer.updated_at,
        },
        overdueEntriesCount:
          customer.outstanding_balance_minor > 0 ? overdueRow.count : 0,
        transactions: txRows.map((t) => ({
          id: t.id,
          saleId: t.sale_id,
          txType: t.tx_type,
          amountMinor: t.amount_minor,
          balanceAfterMinor: t.balance_after_minor,
          paymentMethod: t.payment_method,
          referenceCode: t.reference_code,
          dueDate: t.due_date,
          notes: t.notes,
          actorName: t.actor_name ?? 'System',
          createdAt: t.created_at,
        })),
        purchases: salesRows.map((s) => ({
          id: s.id,
          receiptNumber: s.receipt_number,
          branchName: s.branch_name,
          totalMinor: s.total_minor,
          paidMinor: s.paid_minor,
          creditDueMinor: s.credit_due_minor,
          status: s.status,
          createdAt: s.created_at,
        })),
      });
    }
  );

  router.post(
    '/:businessId/operations/customers/:customerId/repayments',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId, customerId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;

      const amountMinor = parsePosInt(body?.amountMinor);
      const paymentMethod =
        typeof body?.paymentMethod === 'string' &&
        ['cash', 'mpesa', 'card', 'bank_transfer'].includes(body.paymentMethod)
          ? body.paymentMethod
          : 'cash';
      const referenceCode =
        typeof body?.referenceCode === 'string' ? body.referenceCode.trim() : '';
      const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';

      if (!amountMinor) {
        res.status(400).json({ error: 'Repayment amount must be a positive integer in minor units.' });
        return;
      }
      if (
        (paymentMethod === 'mpesa' || paymentMethod === 'card' || paymentMethod === 'bank_transfer') &&
        referenceCode.length < 3
      ) {
        res.status(400).json({
          error: `A valid reference code is required for ${paymentMethod} repayments.`,
        });
        return;
      }

      const customer = db
        .prepare('SELECT id, full_name, outstanding_balance_minor FROM customers WHERE id = ? AND business_id = ? AND is_active = 1')
        .get(customerId, businessId) as
        | { id: string; full_name: string; outstanding_balance_minor: number }
        | undefined;

      if (!customer) {
        res.status(404).json({ error: 'Customer not found.' });
        return;
      }
      if (customer.outstanding_balance_minor <= 0) {
        res.status(409).json({ error: 'Customer has no outstanding credit balance.' });
        return;
      }
      if (amountMinor > customer.outstanding_balance_minor) {
        res.status(400).json({
          error: `Repayment exceeds outstanding balance (${customer.outstanding_balance_minor} minor units).`,
        });
        return;
      }

      const nextBalance = customer.outstanding_balance_minor - amountMinor;
      const now = new Date().toISOString();
      const txId = newId('ctx');

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          UPDATE customers
          SET outstanding_balance_minor = ?, updated_at = ?
          WHERE id = ? AND business_id = ?
        `).run(nextBalance, now, customerId, businessId);

        db.prepare(`
          INSERT INTO customer_credit_transactions (
            id, business_id, customer_id, sale_id, tx_type, amount_minor, balance_after_minor,
            payment_method, reference_code, due_date, notes, actor_user_id, created_at
          )
          VALUES (?, ?, ?, NULL, 'repayment', ?, ?, ?, ?, NULL, ?, ?, ?)
        `).run(
          txId,
          businessId,
          customerId,
          amountMinor,
          nextBalance,
          paymentMethod,
          referenceCode,
          notes || 'Customer credit repayment',
          req.authUser!.id,
          now
        );

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: 'customer.credit_repayment',
          entityType: 'customer',
          entityId: customerId,
          metadata: {
            customerName: customer.full_name,
            amountMinor,
            paymentMethod,
            balanceAfterMinor: nextBalance,
          },
        });

        postRepaymentJournal(db, {
          businessId,
          txId,
          customerName: customer.full_name,
          amountMinor,
          paymentMethod,
          referenceCode,
          actorUserId: req.authUser!.id,
          actorName: req.authUser!.fullName,
        });

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      res.status(201).json({
        transactionId: txId,
        outstandingBalanceMinor: nextBalance,
      });
    }
  );

  router.get(
    '/:businessId/operations/attendance',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const rows = db
        .prepare(`
          SELECT ea.*, u.full_name AS employee_name, u.email AS employee_email, br.branch_name
          FROM employee_attendance ea
          JOIN users u ON u.id = ea.user_id
          JOIN branches br ON br.id = ea.branch_id
          WHERE ea.business_id = ?
          ORDER BY CASE WHEN ea.status = 'clocked_in' THEN 0 ELSE 1 END, ea.clock_in_at DESC
          LIMIT 100
        `)
        .all(businessId) as Array<{
        id: string;
        branch_id: string;
        branch_name: string;
        member_id: string;
        user_id: string;
        employee_name: string;
        employee_email: string;
        clock_in_at: string;
        clock_out_at: string | null;
        status: 'clocked_in' | 'clocked_out';
        notes: string;
      }>;

      res.json({
        records: rows.map((r) => ({
          id: r.id,
          branchId: r.branch_id,
          branchName: r.branch_name,
          memberId: r.member_id,
          userId: r.user_id,
          employeeName: r.employee_name,
          employeeEmail: r.employee_email,
          clockInAt: r.clock_in_at,
          clockOutAt: r.clock_out_at,
          status: r.status,
          notes: r.notes,
        })),
      });
    }
  );

  router.post(
    '/:businessId/operations/attendance/clock-in',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const requestedMemberId =
        typeof body?.memberId === 'string' && body.memberId.trim() ? body.memberId.trim() : null;
      const branchId = typeof body?.branchId === 'string' ? body.branchId.trim() : '';
      const notes = typeof body?.notes === 'string' ? body.notes.trim() : '';

      if (!branchId) {
        res.status(400).json({ error: 'Branch ID is required for attendance clock-in.' });
        return;
      }

      const branch = db
        .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ? AND is_active = 1')
        .get(branchId, businessId);
      if (!branch) {
        res.status(404).json({ error: 'Active branch not found.' });
        return;
      }

      let targetMember = db
        .prepare(`
          SELECT id, user_id FROM business_members
          WHERE business_id = ? AND user_id = ? AND status = 'active'
        `)
        .get(businessId, req.authUser!.id) as { id: string; user_id: string } | undefined;

      if (requestedMemberId) {
        if (
          targetMember?.id !== requestedMemberId &&
          !req.businessContext!.permissions.includes('manage_employees')
        ) {
          res.status(403).json({
            error: 'Clocking in another staff member requires Manage Employees permission.',
          });
          return;
        }
        targetMember = db
          .prepare(`
            SELECT id, user_id FROM business_members
            WHERE id = ? AND business_id = ? AND status = 'active'
          `)
          .get(requestedMemberId, businessId) as { id: string; user_id: string } | undefined;
      }

      if (!targetMember) {
        res.status(404).json({ error: 'Active business staff membership not found.' });
        return;
      }

      const openAtt = db
        .prepare(`
          SELECT id FROM employee_attendance
          WHERE business_id = ? AND user_id = ? AND status = 'clocked_in'
        `)
        .get(businessId, targetMember.user_id);

      if (openAtt) {
        res.status(409).json({ error: 'Employee is already clocked in.' });
        return;
      }

      const id = newId('att');
      const now = new Date().toISOString();

      db.prepare(`
        INSERT INTO employee_attendance (
          id, business_id, branch_id, member_id, user_id, clock_in_at, status, notes, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, 'clocked_in', ?, ?)
      `).run(id, businessId, branchId, targetMember.id, targetMember.user_id, now, notes, now);

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'employee.clocked_in',
        entityType: 'employee_attendance',
        entityId: id,
        metadata: { branchId, targetUserId: targetMember.user_id },
      });

      res.status(201).json({ attendanceId: id, clockInAt: now });
    }
  );

  router.post(
    '/:businessId/operations/attendance/:attendanceId/clock-out',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId, attendanceId } = req.params;
      const att = db
        .prepare('SELECT * FROM employee_attendance WHERE id = ? AND business_id = ?')
        .get(attendanceId, businessId) as
        | { id: string; user_id: string; status: string }
        | undefined;

      if (!att) {
        res.status(404).json({ error: 'Attendance record not found.' });
        return;
      }
      if (att.status === 'clocked_out') {
        res.status(409).json({ error: 'Employee is already clocked out.' });
        return;
      }
      if (
        att.user_id !== req.authUser!.id &&
        !req.businessContext!.permissions.includes('manage_employees')
      ) {
        res.status(403).json({ error: 'Only the employee or a manager can clock out this shift.' });
        return;
      }

      const now = new Date().toISOString();
      db.prepare(`
        UPDATE employee_attendance
        SET status = 'clocked_out', clock_out_at = ?
        WHERE id = ? AND business_id = ?
      `).run(now, attendanceId, businessId);

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'employee.clocked_out',
        entityType: 'employee_attendance',
        entityId: attendanceId,
        metadata: { targetUserId: att.user_id },
      });

      res.json({ ok: true, clockOutAt: now });
    }
  );

  router.get(
    '/:businessId/operations/registers',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const rows = db
        .prepare(`
          SELECT cr.*, br.branch_name, u.full_name AS assigned_user_name
          FROM cash_registers cr
          JOIN branches br ON br.id = cr.branch_id
          LEFT JOIN users u ON u.id = cr.assigned_user_id
          WHERE cr.business_id = ?
          ORDER BY cr.created_at ASC
        `)
        .all(businessId) as Array<{
        id: string;
        branch_id: string;
        branch_name: string;
        register_name: string;
        register_code: string;
        assigned_user_id: string | null;
        assigned_user_name: string | null;
        is_active: number;
        created_at: string;
      }>;

      res.json({
        registers: rows.map((r) => ({
          id: r.id,
          branchId: r.branch_id,
          branchName: r.branch_name,
          registerName: r.register_name,
          registerCode: r.register_code,
          assignedUserId: r.assigned_user_id,
          assignedUserName: r.assigned_user_name ?? 'Unassigned',
          isActive: r.is_active === 1,
          createdAt: r.created_at,
        })),
      });
    }
  );

  router.post(
    '/:businessId/operations/registers',
    requireBusinessPermission('manage_employees'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const branchId = typeof body?.branchId === 'string' ? body.branchId.trim() : '';
      const registerName =
        typeof body?.registerName === 'string' ? body.registerName.trim() : '';
      const registerCode =
        typeof body?.registerCode === 'string' && body.registerCode.trim()
          ? body.registerCode.trim().toUpperCase()
          : generateCode('REG');
      const assignedUserId =
        typeof body?.assignedUserId === 'string' && body.assignedUserId.trim()
          ? body.assignedUserId.trim()
          : null;

      if (!branchId || registerName.length < 2) {
        res.status(400).json({ error: 'Branch and register name (min 2 chars) are required.' });
        return;
      }

      const branch = db
        .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
        .get(branchId, businessId);
      if (!branch) {
        res.status(404).json({ error: 'Branch not found in this business.' });
        return;
      }

      if (assignedUserId) {
        const member = db
          .prepare('SELECT id FROM business_members WHERE business_id = ? AND user_id = ? AND status = \'active\'')
          .get(businessId, assignedUserId);
        if (!member) {
          res.status(400).json({ error: 'Assigned cashier is not an active staff member of this business.' });
          return;
        }
      }

      const dup = db
        .prepare('SELECT id FROM cash_registers WHERE business_id = ? AND register_code = ?')
        .get(businessId, registerCode);
      if (dup) {
        res.status(409).json({ error: `Register code ${registerCode} already exists.` });
        return;
      }

      const id = newId('reg');
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO cash_registers (
          id, business_id, branch_id, register_name, register_code, assigned_user_id, is_active, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, 1, ?)
      `).run(id, businessId, branchId, registerName, registerCode, assignedUserId, now);

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'register.created',
        entityType: 'cash_register',
        entityId: id,
        metadata: { registerName, registerCode, branchId },
      });

      res.status(201).json({ registerId: id, registerCode });
    }
  );

  router.patch(
    '/:businessId/operations/registers/:registerId',
    requireBusinessPermission('manage_employees'),
    (req, res) => {
      const { businessId, registerId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;

      const current = db
        .prepare('SELECT * FROM cash_registers WHERE id = ? AND business_id = ?')
        .get(registerId, businessId) as
        | { id: string; assigned_user_id: string | null; is_active: number }
        | undefined;
      if (!current) {
        res.status(404).json({ error: 'Cash register not found.' });
        return;
      }

      const assignedUserId =
        body?.assignedUserId === null
          ? null
          : typeof body?.assignedUserId === 'string'
            ? body.assignedUserId.trim() || null
            : current.assigned_user_id;
      const isActive =
        typeof body?.isActive === 'boolean' ? (body.isActive ? 1 : 0) : current.is_active;

      if (assignedUserId) {
        const member = db
          .prepare('SELECT id FROM business_members WHERE business_id = ? AND user_id = ? AND status = \'active\'')
          .get(businessId, assignedUserId);
        if (!member) {
          res.status(400).json({ error: 'Assigned user must be an active member of this business.' });
          return;
        }
      }

      db.prepare(`
        UPDATE cash_registers
        SET assigned_user_id = ?, is_active = ?
        WHERE id = ? AND business_id = ?
      `).run(assignedUserId, isActive, registerId, businessId);

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'register.updated',
        entityType: 'cash_register',
        entityId: registerId,
        metadata: { assignedUserId, isActive: isActive === 1 },
      });

      res.json({ ok: true });
    }
  );

  router.get(
    '/:businessId/operations/branches/overview',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;

      const branchRows = db
        .prepare(`
          SELECT
            b.id,
            b.branch_name,
            b.address,
            b.phone,
            b.is_primary,
            b.is_active,
            b.manager_user_id,
            u.full_name AS manager_name,
            (SELECT COUNT(*) FROM business_members bm WHERE bm.business_id = b.business_id AND bm.branch_id = b.id AND bm.status = 'active') AS staff_count,
            (SELECT COUNT(*) FROM warehouses w WHERE w.business_id = b.business_id AND w.branch_id = b.id AND w.is_active = 1) AS warehouse_count,
            (SELECT COALESCE(SUM(bi.quantity), 0) FROM branch_inventory bi WHERE bi.business_id = b.business_id AND bi.branch_id = b.id) AS stock_units,
            (SELECT COALESCE(SUM(bi.quantity * COALESCE(pv.cost_minor, p.cost_minor)), 0) FROM branch_inventory bi JOIN products p ON p.id = bi.product_id LEFT JOIN product_variants pv ON pv.id = bi.variant_id AND pv.business_id = bi.business_id WHERE bi.business_id = b.business_id AND bi.branch_id = b.id) AS stock_value_minor,
            (SELECT COUNT(*) FROM sales s WHERE s.business_id = b.business_id AND s.branch_id = b.id AND s.status != 'voided') AS sales_count,
            (SELECT COALESCE(SUM(MAX(0, s.total_minor - s.refunded_total_minor)), 0) FROM sales s WHERE s.business_id = b.business_id AND s.branch_id = b.id AND s.status != 'voided') AS sales_revenue_minor,
            (SELECT COALESCE(SUM(e.amount_minor), 0) FROM expenses e WHERE e.business_id = b.business_id AND e.branch_id = b.id AND e.status = 'approved') AS approved_expenses_minor
          FROM branches b
          LEFT JOIN users u ON u.id = b.manager_user_id
          WHERE b.business_id = ?
          ORDER BY b.is_primary DESC, b.created_at ASC
        `)
        .all(businessId) as Array<{
        id: string;
        branch_name: string;
        address: string;
        phone: string;
        is_primary: number;
        is_active: number;
        manager_user_id: string | null;
        manager_name: string | null;
        staff_count: number;
        warehouse_count: number;
        stock_units: number;
        stock_value_minor: number;
        sales_count: number;
        sales_revenue_minor: number;
        approved_expenses_minor: number;
      }>;

      const warehouseRows = db
        .prepare(`
          SELECT w.*, br.branch_name
          FROM warehouses w
          LEFT JOIN branches br ON br.id = w.branch_id
          WHERE w.business_id = ?
          ORDER BY w.is_primary DESC, w.created_at ASC
        `)
        .all(businessId) as Array<{
        id: string;
        branch_id: string | null;
        branch_name: string | null;
        warehouse_name: string;
        warehouse_code: string;
        address: string;
        is_primary: number;
        is_active: number;
        created_at: string;
      }>;

      res.json({
        branches: branchRows.map((b) => ({
          id: b.id,
          branchName: b.branch_name,
          address: b.address,
          phone: b.phone,
          isPrimary: b.is_primary === 1,
          isActive: b.is_active === 1,
          managerUserId: b.manager_user_id,
          managerName: b.manager_name ?? 'Unassigned',
          staffCount: b.staff_count,
          warehouseCount: b.warehouse_count,
          stockUnits: b.stock_units,
          stockValueMinor: b.stock_value_minor,
          salesCount: b.sales_count,
          salesRevenueMinor: b.sales_revenue_minor,
          approvedExpensesMinor: b.approved_expenses_minor,
        })),
        warehouses: warehouseRows.map((w) => ({
          id: w.id,
          branchId: w.branch_id,
          branchName: w.branch_name ?? 'Central / Shared',
          warehouseName: w.warehouse_name,
          warehouseCode: w.warehouse_code,
          address: w.address,
          isPrimary: w.is_primary === 1,
          isActive: w.is_active === 1,
          createdAt: w.created_at,
        })),
      });
    }
  );

  router.post(
    '/:businessId/operations/warehouses',
    requireBusinessPermission('change_business_settings'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const warehouseName =
        typeof body?.warehouseName === 'string' ? body.warehouseName.trim() : '';
      const warehouseCode =
        typeof body?.warehouseCode === 'string' && body.warehouseCode.trim()
          ? body.warehouseCode.trim().toUpperCase()
          : generateCode('WH');
      const branchId =
        typeof body?.branchId === 'string' && body.branchId.trim() ? body.branchId.trim() : null;
      const address = typeof body?.address === 'string' ? body.address.trim() : '';

      if (warehouseName.length < 2) {
        res.status(400).json({ error: 'Warehouse name must be at least 2 characters.' });
        return;
      }

      if (branchId) {
        const branch = db
          .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
          .get(branchId, businessId);
        if (!branch) {
          res.status(400).json({ error: 'Selected branch does not belong to this business.' });
          return;
        }
      }

      const dup = db
        .prepare('SELECT id FROM warehouses WHERE business_id = ? AND warehouse_code = ?')
        .get(businessId, warehouseCode);
      if (dup) {
        res.status(409).json({ error: `Warehouse code ${warehouseCode} already exists.` });
        return;
      }

      const id = newId('whs');
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO warehouses (
          id, business_id, branch_id, warehouse_name, warehouse_code, address, is_primary, is_active, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?)
      `).run(id, businessId, branchId, warehouseName, warehouseCode, address, now);

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'warehouse.created',
        entityType: 'warehouse',
        entityId: id,
        metadata: { warehouseName, warehouseCode, branchId },
      });

      res.status(201).json({ warehouseId: id, warehouseCode });
    }
  );

  router.get(
    '/:businessId/operations/expense-categories',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const rows = db
        .prepare(`
          SELECT id, name, description, created_at
          FROM expense_categories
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
    '/:businessId/operations/expense-categories',
    requireBusinessPermission('edit_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      const description = typeof body?.description === 'string' ? body.description.trim() : '';

      if (name.length < 2) {
        res.status(400).json({ error: 'Expense category name must be at least 2 characters.' });
        return;
      }

      const dup = db
        .prepare('SELECT id FROM expense_categories WHERE business_id = ? AND LOWER(name) = LOWER(?) AND is_active = 1')
        .get(businessId, name);
      if (dup) {
        res.status(409).json({ error: 'An expense category with this name already exists.' });
        return;
      }

      const id = newId('exc');
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO expense_categories (id, business_id, name, description, is_active, created_at)
        VALUES (?, ?, ?, ?, 1, ?)
      `).run(id, businessId, name, description, now);

      res.status(201).json({ category: { id, name, description, createdAt: now } });
    }
  );

  router.get(
    '/:businessId/operations/expenses',
    requireBusinessPermission('view_records'),
    (req, res) => {
      const { businessId } = req.params;
      const branchId = typeof req.query.branchId === 'string' ? req.query.branchId.trim() : '';
      const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';

      const clauses = ['e.business_id = ?'];
      const params: string[] = [businessId];

      if (branchId) {
        clauses.push('e.branch_id = ?');
        params.push(branchId);
      }
      if (status && ['pending', 'approved', 'rejected'].includes(status)) {
        clauses.push('e.status = ?');
        params.push(status);
      }

      const rows = db
        .prepare(`
          SELECT e.*, b.branch_name, ec.name AS category_name
          FROM expenses e
          JOIN branches b ON b.id = e.branch_id
          LEFT JOIN expense_categories ec ON ec.id = e.category_id
          WHERE ${clauses.join(' AND ')}
          ORDER BY e.expense_date DESC, e.created_at DESC
          LIMIT 200
        `)
        .all(...params) as Array<{
        id: string;
        branch_id: string;
        branch_name: string;
        category_id: string | null;
        category_name: string | null;
        title: string;
        description: string;
        amount_minor: number;
        currency_code: string;
        payment_method: 'cash' | 'mpesa' | 'card' | 'bank_transfer';
        expense_date: string;
        attachment_name: string;
        status: 'pending' | 'approved' | 'rejected';
        recorded_by_name: string;
        approved_by_name: string;
        approved_at: string | null;
        created_at: string;
      }>;

      res.json({
        expenses: rows.map((r) => ({
          id: r.id,
          branchId: r.branch_id,
          branchName: r.branch_name,
          categoryId: r.category_id,
          categoryName: r.category_name ?? 'General Operating',
          title: r.title,
          description: r.description,
          amountMinor: r.amount_minor,
          currencyCode: r.currency_code,
          paymentMethod: r.payment_method,
          expenseDate: r.expense_date,
          attachmentName: r.attachment_name,
          status: r.status,
          recordedByName: r.recorded_by_name,
          approvedByName: r.approved_by_name,
          approvedAt: r.approved_at,
          createdAt: r.created_at,
        })),
      });
    }
  );

  router.post(
    '/:businessId/operations/expenses',
    requireBusinessPermission('create_records'),
    (req, res) => {
      const { businessId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;

      const branchId = typeof body?.branchId === 'string' ? body.branchId.trim() : '';
      const categoryId =
        typeof body?.categoryId === 'string' && body.categoryId.trim()
          ? body.categoryId.trim()
          : null;
      const title = typeof body?.title === 'string' ? body.title.trim() : '';
      const description = typeof body?.description === 'string' ? body.description.trim() : '';
      const amountMinor = parsePosInt(body?.amountMinor);
      const paymentMethod =
        typeof body?.paymentMethod === 'string' &&
        ['cash', 'mpesa', 'card', 'bank_transfer'].includes(body.paymentMethod)
          ? body.paymentMethod
          : 'cash';
      const expenseDate =
        typeof body?.expenseDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.expenseDate)
          ? body.expenseDate
          : new Date().toISOString().slice(0, 10);
      const attachmentName =
        typeof body?.attachmentName === 'string' ? body.attachmentName.trim() : '';
      const autoApprove = body?.autoApprove === true;

      if (!branchId || title.length < 2 || !amountMinor) {
        res.status(400).json({ error: 'Branch, expense title, and positive amount are required.' });
        return;
      }

      const branch = db
        .prepare('SELECT id FROM branches WHERE id = ? AND business_id = ?')
        .get(branchId, businessId);
      if (!branch) {
        res.status(404).json({ error: 'Branch not found in this business.' });
        return;
      }

      if (categoryId) {
        const cat = db
          .prepare('SELECT id FROM expense_categories WHERE id = ? AND business_id = ?')
          .get(categoryId, businessId);
        if (!cat) {
          res.status(400).json({ error: 'Selected expense category does not belong to this business.' });
          return;
        }
      }

      const biz = db
        .prepare('SELECT base_currency_code FROM businesses WHERE id = ?')
        .get(businessId) as { base_currency_code: string };

      const canApprove = req.businessContext!.permissions.includes('approve_transactions');
      const status = autoApprove && canApprove ? 'approved' : 'pending';
      const now = new Date().toISOString();
      const id = newId('exp');

      db.prepare(`
        INSERT INTO expenses (
          id, business_id, branch_id, category_id, title, description,
          amount_minor, currency_code, payment_method, expense_date, attachment_name,
          status, recorded_by_user_id, recorded_by_name,
          approved_by_user_id, approved_by_name, approved_at, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        businessId,
        branchId,
        categoryId,
        title,
        description,
        amountMinor,
        biz.base_currency_code,
        paymentMethod,
        expenseDate,
        attachmentName,
        status,
        req.authUser!.id,
        req.authUser!.fullName,
        status === 'approved' ? req.authUser!.id : null,
        status === 'approved' ? req.authUser!.fullName : '',
        status === 'approved' ? now : null,
        now
      );

      if (status === 'approved') {
        postExpenseJournal(db, {
          businessId,
          branchId,
          expenseId: id,
          title,
          amountMinor,
          paymentMethod,
          expenseDate,
          actorUserId: req.authUser!.id,
          actorName: req.authUser!.fullName,
        });
      }

      recordAuditLog(db, {
        businessId,
        actorUserId: req.authUser!.id,
        action: 'expense.recorded',
        entityType: 'expense',
        entityId: id,
        metadata: { title, amountMinor, status, branchId },
      });

      res.status(201).json({ expenseId: id, status });
    }
  );

  router.post(
    '/:businessId/operations/expenses/:expenseId/decision',
    requireBusinessPermission('approve_transactions'),
    (req, res) => {
      const { businessId, expenseId } = req.params;
      const body = req.body as Record<string, unknown> | undefined;
      const decision = body?.decision === 'rejected' ? 'rejected' : 'approved';

      const expense = db
        .prepare(
          'SELECT id, branch_id, title, amount_minor, payment_method, expense_date, status FROM expenses WHERE id = ? AND business_id = ?'
        )
        .get(expenseId, businessId) as
        | {
            id: string;
            branch_id: string;
            title: string;
            amount_minor: number;
            payment_method: string;
            expense_date: string;
            status: string;
          }
        | undefined;

      if (!expense) {
        res.status(404).json({ error: 'Expense record not found.' });
        return;
      }
      if (expense.status !== 'pending') {
        res.status(409).json({ error: `Expense is already ${expense.status}.` });
        return;
      }

      const now = new Date().toISOString();
      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(`
          UPDATE expenses
          SET status = ?, approved_by_user_id = ?, approved_by_name = ?, approved_at = ?
          WHERE id = ? AND business_id = ?
        `).run(decision, req.authUser!.id, req.authUser!.fullName, now, expenseId, businessId);

        if (decision === 'approved') {
          postExpenseJournal(db, {
            businessId,
            branchId: expense.branch_id,
            expenseId: expense.id,
            title: expense.title,
            amountMinor: expense.amount_minor,
            paymentMethod: expense.payment_method,
            expenseDate: expense.expense_date,
            actorUserId: req.authUser!.id,
            actorName: req.authUser!.fullName,
          });
        }

        recordAuditLog(db, {
          businessId,
          actorUserId: req.authUser!.id,
          action: `expense.${decision}`,
          entityType: 'expense',
          entityId: expenseId,
          metadata: { title: expense.title, amountMinor: expense.amount_minor },
        });

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        throw err;
      }

      res.json({ ok: true, status: decision });
    }
  );

  return router;
}
