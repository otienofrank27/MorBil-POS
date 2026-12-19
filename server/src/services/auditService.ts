import type { DatabaseSync } from 'node:sqlite';
import { newId } from './security.ts';

export interface AuditEntryInput {
  businessId: string | null;
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
}

export function recordAuditLog(db: DatabaseSync, entry: AuditEntryInput): void {
  const stmt = db.prepare(`
    INSERT INTO audit_logs (id, business_id, actor_user_id, action, entity_type, entity_id, metadata, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    newId('aud'),
    entry.businessId,
    entry.actorUserId,
    entry.action,
    entry.entityType,
    entry.entityId ?? null,
    JSON.stringify(entry.metadata ?? {}),
    new Date().toISOString()
  );
}
