import type { DatabaseSync } from 'node:sqlite';
import { newId } from './security.ts';

export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
export type NormalBalance = 'debit' | 'credit';

interface SystemAccountSpec {
  code: string;
  name: string;
  type: AccountType;
  normalBalance: NormalBalance;
}

export const SYSTEM_CHART_OF_ACCOUNTS: readonly SystemAccountSpec[] = [
  { code: '1000', name: 'Cash on Hand', type: 'asset', normalBalance: 'debit' },
  { code: '1010', name: 'Bank & Mobile Money Clearing', type: 'asset', normalBalance: 'debit' },
  { code: '1200', name: 'Accounts Receivable', type: 'asset', normalBalance: 'debit' },
  { code: '1400', name: 'Inventory Asset', type: 'asset', normalBalance: 'debit' },
  { code: '2100', name: 'Sales Tax Payable', type: 'liability', normalBalance: 'credit' },
  { code: '2200', name: 'Accounts Payable', type: 'liability', normalBalance: 'credit' },
  { code: '3000', name: 'Owner Capital & Retained Earnings', type: 'equity', normalBalance: 'credit' },
  { code: '4000', name: 'Sales Revenue', type: 'revenue', normalBalance: 'credit' },
  { code: '4100', name: 'Sales Refunds & Allowances', type: 'revenue', normalBalance: 'debit' },
  { code: '5000', name: 'Cost of Goods Sold', type: 'expense', normalBalance: 'debit' },
  { code: '5100', name: 'Operating Expenses', type: 'expense', normalBalance: 'debit' },
];

export function ensureChartOfAccounts(db: DatabaseSync, businessId: string): Map<string, string> {
  const existing = db
    .prepare('SELECT id, account_code FROM accounting_accounts WHERE business_id = ?')
    .all(businessId) as Array<{ id: string; account_code: string }>;

  const byCode = new Map(existing.map((r) => [r.account_code, r.id]));
  if (byCode.size >= SYSTEM_CHART_OF_ACCOUNTS.length) {
    return byCode;
  }

  const now = new Date().toISOString();
  const insert = db.prepare(`
    INSERT OR IGNORE INTO accounting_accounts (
      id, business_id, account_code, account_name, account_type, normal_balance,
      is_system, is_active, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?)
  `);

  for (const spec of SYSTEM_CHART_OF_ACCOUNTS) {
    if (!byCode.has(spec.code)) {
      const id = newId('acc');
      insert.run(id, businessId, spec.code, spec.name, spec.type, spec.normalBalance, now);
      byCode.set(spec.code, id);
    }
  }

  const refreshed = db
    .prepare('SELECT id, account_code FROM accounting_accounts WHERE business_id = ?')
    .all(businessId) as Array<{ id: string; account_code: string }>;
  return new Map(refreshed.map((r) => [r.account_code, r.id]));
}

function generateEntryNumber(): string {
  const ymd = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `JRN-${ymd}-${rand}`;
}

export interface JournalLineInput {
  accountId: string;
  debitMinor: number;
  creditMinor: number;
  memo?: string;
}

export interface CreateJournalEntryInput {
  businessId: string;
  branchId?: string | null;
  entryDate?: string;
  sourceType: 'manual' | 'pos_sale' | 'pos_refund' | 'expense' | 'customer_repayment' | 'adjustment';
  sourceId?: string | null;
  description: string;
  referenceCode?: string;
  createdByUserId?: string | null;
  createdByName?: string;
  lines: JournalLineInput[];
}

export function postBalancedJournalEntry(
  db: DatabaseSync,
  input: CreateJournalEntryInput
): { journalEntryId: string; entryNumber: string } {
  if (!input.lines || input.lines.length < 2) {
    throw new Error('Double-entry journal requires at least 2 lines.');
  }

  let totalDebit = 0;
  let totalCredit = 0;
  for (const line of input.lines) {
    if (!Number.isInteger(line.debitMinor) || !Number.isInteger(line.creditMinor)) {
      throw new Error('Journal amounts must be integer minor units.');
    }
    if (line.debitMinor < 0 || line.creditMinor < 0 || (line.debitMinor === 0 && line.creditMinor === 0)) {
      throw new Error('Each journal line must have a positive debit or credit.');
    }
    if (line.debitMinor > 0 && line.creditMinor > 0) {
      throw new Error('A single journal line cannot carry both debit and credit.');
    }
    totalDebit += line.debitMinor;
    totalCredit += line.creditMinor;
  }

  if (totalDebit <= 0 || totalDebit !== totalCredit) {
    throw new Error(`Unbalanced journal entry: debits (${totalDebit}) must equal credits (${totalCredit}).`);
  }

  const journalEntryId = newId('jrn');
  const entryNumber = generateEntryNumber();
  const now = new Date().toISOString();
  const entryDate = input.entryDate ?? now.slice(0, 10);

  db.prepare(`
    INSERT INTO journal_entries (
      id, business_id, branch_id, entry_number, entry_date, source_type, source_id,
      description, reference_code, status, created_by_user_id, created_by_name, created_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?, ?, ?)
  `).run(
    journalEntryId,
    input.businessId,
    input.branchId ?? null,
    entryNumber,
    entryDate,
    input.sourceType,
    input.sourceId ?? null,
    input.description,
    input.referenceCode ?? '',
    input.createdByUserId ?? null,
    input.createdByName ?? 'System',
    now
  );

  const insertLine = db.prepare(`
    INSERT INTO journal_lines (id, journal_entry_id, business_id, account_id, debit_minor, credit_minor, memo)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  for (const line of input.lines) {
    insertLine.run(
      newId('jln'),
      journalEntryId,
      input.businessId,
      line.accountId,
      line.debitMinor,
      line.creditMinor,
      line.memo ?? ''
    );
  }

  return { journalEntryId, entryNumber };
}

export function postSaleJournal(
  db: DatabaseSync,
  params: {
    businessId: string;
    branchId: string;
    saleId: string;
    receiptNumber: string;
    cashReceivedNetMinor: number;
    nonCashPaidMinor: number;
    creditDueMinor: number;
    totalMinor: number;
    taxTotalMinor: number;
    costTotalMinor: number;
    actorUserId: string;
    actorName: string;
  }
): void {
  if (params.totalMinor <= 0) return;
  const accounts = ensureChartOfAccounts(db, params.businessId);
  const lines: JournalLineInput[] = [];

  if (params.cashReceivedNetMinor > 0) {
    lines.push({
      accountId: accounts.get('1000')!,
      debitMinor: params.cashReceivedNetMinor,
      creditMinor: 0,
      memo: `Cash received (${params.receiptNumber})`,
    });
  }
  if (params.nonCashPaidMinor > 0) {
    lines.push({
      accountId: accounts.get('1010')!,
      debitMinor: params.nonCashPaidMinor,
      creditMinor: 0,
      memo: `Digital/bank settlement (${params.receiptNumber})`,
    });
  }
  if (params.creditDueMinor > 0) {
    lines.push({
      accountId: accounts.get('1200')!,
      debitMinor: params.creditDueMinor,
      creditMinor: 0,
      memo: `Customer receivable (${params.receiptNumber})`,
    });
  }

  const netRevenueMinor = Math.max(0, params.totalMinor - params.taxTotalMinor);
  if (netRevenueMinor > 0) {
    lines.push({
      accountId: accounts.get('4000')!,
      debitMinor: 0,
      creditMinor: netRevenueMinor,
      memo: `POS Sales Revenue (${params.receiptNumber})`,
    });
  }
  if (params.taxTotalMinor > 0) {
    lines.push({
      accountId: accounts.get('2100')!,
      debitMinor: 0,
      creditMinor: params.taxTotalMinor,
      memo: `Collected tax (${params.receiptNumber})`,
    });
  }

  if (params.costTotalMinor > 0) {
    lines.push({
      accountId: accounts.get('5000')!,
      debitMinor: params.costTotalMinor,
      creditMinor: 0,
      memo: `COGS (${params.receiptNumber})`,
    });
    lines.push({
      accountId: accounts.get('1400')!,
      debitMinor: 0,
      creditMinor: params.costTotalMinor,
      memo: `Inventory reduction (${params.receiptNumber})`,
    });
  }

  if (lines.length >= 2) {
    postBalancedJournalEntry(db, {
      businessId: params.businessId,
      branchId: params.branchId,
      sourceType: 'pos_sale',
      sourceId: params.saleId,
      description: `POS Sale ${params.receiptNumber}`,
      referenceCode: params.receiptNumber,
      createdByUserId: params.actorUserId,
      createdByName: params.actorName,
      lines,
    });
  }
}

export function postExpenseJournal(
  db: DatabaseSync,
  params: {
    businessId: string;
    branchId: string;
    expenseId: string;
    title: string;
    amountMinor: number;
    paymentMethod: string;
    expenseDate: string;
    actorUserId: string;
    actorName: string;
  }
): void {
  if (params.amountMinor <= 0) return;
  const accounts = ensureChartOfAccounts(db, params.businessId);
  const creditAccId =
    params.paymentMethod === 'cash' ? accounts.get('1000')! : accounts.get('1010')!;

  postBalancedJournalEntry(db, {
    businessId: params.businessId,
    branchId: params.branchId,
    entryDate: params.expenseDate,
    sourceType: 'expense',
    sourceId: params.expenseId,
    description: `Approved Expense: ${params.title}`,
    referenceCode: params.expenseId,
    createdByUserId: params.actorUserId,
    createdByName: params.actorName,
    lines: [
      {
        accountId: accounts.get('5100')!,
        debitMinor: params.amountMinor,
        creditMinor: 0,
        memo: params.title,
      },
      {
        accountId: creditAccId,
        debitMinor: 0,
        creditMinor: params.amountMinor,
        memo: `Paid via ${params.paymentMethod}`,
      },
    ],
  });
}

export function postRepaymentJournal(
  db: DatabaseSync,
  params: {
    businessId: string;
    txId: string;
    customerName: string;
    amountMinor: number;
    paymentMethod: string;
    referenceCode: string;
    actorUserId: string;
    actorName: string;
  }
): void {
  if (params.amountMinor <= 0) return;
  const accounts = ensureChartOfAccounts(db, params.businessId);
  const debitAccId =
    params.paymentMethod === 'cash' ? accounts.get('1000')! : accounts.get('1010')!;

  postBalancedJournalEntry(db, {
    businessId: params.businessId,
    sourceType: 'customer_repayment',
    sourceId: params.txId,
    description: `Customer Repayment: ${params.customerName}`,
    referenceCode: params.referenceCode || params.txId,
    createdByUserId: params.actorUserId,
    createdByName: params.actorName,
    lines: [
      {
        accountId: debitAccId,
        debitMinor: params.amountMinor,
        creditMinor: 0,
        memo: `Repayment (${params.paymentMethod})`,
      },
      {
        accountId: accounts.get('1200')!,
        debitMinor: 0,
        creditMinor: params.amountMinor,
        memo: `Clear AR for ${params.customerName}`,
      },
    ],
  });
}

export function postRefundJournal(
  db: DatabaseSync,
  params: {
    businessId: string;
    branchId: string;
    saleId: string;
    refundNumber: string;
    refundAmountMinor: number;
    refundTaxMinor?: number;
    paymentMethod: string;
    restockedCostMinor: number;
    actorUserId: string;
    actorName: string;
  }
): void {
  if (params.refundAmountMinor <= 0 && params.restockedCostMinor <= 0) return;
  const accounts = ensureChartOfAccounts(db, params.businessId);
  const lines: JournalLineInput[] = [];

  if (params.refundAmountMinor > 0) {
    const creditAccId =
      params.paymentMethod === 'cash' ? accounts.get('1000')! : accounts.get('1010')!;
    const refundTaxMinor = Math.max(0, Math.min(params.refundAmountMinor, params.refundTaxMinor ?? 0));
    const netRefundRevenueMinor = Math.max(0, params.refundAmountMinor - refundTaxMinor);
    if (netRefundRevenueMinor > 0) {
      lines.push({
        accountId: accounts.get('4100')!,
        debitMinor: netRefundRevenueMinor,
        creditMinor: 0,
        memo: `Sales refund (${params.refundNumber})`,
      });
    }
    if (refundTaxMinor > 0) {
      lines.push({
        accountId: accounts.get('2100')!,
        debitMinor: refundTaxMinor,
        creditMinor: 0,
        memo: `Tax refund reversal (${params.refundNumber})`,
      });
    }
    lines.push({
      accountId: creditAccId,
      debitMinor: 0,
      creditMinor: params.refundAmountMinor,
      memo: `Refund disbursed via ${params.paymentMethod}`,
    });
  }

  if (params.restockedCostMinor > 0) {
    lines.push({
      accountId: accounts.get('1400')!,
      debitMinor: params.restockedCostMinor,
      creditMinor: 0,
      memo: `Restocked inventory (${params.refundNumber})`,
    });
    lines.push({
      accountId: accounts.get('5000')!,
      debitMinor: 0,
      creditMinor: params.restockedCostMinor,
      memo: `COGS reversal (${params.refundNumber})`,
    });
  }

  if (lines.length >= 2) {
    postBalancedJournalEntry(db, {
      businessId: params.businessId,
      branchId: params.branchId,
      sourceType: 'pos_refund',
      sourceId: params.saleId,
      description: `POS Refund ${params.refundNumber}`,
      referenceCode: params.refundNumber,
      createdByUserId: params.actorUserId,
      createdByName: params.actorName,
      lines,
    });
  }
}

export function postVoidJournal(
  db: DatabaseSync,
  params: {
    businessId: string;
    branchId: string;
    saleId: string;
    receiptNumber: string;
    cashReversedMinor: number;
    nonCashReversedMinor: number;
    creditReversedMinor: number;
    totalMinor: number;
    taxTotalMinor: number;
    costTotalMinor: number;
    actorUserId: string;
    actorName: string;
  }
): void {
  if (params.totalMinor <= 0 && params.costTotalMinor <= 0) return;
  const accounts = ensureChartOfAccounts(db, params.businessId);
  const lines: JournalLineInput[] = [];

  const netRevenueReversed = Math.max(0, params.totalMinor - params.taxTotalMinor);
  if (netRevenueReversed > 0) {
    lines.push({
      accountId: accounts.get('4100')!,
      debitMinor: netRevenueReversed,
      creditMinor: 0,
      memo: `Void revenue reversal (${params.receiptNumber})`,
    });
  }
  if (params.taxTotalMinor > 0) {
    lines.push({
      accountId: accounts.get('2100')!,
      debitMinor: params.taxTotalMinor,
      creditMinor: 0,
      memo: `Void tax reversal (${params.receiptNumber})`,
    });
  }
  if (params.cashReversedMinor > 0) {
    lines.push({
      accountId: accounts.get('1000')!,
      debitMinor: 0,
      creditMinor: params.cashReversedMinor,
      memo: `Void cash reversal (${params.receiptNumber})`,
    });
  }
  if (params.nonCashReversedMinor > 0) {
    lines.push({
      accountId: accounts.get('1010')!,
      debitMinor: 0,
      creditMinor: params.nonCashReversedMinor,
      memo: `Void non-cash reversal (${params.receiptNumber})`,
    });
  }
  if (params.creditReversedMinor > 0) {
    lines.push({
      accountId: accounts.get('1200')!,
      debitMinor: 0,
      creditMinor: params.creditReversedMinor,
      memo: `Void AR reversal (${params.receiptNumber})`,
    });
  }
  if (params.costTotalMinor > 0) {
    lines.push({
      accountId: accounts.get('1400')!,
      debitMinor: params.costTotalMinor,
      creditMinor: 0,
      memo: `Void inventory restock (${params.receiptNumber})`,
    });
    lines.push({
      accountId: accounts.get('5000')!,
      debitMinor: 0,
      creditMinor: params.costTotalMinor,
      memo: `Void COGS reversal (${params.receiptNumber})`,
    });
  }

  if (lines.length >= 2) {
    postBalancedJournalEntry(db, {
      businessId: params.businessId,
      branchId: params.branchId,
      sourceType: 'pos_refund',
      sourceId: params.saleId,
      description: `POS Sale Voided ${params.receiptNumber}`,
      referenceCode: params.receiptNumber,
      createdByUserId: params.actorUserId,
      createdByName: params.actorName,
      lines,
    });
  }
}

export function ensureBusinessSubscription(db: DatabaseSync, businessId: string) {
  const existing = db
    .prepare(`
      SELECT bs.*, sp.code AS plan_code, sp.name AS plan_name, sp.description AS plan_description,
             sp.max_branches, sp.max_staff, sp.max_products, sp.included_modules_json
      FROM business_subscriptions bs
      JOIN subscription_plans sp ON sp.id = bs.plan_id
      WHERE bs.business_id = ?
    `)
    .get(businessId) as
    | {
        id: string;
        business_id: string;
        plan_id: string;
        plan_code: string;
        plan_name: string;
        plan_description: string;
        billing_cycle: 'monthly' | 'annual';
        status: 'trialing' | 'active' | 'past_due' | 'suspended' | 'cancelled';
        current_period_start: string;
        current_period_end: string;
        amount_minor: number;
        currency_code: string;
        last_payment_ref: string;
        notes: string;
        max_branches: number;
        max_staff: number;
        max_products: number;
        included_modules_json: string;
        updated_at: string;
      }
    | undefined;

  if (existing) {
    return existing;
  }

  const defaultPlan = db
    .prepare(`SELECT * FROM subscription_plans WHERE code = 'trial' LIMIT 1`)
    .get() as
    | {
        id: string;
        code: string;
        name: string;
        description: string;
        monthly_price_minor: number;
        currency_code: string;
        max_branches: number;
        max_staff: number;
        max_products: number;
        included_modules_json: string;
      }
    | undefined;

  if (!defaultPlan) {
    return undefined;
  }

  const id = newId('sub');
  const now = new Date();
  const periodEnd = new Date(now.getTime() + 14 * 86_400_000).toISOString();
  const nowIso = now.toISOString();

  db.prepare(`
    INSERT OR IGNORE INTO business_subscriptions (
      id, business_id, plan_id, billing_cycle, status,
      current_period_start, current_period_end, amount_minor, currency_code,
      last_payment_ref, notes, created_at, updated_at
    )
    VALUES (?, ?, ?, 'monthly', 'trialing', ?, ?, ?, ?, '', '14-day universal trial', ?, ?)
  `).run(
    id,
    businessId,
    defaultPlan.id,
    nowIso,
    periodEnd,
    defaultPlan.monthly_price_minor,
    defaultPlan.currency_code,
    nowIso,
    nowIso
  );

  return db
    .prepare(`
      SELECT bs.*, sp.code AS plan_code, sp.name AS plan_name, sp.description AS plan_description,
             sp.max_branches, sp.max_staff, sp.max_products, sp.included_modules_json
      FROM business_subscriptions bs
      JOIN subscription_plans sp ON sp.id = bs.plan_id
      WHERE bs.business_id = ?
    `)
    .get(businessId) as typeof existing;
}
