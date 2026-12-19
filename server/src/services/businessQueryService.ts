import type { DatabaseSync } from 'node:sqlite';
import type { PermissionKey } from '../types.ts';

export interface HydratedUserBusiness {
  businessId: string;
  businessName: string;
  category: string;
  customCategoryLabel: string;
  country: string;
  address: string;
  phone: string;
  email: string;
  taxId: string;
  baseCurrencyCode: string;
  acceptedCurrencyCodes: string[];
  receiptFooter: string;
  enabledModules: string[];
  isActive: boolean;
  roleId: string;
  roleSlug: string;
  roleName: string;
  branchId: string | null;
  branchName: string;
  permissions: PermissionKey[];
  branches: Array<{
    id: string;
    branchName: string;
    address: string;
    phone: string;
    isPrimary: boolean;
    isActive: boolean;
  }>;
  createdAt: string;
  updatedAt: string;
}

export function getUserBusinesses(db: DatabaseSync, userId: string): HydratedUserBusiness[] {
  const rows = db
    .prepare(`
      SELECT
        b.id AS business_id,
        b.business_name,
        b.category,
        b.custom_category_label,
        b.country,
        b.address,
        b.phone,
        b.email,
        b.tax_id,
        b.base_currency_code,
        b.accepted_currency_codes,
        b.receipt_footer,
        b.enabled_modules,
        b.is_active,
        b.created_at,
        b.updated_at,
        bm.role_id,
        bm.branch_id,
        r.slug AS role_slug,
        r.name AS role_name
      FROM business_members bm
      JOIN businesses b ON b.id = bm.business_id
      JOIN roles r ON r.id = bm.role_id
      WHERE bm.user_id = ? AND bm.status = 'active'
      ORDER BY b.created_at ASC
    `)
    .all(userId) as Array<{
    business_id: string;
    business_name: string;
    category: string;
    custom_category_label: string;
    country: string;
    address: string;
    phone: string;
    email: string;
    tax_id: string;
    base_currency_code: string;
    accepted_currency_codes: string;
    receipt_footer: string;
    enabled_modules: string;
    is_active: number;
    created_at: string;
    updated_at: string;
    role_id: string;
    branch_id: string | null;
    role_slug: string;
    role_name: string;
  }>;

  const permStmt = db.prepare('SELECT permission_key FROM role_permissions WHERE role_id = ?');
  const branchStmt = db.prepare(`
    SELECT id, branch_name, address, phone, is_primary, is_active
    FROM branches
    WHERE business_id = ?
    ORDER BY is_primary DESC, created_at ASC
  `);

  return rows.map((row) => {
    const perms = (permStmt.all(row.role_id) as Array<{ permission_key: PermissionKey }>).map(
      (p) => p.permission_key
    );
    const branchRows = branchStmt.all(row.business_id) as Array<{
      id: string;
      branch_name: string;
      address: string;
      phone: string;
      is_primary: number;
      is_active: number;
    }>;

    const branches = branchRows.map((br) => ({
      id: br.id,
      branchName: br.branch_name,
      address: br.address,
      phone: br.phone,
      isPrimary: br.is_primary === 1,
      isActive: br.is_active === 1,
    }));

    const assignedBranch =
      branches.find((b) => b.id === row.branch_id) ?? branches[0];

    return {
      businessId: row.business_id,
      businessName: row.business_name,
      category: row.category,
      customCategoryLabel: row.custom_category_label,
      country: row.country,
      address: row.address,
      phone: row.phone,
      email: row.email,
      taxId: row.tax_id,
      baseCurrencyCode: row.base_currency_code,
      acceptedCurrencyCodes: JSON.parse(row.accepted_currency_codes) as string[],
      receiptFooter: row.receipt_footer,
      enabledModules: JSON.parse(row.enabled_modules) as string[],
      isActive: row.is_active === 1,
      roleId: row.role_id,
      roleSlug: row.role_slug,
      roleName: row.role_name,
      branchId: assignedBranch?.id ?? null,
      branchName: assignedBranch?.branchName ?? 'Main Branch',
      permissions: perms,
      branches,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });
}
