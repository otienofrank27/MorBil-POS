// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createSqliteDatabase } from '../server/src/database/sqlite';

describe('terminal registration migrations', () => {
  it('preserves registered terminals and pairing state after reopening the database', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'morbil-terminal-'));
    const databasePath = path.join(directory, 'pos.sqlite');
    const now = new Date().toISOString();

    try {
      const db = createSqliteDatabase(databasePath);
      db.prepare(`
        INSERT INTO users (id, email, full_name, password_hash, password_salt, created_at, updated_at)
        VALUES ('user-1', 'owner@example.test', 'Owner', 'hash', 'salt', ?, ?)
      `).run(now, now);
      db.prepare(`
        INSERT INTO businesses (id, owner_user_id, business_name, category, country, created_at, updated_at)
        VALUES ('business-1', 'user-1', 'Test Shop', 'retail', 'Kenya', ?, ?)
      `).run(now, now);
      db.prepare(`
        INSERT INTO branches (id, business_id, branch_name, is_primary, is_active, created_at)
        VALUES ('branch-1', 'business-1', 'Main', 1, 1, ?)
      `).run(now);
      db.prepare(`
        INSERT INTO terminal_pairings (
          id, business_id, branch_id, token_hash, is_active, created_by_user_id, created_at
        ) VALUES ('pair-1', 'business-1', 'branch-1', 'hashed-token', 1, 'user-1', ?)
      `).run(now);
      db.prepare(`
        INSERT INTO terminal_registrations (
          id, business_id, branch_id, pairing_id, terminal_label, status,
          registered_by_user_id, registered_at
        ) VALUES ('registration-1', 'business-1', 'branch-1', 'pair-1', 'Front Counter',
                 'active', 'user-1', ?)
      `).run(now);
      db.close();

      const reopenedDb = createSqliteDatabase(databasePath);
      const registration = reopenedDb.prepare(`
        SELECT tr.terminal_label, tr.status, tp.is_active, sm.version
        FROM terminal_registrations tr
        JOIN terminal_pairings tp ON tp.id = tr.pairing_id
        JOIN schema_migrations sm ON sm.version = '013_terminal_session_binding'
        WHERE tr.id = 'registration-1'
      `).get() as {
        terminal_label: string;
        status: string;
        is_active: number;
        version: string;
      } | undefined;

      expect(registration).toEqual({
        terminal_label: 'Front Counter',
        status: 'active',
        is_active: 1,
        version: '013_terminal_session_binding',
      });
      reopenedDb.close();
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
