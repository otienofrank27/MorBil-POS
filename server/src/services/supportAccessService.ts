import type { DatabaseSync } from 'node:sqlite';
import { newId } from './security.ts';

export function recordSupportAccessAction(
  db: DatabaseSync,
  input: {
    requestId: string;
    businessId: string;
    actorUserId: string | null;
    action: string;
    metadata?: Record<string, string | number | boolean | null>;
  }
): void {
  db.prepare(`
    INSERT INTO support_access_audit (
      id, request_id, business_id, actor_user_id, action, metadata, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    newId('sau'),
    input.requestId,
    input.businessId,
    input.actorUserId,
    input.action,
    JSON.stringify(input.metadata ?? {}),
    new Date().toISOString()
  );
}
