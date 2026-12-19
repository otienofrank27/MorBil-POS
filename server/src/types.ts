export type PermissionKey =
  | 'view_records'
  | 'create_records'
  | 'edit_records'
  | 'delete_records'
  | 'approve_transactions'
  | 'process_refunds'
  | 'manage_stock'
  | 'view_reports'
  | 'manage_employees'
  | 'change_business_settings'
  | 'access_financials';

export interface PermissionDefinition {
  key: PermissionKey;
  label: string;
  description: string;
}

export interface AuthUserContext {
  id: string;
  email: string;
  fullName: string;
  isSuperAdmin: boolean;
  sessionId: string;
}
